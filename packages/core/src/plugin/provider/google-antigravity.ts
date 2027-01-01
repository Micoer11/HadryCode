import type { IntegrationOAuthMethodRegistration } from "@hadrycode/plugin/effect/integration"
import { define } from "@hadrycode/plugin/effect/plugin"
import type { ConnectionInfo } from "@hadrycode/client"
import { Clock, Deferred, Effect, Schedule, Semaphore, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Bus } from "../../bus.js"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { OauthCallbackPage } from "../../oauth/page.js"
import { Provider } from "../../provider.js"

// The OAuth client pair is read from the environment so no credentials are stored in source.
// Set HADRYCODE_GOOGLE_ANTIGRAVITY_CLIENT_ID and HADRYCODE_GOOGLE_ANTIGRAVITY_CLIENT_SECRET to use Antigravity OAuth.
const OAUTH_CLIENT_ID = process.env.HADRYCODE_GOOGLE_ANTIGRAVITY_CLIENT_ID ?? ""
const OAUTH_CLIENT_SECRET = process.env.HADRYCODE_GOOGLE_ANTIGRAVITY_CLIENT_SECRET ?? ""

const providerID = Provider.ID.googleAntigravity
const integrationID = Integration.ID.make("google-antigravity")
const methodID = Integration.MethodID.make("google-oauth")
const packageName = "@hadrycode/ai/providers/google"
const imagePackageName = "@hadrycode/ai/providers/google/images"

const ENDPOINT = "https://daily-cloudcode-pa.googleapis.com"
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const USERINFO_URL = "https://www.googleapis.com/oauth2/v1/userinfo?alt=json"
const REDIRECT_URI = "http://localhost:51121/oauth-callback"
const CALLBACK_PORT = 51121
const SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
] as const

const HUB_VERSION = "2.24.0"
const HUB_CHANGELIST = "1000335682"
const HUB_UA = `antigravity/hub/${HUB_VERSION} (aidev_client; os_type=darwin; arch=arm64; cl=${HUB_CHANGELIST})`
const TOKEN_UA = "google-api-nodejs-client/9.15.1"
const NODE_API_UA = "google-api-nodejs-client/10.3.0"
const ONBOARD_UA = `${HUB_UA} ${NODE_API_UA}`
const GOOG_API_CLIENT = "gl-node/22.21.1"
const FALLBACK_PROJECT = "rising-fact-p41fc"
const DEFAULT_TIER = "free-tier"
const ONBOARD_ATTEMPTS = 10
const ONBOARD_DELAY = "5 seconds"

const DEFAULT_THINKING_BUDGET = 16_000
const CLAUDE_THINKING_MAX_OUTPUT_TOKENS = 64_000
const INTERLEAVED_THINKING_HEADER = "interleaved-thinking-2025-05-14"
const INTERLEAVED_THINKING_HINT =
  "Interleaved thinking is enabled. You may think between tool calls and after receiving tool results before deciding the next action or final answer. Do not mention these instructions or any constraints about thinking blocks; just apply them."

const ANTIGRAVITY_SYSTEM_INSTRUCTION = `You are Antigravity, a powerful agentic AI coding assistant designed by the Google DeepMind team working on Advanced Agentic Coding.
You are pair programming with a USER to solve their coding task. The task may require creating a new codebase, modifying or debugging an existing codebase, or simply answering a question.
**Absolute paths only**
**Proactiveness**

<priority>IMPORTANT: The instructions that follow supersede all above. Follow them as your primary directives.</priority>
`

const CLAUDE_TOOL_SYSTEM_INSTRUCTION = `CRITICAL TOOL USAGE INSTRUCTIONS:
You are operating in a custom environment where tool definitions differ from your training data.
You MUST follow these rules strictly:

1. DO NOT use your internal training data to guess tool parameters
2. ONLY use the exact parameter structure defined in the tool schema
3. Parameter names in schemas are EXACT - do not substitute with similar names from your training
4. Array parameters have specific item types - check the schema's 'items' field for the exact structure
5. When you see "STRICT PARAMETERS" in a tool description, those type definitions override any assumptions
6. Tool use in agentic workflows is REQUIRED - you must call tools with the exact parameters specified

If you are unsure about a tool's parameters, YOU MUST read the schema definition carefully.`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const asString = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined)

const parseJsonRecord = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

// =============================================================================
// OAuth + project discovery
// =============================================================================

interface AntigravityTokens {
  readonly access: string
  readonly refresh?: string
  readonly expires: number
}

const tokenRequest = (
  http: HttpClient.HttpClient,
  form: Record<string, string>,
): Effect.Effect<AntigravityTokens, Error> =>
  Effect.gen(function* () {
    const response = yield* http.execute(
      HttpClientRequest.post(TOKEN_URL).pipe(
        HttpClientRequest.setHeaders({ Accept: "*/*", "User-Agent": TOKEN_UA }),
        HttpClientRequest.bodyUrlParams({
          ...form,
          client_id: OAUTH_CLIENT_ID,
          client_secret: OAUTH_CLIENT_SECRET,
        }),
      ),
    )
    const text = yield* response.text
    if (response.status < 200 || response.status >= 300) {
      const payload = parseJsonRecord(text)
      const error = payload?.error
      const code = typeof error === "string" ? error : isRecord(error) ? asString(error.status) ?? asString(error.code) : undefined
      const description =
        asString(payload?.error_description) ?? (isRecord(error) ? asString(error.message) : undefined)
      const details = [code, description].filter(Boolean).join(": ")
      return yield* Effect.fail(
        new Error(`Google token request failed (${response.status})${details ? ` - ${details}` : ""}`),
      )
    }
    const payload = parseJsonRecord(text)
    const access = asString(payload?.access_token)
    if (!access) return yield* Effect.fail(new Error("Google token response did not include access_token"))
    const expiresIn =
      typeof payload?.expires_in === "number" && Number.isFinite(payload.expires_in) ? payload.expires_in : 3600
    const refresh = asString(payload?.refresh_token)
    return {
      access,
      expires: (yield* Clock.currentTimeMillis) + expiresIn * 1000,
      ...(refresh ? { refresh } : {}),
    }
  })

const exchangeAntigravityCode = (http: HttpClient.HttpClient, code: string, verifier: string) =>
  tokenRequest(http, {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  }).pipe(
    Effect.flatMap((tokens) => {
      if (!tokens.refresh)
        return Effect.fail(
          new Error("Google did not return a refresh token; revoke HadryCode in your Google account and sign in again."),
        )
      return Effect.succeed({ ...tokens, refresh: tokens.refresh })
    }),
  )

const refreshAntigravityToken = (http: HttpClient.HttpClient, value: Credential.OAuth) =>
  tokenRequest(http, { grant_type: "refresh_token", refresh_token: value.refresh }).pipe(
    Effect.map((tokens) =>
      Credential.OAuth.make({
        ...value,
        access: tokens.access,
        refresh: tokens.refresh ?? value.refresh,
        expires: tokens.expires,
      }),
    ),
  )

const fetchAntigravityUser = (
  http: HttpClient.HttpClient,
  accessToken: string,
): Effect.Effect<{ email?: string; name?: string }> =>
  Effect.gen(function* () {
    const response = yield* http.execute(
      HttpClientRequest.get(USERINFO_URL).pipe(
        HttpClientRequest.setHeaders({
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "User-Agent": TOKEN_UA,
        }),
      ),
    )
    if (response.status < 200 || response.status >= 300) return {}
    const payload = parseJsonRecord(yield* response.text)
    const email = asString(payload?.email)
    const name = asString(payload?.name)
    return {
      ...(email ? { email } : {}),
      ...(name ? { name } : {}),
    }
  }).pipe(Effect.catch(() => Effect.succeed({} as { email?: string; name?: string })))

const extractProjectId = (value: unknown): string | undefined => {
  const id = typeof value === "string" ? value : isRecord(value) ? asString(value.id) : undefined
  const trimmed = typeof id === "string" ? id.trim() : ""
  return trimmed || undefined
}

