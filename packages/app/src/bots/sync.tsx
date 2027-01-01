import { createEffect } from "solid-js"
import { useServerSDK } from "@/runtime/server/client"
import { useData, useServer } from "@/runtime/server/current"
import { normalizeAgentList } from "@/runtime/server/global-sync/utils"
import { refreshBotMeta, syncBotAgents } from "./store"

/**
 * Keeps the bot registry (agent list plus bots.json metadata) in sync for one server, so agent pickers, mentions,
 * schedules, and group chats can read bot display names and metadata reactively.
 */
export function BotsSync() {
  const server = useServer()
  const data = useData()
  const sdk = useServerSDK()
  let resolving = false
  let syncingDirectory: string | undefined
  let lastAgents: unknown

  createEffect(() => {
    if (sdk.connection.status() !== "connected") return

    const location = data.location.default()

    if (!location.directory) {
      if (resolving) return
      resolving = true
      void data.location
        .syncInfo()
        .catch(() => undefined)
        .finally(() => {
          resolving = false
        })
      return
    }

    const agents = data.location.agent.list(location)

    if (agents === undefined) {
      if (syncingDirectory === location.directory) return
      syncingDirectory = location.directory
      void data.location.agent
        .sync(location)
        .catch(() => {
          syncingDirectory = undefined
        })
      return
    }

    if (agents === lastAgents) return
    lastAgents = agents
    syncBotAgents(server.key, location.directory, normalizeAgentList(agents))
    void refreshBotMeta(server.key, sdk.api, sdk.server)
  })

  return null
}
