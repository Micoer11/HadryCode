import { Tunnel } from "@hadrycode/schema/tunnel"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

export const TunnelGroup = HttpApiGroup.make("server.tunnel")
  .add(
    HttpApiEndpoint.get("tunnel.status", "/api/tunnel", {
      success: Schema.Array(Tunnel.Info),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "tunnel.status",
        summary: "Link status",
        description: "List every link the local server is currently published through, public tunnels and local network links alike.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("tunnel.start", "/api/tunnel", {
      payload: Schema.Struct({
        origin: Schema.String,
        password: Schema.optional(Schema.String),
        mode: Schema.optional(Tunnel.Mode),
      }),
      success: Tunnel.Info,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "tunnel.start",
        summary: "Publish the local server",
        description:
          "Open a new link to the given local origin. The default `public` mode downloads cloudflared on first use and opens a Cloudflare quick tunnel; each call adds a link, several links can run at once and each keeps its own `password`, which is the only secret accepted through that link and is never the server's own credential. Quick tunnels need no Cloudflare account and expire when the app stops. The `lan` mode instead serves the link on the machine's local network address with its own password and no external service.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("tunnel.stop", "/api/tunnel", {
      query: Schema.Struct({ id: Schema.optional(Schema.String) }),
      success: Schema.Array(Tunnel.Info),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "tunnel.stop",
        summary: "Stop a link",
        description: "Close the link with the given id and release its transport. Omit `id` to stop every link.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({ title: "tunnel", description: "Public and local network access routes for the local server." }),
  )
