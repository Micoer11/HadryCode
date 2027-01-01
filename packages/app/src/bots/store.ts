import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import type { HadryCodeClient } from "@hadrycode/client/promise"
import type { ServerConnection } from "@/runtime/server/registry"
import type { Agent } from "@/runtime/server/types"
import { BUILTIN_AGENT_IDS, metaFromAgent, parseBotsFile, type BotMeta } from "./model"
import { migrateBotAgents, readBotsFile, resolveConfigDirectory } from "./fs"

type ServerBots = {
  bots: Record<string, BotMeta>
  order: string[]
}

type RegistryState = { servers: Record<string, ServerBots> }

// Plain sources feed the reactive projection: agent definitions arrive from the location store, while metadata comes
// from bots.json in the global config directory.
const agentSources = new Map<string, { directory: string; agents: Agent[] }>()
const storedSources = new Map<string, BotMeta[]>()
const configDirectories = new Map<string, string>()
const migratedAgents = new Set<string>()

const [registry, setRegistry] = createRoot(() => createStore<RegistryState>({ servers: {} }))

function publish(serverKey: string) {
  const source = agentSources.get(serverKey)
  const stored = storedSources.get(serverKey) ?? []
  const storedById = new Map(stored.map((bot) => [bot.id, bot] as const))
  const bots = (source?.agents ?? [])
    .filter((agent) => !BUILTIN_AGENT_IDS.has(agent.name))
    .map((agent) => metaFromAgent(agent, storedById.get(agent.name)))
    .sort((left, right) => left.name.localeCompare(right.name))
  const byId: Record<string, BotMeta> = {}

  for (const bot of bots) byId[bot.id] = bot
  setRegistry("servers", serverKey, { bots: byId, order: bots.map((bot) => bot.id) })
}

/** Bot metadata for a server, ordered by display name. Reactive. */
export function botList(serverKey: string): BotMeta[] {
  const entry = registry.servers[serverKey]

  if (!entry) return []

  return entry.order.flatMap((id) => (entry.bots[id] ? [entry.bots[id]] : []))
}

export function botById(serverKey: string, id: string): BotMeta | undefined {
  return registry.servers[serverKey]?.bots[id]
}

/** Display name for a bot id, or undefined when the agent is not a bot or keeps its id as its name. */
export function botDisplayName(serverKey: string, id: string): string | undefined {
  const bot = botById(serverKey, id)

  return bot && bot.name && bot.name !== bot.id ? bot.name : undefined
}

export function botConfigDirectory(serverKey: string): string | undefined {
  return configDirectories.get(serverKey)
}

/** Whether a session's agent is a bot (custom agent) on this server. */
export function isBotSession(serverKey: string, agent: string | undefined) {
  return !!agent && botById(serverKey, agent) !== undefined
}

/** Feeds the latest agent definitions a server listed into the registry. */
export function syncBotAgents(serverKey: string, directory: string, agents: Agent[]) {
  agentSources.set(serverKey, { directory, agents })
  publish(serverKey)
}

/** Re-reads bots.json from the global config directory so editor metadata stays in sync with agent files. */
export async function refreshBotMeta(serverKey: string, api: HadryCodeClient, conn?: ServerConnection.Any) {
  try {
    const directory = await resolveConfigDirectory(api)

    if (!directory) return

    configDirectories.set(serverKey, directory)
    storedSources.set(serverKey, parseBotsFile(await readBotsFile(api, directory)))
    publish(serverKey)

    if (!conn) return
    const ids = (agentSources.get(serverKey)?.agents ?? [])
      .filter((agent) => !BUILTIN_AGENT_IDS.has(agent.name) && agent.bot !== true)
      .map((agent) => agent.name)
      .filter((id) => !migratedAgents.has(`${serverKey}:${id}`))
    if (ids.length === 0) return
    for (const id of ids) migratedAgents.add(`${serverKey}:${id}`)
    await migrateBotAgents({ api, conn, directory, ids })
  } catch {
    // Metadata is optional: bots still work from their agent definitions when bots.json cannot be read.
  }
}
