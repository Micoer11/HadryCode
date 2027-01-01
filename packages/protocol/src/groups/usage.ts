import { Location } from "@hadrycode/schema/location"
import { ProviderUsage } from "@hadrycode/schema/provider-usage"
import { UsageLimits } from "@hadrycode/schema/usage-limits"
import { Schema, SchemaGetter } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const BooleanFromString = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(Schema.Boolean, {
    decode: SchemaGetter.transform((value) => value === "true"),
    encode: SchemaGetter.transform((value): "true" | "false" => (value ? "true" : "false")),
  }),
)

const ProvidersQuery = Schema.Struct({
  ...LocationQuery.fields,
  refresh: BooleanFromString.pipe(Schema.optional).annotate({
    description: "Ask every connected provider for current plan usage instead of serving the short cache.",
  }),
})

export const UsageGroup = HttpApiGroup.make("server.usage")
  .add(
    HttpApiEndpoint.get("usage.limits", "/api/experimental/usage/limits", {
      query: LocationQuery,
      success: Location.response(Schema.NullOr(UsageLimits.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.usage.limits",
          summary: "Get usage limits",
          description:
            "Return the HadryCode Go allowance and Console budgets of the HadryCode Console workspace the location is signed in to, or null when it isn't signed in.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("usage.providers", "/api/experimental/usage/providers", {
      query: ProvidersQuery,
      success: Location.response(Schema.Array(ProviderUsage.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.usage.providers",
          summary: "Get provider plan usage",
          description:
            "Return the plan usage of every connected provider that reports it. Providers without a usage source, or whose provider refused the read, are omitted.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "usage",
      description: "Experimental usage limit routes.",
    }),
  )
