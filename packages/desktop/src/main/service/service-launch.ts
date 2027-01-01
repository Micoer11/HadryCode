// Shared launch options for the local server, used by both the desktop window and the hidden
// sign-in launcher so they always agree on registration file, version and port.
import path from "node:path"
import type { EnsureOptions } from "@hadrycode/client/service"
import { app } from "electron"
import type { DesktopCli } from "./desktop-cli"

// The fork's own port: an installed HadryCode instance on the same machine uses another one.
export const BACKGROUND_SERVICE_PORT = 0x2c11

export function serviceIsolated() {
  return app.isPackaged || process.env.HADRYCODE_DESKTOP_ISOLATED_SERVER === "1"
}

export function prepareServiceEnvironment(isolated: boolean) {
  if (isolated) process.env.XDG_STATE_HOME = app.getPath("userData")
}

export function backgroundServiceOptions(input: {
  readonly cli: DesktopCli.Resolved
  readonly isolated: boolean
  readonly version?: string
  readonly onStart?: EnsureOptions["onStart"]
}): EnsureOptions {
  const stateHome = process.env.XDG_STATE_HOME ?? path.join(app.getPath("home"), ".local", "state")

  return {
    file:
      process.env.HADRYCODE_DESKTOP_SERVER_CHANNEL === "local"
        ? path.join(
            stateHome,
            // Must match the state directory owned by packages/util/src/global.ts.
            "hadrycode",
            "service-local.json",
          )
        : undefined,
    version: input.version,
    // A fixed port makes a second contender fail to bind and back off; port 0 never collides, so two
    // services could boot against the same database.
    command: [
      ...input.cli.command,
      "serve",
      "--service",
      ...(input.isolated ? ["--port", String(BACKGROUND_SERVICE_PORT)] : []),
    ],
    onStart: input.onStart,
  }
}
