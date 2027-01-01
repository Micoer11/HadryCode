import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { Model } from "@hadrycode/core/model"
import { Plugin } from "@hadrycode/core/plugin"
import { PluginHost } from "@hadrycode/core/plugin/host"
import { ProviderPlugins } from "@hadrycode/core/plugin/provider"
import { make, providerID } from "@hadrycode/core/plugin/provider/hadrycode-free"
import { Provider } from "@hadrycode/core/provider"
import { ProviderDiscovery } from "@hadrycode/core/provider-discovery"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)

describe("HadryCodeFreePlugin", () => {
  test("is registered", () => {
    expect(ProviderPlugins.map((item) => item.id)).toContain("hadrycode.provider.hadrycode.free")
  })

  it.effect("keeps only models the gateway marks with isFree", () =>
    Effect.gen(function* () {
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            port: 0,
            fetch: () =>
              Response.json({
                data: [
                  {
                    id: "paid/model",
                    name: "Paid Model",
                    isFree: false,
                    context_length: 4_000,
                    supported_parameters: ["tools"],
                  },
                  {
                    id: "free/router",
                    name: "Free Router",
                    isFree: true,
                    context_length: 128_000,
                    supported_parameters: ["tools", "temperature"],
                    architecture: { input_modalities: ["text", "image"] },
                  },
                  {
                    id: "other/unflagged",
                    name: "Other (Free)",
                    context_length: 32_000,
                  },
                ],
              }),
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const baseURL = `${server.url.origin}/v1`
      yield* ProviderDiscovery.refresh({ baseURL })
      const plugin = yield* Plugin.Service
      const host = yield* PluginHost.make(plugin)
      yield* make({ baseURL }).effect(host)

      const providers = yield* Provider.Service
      const record = (yield* providers.snapshot()).records.get(Provider.ID.make(providerID))
      expect(record?.provider.name).toBe("HadryCode Free")
      expect([...(record?.models.keys() ?? [])].sort()).toEqual([Model.ID.make("free/router")])
      expect(record?.models.get(Model.ID.make("free/router"))?.capabilities).toEqual({
        tools: true,
        input: ["text", "image"],
        output: ["text"],
        temperature: true,
      })
      expect(record?.models.get(Model.ID.make("free/router"))?.limit.context).toBe(128_000)
    }),
  )
})
