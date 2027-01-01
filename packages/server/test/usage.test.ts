import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { ProviderUsage } from "@hadrycode/core/provider-usage"
import { UsageLimits } from "@hadrycode/core/usage-limits"
import { Money } from "@hadrycode/schema/money"
import { makeLocationNode } from "@hadrycode/util/effect/app-node"
import { Effect, Layer } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

/** Requests a location's usage limits from a server whose UsageLimits answers with `get`. */
const request = (get: UsageLimits.Interface["get"]) =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("hadrycode-usage-endpoint-")))
    const global = path.join(tmp.path, "global")
    yield* Effect.promise(() => fs.mkdir(global))
    const handler = yield* ServerFetch.make(
      {
        database: { path: ":memory:" },
        config: { directory: global },
        fs: { filewatcher: false },
        models: { fetch: false },
      },
      {
        overrides: [
          UsageLimits.node.replace(
            makeLocationNode({
              service: UsageLimits.Service,
              layer: Layer.succeed(UsageLimits.Service, UsageLimits.Service.of({ get })),
              deps: [],
            }),
          ),
        ],
      },
    )
    const url = new URL("/api/experimental/usage/limits", "http://hadrycode.local")
    url.searchParams.set("location[directory]", tmp.path)
    const response = yield* Effect.promise(() => handler(new Request(url)))
    return { status: response.status, body: yield* Effect.promise(() => response.json()) }
  })

/** Requests a location's provider plan usage from a server whose ProviderUsage answers with `get`. */
const requestProviders = (get: ProviderUsage.Interface["get"], query?: Record<string, string>) =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("hadrycode-usage-providers-endpoint-")))
    const global = path.join(tmp.path, "global")
    yield* Effect.promise(() => fs.mkdir(global))
    const handler = yield* ServerFetch.make(
      {
        database: { path: ":memory:" },
        config: { directory: global },
        fs: { filewatcher: false },
        models: { fetch: false },
      },
      {
        overrides: [
          ProviderUsage.node.replace(
            makeLocationNode({
              service: ProviderUsage.Service,
              layer: Layer.succeed(
                ProviderUsage.Service,
                ProviderUsage.Service.of({ get, invalidate: () => Effect.void }),
              ),
              deps: [],
            }),
          ),
        ],
      },
    )
    const url = new URL("/api/experimental/usage/providers", "http://hadrycode.local")
    url.searchParams.set("location[directory]", tmp.path)
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
    const response = yield* Effect.promise(() => handler(new Request(url)))
    return { status: response.status, body: yield* Effect.promise(() => response.json()) }
  })

it.live("forwards a forced refresh query to the provider usage read", () =>
  Effect.gen(function* () {
    const calls: Array<ProviderUsage.GetOptions | undefined> = []
    const get: ProviderUsage.Interface["get"] = (options) =>
      Effect.sync(() => {
        calls.push(options)
        return []
      })

    const cached = yield* requestProviders(get)
    const forced = yield* requestProviders(get, { refresh: "true" })

    expect(cached.status, JSON.stringify(cached.body)).toBe(200)
    expect(forced.status, JSON.stringify(forced.body)).toBe(200)
    expect(calls).toHaveLength(2)
    expect(calls[0]?.refresh).toBeUndefined()
    expect(calls[1]?.refresh).toBe(true)
  }),
)

it.live("returns the usage limits of the HadryCode Console workspace a location is signed in to", () =>
  Effect.gen(function* () {
    const limits: UsageLimits.Info = {
      workspace: { id: "wrk_anomaly", usageURL: "https://opencode.ai/console/wrk_anomaly/activity/overview" },
      budgets: [
        {
          id: "rule_monthly",
          limit: Money.USD.make(50),
          spent: Money.USD.make(12.5),
          scope: "each",
          per: "set",
          coverage: "all",
          models: [],
          vendors: [],
          picked: false,
          shared: false,
          resetsAt: 1793491200000,
        },
      ],
    }
    const result = yield* request(() => Effect.succeed(limits))

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ data: limits })
  }),
)

it.live("returns null for a location that isn't signed in to HadryCode Console", () =>
  Effect.gen(function* () {
    const result = yield* request(() => Effect.succeed(undefined))

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ data: null })
  }),
)

it.live("reports usage limits Console can't provide as unavailable", () =>
  Effect.gen(function* () {
    const result = yield* request(() =>
      Effect.fail(new UsageLimits.UnavailableError({ message: "OpenCode Console budgets are unavailable" })),
    )

    expect(result.status).toBe(503)
    expect(result.body).toMatchObject({ message: "OpenCode Console budgets are unavailable", service: "hadrycode" })
  }),
)
