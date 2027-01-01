import { expect } from "bun:test"
import { Credential } from "@hadrycode/core/credential"
import { Integration } from "@hadrycode/core/integration"
import { ProviderUsage } from "@hadrycode/core/provider-usage"
import { UsageLimits } from "@hadrycode/core/usage-limits"
import { Money } from "@hadrycode/schema/money"
import { Effect, Layer } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

// TestClock starts at zero; fixed time makes relative resets and updatedAt assertions deterministic.
const NOW = 1_800_000_000_000

const unused = () => Effect.die("unused")

type Captured = {
  readonly url: string
  readonly method: string
  readonly authorization: string | null
  readonly account: string | null
  readonly userAgent: string | null
  readonly body?: unknown
}

type CredentialEntry = { readonly method: "oauth" | "key"; readonly credential: Credential.Value }

type ReadInput = {
  credentials?: Record<string, CredentialEntry>
  respond?: (url: URL) => Response | undefined
  limits?: UsageLimits.Info
  requests?: Captured[]
}

function usageLayer(input: ReadInput) {
  const credentials = input.credentials ?? {}
  return ProviderUsage.layer.pipe(
    Layer.provide(
      Layer.merge(
        Layer.merge(
          Layer.mock(Integration.Service, {
            revision: () => 0,
            get: unused,
            connection: {
              active: (id) => {
                const entry = credentials[String(id)]
                return Effect.succeed(
                  entry && {
                    type: "credential" as const,
                    id: Credential.ID.make(String(id)),
                    label: String(id),
                    method: entry.method,
                  },
                )
              },
              resolve: (connection) =>
                Effect.succeed(credentials[String((connection as { readonly id: unknown }).id)]?.credential),
              key: unused,
              external: unused,
              activate: unused,
              update: unused,
              remove: unused,
              status: unused,
            },
            oauth: { connect: unused, status: unused, complete: unused, cancel: unused },
            command: { connect: unused, status: unused, cancel: unused },
          }),
          Layer.mock(UsageLimits.Service, {
            get: () => Effect.succeed(input.limits),
          }),
        ),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
            Effect.sync(() => {
              const body = request.body as { readonly _tag: string; readonly body?: Uint8Array }
              input.requests?.push({
                url: request.url,
                method: request.method,
                authorization: request.headers["authorization"] ?? null,
                account: request.headers["chatgpt-account-id"] ?? null,
                userAgent: request.headers["user-agent"] ?? null,
                body:
                  body._tag === "Uint8Array" && body.body
                    ? JSON.parse(new TextDecoder().decode(body.body))
                    : undefined,
              })
              const response = input.respond?.(new URL(request.url)) ?? new Response("not found", { status: 404 })
              return HttpClientResponse.fromWeb(request, response)
            }),
          ),
        ),
      ),
    ),
  )
}

/** Reads provider plan usage for a location whose integrations resolve to the given credentials. */
function read(input: ReadInput) {
  return Effect.flatMap(ProviderUsage.Service, (usage) => usage.get()).pipe(Effect.provide(usageLayer(input)))
}

const antigravity = Credential.OAuth.make({
  type: "oauth",
  methodID: Integration.MethodID.make("google-oauth"),
  access: "ag-access",
  refresh: "ag-refresh",
  expires: 1,
  metadata: { projectId: "proj-123" },
})

const chatgpt = Credential.OAuth.make({
  type: "oauth",
  methodID: Integration.MethodID.make("chatgpt-browser"),
  access: "oai-access",
  refresh: "oai-refresh",
  expires: 1,
  metadata: { accountID: "acct-1" },
})

const copilot = Credential.OAuth.make({
  type: "oauth",
  methodID: Integration.MethodID.make("device"),
  access: "gh-access",
  refresh: "gh-refresh",
  expires: 1,
  metadata: { enterpriseUrl: "ghe.example.com" },
})