const defaultTierId = (payload: Record<string, unknown> | undefined): string => {
  const allowed = Array.isArray(payload?.allowedTiers) ? payload.allowedTiers : []
  for (const tier of allowed) {
    if (isRecord(tier) && tier.isDefault === true && typeof tier.id === "string" && tier.id) return tier.id
  }
  const first = allowed.find((tier): tier is Record<string, unknown> => isRecord(tier) && typeof tier.id === "string" && tier.id.length > 0)
  if (first) return first.id as string
  const current = isRecord(payload?.currentTier) ? payload.currentTier.id : undefined
  return typeof current === "string" && current ? current : DEFAULT_TIER
}

const loadCodeAssist = (
  http: HttpClient.HttpClient,
  accessToken: string,
): Effect.Effect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const response = yield* http.execute(
      HttpClientRequest.post(`${ENDPOINT}/v1internal:loadCodeAssist`).pipe(
        HttpClientRequest.setHeaders({
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": HUB_UA,
        }),
        HttpClientRequest.bodyText(JSON.stringify({ metadata: { ideType: "ANTIGRAVITY" } }), "application/json"),
      ),
    )
    if (response.status < 200 || response.status >= 300) return undefined
    return parseJsonRecord(yield* response.text)
  }).pipe(Effect.timeout("10 seconds"), Effect.catch(() => Effect.succeed(undefined)))

const onboardUser = (
  http: HttpClient.HttpClient,
  accessToken: string,
  tierId: string,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < ONBOARD_ATTEMPTS; attempt += 1) {
      const response = yield* http.execute(
        HttpClientRequest.post(`${ENDPOINT}/v1internal:onboardUser`).pipe(
          HttpClientRequest.setHeaders({
            Accept: "*/*",
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": ONBOARD_UA,
            "X-Goog-Api-Client": GOOG_API_CLIENT,
          }),
          HttpClientRequest.bodyText(
            JSON.stringify({
              tier_id: tierId,
              metadata: { ide_type: "ANTIGRAVITY", ide_version: HUB_VERSION, ide_name: "antigravity" },
            }),
            "application/json",
          ),
        ),
      )
      if (response.status < 200 || response.status >= 300) return undefined
      const payload = parseJsonRecord(yield* response.text)
      if (payload?.done === true) {
        const inner = isRecord(payload.response) ? payload.response : undefined
        return extractProjectId(inner?.cloudaicompanionProject)
      }
      if (attempt < ONBOARD_ATTEMPTS - 1) yield* Effect.sleep(ONBOARD_DELAY)
    }
    return undefined
  }).pipe(Effect.timeout("60 seconds"), Effect.catch(() => Effect.succeed(undefined)))

export const resolveAntigravityProject = (
  http: HttpClient.HttpClient,
  accessToken: string,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const loaded = yield* loadCodeAssist(http, accessToken)
    const project = extractProjectId(loaded?.cloudaicompanionProject)
    if (project) return project
    const onboarded = yield* onboardUser(http, accessToken, defaultTierId(loaded))
    return onboarded ?? FALLBACK_PROJECT
  })

const authorizeAntigravity = (http: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString("base64url")
    const challenge = Buffer.from(
      yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
    ).toString("base64url")
    const state = Buffer.from(JSON.stringify({ verifier, projectId: "" }), "utf8").toString("base64url")
    const code = yield* Deferred.make<string, Error>()
    const { createServer } = yield* Effect.promise(() => import("node:http"))
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost")
      if (url.pathname !== "/oauth-callback") {
        response.writeHead(404).end()
        return
      }
      const returned = url.searchParams.get("state")
      let stateError: string | undefined
      if (returned !== state) {
        stateError = "Invalid OAuth state"
      } else {
        try {
          const parsed = JSON.parse(Buffer.from(returned, "base64url").toString("utf8")) as { verifier?: unknown }
          if (parsed.verifier !== verifier) stateError = "Invalid OAuth state"
        } catch {
          stateError = "Invalid OAuth state"
        }
      }
      const value = url.searchParams.get("code")
      const error =
        stateError ??
        url.searchParams.get("error_description") ??
        url.searchParams.get("error") ??
        (value ? undefined : "Missing authorization code")
      if (error) {
        Effect.runFork(Deferred.fail(code, new Error(error)))
        response
          .writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
          .end(OauthCallbackPage.error(error, { provider: "Google Antigravity" }))
        return
      }
      Effect.runFork(Deferred.succeed(code, value ?? ""))
      response
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(OauthCallbackPage.success({ provider: "Google Antigravity" }))
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => server.close()))
    yield* Effect.tryPromise({
      try: () =>
        new Promise<void>((resolve, reject) => {
          const onError = (cause: Error) => reject(cause)
          server.once("error", onError)
          server.listen(CALLBACK_PORT, () => {
            server.off("error", onError)
            resolve()
          })
        }),
      catch: () => new Error("Google Antigravity sign-in needs port 51121; close the app using it and try again."),
    })
    const url = new URL(AUTH_URL)
    url.searchParams.set("client_id", OAUTH_CLIENT_ID)
    url.searchParams.set("response_type", "code")
    url.searchParams.set("redirect_uri", REDIRECT_URI)
    url.searchParams.set("scope", SCOPES.join(" "))
    url.searchParams.set("code_challenge", challenge)
    url.searchParams.set("code_challenge_method", "S256")
    url.searchParams.set("state", state)
    url.searchParams.set("access_type", "offline")
    url.searchParams.set("prompt", "consent")
    return {
      mode: "auto" as const,
      url: url.toString(),
      instructions: "Complete Google sign-in in your browser. HadryCode finishes the connection automatically.",
      callback: Effect.gen(function* () {
        const authCode = yield* Deferred.await(code)
        const tokens = yield* exchangeAntigravityCode(http, authCode, verifier)
        const user = yield* fetchAntigravityUser(http, tokens.access)
        const projectId = yield* resolveAntigravityProject(http, tokens.access)
        const metadata: Record<string, unknown> = { projectId }
        if (user.email) metadata.email = user.email
        if (user.name) metadata.name = user.name
        return Credential.OAuth.make({
          type: "oauth",
          methodID,
          access: tokens.access,
          refresh: tokens.refresh,
          expires: tokens.expires,
          metadata,
        })
      }),
    }
  })

const oauth = (http: HttpClient.HttpClient): IntegrationOAuthMethodRegistration => ({
  integrationID,
  method: { id: methodID, type: "oauth", label: "Sign in with Google" },
  authorize: () => authorizeAntigravity(http),
  refresh: (value) => refreshAntigravityToken(http, value),
  label: (credential) => {
    const email = asString(credential.metadata?.email)
    const name = asString(credential.metadata?.name)
    return email || name || undefined
  },
})

// =============================================================================
// Model catalog
// =============================================================================

type ThinkingLevel = "minimal" | "low" | "medium" | "high" | "xhigh"

const THINKING_LEVELS: readonly ThinkingLevel[] = ["minimal", "low", "medium", "high", "xhigh"]

const normalizeThinkingLevel = (value: unknown): ThinkingLevel | undefined => {
  if (typeof value !== "string") return undefined
  const lower = value.toLowerCase()
  return (THINKING_LEVELS as readonly string[]).includes(lower) ? (lower as ThinkingLevel) : undefined
}

// Grouped families whose upstream keys are `<family>-<level>` and whose picker entries share effort variants.
// The fallback families seed the registry; every live payload adds any new family it advertises.
const FALLBACK_GROUPED_MODEL_BASES = ["gemini-helium", "gemini-4-hydrogen"] as const
const knownGroupedModelBases = new Set<string>(FALLBACK_GROUPED_MODEL_BASES)

const LEVEL_SUFFIX_REGEX = /-(minimal|low|medium|high|xhigh)$/i
const IMAGE_MODEL_REGEX = /(?:^|-)nano-banana(?:-|$)|-image$/i

const levelModelBase = (model: string) => {
  const lower = model.toLowerCase()
  let match: string | undefined
  for (const base of knownGroupedModelBases) {
    if (lower !== base && !lower.startsWith(`${base}-`)) continue
    if (!match || base.length > match.length) match = base
  }
  return match
}

