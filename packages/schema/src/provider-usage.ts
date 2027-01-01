export * as ProviderUsage from "./provider-usage.js"

import { Schema } from "effect"
import { Provider } from "./provider.js"
import { optional } from "./schema.js"

const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Instant = Schema.Finite.annotate({ description: "Milliseconds since the Unix epoch" })

/** One quota bucket of a provider plan. */
export interface Window extends Schema.Schema.Type<typeof Window> {}
export const Window = Schema.Struct({
  /** Stable identifier of the bucket within its provider. */
  id: Schema.String,
  /** Provider-reported label of the bucket or the model family it covers. */
  name: optional(Schema.String),
  /** Length of the quota window in seconds, when the provider reports a fixed window. */
  windowSeconds: optional(Schema.Finite),
  /** How much of the bucket's allowance remains. */
  remaining: Percent,
  /** When the bucket's allowance resets. */
  resetsAt: optional(Instant),
}).annotate({ identifier: "ProviderUsage.Window" })

/** The plan usage one connected provider reports; the overall remaining is its least remaining bucket. */
export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  providerID: Provider.ID,
  /** Plan name the provider reports, for example `plus` or `pro`. */
  plan: optional(Schema.String),
  /** The plan's quota buckets, most constrained first. */
  windows: Schema.Array(Window),
  /** How much of the plan remains overall: its least remaining bucket. */
  remaining: Percent,
  /** When the provider last reported this usage. */
  updatedAt: Instant,
}).annotate({ identifier: "ProviderUsage.Info" })