it.effect("a forced read bypasses the cache, invalidation drops it, and the cache expires after a minute", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW)
    const requests: Captured[] = []
    let remaining = 0.8
    yield* Effect.gen(function* () {
      const usage = yield* ProviderUsage.Service
      expect((yield* usage.get())[0].remaining).toBe(80)
      expect(requests).toHaveLength(1)

      remaining = 0.5
      const cached = yield* usage.get()
      expect(cached[0].remaining).toBe(80)
      expect(requests).toHaveLength(1)

      const forced = yield* usage.get({ refresh: true })
      expect(forced[0]).toMatchObject({ remaining: 50, updatedAt: NOW })
      expect(requests).toHaveLength(2)

      remaining = 0.35
      yield* usage.invalidate()
      expect((yield* usage.get())[0].remaining).toBe(35)
      expect(requests).toHaveLength(3)

      remaining = 0.2
      yield* TestClock.adjust("61 seconds")
      const expired = yield* usage.get()
      expect(expired[0]).toMatchObject({ remaining: 20, updatedAt: NOW + 61_000 })
      expect(requests).toHaveLength(4)
    }).pipe(
      Effect.provide(
        usageLayer({
          credentials: { "google-antigravity": { method: "oauth", credential: antigravity } },
          requests,
          respond: (url) => {
            if (url.href !== "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary") {
              return undefined
            }
            return Response.json({
              groups: [
                {
                  displayName: "Gemini",
                  buckets: [{ bucketId: "weekly", window: "weekly", remainingFraction: remaining }],
                },
              ],
            })
          },
        }),
      ),
    )
  }),
)

it.effect("reads the Antigravity quota summary with the project the sign-in stored", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW)
    const requests: Captured[] = []
    const infos = yield* read({
      credentials: { "google-antigravity": { method: "oauth", credential: antigravity } },
      requests,
      respond: (url) => {
        if (url.href !== "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary") {
          return undefined
        }
        return Response.json({
          groups: [
            {
              displayName: "Gemini",
              buckets: [
                {
                  bucketId: "weekly",
                  displayName: "Weekly",
                  window: "weekly",
                  resetTime: "2027-01-01T00:00:00.000Z",
                  remainingFraction: 0.8,
                },
                {
                  bucketId: "5h",
                  displayName: "5-hour limit",
                  window: "5h",
                  resetTime: "2026-12-29T15:00:00.000Z",
                  remainingFraction: 0.35,
                },
              ],
            },
            {
              displayName: "Claude",
              buckets: [{ bucketId: "weekly", window: "weekly", remainingFraction: 0.1 }],
            },
          ],
        })
      },
    })

    expect(infos).toHaveLength(1)
    expect(String(infos[0].providerID)).toBe("google-antigravity")
    expect(infos[0].remaining).toBe(10)
    expect(infos[0].updatedAt).toBe(NOW)
    expect(infos[0].windows).toEqual([
      { id: "1:weekly", name: "Claude", windowSeconds: 604800, remaining: 10 },
      {
        id: "0:5h",
        name: "Gemini · 5-hour limit",
        windowSeconds: 18000,
        remaining: 35,
        resetsAt: Date.parse("2026-12-29T15:00:00.000Z"),
      },
      {
        id: "0:weekly",
        name: "Gemini · Weekly",
        windowSeconds: 604800,
        remaining: 80,
        resetsAt: Date.parse("2027-01-01T00:00:00.000Z"),
      },
    ])
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      method: "POST",
      authorization: "Bearer ag-access",
      body: { project: "proj-123" },
    })
    expect(requests[0].url).toBe("https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary")
  }),
)