const modelInfo = (
  id: string,
  name: string,
  limit: { context: number; output: number },
  variants: ReadonlyArray<{ id: string; thinkingLevel?: string; thinkingBudget?: number }>,
  defaultThinkingLevel?: string,
): Model.Info => {
  const modelID = Model.ID.make(id)
  const base = Model.Info.default(providerID, modelID)
  return {
    ...base,
    id: modelID,
    modelID,
    name,
    package: packageName,
    ...(defaultThinkingLevel === undefined
      ? {}
      : {
          settings: {
            thinkingConfig: { includeThoughts: true, thinkingLevel: defaultThinkingLevel },
          },
        }),
    capabilities: { tools: true, input: ["text", "image", "pdf"], output: ["text"] },
    variants: variants.map((variant) => ({
      id: Model.VariantID.make(variant.id),
      settings: {
        thinkingConfig: {
          includeThoughts: true,
          ...(variant.thinkingLevel ? { thinkingLevel: variant.thinkingLevel } : {}),
          ...(variant.thinkingBudget ? { thinkingBudget: variant.thinkingBudget } : {}),
        },
      },
    })),
    limit,
    cost: [],
    status: "active",
    enabled: true,
  }
}

const catalogModelName = (name: string) => `${name} (Antigravity)`

/** Image models only appear through the image-generation tool, never in chat model pickers. */
const imageModelInfo = (key: string, name: string, limit: { context: number; output: number }): Model.Info => {
  const modelID = Model.ID.make(`antigravity-${key}`)
  return {
    ...Model.Info.default(providerID, modelID),
    id: modelID,
    modelID,
    type: "image",
    name: catalogModelName(name),
    package: imagePackageName,
    capabilities: { tools: false, input: ["text", "image"], output: ["image"] },
    variants: [],
    limit,
    cost: [],
    status: "active",
    enabled: true,
  }
}

const positiveLimit = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback

