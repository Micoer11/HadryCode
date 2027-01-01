import { Option, Schema } from "effect"
import { ServerConfig } from "@hadrycode/schema/mcp"
import type { useServerSDK } from "@/runtime/server/client"
import type { McpServerConfig } from "./controller"
import { MCP_CATALOG, isMcpEntryAvailable, type McpCatalogEntry, type McpPlatform } from "./catalog"

type SDK = ReturnType<typeof useServerSDK>

type McpOverlay = {
  added: Record<string, McpServerConfig>
  removed: Record<string, boolean>
}

type LocalServerConfig = {
  type: "local"
  command: string[]
  cwd?: string
  environment?: Record<string, string>
  timeout?: { startup?: number; catalog?: number }
  disabled: boolean
}

const KEY = "hadrycode.mcp.overlay.v1"

const Overlay = Schema.Struct({
  added: Schema.Record(Schema.String, ServerConfig),
  removed: Schema.Record(Schema.String, Schema.Boolean),
})

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Overlay))

const empty = (): McpOverlay => ({ added: {}, removed: {} })

export function readOverlay(): McpOverlay {
  try {
    const raw = localStorage.getItem(KEY)

    if (!raw) return empty()

    const overlay = decode(raw)

    // Decoded records are readonly; copy them so callers can record changes in place.
    if (Option.isNone(overlay)) return empty()

    return { added: { ...overlay.value.added }, removed: { ...overlay.value.removed } }
  } catch {
    return empty()
  }
}

function writeOverlay(overlay: McpOverlay) {
  try {
    localStorage.setItem(KEY, JSON.stringify(overlay))
  } catch {
    // Storage pressure should not stop a connection that already works at runtime.
  }
}

export function recordAdded(name: string, config: McpServerConfig) {
  const overlay = readOverlay()

  delete overlay.removed[name]
  overlay.added[name] = config
  writeOverlay(overlay)
}

export function recordRemoved(name: string) {
  const overlay = readOverlay()

  delete overlay.added[name]
  overlay.removed[name] = true
  writeOverlay(overlay)
}

/** Builds the stored MCP config a catalog entry describes. */
export function catalogConfig(entry: McpCatalogEntry, disabled: boolean): McpServerConfig {
  if (entry.command) {
    const environment = { ...entry.environment }

    const config: LocalServerConfig = { type: "local", command: [...entry.command], disabled }

    if (entry.cwd) config.cwd = entry.cwd

    if (entry.timeout) config.timeout = { ...entry.timeout }

    if (Object.keys(environment).length > 0) config.environment = environment

    return config
  }

  if (!entry.url) throw new Error(`MCP catalog entry "${entry.id}" has no endpoint`)

  return { type: "remote", url: entry.url, disabled }
}

// Catalog-backed local connectors can change between releases (older builds stored machine-specific
// paths). Re-read the command from the current catalog while keeping the saved enabled state and any
// environment variables the user added for the server.
function refreshCatalogConfig(entry: McpCatalogEntry | undefined, config: McpServerConfig): McpServerConfig {
  if (!entry?.command || config.type !== "local") return config

  const disabled = config.disabled ?? true
  const fresh = catalogConfig(entry, disabled)

  if (fresh.type !== "local") return config

  const environment = { ...fresh.environment, ...config.environment }
  const next: LocalServerConfig = {
    type: "local",
    command: [...fresh.command],
    disabled,
  }

  if (fresh.cwd) next.cwd = fresh.cwd
  if (fresh.timeout) next.timeout = { ...fresh.timeout }
  if (Object.keys(environment).length > 0) next.environment = environment

  return JSON.stringify(next) === JSON.stringify(config) ? config : next
}

export async function applyOverlay(sdk: SDK, directory?: string, platform?: McpPlatform) {
  const overlay = readOverlay()
  const location = directory ? { directory } : undefined

  const available = (name: string) => {
    const entry = MCP_CATALOG.find((item) => item.id === name)

    return !entry || isMcpEntryAvailable(entry, platform)
  }

  // Only servers the user added from Connections are restored. Catalog entries (including the
  // bundled local tools) stay in Available with an Add action until the user links them.
  const additions = Object.entries(overlay.added)
    .filter(([name]) => available(name))
    .map(([name, config]) => {
      const entry = MCP_CATALOG.find((item) => item.id === name)
      const refreshed = refreshCatalogConfig(entry, config)
      // Additions saved before the start-disconnected policy have no flag. Migrate them once so a
      // restart does not silently connect a server the user never authorized.
      const saved = refreshed.disabled === undefined ? { ...refreshed, disabled: true } : refreshed

      if (saved !== config) recordAdded(name, saved)

      // The app keeps its own durable copy, so additions still apply when a config write was not available.
      return sdk.api.mcp.add({ server: name, config: saved, location }).catch(() => undefined)
    })

  const removals = Object.keys(overlay.removed).map((name) =>
    sdk.api.mcp.remove({ server: name, location }).catch(() => undefined),
  )

  // Start every saved server together instead of making a slow handshake delay the rest of the page.
  await Promise.all([...additions, ...removals])
}
