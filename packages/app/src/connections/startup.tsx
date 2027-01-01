import { createEffect } from "solid-js"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { usePlatform } from "@/runtime/platform/platform"
import { applyOverlay } from "./overlay"
import type { McpPlatform } from "./catalog"

/**
 * Restores the MCP connectors the user added from Connections as soon as a server and its project
 * directory are available, without waiting for the Connections page to be opened. Runs once per
 * server and directory; catalog entries that were never added are left untouched.
 */
export function McpStartupSync() {
  const global = useGlobal()
  const platform = usePlatform()
  const attempted = new Set<string>()

  createEffect(() => {
    const platformOS: McpPlatform | undefined = platform.platform === "desktop" ? platform.os : undefined

    for (const conn of global.servers.list()) {
      const key = ServerConnection.key(conn)

      if (global.servers.health[key]?.healthy !== true) continue

      const ctx = global.serverCtx(key)

      if (!ctx) continue

      const directory =
        ctx.projects.last() ?? ctx.projects.list()[0]?.worktree ?? ctx.sync.data.project[0]?.worktree

      if (!directory) continue

      const scope = `${key}\n${directory}`

      if (attempted.has(scope)) continue

      attempted.add(scope)
      void applyOverlay(ctx.sdk, directory, platformOS).catch(() => undefined)
    }
  })

  return null
}