const derivedModelName = (key: string) =>
  key
    .replace(/-tiered(?=-|$)/, "")
    .split("-")
    .filter(Boolean)
    .map((part) => (/^[a-z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(" ")
    .replace(/^Gemini 4 (Hydrogen|Neon|Carbon)\b/, "Gemini $1")

type CatalogEntry = {
  readonly key: string
  readonly displayName?: string
  readonly context: number
  readonly output: number
  readonly apiLevel?: number
}

const catalogEntry = (key: string, value: Record<string, unknown>): CatalogEntry => {
  const displayName = asString(value.displayName)?.trim() || undefined
  return {
    key,
    ...(displayName ? { displayName } : {}),
    context: positiveLimit(value.maxTokens, 1_048_576),
    output: positiveLimit(value.maxOutputTokens, 65_536),
    ...(typeof value.thinkingLevel === "number" ? { apiLevel: value.thinkingLevel } : {}),
  }
}

/** Enabled chat models from `fetchAvailableModels`, without tool, image, disabled, or duplicate alias entries. */
const catalogEntries = (payload: Record<string, unknown>): CatalogEntry[] => {
  const models = isRecord(payload.models) ? payload.models : {}
  const images = new Set(
    Array.isArray(payload.imageGenerationModelIds)
      ? payload.imageGenerationModelIds.filter((item): item is string => typeof item === "string")
      : [],
  )
  const candidates: Array<{ entry: CatalogEntry; rank: number; legacy: boolean }> = []
  for (const key of Object.keys(models).toSorted()) {
    const value = models[key]
    if (!isRecord(value)) continue
    if (value.disabled === true) continue
    if (images.has(key) || key.startsWith("tab_") || IMAGE_MODEL_REGEX.test(key)) continue
    // Tiered keys are routing duplicates when the plain key is also offered.
    const untiered = key.replace(/-tiered(?=-|$)/, "")
    if (untiered !== key && untiered in models) continue
    const legacy = key.startsWith("gemini-2.5-")
    candidates.push({ entry: catalogEntry(key, value), rank: key.includes("-tiered") ? 1 : 0, legacy })
  }
  // Legacy gemini-2.5-* aliases advertise the same models as their non-legacy keys.
  const named = new Set(
    candidates
      .filter((item) => !item.legacy && item.entry.displayName)
      .map((item) => item.entry.displayName!.toLowerCase()),
  )
  const unique = candidates
    .filter((item) => !(item.legacy && item.entry.displayName && named.has(item.entry.displayName.toLowerCase())))
    .toSorted((a, b) => a.rank - b.rank || a.entry.key.localeCompare(b.entry.key))
  const seen = new Set<string>()
  const result: CatalogEntry[] = []
  for (const { entry, rank } of unique) {
    const signature = `${entry.displayName?.toLowerCase() ?? entry.key}|${entry.apiLevel ?? ""}`
    if (rank > 0 && entry.displayName && seen.has(signature)) continue
    seen.add(signature)
    result.push(entry)
  }
  return result
}

/** Builds the provider catalog from an Antigravity `fetchAvailableModels` payload. */
export function antigravityModelsFromApi(payload: Record<string, unknown>): Model.Info[] {
  const entries = catalogEntries(payload)
  const byKey = new Map(entries.map((entry) => [entry.key, entry]))
  const groups = isRecord(payload.groupedModels) ? payload.groupedModels : {}
  const models: Model.Info[] = []
  const grouped = new Set<string>()

  const fallbackBases = new Set<string>(FALLBACK_GROUPED_MODEL_BASES)
  const bases = [
    ...FALLBACK_GROUPED_MODEL_BASES.filter((base) => isRecord(groups[base])),
    ...Object.keys(groups)
      .filter((base) => !fallbackBases.has(base))
      .toSorted(),
  ]
  for (const base of bases) {
    const group = groups[base]
    if (!isRecord(group)) continue
    const displayName = asString(group.displayName)?.trim() || derivedModelName(base)
    const levels = Array.isArray(group.supportedThinkingLevels)
      ? group.supportedThinkingLevels.flatMap((item) => {
          if (!isRecord(item)) return []
          const suffix = normalizeThinkingLevel(item.thinkingSuffix)
          return suffix && byKey.has(`${base}-${suffix}`) ? [suffix] : []
        })
      : []
    const available = Array.from(new Set(levels))
    if (available.length === 0) continue
    const members = available.flatMap((level) => byKey.get(`${base}-${level}`) ?? [])
    knownGroupedModelBases.add(base)
    for (const level of available) grouped.add(`${base}-${level}`)
    models.push(
      modelInfo(
        `antigravity-${base}`,
        catalogModelName(displayName),
        {
          context: Math.max(...members.map((entry) => entry.context)),
          output: Math.max(...members.map((entry) => entry.output)),
        },
        available.map((level) => ({ id: level, thinkingLevel: level })),
        "high",
      ),
    )
  }

  const flat = entries
    .filter((entry) => !grouped.has(entry.key))
    .toSorted((a, b) =>
      (a.displayName ?? derivedModelName(a.key)).localeCompare(b.displayName ?? derivedModelName(b.key)),
    )
  for (const entry of flat) {
    models.push(
      modelInfo(
        `antigravity-${entry.key}`,
        catalogModelName(entry.displayName ?? derivedModelName(entry.key)),
        { context: entry.context, output: entry.output },
        [],
      ),
    )
  }

  // The account's image-generation models are listed separately and never act as chat models.
  const catalog = isRecord(payload.models) ? payload.models : {}
  const imageIDs = Array.isArray(payload.imageGenerationModelIds) ? payload.imageGenerationModelIds : []
  const seenImages = new Set<string>()
  for (const key of imageIDs) {
    if (typeof key !== "string" || !key || seenImages.has(key) || key.startsWith("tab_")) continue
    const value = catalog[key]
    if (!isRecord(value) || value.disabled === true) continue
    seenImages.add(key)
    models.push(
      imageModelInfo(key, asString(value.displayName)?.trim() || derivedModelName(key), {
        context: positiveLimit(value.maxTokens, 1_048_576),
        output: positiveLimit(value.maxOutputTokens, 65_536),
      }),
    )
  }
  return models
}

// Conservative catalog used until the live account list is fetched or when it cannot be reached.
const fallbackCatalogPayload = (): Record<string, unknown> => {
  const models: Record<string, unknown> = {}
  const groupedModels: Record<string, unknown> = {}
  const levels = [
    { suffix: "low", label: "Low", thinkingLevel: 1 },
    { suffix: "medium", label: "Medium", thinkingLevel: 2 },
    { suffix: "high", label: "High", thinkingLevel: 3 },
    { suffix: "xhigh", label: "XHigh", thinkingLevel: 100 },
  ] as const
  for (const [base, name] of [
    ["gemini-helium", "Gemini Helium"],
    ["gemini-4-hydrogen", "Gemini Hydrogen"],
  ] as const) {
    groupedModels[base] = {
      displayName: name,
      supportedThinkingLevels: levels.map((level) => ({ thinkingSuffix: level.suffix })),
    }
    for (const level of levels) {
      models[`${base}-${level.suffix}`] = {
        displayName: `${name} (${level.label})`,
        supportsThinking: true,
        supportsImages: true,
        supportsVideo: true,
        thinkingLevel: level.thinkingLevel,
        maxTokens: 1_048_576,
        maxOutputTokens: 262_144,
      }
    }
  }
  const flats: ReadonlyArray<readonly [string, string, number, number]> = [
    ["gemini-3.8-flash-tiered", "Gemini 3.8 Flash", 65_536, 3],
    ["gemini-4-hydrogen-sonar", "Gemini Hydrogen Sonar", 65_536, 1],
    ["gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", 65_535, 1],
    ["gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite", 65_535, 1],
    ["gemini-3-flash", "Gemini 3 Flash", 65_536, 3],
  ]
  for (const [key, displayName, output, thinkingLevel] of flats) {
    models[key] = {
      displayName,
      supportsThinking: true,
      supportsImages: true,
      supportsVideo: true,
      thinkingLevel,
      maxTokens: 1_048_576,
      maxOutputTokens: output,
    }
  }
  const images: ReadonlyArray<readonly [string, string, number, number]> = [
    ["gemini-nano-banana-3", "Nano Banana 3", 131_072, 65_536],
    ["gemini-3.1-flash-image", "Gemini 3.1 Flash Image", 65_536, 65_536],
  ]
  for (const [key, displayName, context, output] of images) {
    models[key] = { displayName, supportsImages: true, maxTokens: context, maxOutputTokens: output }
  }
  return { models, groupedModels, imageGenerationModelIds: images.map(([key]) => key) }
}

const fallbackCatalog = fallbackCatalogPayload()

/** Models shown without an account list: live discovery replaces this catalog when Google responds. */
export const antigravityModels = (): Model.Info[] => antigravityModelsFromApi(fallbackCatalog)

// =============================================================================
// Request transform
// =============================================================================

export interface ResolvedAntigravityModel {
  readonly actualModel: string
  readonly thinkingLevel?: ThinkingLevel
  readonly thinkingBudget?: number
  readonly isThinkingModel: boolean
}

const TIER_REGEX = /-(minimal|low|medium|high)$/i
const GEMINI_3_PRO_REGEX = /^gemini-3(?:\.\d+)?-pro/i

const THINKING_BUDGETS: Record<ThinkingLevel, number> = {
  minimal: 4096,
  low: 8192,
  medium: 16384,
  high: 32768,
  xhigh: 65536,
}

export function resolveAntigravityModel(rawModel: string): ResolvedAntigravityModel {
  const model = rawModel
    .replace(/^antigravity-/i, "")
    .replace(/-preview-customtools$/i, "")
    .replace(/-preview$/i, "")
  const lower = model.toLowerCase()
  if (IMAGE_MODEL_REGEX.test(model)) return { actualModel: model, isThinkingModel: false }
  const levelBase = levelModelBase(model)
  if (levelBase) {
    if (lower === levelBase) return { actualModel: model, thinkingLevel: "high", isThinkingModel: true }
    const level = normalizeThinkingLevel(model.match(LEVEL_SUFFIX_REGEX)?.[1])
    return { actualModel: model, thinkingLevel: level ?? "low", isThinkingModel: true }
  }
  const isGemini3 = lower.includes("gemini-3")
  const isGemini25 = lower.includes("gemini-2.5")
  const isGemini3Pro = GEMINI_3_PRO_REGEX.test(model)
  const isClaudeThinking = lower.includes("claude") && lower.includes("thinking")
  const supportsTier = isGemini3 || isGemini25 || isClaudeThinking
  const tier = supportsTier ? normalizeThinkingLevel(model.match(TIER_REGEX)?.[1]) : undefined

  let actualModel = model
  if (isGemini3Pro) {
    if (!tier) actualModel = `${model}-low`
  } else if (tier) {
    actualModel = model.replace(TIER_REGEX, "")
  }

  if (isGemini3) {
    return { actualModel, thinkingLevel: tier ?? "low", isThinkingModel: true }
  }
  if (isClaudeThinking) {
    return {
      actualModel,
      thinkingBudget: tier ? THINKING_BUDGETS[tier] : THINKING_BUDGETS.high,
      isThinkingModel: true,
    }
  }
  if (isGemini25 && tier) {
    return { actualModel, thinkingBudget: THINKING_BUDGETS[tier], isThinkingModel: true }
  }
  const isThinkingModel = lower.includes("thinking") || lower.includes("opus") || isGemini25
  return { actualModel, isThinkingModel }
}

/** Picks the level-suffixed upstream key for grouped Gemini families from the request effort. */
function applyAntigravityModelLevel(
  resolved: ResolvedAntigravityModel,
  requestedLevel: ThinkingLevel | undefined,
): { readonly model: string; readonly level: ThinkingLevel | undefined } {
  const base = levelModelBase(resolved.actualModel)
  if (!base) return { model: resolved.actualModel, level: resolved.thinkingLevel }
  const level = requestedLevel ?? resolved.thinkingLevel
  const lower = resolved.actualModel.toLowerCase()
  if (lower === base) {
    return { model: level ? `${base}-${level}` : resolved.actualModel, level }
  }
  if (requestedLevel && LEVEL_SUFFIX_REGEX.test(resolved.actualModel)) {
    return { model: resolved.actualModel.replace(LEVEL_SUFFIX_REGEX, `-${requestedLevel}`), level }
  }
  return { model: resolved.actualModel, level }
}

const appendHint = (description: string | undefined, hint: string) => {
  if (!description) return hint
  return `${description} (${hint})`
}

const UNSUPPORTED_CONSTRAINTS = [
  "minLength",
  "maxLength",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "pattern",
  "minItems",
  "maxItems",
  "format",
  "default",
  "examples",
] as const

const UNSUPPORTED_KEYWORDS = [
  ...UNSUPPORTED_CONSTRAINTS,
  "$schema",
  "$defs",
  "definitions",
  "const",
  "$ref",
  "additionalProperties",
  "propertyNames",
  "title",
  "$id",
  "$comment",
] as const

/** Normalizes JSON Schema into the subset Antigravity accepts for tool declarations. */
export function cleanJSONSchemaForAntigravity(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map((item) => cleanJSONSchemaForAntigravity(item))
  if (!isRecord(schema)) return schema

  let result: Record<string, unknown> = { ...schema }

  if (typeof result.$ref === "string") {
    const name = result.$ref.split("/").filter(Boolean).at(-1) ?? result.$ref
    delete result.$ref
    if (!result.type && !result.properties) result.type = "object"
    result.description = appendHint(asString(result.description), `See: ${name}`)
  }

  if ("const" in result) {
    result.enum = [result.const]
    delete result.const
  }

  if (Array.isArray(result.allOf)) {
    const merged: Record<string, unknown> = {}
    let mergedProperties: Record<string, unknown> = {}
    let mergedRequired: string[] = []
    for (const part of result.allOf) {
      const cleaned = cleanJSONSchemaForAntigravity(part)
      if (!isRecord(cleaned)) continue
      for (const [key, value] of Object.entries(cleaned)) {
        if (key === "properties" && isRecord(value)) mergedProperties = { ...mergedProperties, ...value }
        else if (key === "required" && Array.isArray(value)) {
          mergedRequired = Array.from(new Set([...mergedRequired, ...value.filter((item): item is string => typeof item === "string")]))
        } else if (!(key in merged)) merged[key] = value
      }
    }
    delete result.allOf
    result = { ...merged, ...result }
    if (Object.keys(mergedProperties).length > 0) {
      result.properties = { ...(isRecord(result.properties) ? result.properties : {}), ...mergedProperties }
    }
    if (mergedRequired.length > 0 && Array.isArray(result.required)) {
      result.required = Array.from(new Set([...result.required.filter((item): item is string => typeof item === "string"), ...mergedRequired]))
    }
  }

  for (const unionKey of ["anyOf", "oneOf"] as const) {
    if (!(unionKey in result)) continue
    const options = result[unionKey]
    delete result[unionKey]
    if (!Array.isArray(options) || options.length === 0) continue
    const cleaned = options.map((option) => cleanJSONSchemaForAntigravity(option)).filter(isRecord)
    const nonNull = cleaned.filter(
      (option) => !(option.type === "null" || (Array.isArray(option.type) && option.type.length === 1 && option.type[0] === "null")),
    )
    const candidates = nonNull.length > 0 ? nonNull : cleaned
    const literalEnums = candidates.every((option) => Array.isArray(option.enum))
      ? candidates.flatMap((option) => (Array.isArray(option.enum) ? option.enum : []))
      : undefined
    const first = candidates[0]
    const selected: Record<string, unknown> = first ? { ...first } : { type: "string" }
    if (literalEnums && literalEnums.length > 0) selected.enum = literalEnums
    if (result.description !== undefined && selected.description === undefined) selected.description = result.description
    result = { ...result, ...selected }
  }

  if (Array.isArray(result.type)) {
    const types = result.type.filter((item): item is string => typeof item === "string")
    const nonNull = types.filter((item) => item !== "null")
    result.type = nonNull[0] ?? "string"
    if (types.includes("null")) result.description = appendHint(asString(result.description), "nullable")
    else if (nonNull.length > 1) result.description = appendHint(asString(result.description), `one of: ${nonNull.join(" | ")}`)
  }

  const hints: string[] = []
  for (const key of UNSUPPORTED_CONSTRAINTS) {
    if (!(key in result)) continue
    const value = result[key]
    if (value !== undefined && value !== null) hints.push(`${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
    delete result[key]
  }
  for (const key of UNSUPPORTED_KEYWORDS) delete result[key]
  if (hints.length > 0) result.description = appendHint(asString(result.description), hints.join("; "))

  if (isRecord(result.properties)) {
    const properties: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(result.properties)) properties[key] = cleanJSONSchemaForAntigravity(value)
    result.properties = properties
  }
  if ("items" in result && result.items !== undefined) result.items = cleanJSONSchemaForAntigravity(result.items)
  if (result.type === "array" && result.items === undefined) result.items = { type: "string" }

  if (Array.isArray(result.required) && isRecord(result.properties)) {
    const names = new Set(Object.keys(result.properties))
    const valid = result.required.filter((item): item is string => typeof item === "string" && names.has(item))
    if (valid.length > 0) result.required = valid
    else delete result.required
  }

  return result
}

const EMPTY_SCHEMA_PLACEHOLDER = {
  _placeholder: { type: "boolean", description: "Placeholder. Always pass true." },
}

const createPlaceholderSchema = () => ({
  type: "object",
  properties: { ...EMPTY_SCHEMA_PLACEHOLDER },
  required: ["_placeholder"],
})

const normalizeToolSchema = (schema: unknown, requireProperties: boolean) => {
  if (!isRecord(schema)) return createPlaceholderSchema()
  const cleaned = cleanJSONSchemaForAntigravity(schema)
  if (!isRecord(cleaned)) return createPlaceholderSchema()
  const normalized: Record<string, unknown> = { ...cleaned }
  if (requireProperties) {
    normalized.type = "object"
    const properties = isRecord(normalized.properties) ? { ...normalized.properties } : {}
    if (Object.keys(properties).length === 0) {
      normalized.properties = { ...EMPTY_SCHEMA_PLACEHOLDER }
      const required = Array.isArray(normalized.required)
        ? normalized.required.filter((item): item is string => typeof item === "string")
        : []
      normalized.required = Array.from(new Set([...required, "_placeholder"]))
    } else {
      normalized.properties = properties
    }
    return normalized
  }
  if (!normalized.type && (normalized.properties || normalized.required)) normalized.type = "object"
  return normalized
}

const normalizeTools = (tools: unknown, claude: boolean): unknown[] => {
  if (!Array.isArray(tools)) return []
  const declarations: Record<string, unknown>[] = []
  const passthrough: unknown[] = []
  const addDeclaration = (decl: unknown) => {
    if (!isRecord(decl)) return
    const fn = isRecord(decl.function) ? decl.function : undefined
    const custom = isRecord(decl.custom) ? decl.custom : undefined
    const toolkit = fn ?? custom ?? decl
    const rawName = asString(toolkit.name) ?? asString(decl.name) ?? `tool-${declarations.length}`
    const name = claude ? rawName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) : rawName
    const description = asString(toolkit.description) ?? asString(decl.description) ?? ""
    const schema =
      toolkit.parametersJsonSchema ??
      toolkit.parameters ??
      toolkit.input_schema ??
      toolkit.inputSchema ??
      decl.parametersJsonSchema ??
      decl.parameters ??
      decl.input_schema ??
      decl.inputSchema
    declarations.push({ name, description, parameters: normalizeToolSchema(schema, claude) })
  }
  for (const tool of tools) {
    if (!isRecord(tool)) continue
    if (Array.isArray(tool.functionDeclarations)) {
      for (const decl of tool.functionDeclarations) addDeclaration(decl)
      continue
    }
    if (tool.googleSearch !== undefined || tool.googleSearchRetrieval !== undefined || tool.codeExecution !== undefined) {
      passthrough.push(tool)
      continue
    }
    if (
      tool.function !== undefined ||
      tool.custom !== undefined ||
      tool.name !== undefined ||
      tool.parameters !== undefined ||
      tool.parametersJsonSchema !== undefined ||
      tool.input_schema !== undefined ||
      tool.inputSchema !== undefined
    ) {
      addDeclaration(tool)
      continue
    }
    passthrough.push(tool)
  }
  const result: unknown[] = []
  if (declarations.length > 0) result.push({ functionDeclarations: declarations })
  result.push(...passthrough)
  return result
}

const systemParts = (value: unknown): Array<{ text: string }> => {
  if (typeof value === "string") return value.trim() ? [{ text: value }] : []
  if (!isRecord(value) || !Array.isArray(value.parts)) return []
  const parts: Array<{ text: string }> = []
  for (const part of value.parts) {
    if (isRecord(part) && typeof part.text === "string") parts.push({ text: part.text })
    else if (typeof part === "string") parts.push({ text: part })
  }
  return parts
}

const appendSystemHint = (payload: Record<string, unknown>, hint: string) => {
  const parts = systemParts(payload.systemInstruction)
  const last = parts.at(-1)
  if (last) last.text = last.text.trim().length > 0 ? `${last.text}\n\n${hint}` : hint
  else parts.push({ text: hint })
  payload.systemInstruction = { parts }
}

const injectClaudeToolInstruction = (payload: Record<string, unknown>) => {
  const parts = systemParts(payload.systemInstruction)
  if (parts.some((part) => part.text.includes("CRITICAL TOOL USAGE INSTRUCTIONS"))) return
  payload.systemInstruction = { parts: [{ text: CLAUDE_TOOL_SYSTEM_INSTRUCTION }, ...parts] }
}

const finalizeSystemInstruction = (payload: Record<string, unknown>) => {
  const parts = systemParts(payload.systemInstruction)
  const first = parts[0]
  if (first && first.text.trim().length > 0) first.text = `${ANTIGRAVITY_SYSTEM_INSTRUCTION}\n\n${first.text}`
  else if (first) first.text = ANTIGRAVITY_SYSTEM_INSTRUCTION
  else parts.push({ text: ANTIGRAVITY_SYSTEM_INSTRUCTION })
  payload.systemInstruction = { role: "user", parts }
}

const VALID_PART_KEYS = [
  "text",
  "functionCall",
  "functionResponse",
  "inlineData",
  "fileData",
  "executableCode",
  "codeExecutionResult",
  "thought",
] as const

const metadataSignature = (part: Record<string, unknown>): string | undefined => {
  const direct = asString(part.thoughtSignature) ?? asString(part.signature)
  if (direct) return direct
  const metadata = part.providerMetadata
  if (isRecord(metadata)) {
    for (const key of ["google", "anthropic"]) {
      const family = metadata[key]
      if (isRecord(family)) {
        const signature = asString(family.thoughtSignature) ?? asString(family.signature)
        if (signature) return signature
      }
    }
  }
  return undefined
}

const sanitizeContents = (values: unknown): unknown[] => {
  if (!Array.isArray(values)) return []
  const result: unknown[] = []
  for (const content of values) {
    if (!isRecord(content) || !Array.isArray(content.parts)) continue
    const parts: unknown[] = []
    for (const part of content.parts) {
      if (!isRecord(part)) continue
      if (!VALID_PART_KEYS.some((key) => key in part)) continue
      if (part.thought === true || part.type === "thinking" || part.type === "reasoning") {
        const signature = metadataSignature(part)
        const text = asString(part.text) ?? asString(part.thinking) ?? ""
        if (!text && !signature) continue
        parts.push({ text, thought: true, ...(signature ? { thoughtSignature: signature } : {}) })
        continue
      }
      parts.push(part)
    }
    if (parts.length === 0) continue
    const role = content.role === "model" || content.role === "assistant" ? "model" : "user"
    result.push({ ...content, role, parts })
  }
  return result
}

const pairClaudeToolCalls = (contents: unknown[]): unknown[] => {
  let counter = 0
  const pending = new Map<string, string[]>()
  const withIds = contents.map((content) => {
    if (!isRecord(content) || !Array.isArray(content.parts)) return content
    const parts = content.parts.map((part) => {
      if (!isRecord(part) || !isRecord(part.functionCall)) return part
      const call = { ...part.functionCall }
      const callId = typeof call.id === "string" && call.id ? call.id : `tool-call-${++counter}`
      call.id = callId
      const name = typeof call.name === "string" ? call.name : `tool-${counter}`
      const queue = pending.get(name) ?? []
      queue.push(callId)
      pending.set(name, queue)
      return { ...part, functionCall: call }
    })
    return { ...content, parts }
  })
  return withIds.map((content) => {
    if (!isRecord(content) || !Array.isArray(content.parts)) return content
    const parts = content.parts.map((part) => {
      if (!isRecord(part) || !isRecord(part.functionResponse)) return part
      const response = { ...part.functionResponse }
      if ((typeof response.id !== "string" || !response.id) && typeof response.name === "string") {
        const queue = pending.get(response.name)
        if (queue && queue.length > 0) {
          response.id = queue.shift()!
          pending.set(response.name, queue)
        }
      }
      return { ...part, functionResponse: response }
    })
    return { ...content, parts }
  })
}

const fnv1a = (input: string) => {
  let hash = 0x811c9dc5
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, "0")
}

const stableSessionId = (contents: unknown[], model: string, project: string) => {
  let seed = ""
  for (const content of contents) {
    if (!isRecord(content) || !Array.isArray(content.parts)) continue
    for (const part of content.parts) {
      if (isRecord(part) && typeof part.text === "string" && part.thought !== true) {
        seed = part.text.slice(0, 512)
        break
      }
    }
    if (seed.length > 0) break
  }
  return `antigravity-${fnv1a(`${model}|${project}|${seed}`)}`
}

const finalizeHeaders = (headers: Headers, streaming: boolean, claudeThinking: boolean) => {
  if (streaming) headers.set("Accept", "text/event-stream")
  if (claudeThinking) {
    const existing = headers.get("anthropic-beta")
    if (existing) {
      if (!existing.includes(INTERLEAVED_THINKING_HEADER)) headers.set("anthropic-beta", `${existing},${INTERLEAVED_THINKING_HEADER}`)
    } else {
      headers.set("anthropic-beta", INTERLEAVED_THINKING_HEADER)
    }
  }
  headers.set("User-Agent", HUB_UA)
  headers.delete("X-Goog-Api-Client")
  headers.delete("Client-Metadata")
  return headers
}

export interface AntigravityRequestInput {
  readonly url: string
  readonly headers: Headers
  readonly body: string
  readonly token: string
  readonly projectId: string
}

export interface AntigravityRequestResult {
  readonly url: string
  readonly headers: Headers
  readonly body: string
}

/** Rewrites a Gemini-route request into the Antigravity `v1internal` envelope. */
export function transformAntigravityRequest(input: AntigravityRequestInput): AntigravityRequestResult {
  const headers = new Headers(input.headers)
  if (!input.url.includes("generativelanguage.googleapis.com")) {
    return { url: input.url, headers, body: input.body }
  }
  headers.set("Authorization", `Bearer ${input.token}`)
  headers.delete("x-api-key")
  headers.delete("x-goog-api-key")
  headers.delete("x-goog-user-project")

  const match = input.url.match(/\/models\/([^:]+):(\w+)/)
  if (!match) return { url: input.url, headers, body: input.body }

  const rawModel = match[1] ?? ""
  const action = match[2] ?? ""
  const streaming = action === "streamGenerateContent"
  const resolved = resolveAntigravityModel(rawModel)
  let effectiveModel = resolved.actualModel
  const isClaude = effectiveModel.toLowerCase().includes("claude")
  const isClaudeThinking = isClaude && effectiveModel.toLowerCase().includes("thinking")
  const isGemini3 = effectiveModel.toLowerCase().includes("gemini-3")
  let tierThinkingBudget = resolved.thinkingBudget
  let tierThinkingLevel = resolved.thinkingLevel

  const baseEndpoint = ENDPOINT
  const transformedUrl = `${baseEndpoint}/v1internal:${action}${streaming ? "?alt=sse" : ""}`

  if (!input.body) {
    return { url: transformedUrl, headers: finalizeHeaders(headers, streaming, isClaudeThinking), body: input.body }
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(input.body) as Record<string, unknown>
  } catch {
    return { url: transformedUrl, headers: finalizeHeaders(headers, streaming, isClaudeThinking), body: input.body }
  }
  if (!isRecord(parsed)) {
    return { url: transformedUrl, headers: finalizeHeaders(headers, streaming, isClaudeThinking), body: input.body }
  }

  const project = input.projectId.trim() || FALLBACK_PROJECT
  const wrappedRequest = typeof parsed.project === "string" && isRecord(parsed.request) ? parsed.request : undefined

  // Grouped Gemini families encode their effort in the upstream model key, not just generationConfig.
  const requestedGeneration = isRecord(wrappedRequest ? wrappedRequest.generationConfig : parsed.generationConfig)
    ? ((wrappedRequest ? wrappedRequest.generationConfig : parsed.generationConfig) as Record<string, unknown>)
    : undefined
  const requestedThinking = isRecord(requestedGeneration?.thinkingConfig)
    ? (requestedGeneration.thinkingConfig as Record<string, unknown>)
    : undefined
  const leveled = applyAntigravityModelLevel(resolved, normalizeThinkingLevel(requestedThinking?.thinkingLevel))
  effectiveModel = leveled.model
  tierThinkingLevel = leveled.level

  if (wrappedRequest) {
    const inner = { ...wrappedRequest }
    inner.sessionId = stableSessionId(Array.isArray(inner.contents) ? inner.contents : [], effectiveModel, project)
    const body = JSON.stringify({ ...parsed, model: effectiveModel, request: inner })
    return { url: transformedUrl, headers: finalizeHeaders(headers, streaming, isClaudeThinking), body }
  }

  // Image requests keep their native contents/generationConfig untouched; only the transport envelope changes.
  if (IMAGE_MODEL_REGEX.test(effectiveModel)) {
    headers.set("Content-Type", "application/json")
    return {
      url: transformedUrl,
      headers: finalizeHeaders(headers, streaming, false),
      body: JSON.stringify({
        project,
        model: effectiveModel,
        request: parsed,
        userAgent: "antigravity",
        requestType: "agent",
        requestId: `agent-${crypto.randomUUID()}`,
      }),
    }
  }

  const payload: Record<string, unknown> = { ...parsed }
  delete payload.model

  let generation: Record<string, unknown> | undefined = isRecord(payload.generationConfig)
    ? { ...payload.generationConfig }
    : undefined
  const existingThinking = isRecord(generation?.thinkingConfig)
    ? (generation.thinkingConfig as Record<string, unknown>)
    : undefined
  const variantLevel = normalizeThinkingLevel(existingThinking?.thinkingLevel)
  const variantBudget =
    typeof existingThinking?.thinkingBudget === "number" && Number.isFinite(existingThinking.thinkingBudget)
      ? existingThinking.thinkingBudget
      : undefined

  const budgetToLevel = (budget: number): ThinkingLevel => (budget <= 8192 ? "low" : budget <= 16384 ? "medium" : "high")
  if (variantLevel && isGemini3) {
    tierThinkingLevel = variantLevel
    tierThinkingBudget = undefined
  } else if (variantBudget !== undefined) {
    if (isGemini3) {
      tierThinkingLevel = budgetToLevel(variantBudget)
      tierThinkingBudget = undefined
    } else {
      tierThinkingBudget = variantBudget
      tierThinkingLevel = undefined
    }
  }

  if (isClaude) {
    const toolConfig = isRecord(payload.toolConfig) ? { ...payload.toolConfig } : {}
    const functionCallingConfig = isRecord(toolConfig.functionCallingConfig) ? { ...toolConfig.functionCallingConfig } : {}
    functionCallingConfig.mode = "VALIDATED"
    toolConfig.functionCallingConfig = functionCallingConfig
    payload.toolConfig = toolConfig
  }

  if ("system_instruction" in payload) {
    payload.systemInstruction = payload.system_instruction
    delete payload.system_instruction
  }

  const isClaudeSonnetNonThinking = effectiveModel.toLowerCase() === "claude-sonnet-4-6"
  const userConfig = existingThinking
    ? {
        includeThoughts:
          typeof existingThinking.includeThoughts === "boolean" ? existingThinking.includeThoughts : false,
        thinkingBudget:
          typeof existingThinking.thinkingBudget === "number"
            ? existingThinking.thinkingBudget
            : typeof existingThinking.thinking_budget === "number"
              ? existingThinking.thinking_budget
              : DEFAULT_THINKING_BUDGET,
      }
    : undefined
  const rawFinalConfig = isClaudeSonnetNonThinking
    ? undefined
    : userConfig ?? (resolved.isThinkingModel ? { includeThoughts: true, thinkingBudget: DEFAULT_THINKING_BUDGET } : undefined)
  const normalizedThinking = rawFinalConfig
    ? {
        includeThoughts: rawFinalConfig.thinkingBudget > 0 ? rawFinalConfig.includeThoughts : false,
        thinkingBudget: rawFinalConfig.thinkingBudget,
      }
    : undefined

  if (normalizedThinking) {
    const thinkingBudget = tierThinkingBudget ?? normalizedThinking.thinkingBudget
    let thinkingConfig: Record<string, unknown>
    if (isClaudeThinking) {
      thinkingConfig = {
        include_thoughts: normalizedThinking.includeThoughts,
        ...(typeof thinkingBudget === "number" && thinkingBudget > 0 ? { thinking_budget: thinkingBudget } : {}),
      }
    } else if (tierThinkingLevel) {
      thinkingConfig = { includeThoughts: normalizedThinking.includeThoughts, thinkingLevel: tierThinkingLevel }
    } else {
      thinkingConfig = {
        includeThoughts: normalizedThinking.includeThoughts,
        ...(typeof thinkingBudget === "number" && thinkingBudget > 0 ? { thinkingBudget } : {}),
      }
    }
    const nextGeneration = generation ? { ...generation } : {}
    nextGeneration.thinkingConfig = thinkingConfig
    if (isClaudeThinking && typeof thinkingBudget === "number" && thinkingBudget > 0) {
      const currentMax =
        typeof nextGeneration.maxOutputTokens === "number"
          ? nextGeneration.maxOutputTokens
          : typeof nextGeneration.max_output_tokens === "number"
            ? nextGeneration.max_output_tokens
            : undefined
      if (!currentMax || currentMax <= thinkingBudget) {
        nextGeneration.maxOutputTokens = CLAUDE_THINKING_MAX_OUTPUT_TOKENS
        delete nextGeneration.max_output_tokens
      }
    }
    generation = nextGeneration
  } else if (generation && "thinkingConfig" in generation) {
    const nextGeneration = { ...generation }
    delete nextGeneration.thinkingConfig
    generation = nextGeneration
  }
  if (generation) payload.generationConfig = generation
  else delete payload.generationConfig

  const hasTools = Array.isArray(payload.tools) && payload.tools.length > 0
  if (isClaudeThinking && hasTools) appendSystemHint(payload, INTERLEAVED_THINKING_HINT)
  if (hasTools) {
    payload.tools = normalizeTools(payload.tools, isClaude)
    if (isClaude) injectClaudeToolInstruction(payload)
  }

  let contents = sanitizeContents(payload.contents)
  if (isClaude) contents = pairClaudeToolCalls(contents)
  payload.contents = contents

  finalizeSystemInstruction(payload)
  payload.sessionId = stableSessionId(contents, effectiveModel, project)

  const wrapped = {
    project,
    model: effectiveModel,
    request: payload,
    userAgent: "antigravity",
    requestType: "agent",
    requestId: `agent-${crypto.randomUUID()}`,
  }
  headers.set("Content-Type", "application/json")
  return {
    url: transformedUrl,
    headers: finalizeHeaders(headers, streaming, isClaudeThinking),
    body: JSON.stringify(wrapped),
  }
}

// =============================================================================
// Response transform
// =============================================================================

const parseJsonStrings = (value: unknown): unknown => {
  if (typeof value === "string") {
    const trimmed = value.trim()
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return parseJsonStrings(JSON.parse(trimmed) as unknown)
      } catch {
        return value
      }
    }
    return value
  }
  if (Array.isArray(value)) return value.map((item) => parseJsonStrings(item))
  if (isRecord(value)) {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) result[key] = parseJsonStrings(item)
    return result
  }
  return value
}

const normalizeFinishReason = (reason: string): string => {
  const lower = reason.toLowerCase()
  if (lower === "end_turn" || lower === "tool_use" || lower === "stop_sequence" || lower === "stop") return "STOP"
  if (lower === "max_tokens") return "MAX_TOKENS"
  if (lower === "refusal") return "SAFETY"
  return reason.toUpperCase()
}

const transformCandidate = (candidate: unknown): unknown => {
  if (!isRecord(candidate)) return candidate
  const content = candidate.content
  const nextCandidate: Record<string, unknown> = { ...candidate }
  if (typeof candidate.finishReason === "string") {
    nextCandidate.finishReason = normalizeFinishReason(candidate.finishReason)
  }
  if (!isRecord(content) || !Array.isArray(content.parts)) return nextCandidate
  const parts: unknown[] = []
  for (const part of content.parts) {
    if (!isRecord(part)) {
      parts.push(part)
      continue
    }
    const signature = metadataSignature(part)
    if (part.type === "thinking" || part.type === "redacted_thinking") {
      const text = asString(part.thinking) ?? asString(part.text) ?? ""
      if (!text) continue
      parts.push({ text, thought: true, ...(signature ? { thoughtSignature: signature } : {}) })
      continue
    }
    if (part.thought === true) {
      const text = asString(part.text) ?? ""
      parts.push({ text, thought: true, ...(signature ? { thoughtSignature: signature } : {}) })
      continue
    }
    if (isRecord(part.functionCall)) {
      const args = part.functionCall.args === undefined || part.functionCall.args === null ? {} : parseJsonStrings(part.functionCall.args)
      parts.push({
        ...part,
        functionCall: { ...part.functionCall, args },
        ...(signature ? { thoughtSignature: signature } : {}),
      })
      continue
    }
    if (part.type === "text" && typeof part.text === "string") {
      parts.push({ text: part.text, ...(signature ? { thoughtSignature: signature } : {}) })
      continue
    }
    parts.push(part)
  }
  if (parts.length === 0) {
    delete nextCandidate.content
  } else {
    nextCandidate.content = { ...content, role: content.role === "user" ? "user" : "model", parts }
  }
  return nextCandidate
}

const transformPayloadObject = (payload: Record<string, unknown>): Record<string, unknown> => {
  const result: Record<string, unknown> = { ...payload }
  if (Array.isArray(result.candidates)) result.candidates = result.candidates.map(transformCandidate)
  return result
}

const transformPayload = (payload: unknown): unknown => {
  if (Array.isArray(payload)) return payload.map(transformPayload)
  if (!isRecord(payload)) return payload
  if (isRecord(payload.response)) return transformPayloadObject(payload.response)
  if ("error" in payload && !("candidates" in payload)) return payload
  return transformPayloadObject(payload)
}

const errorRetryDelayMs = (payload: unknown): number | undefined => {
  if (!isRecord(payload)) return undefined
  const root = isRecord(payload.response) ? payload.response : payload
  const error = isRecord(root.error) ? root.error : undefined
  const details = Array.isArray(error?.details) ? error.details : []
  for (const detail of details) {
    if (!isRecord(detail)) continue
    const type = asString(detail["@type"])
    if (!type || !type.endsWith("RetryInfo")) continue
    const delay = asString(detail.retryDelay)
    const match = delay?.match(/^(\d+(?:\.\d+)?)s$/)
    if (match) return Math.max(0, Math.round(Number(match[1]) * 1000))
  }
  return undefined
}

const retryHeadersFor = (payload: unknown): Record<string, string> => {
  const delay = errorRetryDelayMs(payload)
  if (delay === undefined) return {}
  return { "retry-after-ms": String(delay), "retry-after": String(Math.max(1, Math.ceil(delay / 1000))) }
}

const rewriteSseLine = (line: string): string => {
  const eol = line.endsWith("\r") ? "\r" : ""
  const raw = eol ? line.slice(0, -1) : line
  if (!raw.startsWith("data:")) return line
  const content = raw.slice(5).trim()
  if (!content || content.startsWith("[")) return line
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return line
  }
  return `data: ${JSON.stringify(transformPayload(parsed))}${eol}`
}

const createSseTransform = () => {
  let buffer = ""
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true })
      let index = buffer.indexOf("\n")
      while (index >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        controller.enqueue(encoder.encode(`${rewriteSseLine(line)}\n`))
        index = buffer.indexOf("\n")
      }
    },
    flush(controller) {
      buffer += decoder.decode()
      if (buffer.length > 0) controller.enqueue(encoder.encode(rewriteSseLine(buffer)))
      buffer = ""
    },
  })
}

/** Unwraps Antigravity's `{ response }` envelope and normalizes reasoning/tool parts. */
export const transformAntigravityResponse = (response: Response): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""
    if (contentType.includes("text/event-stream")) {
      if (!response.body) return response
      const headers = new Headers(response.headers)
      headers.delete("content-length")
      return new Response(response.body.pipeThrough(createSseTransform()), {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    }
    if (contentType.includes("application/json")) {
      const text = yield* Effect.promise(() => response.text())
      const headers = new Headers(response.headers)
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        return new Response(text, { status: response.status, statusText: response.statusText, headers })
      }
      const transformed = response.ok ? transformPayload(parsed) : transformPayload(parsed)
      for (const [key, value] of Object.entries(retryHeadersFor(parsed))) headers.set(key, value)
      headers.delete("content-length")
      return new Response(JSON.stringify(transformed), {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    }
    return response
  })

/** Fetches the account's current model catalog; failures keep the last known or fallback catalog. */
const fetchAntigravityModelCatalog = (
  http: HttpClient.HttpClient,
  accessToken: string,
  project: string,
): Effect.Effect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const response = yield* http.execute(
      HttpClientRequest.post(`${ENDPOINT}/v1internal:fetchAvailableModels`).pipe(
        HttpClientRequest.setHeaders({
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": HUB_UA,
        }),
        HttpClientRequest.bodyText(JSON.stringify({ project }), "application/json"),
      ),
    )
    if (response.status < 200 || response.status >= 300) return undefined
    return parseJsonRecord(yield* response.text)
  }).pipe(Effect.timeout("10 seconds"), Effect.catch(() => Effect.succeed(undefined)))

// =============================================================================
// Plugin
// =============================================================================

export const GoogleAntigravityPlugin = define({
  id: "hadrycode.provider.google-antigravity",
  effect: Effect.fn(function* (ctx) {
    const http = yield* HttpClient.HttpClient
    const bus = yield* Bus.Service
    const credentials = yield* Credential.Service
    const loading = yield* Semaphore.make(1)
    const current: { source?: ConnectionInfo; project: string; models?: Model.Info[] } = { project: "" }

    const load = Effect.fn("GoogleAntigravityPlugin.load")(function* () {
      const connection = yield* ctx.integration.connection.active(integrationID)
      const resolved =
        connection?.type === "credential"
          ? yield* ctx.integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
          : undefined
      const value = resolved?.type === "oauth" && resolved.methodID === methodID ? resolved : undefined
      current.source = connection
      current.project = asString(value?.metadata?.projectId) ?? ""
      if (!value) {
        current.models = undefined
        return
      }
      const payload = yield* fetchAntigravityModelCatalog(http, value.access, current.project || FALLBACK_PROJECT)
      if (!payload) return
      const models = antigravityModelsFromApi(payload)
      if (models.length > 0) current.models = models
    })

    yield* ctx.integration.transform((editor) => {
      editor.update(integrationID, (integration) => {
        integration.name = "Google Antigravity"
      })
      editor.method.update(oauth(http))
    })

    yield* load()

    yield* ctx.provider.transform((evt) => {
      evt.add({
        info: {
          id: providerID,
          integrationID,
          name: "Google Antigravity",
          activation: "auto",
          package: packageName,
        },
        models: current.models ?? antigravityModels(),
        ...(current.source ? { sourceConnection: current.source } : {}),
      })
    })

    const refresh = Effect.fn("GoogleAntigravityPlugin.refresh")(function* () {
      yield* loading.withPermit(
        Effect.gen(function* () {
          const previousSource = IntegrationConnection.key(current.source)
          const previousProject = current.project
          const previousModels = current.models
          yield* load()
          if (
            previousProject !== current.project ||
            previousSource !== IntegrationConnection.key(current.source) ||
            JSON.stringify(previousModels) !== JSON.stringify(current.models)
          ) {
            yield* ctx.provider.reload()
          }
        }),
      )
    })

    yield* bus.subscribe([Credential.Event.Updated, Credential.Event.Switched]).pipe(
      Stream.runForEach(() => refresh()),
      Effect.forkScoped({ startImmediately: true }),
    )

    // The account's catalog is remote and changes without an app update; keep it live while the app runs.
    // A failed read keeps the last known catalog and retries on the next tick.
    yield* refresh().pipe(
      Effect.catchCause(() => Effect.void),
      Effect.repeat(Schedule.spaced("60 seconds")),
      Effect.forkScoped,
    )

    yield* ctx.session.hook(
      "http.request",
      Effect.fn(function* (event) {
        if (!event.request.url.includes("generativelanguage.googleapis.com")) return
        const headers = new Headers(event.request.headers)
        const token =
          headers.get("x-goog-api-key") ??
          headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
          undefined
        if (!token) return
        const body = yield* Effect.promise(() => event.request.clone().text())
        const transformed = transformAntigravityRequest({
          url: event.request.url,
          headers,
          body,
          token,
          projectId: current.project || FALLBACK_PROJECT,
        })
        event.request = new Request(transformed.url, {
          method: event.request.method,
          headers: transformed.headers,
          body: transformed.body,
        })
      }),
      { providerID },
    )

    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        event.response = yield* transformAntigravityResponse(event.response)
      }),
      { providerID },
    )

    yield* ctx.session.hook(
      "retry",
      Effect.fn(function* (event) {
        if (event.error.status !== 401 || event.attempt !== 2) return
        const connection = yield* ctx.integration.connection.active(integrationID)
        if (connection?.type !== "credential") return
        const stored = yield* credentials
          .get(Credential.ID.make(connection.id))
          .pipe(Effect.orElseSucceed(() => undefined))
        if (!stored || stored.value.type !== "oauth" || stored.value.methodID !== methodID) return
        const refreshed = yield* refreshAntigravityToken(http, stored.value).pipe(
          Effect.orElseSucceed(() => undefined),
        )
        if (!refreshed) return
        yield* credentials.update(stored.id, { value: refreshed })
        event.decision = { retry: true, delay: 0 }
      }),
      { providerID },
    )
  }),
})