it.effect("falls back to Antigravity model quota buckets, and ignores an unmeasured payload", () =>
  Effect.gen(function* () {
    const fallback = yield* read({
      credentials: { "google-antigravity": { method: "oauth", credential: antigravity } },
      respond: (url) => {
        if (url.pathname.endsWith(":retrieveUserQuotaSummary")) return new Response("unavailable", { status: 503 })
        if (url.pathname.endsWith(":fetchAvailableModels")) {
          return Response.json({
            models: {
              "gemini-2.5-pro": {
                displayName: "Gemini 2.5 Pro",
                quotaInfo: { remainingFraction: 0.4, resetTime: "2026-12-30T00:00:00.000Z" },
              },
              "gemini-2.5-flash": {
                displayName: "Gemini 2.5 Flash",
                quotaInfo: { remainingFraction: 0.9 },
              },
            },
          })
        }
        return undefined
      },
    })
    expect(fallback).toHaveLength(1)
    expect(fallback[0]).toMatchObject({ providerID: "google-antigravity", remaining: 40 })
    expect(fallback[0].windows).toEqual([
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        remaining: 40,
        resetsAt: Date.parse("2026-12-30T00:00:00.000Z"),
      },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", remaining: 90 },
    ])

    const unmeasured = yield* read({
      credentials: { "google-antigravity": { method: "oauth", credential: antigravity } },
      respond: (url) => {
        if (url.pathname.endsWith(":retrieveUserQuotaSummary")) return Response.json({ groups: [] })
        if (url.pathname.endsWith(":fetchAvailableModels")) {
          return Response.json({
            models: [
              { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro", quotaInfo: { remainingFraction: 1 } },
            ],
          })
        }
        return undefined
      },
    })
    expect(unmeasured).toEqual([])
  }),
)

it.effect("reads ChatGPT plan windows by their reported length, including weekly primary windows", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW)
    const requests: Captured[] = []
    const infos = yield* read({
      credentials: { openai: { method: "oauth", credential: chatgpt } },
      requests,
      respond: (url) => {
        if (url.href !== "https://chatgpt.com/backend-api/wham/usage") return undefined
        return Response.json({
          plan_type: "plus",
          rate_limit: {
            primary_window: {
              used_percent: 25,
              limit_window_seconds: 18000,
              reset_after_seconds: 600,
              reset_at: 1798000000,
            },
            secondary_window: {
              used_percent: 60,
              limit_window_seconds: 604800,
              reset_after_seconds: 3600,
            },
          },
        })
      },
    })

    expect(infos).toHaveLength(1)
    expect(infos[0]).toMatchObject({
      providerID: "openai",
      plan: "plus",
      remaining: 40,
      windows: [
        { id: "secondary", windowSeconds: 604800, remaining: 40 },
        { id: "primary", windowSeconds: 18000, remaining: 75, resetsAt: 1798000000000 },
      ],
    })
    expect(infos[0].windows[0].resetsAt).toBe(NOW + 3_600_000)
    expect(requests[0]).toMatchObject({
      method: "GET",
      authorization: "Bearer oai-access",
      account: "acct-1",
    })

    const team = yield* read({
      credentials: { openai: { method: "oauth", credential: chatgpt } },
      respond: () =>
        Response.json({
          plan_type: "team",
          rate_limit: {
            primary_window: { used_percent: 10, limit_window_seconds: 604800, reset_at: 1798000000 },
            secondary_window: null,
          },
        }),
    })
    expect(team).toHaveLength(1)
    expect(team[0].windows).toEqual([
      { id: "primary", windowSeconds: 604800, remaining: 90, resetsAt: 1798000000000 },
    ])
  }),
)

