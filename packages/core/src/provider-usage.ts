export * as ProviderUsage from "./provider-usage.js"

import { Provider } from "@hadrycode/schema/provider"
import { ProviderUsage } from "@hadrycode/schema/provider-usage"
import { makeLocationNode } from "@hadrycode/util/effect/app-node"
import { httpClient } from "@hadrycode/util/effect/app-node-platform"
import { Clock, Context, Duration, Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { App } from "./app.js"
import { Integration } from "./integration.js"
import { UsageLimits } from "./usage-limits.js"

export const Info = ProviderUsage.Info
export type Info = ProviderUsage.Info
export const Window = ProviderUsage.Window
export type Window = ProviderUsage.Window

export interface GetOptions {
  /** Ask every connected provider again instead of serving a reading cached during the last minute. */
  readonly refresh?: boolean
}

export interface Interface {
  /** The plan usage every connected provider that reports it; providers with no source or that fail are omitted. */
  readonly get: (options?: GetOptions) => Effect.Effect<readonly Info[]>
  /** Drop cached readings so the next read asks every connected provider again. */
  readonly invalidate: () => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@hadrycode/ProviderUsage") {}

const cacheTTL = Duration.toMillis(Duration.seconds(60))
const requestTimeout = Duration.seconds(10)

// The Antigravity provider plugin signs in with this integration and method.
const ANTIGRAVITY_PROVIDER = Provider.ID.googleAntigravity
const ANTIGRAVITY_INTEGRATION = Integration.ID.make("google-antigravity")
const ANTIGRAVITY_METHOD = Integration.MethodID.make("google-oauth")
const ANTIGRAVITY_ENDPOINT = "https://daily-cloudcode-pa.googleapis.com"
const ANTIGRAVITY_FALLBACK_PROJECT = "rising-fact-p41fc"
// Matches the compatibility identity the Antigravity plugin sends for its Cloud Code calls.
const ANTIGRAVITY_UA = "antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)"

// ChatGPT plan quota lives on the Codex login; API keys have no plan usage.
const OPENAI_INTEGRATION = Integration.ID.make("openai")
const OPENAI_METHODS = [
  Integration.MethodID.make("chatgpt-browser"),
  Integration.MethodID.make("chatgpt-headless"),
  Integration.MethodID.make("chatgpt-token-sharing"),
]
const CHATGPT_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"

// Copilot plan quota comes from the GitHub login the device method stores.
const COPILOT_PROVIDER = Provider.ID.githubCopilot
const COPILOT_INTEGRATION = Integration.ID.make("github-copilot")
const COPILOT_METHOD = Integration.MethodID.make("device")
const COPILOT_API_VERSION = "2025-04-01"

const CONSOLE_PROVIDER = Provider.ID.hadrycode

type JsonObject = Record<string, unknown>

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function roundPercent(value: number) {
  return Math.round(clamp(value, 0, 100) * 10) / 10
}

function percentFromUsed(used: number) {
  return roundPercent(100 - used)
}

function remainingFromFraction(fraction: number) {
  return roundPercent(clamp(fraction, 0, 1) * 100)
}

/** Providers report resets as ISO strings, Unix seconds, Unix milliseconds, or numeric seconds; normalize to milliseconds. */
function parseInstant(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value !== "string" || !value.trim()) return undefined
  const numeric = Number(value)
  if (Number.isFinite(numeric)) return parseInstant(numeric)
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function afterSeconds(now: number, seconds: number | undefined) {
  return seconds === undefined ? undefined : now + Math.max(0, seconds) * 1000
}

function windowSecondsOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  if (!normalized) return undefined
  const fixed: Record<string, number> = {
    "5h": 18_000,
    "five-hour": 18_000,
    daily: 86_400,
    weekly: 604_800,
    monthly: 2_592_000,
  }
  const known = fixed[normalized]
  if (known !== undefined) return known
  const match = normalized.match(/^(\d+)\s*([smhd])$/)
  if (!match) return undefined
  const amount = Number(match[1])
  const unit = match[2]
  return amount * (unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86_400)
}

function parseObject(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

function buildInfo(input: {
  providerID: Provider.ID
  plan?: string | undefined
  windows: readonly Window[]
  now: number
}): Info | undefined {
  const byID = new Map<string, Window>()
  for (const window of input.windows) {
    if (!Number.isFinite(window.remaining)) continue
    const existing = byID.get(window.id)
    if (!existing || window.remaining < existing.remaining) byID.set(window.id, window)
  }
  const windows = [...byID.values()].sort((left, right) => left.remaining - right.remaining)
  const mostConstrained = windows[0]
  if (!mostConstrained) return undefined
  return {
    providerID: input.providerID,
    ...(input.plan ? { plan: input.plan } : {}),
    windows,
    remaining: mostConstrained.remaining,
    updatedAt: input.now,
  }
}

/** Antigravity's quota summary: one group per model family, each with weekly and five-hour buckets. */
function antigravitySummaryWindows(payload: JsonObject): Window[] {
  const groups = Array.isArray(payload.groups) ? payload.groups : []
  const windows: Window[] = []
  for (const [groupIndex, group] of groups.entries()) {
    if (!isRecord(group)) continue
    const groupName = asString(group.displayName)
    const buckets = Array.isArray(group.buckets) ? group.buckets : []
    for (const [bucketIndex, bucket] of buckets.entries()) {
      if (!isRecord(bucket)) continue
      const remaining = isRecord(bucket.remaining) ? asNumber(bucket.remaining.remainingFraction) : undefined
      const fraction = asNumber(bucket.remainingFraction) ?? remaining
      if (fraction === undefined) continue
      const bucketID = asString(bucket.bucketId) ?? asString(bucket.id) ?? `${groupIndex}:${bucketIndex}`
      const bucketName = asString(bucket.displayName) ?? asString(bucket.description)
      const name = [groupName, bucketName].filter(Boolean).join(" · ")
      const seconds = windowSecondsOf(bucket.window)
      const resetsAt = parseInstant(bucket.resetTime ?? bucket.resetAt)
      windows.push({
        id: `${groupIndex}:${bucketID}`,
        ...(name ? { name } : {}),
        ...(seconds !== undefined ? { windowSeconds: seconds } : {}),
        remaining: remainingFromFraction(fraction),
        ...(resetsAt !== undefined ? { resetsAt } : {}),
      })
    }
  }
  return windows
}

/** Antigravity's older per-model quota buckets, used only when the summary has no measured buckets. */
function antigravityModelWindows(payload: JsonObject): Window[] {
  const models: Array<{ id?: string; value: unknown }> = []
  if (Array.isArray(payload.models)) {
    for (const value of payload.models) {
      const id = isRecord(value) ? asString(value.id) ?? asString(value.model) ?? asString(value.name) : undefined
      models.push({ ...(id ? { id } : {}), value })
    }
  } else if (isRecord(payload.models)) {
    for (const [id, value] of Object.entries(payload.models)) models.push({ id, value })
  }
  const windows: Window[] = []
  for (const [index, entry] of models.entries()) {
    if (!isRecord(entry.value)) continue
    const model = entry.value
    const quota = isRecord(model.quotaInfo) ? model.quotaInfo : undefined
    const fraction = quota ? asNumber(quota.remainingFraction) : undefined
    if (!quota || fraction === undefined) continue
    const modelID =
      entry.id ?? asString(model.id) ?? asString(model.model) ?? asString(model.name) ?? `model-${index}`
    const name = asString(model.displayName) ?? asString(model.label) ?? modelID
    const resetsAt = parseInstant(quota.resetTime)
    windows.push({
      id: modelID,
      name,
      remaining: remainingFromFraction(fraction),
      ...(resetsAt !== undefined ? { resetsAt } : {}),
    })
  }
  return windows
}

/** ChatGPT's plan rate limit: primary and secondary windows whose length identifies their cadence. */
function chatGPTWindows(payload: JsonObject, now: number): Window[] {
  const windows: Window[] = []
  const add = (id: string, value: unknown) => {
    if (!isRecord(value)) return
    const used = asNumber(value.used_percent)
    if (used === undefined) return
    const seconds = asNumber(value.limit_window_seconds)
    const resetsAt = parseInstant(value.reset_at) ?? afterSeconds(now, asNumber(value.reset_after_seconds))
    windows.push({
      id,
      ...(seconds !== undefined && seconds > 0 ? { windowSeconds: seconds } : {}),
      remaining: percentFromUsed(used),
      ...(resetsAt !== undefined ? { resetsAt } : {}),
    })
  }
  const rate = isRecord(payload.rate_limit) ? payload.rate_limit : undefined
  if (!rate) return windows
  add("primary", rate.primary_window)
  add("secondary", rate.secondary_window)
  return windows
}

/** Copilot's plan snapshots. A measured premium-interaction snapshot is the plan's quota; unlimited snapshots say nothing. */
function copilotWindows(payload: JsonObject): Window[] {
  const snapshots = isRecord(payload.quota_snapshots) ? payload.quota_snapshots : undefined
  if (!snapshots) return []
  const reset = parseInstant(payload.quota_reset_date)
  const order = [
    "premium_interactions",
    ...Object.keys(snapshots).filter((key) => key !== "premium_interactions"),
  ]
  for (const id of order) {
    const value = snapshots[id]
    if (!isRecord(value) || value.unlimited === true) continue
    const entitlement = asNumber(value.entitlement)
    if (entitlement !== undefined && entitlement <= 0) continue
    const percent = asNumber(value.percent_remaining)
    const remaining = asNumber(value.remaining)
    const measured =
      percent ?? (entitlement !== undefined && entitlement > 0 && remaining !== undefined ? (remaining / entitlement) * 100 : undefined)
    if (measured === undefined) continue
    return [
      {
        id,
        remaining: roundPercent(measured),
        ...(reset !== undefined ? { resetsAt: reset } : {}),
      },
    ]
  }
  return []
}

function readJson(http: HttpClient.HttpClient, request: HttpClientRequest.HttpClientRequest) {
  return HttpClient.withScope(http)
    .execute(request.pipe(HttpClientRequest.acceptJson))
    .pipe(
      Effect.flatMap((response) =>
        response.status >= 200 && response.status < 300
          ? response.text.pipe(Effect.map(parseObject))
          : Effect.succeed(undefined),
      ),
      Effect.scoped,
      Effect.timeoutOrElse({ duration: requestTimeout, orElse: () => Effect.succeed(undefined) }),
      Effect.catchCause(() => Effect.succeed(undefined)),
    )
}

function getJson(http: HttpClient.HttpClient, url: string, headers: Record<string, string>) {
  return readJson(http, HttpClientRequest.get(url).pipe(HttpClientRequest.setHeaders(headers)))
}

function postJson(
  http: HttpClient.HttpClient,
  url: string,
  headers: Record<string, string>,
  body: JsonObject,
) {
  return readJson(
    http,
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyText(JSON.stringify(body), "application/json"),
    ),
  )
}

function postAntigravity(
  http: HttpClient.HttpClient,
  action: "retrieveUserQuotaSummary" | "fetchAvailableModels",
  token: string,
  body: JsonObject,
) {
  return postJson(
    http,
    `${ANTIGRAVITY_ENDPOINT}/v1internal:${action}`,
    { Authorization: `Bearer ${token}`, "User-Agent": ANTIGRAVITY_UA },
    body,
  )
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const integrations = yield* Integration.Service
    const limits = yield* UsageLimits.Service
    const http = yield* HttpClient.HttpClient
    const app = yield* App.Metadata
    const cache = new Map<string, { readonly info: Info; readonly expires: number }>()

    const activeOAuth = (integrationID: Integration.ID, methodIDs: ReadonlyArray<Integration.MethodID>) =>
      Effect.gen(function* () {
        const connection = yield* integrations.connection.active(integrationID)
        if (!connection || connection.type !== "credential" || connection.method !== "oauth") return undefined
        const credential = yield* integrations.connection
          .resolve(connection)
          .pipe(Effect.orElseSucceed(() => undefined))
        if (!credential || credential.type !== "oauth" || !methodIDs.includes(credential.methodID)) return undefined
        return { connection, credential }
      })

    const readAntigravity = Effect.fn("ProviderUsage.antigravity")(function* (now: number) {
      const active = yield* activeOAuth(ANTIGRAVITY_INTEGRATION, [ANTIGRAVITY_METHOD])
      if (!active) return undefined
      const key = `antigravity:${active.connection.id}`
      const hit = cache.get(key)
      if (hit && hit.expires > now) return hit.info
      const project = asString(active.credential.metadata?.projectId) ?? ANTIGRAVITY_FALLBACK_PROJECT
      const body = { project }
      const summary = yield* postAntigravity(http, "retrieveUserQuotaSummary", active.credential.access, body)
      const summaryWindows = summary ? antigravitySummaryWindows(summary) : []
      let info =
        summaryWindows.length > 0
          ? buildInfo({ providerID: ANTIGRAVITY_PROVIDER, windows: summaryWindows, now })
          : undefined
      if (!info) {
        const models = yield* postAntigravity(http, "fetchAvailableModels", active.credential.access, body)
        const modelWindows = models ? antigravityModelWindows(models) : []
        // An all-100% models payload without a quota summary only proves model availability, not quota.
        if (modelWindows.length > 0 && modelWindows.some((window) => window.remaining < 100)) {
          info = buildInfo({ providerID: ANTIGRAVITY_PROVIDER, windows: modelWindows, now })
        }
      }
      if (info) cache.set(key, { info, expires: now + cacheTTL })
      return info
    })

    const readChatGPT = Effect.fn("ProviderUsage.chatgpt")(function* (now: number) {
      const active = yield* activeOAuth(OPENAI_INTEGRATION, OPENAI_METHODS)
      if (!active) return undefined
      const key = `openai:${active.connection.id}`
      const hit = cache.get(key)
      if (hit && hit.expires > now) return hit.info
      const account = asString(active.credential.metadata?.accountID)
      const payload = yield* getJson(http, CHATGPT_USAGE_URL, {
        Authorization: `Bearer ${active.credential.access}`,
        originator: "opencode",
        ...(account ? { "chatgpt-account-id": account } : {}),
      })
      if (!payload) return undefined
      const info = buildInfo({
        providerID: Provider.ID.openai,
        plan: asString(payload.plan_type),
        windows: chatGPTWindows(payload, now),
        now,
      })
      if (info) cache.set(key, { info, expires: now + cacheTTL })
      return info
    })

    const readCopilot = Effect.fn("ProviderUsage.copilot")(function* (now: number) {
      const active = yield* activeOAuth(COPILOT_INTEGRATION, [COPILOT_METHOD])
      if (!active) return undefined
      const key = `copilot:${active.connection.id}`
      const hit = cache.get(key)
      if (hit && hit.expires > now) return hit.info
      const enterprise = asString(active.credential.metadata?.enterpriseUrl)
      const host = enterprise ? enterprise.replace(/^https?:\/\//, "").replace(/\/+$/, "") : undefined
      const base = host && host !== "github.com" ? `https://api.${host}` : "https://api.github.com"
      const payload = yield* getJson(http, `${base}/copilot_internal/user`, {
        Authorization: `Bearer ${active.credential.access}`,
        "User-Agent": App.useragent(app),
        "X-GitHub-Api-Version": COPILOT_API_VERSION,
      })
      if (!payload) return undefined
      const info = buildInfo({
        providerID: COPILOT_PROVIDER,
        plan: asString(payload.copilot_plan),
        windows: copilotWindows(payload),
        now,
      })
      if (info) cache.set(key, { info, expires: now + cacheTTL })
      return info
    })

    const readConsole = Effect.fn("ProviderUsage.console")(function* (now: number) {
      const key = "opencode"
      const hit = cache.get(key)
      if (hit && hit.expires > now) return hit.info
      const current = yield* limits.get().pipe(Effect.orElseSucceed(() => undefined))
      if (!current) return undefined
      const windows: Window[] = []
      if (current.go) {
        const seconds: Record<"rolling" | "weekly" | "monthly", number> = {
          rolling: 18_000,
          weekly: 604_800,
          monthly: 2_592_000,
        }
        for (const id of ["rolling", "weekly", "monthly"] as const) {
          const meter = current.go[id]
          windows.push({
            id,
            windowSeconds: seconds[id],
            remaining: percentFromUsed(meter.percent),
            resetsAt: meter.resetsAt,
          })
        }
      }
      if (windows.length === 0) {
        for (const budget of current.budgets) {
          if (!(budget.limit > 0)) continue
          windows.push({
            id: `budget:${budget.id}`,
            remaining: percentFromUsed((budget.spent / budget.limit) * 100),
            resetsAt: budget.resetsAt,
          })
        }
      }
      const info = buildInfo({ providerID: CONSOLE_PROVIDER, windows, now })
      if (info) cache.set(key, { info, expires: now + cacheTTL })
      return info
    })

    const get = Effect.fn("ProviderUsage.get")(function* (options?: GetOptions) {
      if (options?.refresh) cache.clear()
      const now = yield* Clock.currentTimeMillis
      const results = yield* Effect.all(
        [readAntigravity(now), readChatGPT(now), readCopilot(now), readConsole(now)].map((effect) =>
          effect.pipe(Effect.catchCause(() => Effect.succeed(undefined))),
        ),
        { concurrency: 4 },
      )
      return results.filter((info): info is Info => info !== undefined)
    })

    return Service.of({
      get,
      invalidate: () => Effect.sync(() => cache.clear()),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Integration.node, UsageLimits.node, httpClient],
})
