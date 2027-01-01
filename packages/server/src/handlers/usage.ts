import { ProviderUsage } from "@hadrycode/core/provider-usage"
import { UsageLimits } from "@hadrycode/core/usage-limits"
import { ServiceUnavailableError } from "@hadrycode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { awaitPlugins, response } from "../location"

export const UsageHandler = HttpApiBuilder.group(Api, "server.usage", (handlers) =>
  Effect.gen(function* () {
    return handlers
      .handle(
        "usage.limits",
        Effect.fn("server.usage.limits")(function* () {
          // The HadryCode Console plugin registers the sign-in method that refreshes an expired credential.
          yield* awaitPlugins
          const limits = yield* UsageLimits.Service
          return yield* response(
            limits.get().pipe(
              Effect.map((info) => info ?? null),
              Effect.mapError((error) => new ServiceUnavailableError({ message: error.message, service: "hadrycode" })),
            ),
          )
        }),
      )
      .handle(
        "usage.providers",
        Effect.fn("server.usage.providers")(function* (ctx) {
          // Provider plugins register the sign-in methods that refresh expired plan credentials.
          yield* awaitPlugins
          const usage = yield* ProviderUsage.Service
          return yield* response(usage.get({ refresh: ctx.query.refresh }))
        }),
      )
  }),
)
