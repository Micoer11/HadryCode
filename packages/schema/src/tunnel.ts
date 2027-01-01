export * as Tunnel from "./tunnel.js"

import { Schema } from "effect"

/** How a link is published: through a public Cloudflare tunnel or on the local network. */
export const Mode = Schema.Literals(["public", "lan"]).annotate({ identifier: "Tunnel.Mode" })
export type Mode = typeof Mode.Type

export const Info = Schema.Struct({
  /** Identifies one published link for as long as it lives; several links can run at once, each with its own password. */
  id: Schema.String,
  state: Schema.Literals(["stopped", "starting", "online", "error"]),
  /** How the link is published. Older links without this field are public tunnels. */
  mode: Schema.optional(Mode),
  /** Public `https://…` URL once the tunnel is serving, or the local network address for a LAN link. */
  url: Schema.optional(Schema.String),
  /** Local origin the link forwards to. */
  origin: Schema.optional(Schema.String),
  /** Populated when `state` is `error`. */
  message: Schema.optional(Schema.String),
  /** Transport serving this tunnel: the cloudflared binary path, or `ssh`. */
  binary: Schema.optional(Schema.String),
  /**
   * The password this link uses. It is chosen for the link alone and never read from the
   * server's own credential, so a shared link can carry its own secret.
   */
  password: Schema.optional(Schema.String),
}).annotate({ identifier: "Tunnel.Info" })
export type Info = typeof Info.Type