it.effect("reads Copilot premium interactions from the enterprise API and skips unlimited plans", () =>
  Effect.gen(function* () {
    const requests: Captured[] = []
    const infos = yield* read({
      credentials: { "github-copilot": { method: "oauth", credential: copilot } },
      requests,
      respond: (url) => {
        if (url.href !== "https://api.ghe.example.com/copilot_internal/user") return undefined
        return Response.json({
          copilot_plan: "individual_pro",
          quota_reset_date: "2027-01-15",
          quota_snapshots: {
            premium_interactions: { entitlement: 300, remaining: 150, percent_remaining: 50 },
            chat: { unlimited: true },
          },
        })
      },
    })

    expect(infos).toHaveLength(1)
    expect(infos[0]).toMatchObject({
      providerID: "github-copilot",
      plan: "individual_pro",
      remaining: 50,
      windows: [
        {
          id: "premium_interactions",
          remaining: 50,
          resetsAt: Date.parse("2027-01-15"),
        },
      ],
    })
    expect(requests[0]).toMatchObject({
      method: "GET",
      authorization: "Bearer gh-access",
    })

    const unlimited = yield* read({
      credentials: { "github-copilot": { method: "oauth", credential: copilot } },
      respond: () =>
        Response.json({
          copilot_plan: "business",
          quota_snapshots: { premium_interactions: { entitlement: 0, unlimited: true } },
        }),
    })
    expect(unlimited).toEqual([])
  }),
)

it.effect("maps Console Go meters and budgets into plan usage", () =>
  Effect.gen(function* () {
    const reset = Date.parse("2027-01-01T00:00:00.000Z")
    const info: UsageLimits.Info = {
      workspace: { id: "wrk_1", usageURL: "https://console.example/wrk_1" },
      go: {
        rolling: { percent: 20, limited: false, resetsAt: reset },
        weekly: { percent: 40, limited: false, resetsAt: reset },
        monthly: { percent: 60, limited: false, resetsAt: reset },
      },
      budgets: [],
    }
    const go = yield* read({ limits: info })
    expect(go).toHaveLength(1)
    expect(go[0]).toMatchObject({
      providerID: "opencode",
      remaining: 40,
      windows: [
        { id: "monthly", windowSeconds: 2592000, remaining: 40, resetsAt: reset },
        { id: "weekly", windowSeconds: 604800, remaining: 60, resetsAt: reset },
        { id: "rolling", windowSeconds: 18000, remaining: 80, resetsAt: reset },
      ],
    })

    const budgets: UsageLimits.Info = {
      workspace: { id: "wrk_1", usageURL: "https://console.example/wrk_1" },
      budgets: [
        {
          id: "b1",
          limit: Money.USD.make(20),
          spent: Money.USD.make(5),
          scope: "each",
          per: "set",
          coverage: "all",
          models: [],
          vendors: [],
          picked: false,
          shared: false,
          resetsAt: reset,
        },
        {
          id: "b2",
          limit: Money.USD.make(10),
          spent: Money.USD.make(9),
          scope: "each",
          per: "set",
          coverage: "all",
          models: [],
          vendors: [],
          picked: false,
          shared: false,
          resetsAt: reset,
        },
      ],
    }
    const limited = yield* read({ limits: budgets })
    expect(limited).toHaveLength(1)
    expect(limited[0]).toMatchObject({
      providerID: "opencode",
      remaining: 10,
      windows: [
        { id: "budget:b2", remaining: 10, resetsAt: reset },
        { id: "budget:b1", remaining: 75, resetsAt: reset },
      ],
    })
  }),
)

it.effect("omits providers without an OAuth plan login or whose endpoint fails", () =>
  Effect.gen(function* () {
    const requests: Captured[] = []
    const infos = yield* read({
      credentials: {
        openai: {
          method: "key",
          credential: Credential.Key.make({ type: "key", key: "sk" }),
        },
        "google-antigravity": { method: "oauth", credential: antigravity },
        "github-copilot": { method: "key", credential: copilot },
      },
      requests,
      respond: (url) => {
        if (url.hostname === "daily-cloudcode-pa.googleapis.com") return new Response("<html>login</html>", { status: 200 })
        return new Response("denied", { status: 401 })
      },
    })

    expect(infos).toEqual([])
    expect(requests.some((request) => request.userAgent?.includes("hadrycode"))).toBe(false)
    expect(requests.every((request) => !request.url.includes("github.com"))).toBe(true)
    expect(requests.some((request) => request.url.includes("wham/usage"))).toBe(false)
  }),
)
