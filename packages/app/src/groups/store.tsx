import { createSimpleContext } from "@hadrycode/ui/context"
import { createEffect } from "solid-js"
import { Schema, SchemaGetter } from "effect"
import { createStore, produce } from "solid-js/store"
import type { HadryCodeClient, SessionInfo, SessionMessageAssistant, SessionMessageInfo } from "@hadrycode/client/promise"
import { useLanguage } from "@/runtime/i18n/language"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import { formatServerError, isSessionNotFoundError } from "@/runtime/server/errors"
import { botById } from "@/bots/store"
import { unattendedBotPermissionRules, type BotModelRef, type BotRule } from "@/bots/model"
import { fetchSessionExport, sessionExportFilename } from "@/session/commands/export"
import { buildRenewedSession } from "@/session/commands/renew"
import {
  GROUP_COMMANDS,
  GROUP_MARKER,
  GROUP_MENTION_MAX_DELIVERIES,
  activeConversation,
  assistantText,
  buildGroupPrompt,
  buildPeerPrompt,
  buildReviewPrompt,
  buildTaskPrompt,
  deleteBlockEnd,
  extractBotBtw,
  groupConversationId,
  groupMessageId,
  groupMessageLine,
  isMirrorableGroupMessage,
  migrateGroupsState,
  mirrorMessageId,
  nextConversationNumber,
  nextGroupId,
  parseGroupCommand,
  planMentionDeliveries,
  planMirrorBatch,
  routeGroupMessage,
  trimMessages,
  type BotBtwMessage,
  type Group,
  type GroupBotRef,
  type GroupCommand,
  type GroupConversation,
  type GroupMessage,
  type GroupMessageKind,
} from "./model"

const MAX_MESSAGES = 400
const POLL_MS = 600
const MAX_WAIT_MS = 30 * 60_000
const MAX_POLL_FAILURES = 8
// The baseline fetch and each turn poll read the same newest window, so a fresh idle is never missed or stale.
const TURN_WINDOW = 30

const GroupBotSchema = Persistence.struct({
  botId: Schema.String,
})

const GroupMessageSchema = Persistence.struct({
  id: Schema.String,
  kind: Schema.Literals(["user", "bot", "task", "system"]),
  botId: Persistence.optional(Schema.String),
  parent: Persistence.optional(Schema.String),
  text: Schema.String,
  error: Persistence.optional(Schema.String),
  at: Schema.Number,
  status: Persistence.optional(Schema.Literals(["pending", "error"])),
})

const GroupConversationSchema = Persistence.struct({
  id: Schema.String,
  title: Schema.String,
  sessions: Persistence.record(Schema.String),
  cursors: Persistence.record(Schema.String),
  messages: Persistence.array(GroupMessageSchema),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  active: Persistence.optional(Schema.Boolean),
})

const GroupSchema = Persistence.struct({
  id: Schema.String,
  serverKey: Schema.String,
  name: Schema.String,
  description: Schema.String,
  directory: Schema.String,
  bots: Persistence.array(GroupBotSchema),
  conversations: Persistence.array(GroupConversationSchema),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})

const GroupsStateSchema = Persistence.struct({
  groups: Persistence.array(GroupSchema),
})

type GroupsState = {
  groups: Group[]
}

export type GroupConversationExport = {
  group: { id: string; name: string; description: string; directory: string }
  conversation: { id: string; title: string; createdAt: number; updatedAt: number }
  messages: GroupMessage[]
  sessions: Array<{ botId: string; botName: string; info: SessionInfo; messages: SessionMessageInfo[] }>
}

// Reads the pre-conversation shape (`group.sessions` plus root `messages[groupId]`) and upgrades it in place.
const groupsLegacyRead = Persistence.legacy({
  groups: Schema.optional(Schema.Array(Schema.Unknown)),
  messages: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  directChats: Schema.optional(Schema.Array(Schema.Unknown)),
}).pipe(
  Schema.decode({
    decode: SchemaGetter.transform((value) => migrateGroupsState(value)),
    encode: SchemaGetter.transform((value) => value),
  }),
)

const groupsPersistence = Persistence.migrate(GroupsStateSchema, groupsLegacyRead)

type RosterEntry = { id: string; name: string; model?: BotModelRef }

type BotRunner = {
  pending: number
  epoch: number
  controller?: AbortController
  chain: Promise<void>
}

type BotRunResult = { text: string; error?: string; btw?: BotBtwMessage[]; messageId?: string } | undefined

/** Shared per-user-message state: who is already part of the exchange and how many bot-to-bot deliveries remain. */
type MentionTurn = {
  userText: string
  engaged: Set<string>
  deliveries: number
  limitReached: boolean
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)

    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }

    signal.addEventListener("abort", done, { once: true })
  })

const errorName = (error: unknown) => (error instanceof Error ? error.name : "")

const sessionMessageMetadata = (message: SessionMessageInfo): Record<string, unknown> | undefined => {
  const metadata = (message as { metadata?: Record<string, unknown> }).metadata
  return metadata && typeof metadata === "object" ? metadata : undefined
}

/**
 * First message in a bot session derived from the removed group messages: a mirrored synthetic entry or a prompt
 * carrying the group message as its source/reply. Cutting there drops the removed turns with everything after them.
 */
const findRemovalBoundary = (
  messages: readonly SessionMessageInfo[],
  removed: readonly GroupMessage[],
  removedIds: ReadonlySet<string>,
  botId: string,
) => {
  const userTexts = new Set(
    removed
      .filter((message) => message.kind === "user")
      .map((message) => message.text.trim())
      .filter(Boolean),
  )

  for (const message of messages) {
    const metadata = sessionMessageMetadata(message)
    if (metadata?.[GROUP_MARKER] !== true) continue

    if (message.type === "synthetic") {
      const messageId = metadata.messageId
      if (typeof messageId === "string" && removedIds.has(messageId)) return message
    }

    if (message.type === "user") {
      const source = metadata.sourceMessageId
      const reply = metadata.replyMessageId
      if (typeof source === "string" && removedIds.has(source)) return message
      if (typeof reply === "string" && removedIds.has(reply)) return message
      // Older prompts lack the source/reply ids; their display text still identifies the user message they answer.
      if (metadata.kind === "message" && typeof metadata.displayText === "string") {
        if (userTexts.has(metadata.displayText.trim())) return message
      }
    }
  }

  // Older group sessions predate the ids on prompts and mirrors; match a removed bot reply by its assistant text.
  const texts = new Set(
    removed
      .filter((message) => (message.kind === "bot" || message.kind === "task") && message.botId === botId)
      .map((message) => message.text.trim())
      .filter(Boolean),
  )
  if (texts.size === 0) return undefined

  for (const message of messages) {
    if (message.type !== "assistant" || !texts.has(assistantText(message).trim())) continue
    return message
  }

  return undefined
}

/** Drops queued work still pointing at removed group messages so a later turn cannot deliver it. */
async function cancelRemovedInbox(api: HadryCodeClient, sessionID: string, removedIds: ReadonlySet<string>) {
  const items = await api.session.inbox.list({ sessionID }).catch(() => [])
  for (const item of items) {
    if (item.type !== "synthetic" && item.type !== "user") continue
    const metadata = item.payload.metadata
    if (!metadata || metadata[GROUP_MARKER] !== true) continue
    const messageId = metadata.messageId
    const source = metadata.sourceMessageId
    const reply = metadata.replyMessageId
    const stale =
      (typeof messageId === "string" && removedIds.has(messageId)) ||
      (typeof source === "string" && removedIds.has(source)) ||
      (typeof reply === "string" && removedIds.has(reply))
    if (stale) await api.session.inbox.cancel({ sessionID, inboxID: item.id }).catch(() => undefined)
  }
}

async function collectSessionMessages(api: HadryCodeClient, sessionID: string) {
  const messages: SessionMessageInfo[] = []
  let cursor: string | undefined

  for (let page = 0; page < 100; page++) {
    const result = await api.message.list({
      sessionID,
      limit: 200,
      ...(cursor ? { cursor } : { order: "asc" as const }),
    })
    messages.push(...result.data)
    cursor = result.cursor?.next ?? undefined
    if (!cursor) break
  }

  return messages
}

/** Cuts a bot session from `messageID` to its end, retrying briefly while the session is still settling. */
async function cutSessionFrom(api: HadryCodeClient, sessionID: string, messageID: string) {
  for (let attempt = 0; attempt < 14; attempt++) {
    try {
      await api.session.revert.stage({ sessionID, messageID, files: false })
      await api.session.revert.commit({ sessionID })
      return true
    } catch (error) {
      const name = errorName(error)
      if (name === "MessageNotFoundError") {
        await api.session.revert.clear({ sessionID }).catch(() => undefined)
        return false
      }
      if (name === "SessionBusyError" && attempt < 13) {
        await new Promise((resolve) => setTimeout(resolve, 150 + attempt * 50))
        continue
      }
      await api.session.revert.clear({ sessionID }).catch(() => undefined)
      throw error
    }
  }

  return false
}

function groupsContext() {
  const global = useGlobal()
  const language = useLanguage()
  const [state, setState] = persisted(Persist.global("groups"), groupsPersistence, {
    groups: [],
  } satisfies GroupsState)
  const [runtime, setRuntime] = createStore<{ running: Record<string, Record<string, boolean>> }>({ running: {} })
  const runtimes = new Map<string, BotRunner>()
  const pendingSessions = new Map<string, Promise<string>>()
  const renewingConversations = new Map<string, Promise<number>>()
  const mirrorQueues = new Map<string, Promise<void>>()
  const removalQueues = new Map<string, Promise<void>>()
  const conversationEpochs = new Map<string, number>()
  const permissionSignatures = new Map<string, string>()
  const modelSignatures = new Map<string, string>()

  const ctxFor = (serverKey: string): ServerCtx | undefined => {
    const conn = global.servers.list().find((item) => ServerConnection.key(item) === serverKey)

    return conn ? global.ensureServerCtx(conn) : undefined
  }

  const currentGroup = (id: string) => state.groups.find((group) => group.id === id)

  const currentConversation = (groupId: string, conversationId: string) =>
    currentGroup(groupId)?.conversations.find((conversation) => conversation.id === conversationId)

  const withGroup = (id: string, mutate: (group: Group) => void) => {
    const index = state.groups.findIndex((group) => group.id === id)

    if (index < 0) return
    setState(
      "groups",
      produce((groups) => {
        const group = groups[index]
        if (group) mutate(group)
      }),
    )
  }

  const withConversation = (groupId: string, conversationId: string, mutate: (conversation: GroupConversation) => void) => {
    withGroup(groupId, (group) => {
      const conversation = group.conversations.find((item) => item.id === conversationId)
      if (conversation) mutate(conversation)
    })
  }

  const bumpConversationEpoch = (conversationId: string) => {
    conversationEpochs.set(conversationId, (conversationEpochs.get(conversationId) ?? 0) + 1)
  }

  const setRunning = (conversationId: string, botId: string, running: boolean) => {
    if (running) {
      if (runtime.running[conversationId]?.[botId]) return
      setRuntime(
        "running",
        produce((map) => {
          map[conversationId] = { ...(map[conversationId] ?? {}), [botId]: true }
        }),
      )
      return
    }

    if (!runtime.running[conversationId]?.[botId]) return

    // Store setters merge returned objects, so removed keys only disappear through a draft mutation.
    setRuntime(
      "running",
      produce((map) => {
        const current = map[conversationId]
        if (!current) return
        delete current[botId]
        if (Object.keys(current).length === 0) delete map[conversationId]
      }),
    )
  }

  const clearRunning = (conversationId: string) => {
    if (!runtime.running[conversationId]) return

    setRuntime(
      "running",
      produce((map) => {
        delete map[conversationId]
      }),
    )
  }

  const appendMessage = (groupId: string, conversationId: string, message: GroupMessage) => {
    withConversation(groupId, conversationId, (conversation) => {
      conversation.messages = trimMessages([...conversation.messages, message], MAX_MESSAGES)
      conversation.updatedAt = message.at
    })
  }

  const appendSystem = (groupId: string, conversationId: string, text: string) => {
    appendMessage(groupId, conversationId, { id: groupMessageId(), kind: "system", text, at: Date.now() })
  }

  const botName = (serverKey: string, botId: string) => {
    const meta = botById(serverKey, botId)

    return meta?.name?.trim() || botId
  }

  const rosterFor = (group: Group): RosterEntry[] =>
    group.bots.map((ref) => {
      const bot = botById(group.serverKey, ref.botId)

      return { id: ref.botId, name: bot?.name?.trim() || ref.botId, ...(bot?.model ? { model: bot.model } : {}) }
    })

  const nameOf = (roster: readonly RosterEntry[], botId: string) => roster.find((entry) => entry.id === botId)?.name ?? botId

  const helpText = () =>
    [
      language.t("groups.command.help.hint"),
      ...GROUP_COMMANDS.map((name) => {
        const key = `groups.command.${name}.description` as const
        return `/${name} — ${language.t(key)}`
      }),
    ].join("\n")

  const abortRunners = (prefix: string) => {
    for (const [key, runner] of [...runtimes]) {
      if (!key.startsWith(prefix)) continue
      runner.epoch++
      runner.pending = 0
      runner.controller?.abort()
      runner.controller = undefined
      // Abandoned tasks settle on their aborted signal; detach their chain so new messages never wait on them.
      runner.chain = Promise.resolve()
      runtimes.delete(key)
    }
  }

  const stopConversationRuntimes = (group: Group, conversationId: string) => {
    abortRunners(`${group.serverKey}\0${group.id}\0${conversationId}\0`)
    clearRunning(conversationId)
    bumpConversationEpoch(conversationId)
  }

  const stopAllRuntimes = (group: Group) => {
    abortRunners(`${group.serverKey}\0${group.id}\0`)
    for (const conversation of group.conversations) {
      clearRunning(conversation.id)
      bumpConversationEpoch(conversation.id)
    }
  }

  const interruptConversation = async (group: Group, conversationId: string) => {
    stopConversationRuntimes(group, conversationId)
    const ctx = ctxFor(group.serverKey)
    const conversation = currentConversation(group.id, conversationId)
    if (!ctx || !conversation) return

    await Promise.allSettled(
      Object.values(conversation.sessions).map((sessionID) => ctx.sdk.api.session.interrupt({ sessionID })),
    )
  }

  const resetConversationSessions = (group: Group, conversationId: string) => {
    const ctx = ctxFor(group.serverKey)
    const conversation = currentConversation(group.id, conversationId)
    const sessions = conversation ? Object.values(conversation.sessions) : []
    withConversation(group.id, conversationId, (item) => {
      item.sessions = {}
      item.cursors = {}
      item.updatedAt = Date.now()
    })

    if (!ctx) return
    for (const sessionID of sessions) {
      void ctx.sdk.api.session.remove({ sessionID }).catch(() => undefined)
    }
  }

  const handleCommand = async (group: Group, conversationId: string, command: GroupCommand) => {
    const roster = rosterFor(group)

    if (command.name === "help") {
      appendSystem(group.id, conversationId, helpText())
      return
    }

    if (command.name === "bots") {
      if (roster.length === 0) {
        appendSystem(group.id, conversationId, language.t("groups.command.bots.empty"))
        return
      }

      const lines = roster.map((entry) => {
        if (!entry.model) {
          return language.t("groups.command.bots.lineNoModel", { name: entry.name, id: entry.id })
        }

        return language.t("groups.command.bots.line", {
          name: entry.name,
          id: entry.id,
          model: `${entry.model.providerID}/${entry.model.modelID}`,
        })
      })
      appendSystem(group.id, conversationId, lines.join("\n"))
      return
    }

    if (command.name === "status") {
      if (roster.length === 0) {
        appendSystem(group.id, conversationId, language.t("groups.command.bots.empty"))
        return
      }

      const lines = roster.map((entry) => {
        const running = runtime.running[conversationId]?.[entry.id] === true
        const status = running ? language.t("groups.status.running") : language.t("groups.status.idle")
        return language.t("groups.command.status.line", { name: entry.name, status })
      })
      appendSystem(group.id, conversationId, lines.join("\n"))
      return
    }

    if (command.name === "stop") {
      await interruptConversation(group, conversationId)
      appendSystem(group.id, conversationId, language.t("groups.command.stop.done"))
      return
    }

    if (command.name === "clear") {
      await interruptConversation(group, conversationId)
      withConversation(group.id, conversationId, (conversation) => {
        conversation.messages = []
      })
      appendSystem(group.id, conversationId, language.t("groups.command.clear.done"))
      return
    }

    if (command.name === "new") {
      await interruptConversation(group, conversationId)
      resetConversationSessions(currentGroup(group.id) ?? group, conversationId)
      withConversation(group.id, conversationId, (conversation) => {
        conversation.messages = []
      })
      appendSystem(group.id, conversationId, language.t("groups.command.new.done"))
    }
  }

  const forgetSession = (groupId: string, conversationId: string, botId: string, sessionID: string) => {
    withConversation(groupId, conversationId, (conversation) => {
      if (conversation.sessions[botId] !== sessionID) return

      const sessions = { ...conversation.sessions }
      delete sessions[botId]
      conversation.sessions = sessions
      const cursors = { ...conversation.cursors }
      delete cursors[botId]
      conversation.cursors = cursors
    })
  }

  // Group runs are unattended: the bot's own mode decides what it may do, and anything that would wait for an
  // approval is denied instead of being silently granted full access.
  const groupBotPermissions = (serverKey: string, botId: string): BotRule[] => {
    const bot = botById(serverKey, botId)

    if (!bot) return [{ action: "*", resource: "*", effect: "deny" }]

    return unattendedBotPermissionRules({ tools: bot.tools, permissionMode: bot.permissionMode })
  }

  const syncSessionPermissions = async (ctx: ServerCtx, sessionID: string, permissions: BotRule[]) => {
    const signature = JSON.stringify(permissions)
    if (permissionSignatures.get(sessionID) === signature) return

    await ctx.sdk.api.session.update({ sessionID, permissions })
    permissionSignatures.set(sessionID, signature)
  }

  // A bot always runs with the model configured on the bot itself; groups never override it.
  const syncSessionModel = async (ctx: ServerCtx, sessionID: string, model: BotModelRef | undefined) => {
    if (!model) return
    const signature = `${model.providerID}/${model.modelID}`
    if (modelSignatures.get(sessionID) === signature) return

    await ctx.sdk.api.session.switchModel({
      sessionID,
      model: { providerID: model.providerID, id: model.modelID },
    })
    modelSignatures.set(sessionID, signature)
  }

  // Older group sessions could carry session-level allow-all rules. Reconcile every stored conversation session
  // against the unattended rules as soon as the server is healthy and the bot metadata is available.
  createEffect(() => {
    const connections = global.servers.list()
    if (connections.length === 0) return

    for (const group of state.groups) {
      const conn = connections.find((item) => ServerConnection.key(item) === group.serverKey)
      if (!conn) continue
      const key = ServerConnection.key(conn)
      if (!global.servers.health[key]?.healthy) continue
      const ctx = global.ensureServerCtx(conn)

      for (const conversation of group.conversations) {
        for (const [botId, sessionID] of Object.entries(conversation.sessions)) {
          if (!botById(group.serverKey, botId)) continue
          const permissions = groupBotPermissions(group.serverKey, botId)
          if (permissionSignatures.get(sessionID) === JSON.stringify(permissions)) continue
          void syncSessionPermissions(ctx, sessionID, permissions).catch(() => undefined)
        }
      }
    }
  })

  const setConversationSession = (groupId: string, conversationId: string, botId: string, sessionID: string) => {
    withConversation(groupId, conversationId, (conversation) => {
      conversation.sessions = { ...conversation.sessions, [botId]: sessionID }
    })
  }

  const ensureBotSession = async (
    group: Group,
    conversationId: string,
    ctx: ServerCtx,
    botId: string,
  ): Promise<string> => {
    const latest = currentGroup(group.id) ?? group
    const conversation = latest.conversations.find((item) => item.id === conversationId)
    if (!conversation) throw new Error(language.t("groups.chat.notFound.title"))

    const stored = conversation.sessions[botId]
    const permissions = groupBotPermissions(group.serverKey, botId)
    const storedModel = botById(group.serverKey, botId)?.model
    if (stored) {
      try {
        await syncSessionPermissions(ctx, stored, permissions)
        await syncSessionModel(ctx, stored, storedModel)
        return stored
      } catch (error) {
        if (!isSessionNotFoundError(error, stored)) throw error
        permissionSignatures.delete(stored)
        modelSignatures.delete(stored)
        forgetSession(group.id, conversationId, botId, stored)
      }
    }

    const key = `${group.serverKey}\0${group.id}\0${conversationId}\0${botId}`
    const pending = pendingSessions.get(key)
    if (pending) return pending

    const request = (async () => {
      const fresh = currentGroup(group.id) ?? latest
      const botModel = botById(fresh.serverKey, botId)?.model
      const model = botModel ? { providerID: botModel.providerID, id: botModel.modelID } : undefined
      const created = await ctx.sdk.api.session.create({
        title: `${fresh.name} · ${botName(fresh.serverKey, botId)}`,
        agent: botId,
        ...(model ? { model } : {}),
        location: { directory: fresh.directory },
        metadata: { [GROUP_MARKER]: true, groupId: fresh.id, conversationId, botId },
        permissions,
      })
      permissionSignatures.set(created.id, JSON.stringify(permissions))
      if (botModel) modelSignatures.set(created.id, `${botModel.providerID}/${botModel.modelID}`)
      ctx.data.session.remember(created)
      setConversationSession(fresh.id, conversationId, botId, created.id)
      return created.id
    })()

    pendingSessions.set(key, request)
    try {
      return await request
    } finally {
      pendingSessions.delete(key)
    }
  }

  /**
   * Copies every bot session in a group conversation into fresh sessions, preserving its transcript and group
   * metadata, then swaps the conversation's session map. Old sessions stay on the server like a regular renew.
   */
  const renewConversation = (groupId: string, conversationId: string): Promise<number> => {
    const key = `${groupId}\0${conversationId}`
    const pending = renewingConversations.get(key)
    if (pending) return pending

    const work = (async () => {
      const group = currentGroup(groupId)
      if (!group || !currentConversation(groupId, conversationId)) {
        throw new Error(language.t("groups.chat.notFound.title"))
      }
      const ctx = ctxFor(group.serverKey)
      if (!ctx) throw new Error(language.t("groups.error.offline"))
      if (Object.keys(runtime.running[conversationId] ?? {}).length > 0) {
        throw new Error(language.t("groups.session.renewBusy"))
      }

      // Wait for queued transcript edits and mirrors so the copies see the latest bot session state.
      const removal = removalQueues.get(key)
      if (removal) await removal.catch(() => undefined)
      const queuedBots = Object.keys(currentConversation(groupId, conversationId)?.sessions ?? {})
      await Promise.allSettled(queuedBots.map((botId) => mirrorQueues.get(`${groupId}\0${conversationId}\0${botId}`)))

      const conversation = currentConversation(groupId, conversationId)
      if (!conversation) throw new Error(language.t("groups.chat.notFound.title"))
      if (Object.keys(runtime.running[conversationId] ?? {}).length > 0) {
        throw new Error(language.t("groups.session.renewBusy"))
      }
      const entries = Object.entries(conversation.sessions)
      if (entries.length === 0) return 0

      const results = await Promise.allSettled(
        entries.map(async ([botId, sessionID]) => {
          const exported = await ctx.sdk.api.experimental.session.export({ sessionID })
          const renewed = await ctx.sdk.api.experimental.session.import(buildRenewedSession(exported))
          return { botId, sessionID, renewed }
        }),
      )

      const imported: Array<{ botId: string; sessionID: string; renewed: SessionInfo }> = []
      let failure: unknown
      for (const result of results) {
        if (result.status === "fulfilled") imported.push(result.value)
        else if (failure === undefined) failure = result.reason
      }

      if (failure !== undefined) {
        await Promise.allSettled(imported.map((entry) => ctx.sdk.api.session.remove({ sessionID: entry.renewed.id })))
        throw failure
      }
      if (imported.length === 0) return 0

      const applied: typeof imported = []
      withConversation(groupId, conversationId, (item) => {
        const sessions = { ...item.sessions }
        for (const entry of imported) {
          if (sessions[entry.botId] !== entry.sessionID) continue
          sessions[entry.botId] = entry.renewed.id
          applied.push(entry)
        }
        if (applied.length > 0) item.sessions = sessions
      })

      const unused = imported.filter((entry) => !applied.includes(entry))
      if (unused.length > 0) {
        await Promise.allSettled(unused.map((entry) => ctx.sdk.api.session.remove({ sessionID: entry.renewed.id })))
      }
      if (applied.length === 0) throw new Error(language.t("groups.session.renew.failed.description"))

      for (const entry of applied) {
        permissionSignatures.delete(entry.sessionID)
        modelSignatures.delete(entry.sessionID)
        ctx.data.session.remember(entry.renewed)
        ctx.data.session.message.invalidate(entry.renewed.id)
      }
      await Promise.allSettled(applied.map((entry) => ctx.data.session.message.sync(entry.renewed.id)))

      return applied.length
    })()

    const tracked = work.finally(() => {
      if (renewingConversations.get(key) === tracked) renewingConversations.delete(key)
    })
    renewingConversations.set(key, tracked)
    return tracked
  }

  /** Reads the conversation transcript plus every mapped bot session for a single-file export. */
  const exportConversation = async (
    groupId: string,
    conversationId: string,
  ): Promise<{ filename: string; data: GroupConversationExport }> => {
    const group = currentGroup(groupId)
    const conversation = currentConversation(groupId, conversationId)
    if (!group || !conversation) throw new Error(language.t("groups.chat.notFound.title"))
    const ctx = ctxFor(group.serverKey)
    if (!ctx) throw new Error(language.t("groups.error.offline"))

    const sessions = await Promise.all(
      Object.entries(conversation.sessions).map(async ([botId, sessionID]) => {
        try {
          const exported = await fetchSessionExport({ sessionID, api: ctx.sdk.api })
          return { botId, botName: botName(group.serverKey, botId), info: exported.info, messages: exported.messages }
        } catch (error) {
          if (isSessionNotFoundError(error, sessionID)) return undefined
          throw error
        }
      }),
    )

    const slug = sessionExportFilename({ id: conversation.id, title: conversation.title }).replace(/\.json$/i, "")

    return {
      filename: `group-${slug === conversation.id ? conversation.id : `${slug}-${conversation.id}`}.json`,
      data: {
        group: {
          id: group.id,
          name: group.name,
          description: group.description,
          directory: group.directory,
        },
        conversation: {
          id: conversation.id,
          title: conversation.title,
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
        },
        messages: [...conversation.messages],
        sessions: sessions.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined),
      },
    }
  }

  const setCursor = (groupId: string, conversationId: string, botId: string, cursor: string) => {
    withConversation(groupId, conversationId, (conversation) => {
      if (conversation.cursors[botId] === cursor) return
      conversation.cursors = { ...conversation.cursors, [botId]: cursor }
    })
  }

  const clearCursor = (groupId: string, conversationId: string, botId: string) => {
    withConversation(groupId, conversationId, (conversation) => {
      if (!(botId in conversation.cursors)) return
      const cursors = { ...conversation.cursors }
      delete cursors[botId]
      conversation.cursors = cursors
    })
  }

  const queueMirror = (key: string, work: () => Promise<void>): Promise<void> => {
    const previous = mirrorQueues.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(work)
    const tracked = next
      .catch(() => undefined)
      .finally(() => {
        if (mirrorQueues.get(key) === tracked) mirrorQueues.delete(key)
      })
    mirrorQueues.set(key, tracked)
    return next
  }

  const mirrorSyntheticInput = (
    group: Group,
    conversationId: string,
    botId: string,
    entry: GroupMessage,
    roster: readonly RosterEntry[],
  ) => {
    const line = groupMessageLine(entry, roster)
    if (!line) return undefined

    const authorId = entry.botId
    const taskFrom = entry.kind === "task" && entry.parent ? nameOf(roster, entry.parent) : undefined
    return {
      id: mirrorMessageId(conversationId, entry.id, botId),
      text: line.text,
      description: line.description,
      metadata: {
        [GROUP_MARKER]: true,
        groupId: group.id,
        conversationId,
        botId,
        messageId: entry.id,
        kind: entry.kind,
        ...(entry.kind === "user"
          ? {}
          : {
              authorBotId: authorId ?? "unknown",
              authorName: authorId ? nameOf(roster, authorId) : "Bot",
              body: entry.text,
              ...(taskFrom ? { taskFrom } : {}),
            }),
      },
    }
  }

  /** Appends every group message this bot has not seen yet to its own session as background synthetic notices. */
  const mirrorToBot = (group: Group, conversationId: string, botId: string, ctx: ServerCtx): Promise<void> => {
    const key = `${group.id}\0${conversationId}\0${botId}`
    return queueMirror(key, async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const latest = currentGroup(group.id)
        const conversation = latest?.conversations.find((item) => item.id === conversationId)
        if (!latest || !conversation) return
        if (!latest.bots.some((ref) => ref.botId === botId)) return

        const sessionID = await ensureBotSession(latest, conversationId, ctx, botId)
        const messages = [...conversation.messages]
        const cursor = conversation.cursors[botId]
        const plan = planMirrorBatch({ messages, cursor, selfBotId: botId })
        if (plan.entries.length === 0) {
          if (plan.cursor && plan.cursor !== cursor) setCursor(latest.id, conversationId, botId, plan.cursor)
          return
        }

        const roster = rosterFor(latest)
        try {
          for (const entry of plan.entries) {
            const payload = mirrorSyntheticInput(latest, conversationId, botId, entry, roster)
            if (!payload) {
              setCursor(latest.id, conversationId, botId, entry.id)
              continue
            }
            await ctx.sdk.api.session.synthetic({
              sessionID,
              ...payload,
              resume: false,
            })
            // Advance the cursor only after the synthetic message is durably admitted.
            setCursor(latest.id, conversationId, botId, entry.id)
          }
        } catch (error) {
          if (attempt === 0 && isSessionNotFoundError(error, sessionID)) {
            permissionSignatures.delete(sessionID)
            modelSignatures.delete(sessionID)
            forgetSession(latest.id, conversationId, botId, sessionID)
            continue
          }
          throw error
        }

        const after = currentConversation(latest.id, conversationId)
        if (plan.cursor && after && after.cursors[botId] !== plan.cursor) {
          setCursor(latest.id, conversationId, botId, plan.cursor)
        }
        return
      }
    })
  }

  /** Mirrors new group messages to every bot session without waking any bot. */
  const mirrorToAll = (group: Group, conversationId: string) => {
    const latest = currentGroup(group.id)
    if (!latest) return
    const ctx = ctxFor(latest.serverKey)
    if (!ctx) return
    if (!latest.conversations.some((conversation) => conversation.id === conversationId)) return

    for (const ref of latest.bots) {
      void mirrorToBot(latest, conversationId, ref.botId, ctx).catch(() => undefined)
    }
  }

  const appendMirrored = (group: Group, conversationId: string, message: GroupMessage) => {
    appendMessage(group.id, conversationId, message)
    if (isMirrorableGroupMessage(message)) mirrorToAll(group, conversationId)
  }

  /**
   * Removes the trace of deleted/reverted group messages from every bot session. Each session is cut from its first
   * message derived from the removed span, then any surviving messages after a single-message delete are mirrored again.
   */
  const syncSessionsAfterRemoval = async (input: {
    group: Group
    conversationId: string
    oldMessages: readonly GroupMessage[]
    newMessages: readonly GroupMessage[]
    start: number
    end: number
  }) => {
    const latest = currentGroup(input.group.id)
    if (!latest) return
    const ctx = ctxFor(latest.serverKey)
    if (!ctx) return
    const conversation = currentConversation(latest.id, input.conversationId)
    if (!conversation) return

    const api = ctx.sdk.api
    const removed = input.oldMessages.slice(input.start, input.end)
    if (removed.length === 0) return
    const removedIds = new Set(removed.map((message) => message.id))
    const newIds = new Set(input.newMessages.map((message) => message.id))
    const anchor = input.oldMessages[input.start - 1]?.id
    const tail = input.newMessages.slice(input.start)
    const failures: string[] = []
    const botIds = new Set([...Object.keys(conversation.sessions), ...latest.bots.map((ref) => ref.botId)])

    await Promise.all(
      [...botIds].map((botId) =>
        queueMirror(`${latest.id}\0${input.conversationId}\0${botId}`, async () => {
          // Resolved inside the queue so a mirror that was still creating the session runs first.
          const sessionID = currentConversation(latest.id, input.conversationId)?.sessions[botId]
          if (!sessionID) return

          try {
            await cancelRemovedInbox(api, sessionID, removedIds)
            const messages = await collectSessionMessages(api, sessionID)
            const boundary = findRemovalBoundary(messages, removed, removedIds, botId)
            if (!boundary) {
              // The removed span never reached this session; only rewind a cursor left pointing inside it.
              const cursor = currentConversation(latest.id, input.conversationId)?.cursors[botId]
              if (!cursor || newIds.has(cursor)) return
              if (anchor) setCursor(latest.id, input.conversationId, botId, anchor)
              else clearCursor(latest.id, input.conversationId, botId)
              return
            }

            if (!(await cutSessionFrom(api, sessionID, boundary.id))) return
            if (anchor) setCursor(latest.id, input.conversationId, botId, anchor)
            else clearCursor(latest.id, input.conversationId, botId)

            // Rebuild the surviving tail as context, including this bot's own replies whose turns were cut above.
            for (const entry of tail) {
              const current = currentGroup(latest.id)
              if (!current) return
              if (isMirrorableGroupMessage(entry)) {
                const payload = mirrorSyntheticInput(current, input.conversationId, botId, entry, rosterFor(current))
                if (payload) {
                  try {
                    await api.session.synthetic({ sessionID, ...payload, resume: false })
                  } catch (error) {
                    if (errorName(error) !== "ConflictError") throw error
                  }
                }
              }
              setCursor(latest.id, input.conversationId, botId, entry.id)
            }
          } catch (error) {
            if (isSessionNotFoundError(error, sessionID)) {
              permissionSignatures.delete(sessionID)
              modelSignatures.delete(sessionID)
              forgetSession(latest.id, input.conversationId, botId, sessionID)
              return
            }
            failures.push(formatServerError(error, language.t, language.t("groups.error.replyFailed")))
          }
        }),
      ),
    )

    const current = currentGroup(latest.id)
    if (failures.length > 0 && current?.conversations.some((item) => item.id === input.conversationId)) {
      appendSystem(current.id, input.conversationId, language.t("groups.message.syncFailed", { error: failures[0]! }))
    }
  }

  const queueRemoval = (key: string, work: () => Promise<void>): Promise<void> => {
    const previous = removalQueues.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(work)
    const tracked = next
      .catch(() => undefined)
      .finally(() => {
        if (removalQueues.get(key) === tracked) removalQueues.delete(key)
      })
    removalQueues.set(key, tracked)
    return next
  }

  /** Deletes one message block (or a suffix on revert) from the transcript and from every bot session. */
  const trimConversation = (
    groupId: string,
    conversationId: string,
    messageId: string,
    mode: "delete" | "revert",
  ): Promise<void> => {
    const queued = queueRemoval(`${groupId}\0${conversationId}`, async () => {
      const group = currentGroup(groupId)
      const conversation = currentConversation(groupId, conversationId)
      if (!group || !conversation) return
      if (!conversation.messages.some((message) => message.id === messageId)) return

      // Stop in-flight replies first so nothing writes into the removed span while it is trimmed from bot sessions.
      await interruptConversation(group, conversationId)
      const fresh = currentConversation(groupId, conversationId)
      if (!fresh) return

      const oldMessages = [...fresh.messages]
      const index = oldMessages.findIndex((message) => message.id === messageId)
      if (index < 0) return
      const start = index
      const end = mode === "revert" ? oldMessages.length : deleteBlockEnd(oldMessages, index)
      const newMessages = [...oldMessages.slice(0, start), ...oldMessages.slice(end)]

      withConversation(groupId, conversationId, (item) => {
        item.messages = newMessages
        item.updatedAt = Date.now()
      })

      await syncSessionsAfterRemoval({
        group: currentGroup(groupId) ?? group,
        conversationId,
        oldMessages,
        newMessages,
        start,
        end,
      })
    })
    return queued.catch(() => undefined)
  }

  const latestMessageIds = async (api: HadryCodeClient, sessionID: string) => {
    try {
      const page = await api.message.list({ sessionID, order: "desc", limit: TURN_WINDOW })
      return new Set(page.data.map((message) => message.id))
    } catch {
      return new Set<string>()
    }
  }

  const waitForTurn = async (
    api: HadryCodeClient,
    sessionID: string,
    baseline: ReadonlySet<string>,
    signal: AbortSignal,
  ): Promise<BotRunResult> => {
    const deadline = Date.now() + MAX_WAIT_MS
    let failures = 0

    while (!signal.aborted) {
      try {
        const page = await api.message.list({ sessionID, order: "desc", limit: TURN_WINDOW })
        if (signal.aborted) return undefined
        failures = 0
        const fresh = page.data.filter((message) => !baseline.has(message.id))
        const idle = fresh.find((message) => message.type === "idle")

        if (idle) {
          const assistants = fresh
            .filter((message): message is SessionMessageAssistant => message.type === "assistant")
            .toReversed()
            .map((message) => assistantText(message))
            .filter((text) => text.length > 0)
          const text = assistants.at(-1) ?? ""

          if (idle.outcome === "failed") {
            const error = idle.error
              ? formatServerError(idle.error, language.t, language.t("groups.error.replyFailed"))
              : language.t("groups.error.replyFailed")
            return { text, error }
          }

          if (idle.outcome === "interrupted") {
            return signal.aborted ? undefined : { text, error: language.t("groups.error.interrupted") }
          }

          return { text }
        }
      } catch (error) {
        if (signal.aborted) return undefined

        if (isSessionNotFoundError(error, sessionID)) {
          return { text: "", error: formatServerError(error, language.t, language.t("groups.error.replyFailed")) }
        }

        failures++

        if (failures >= MAX_POLL_FAILURES) {
          return { text: "", error: formatServerError(error, language.t, language.t("groups.error.replyFailed")) }
        }
      }

      if (Date.now() > deadline) return { text: "", error: language.t("groups.error.timeout") }

      await sleep(POLL_MS, signal)
    }

    return undefined
  }

  const runBotPrompt = async (input: {
    group: Group
    conversationId: string
    ctx: ServerCtx
    botId: string
    prompt: string
    kind: "message" | "task" | "peer" | "review"
    parent?: string
    displayText?: string
    /** Group message this prompt originates from (the user message or the teammate reply that triggered it). */
    sourceMessageId?: string
    /** Group message id that will carry this run's reply, letting removals find and drop the prompt with it. */
    replyMessageId?: string
    signal: AbortSignal
  }): Promise<BotRunResult> => {
    const { group, conversationId, ctx, botId, signal } = input
    const api = ctx.sdk.api

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) return undefined

      // Catch up this bot's mirrored transcript before prompting; the prompt itself carries no old history.
      await mirrorToBot(group, conversationId, botId, ctx)
      if (signal.aborted) return undefined

      const conversation = currentConversation(group.id, conversationId)
      if (!conversation) return undefined
      const sessionID = conversation.sessions[botId] ?? (await ensureBotSession(group, conversationId, ctx, botId))
      if (signal.aborted) return undefined

      const baseline = await latestMessageIds(api, sessionID)
      if (signal.aborted) return undefined

      try {
        await api.session.prompt({
          sessionID,
          text: input.prompt,
          metadata: {
            [GROUP_MARKER]: true,
            groupId: group.id,
            conversationId,
            botId,
            kind: input.kind,
            ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
            ...(input.replyMessageId ? { replyMessageId: input.replyMessageId } : {}),
            ...(input.parent ? { parentBot: input.parent } : {}),
            ...(input.kind === "message" && input.displayText !== undefined
              ? { displayText: input.displayText, comments: [], attachments: [] }
              : {}),
          },
        })
      } catch (error) {
        if (attempt === 0 && isSessionNotFoundError(error, sessionID)) {
          permissionSignatures.delete(sessionID)
          modelSignatures.delete(sessionID)
          forgetSession(group.id, conversationId, botId, sessionID)
          continue
        }

        throw error
      }

      return waitForTurn(api, sessionID, baseline, signal)
    }

    return undefined
  }

  const groupPrompt = (
    group: Group,
    roster: readonly RosterEntry[],
    botId: string,
    userText: string,
    running: readonly string[],
  ) => {
    return buildGroupPrompt({ groupName: group.name, roster, botId, userText, running })
  }

  const enqueueBotTask = (
    group: Group,
    conversationId: string,
    botId: string,
    task: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> => {
    const key = `${group.serverKey}\0${group.id}\0${conversationId}\0${botId}`
    let runtimeEntry = runtimes.get(key)

    if (!runtimeEntry) {
      runtimeEntry = { pending: 0, epoch: 0, chain: Promise.resolve() }
      runtimes.set(key, runtimeEntry)
    }

    const runner = runtimeEntry
    const epoch = runner.epoch
    runner.pending++
    setRunning(conversationId, botId, true)

    const run = async () => {
      if (runner.epoch !== epoch) return

      const controller = new AbortController()
      runner.controller = controller

      try {
        await task(controller.signal)
      } catch {
        // Task failures are reported as messages by the task itself.
      } finally {
        if (runner.controller === controller) runner.controller = undefined
      }
    }

    const result = runner.chain.then(run).finally(() => {
      // A stopped epoch cleared the queue and running state already; never let its abandoned tasks touch a newer run.
      if (runner.epoch !== epoch) return
      runner.pending--
      if (runner.pending <= 0) {
        runner.pending = 0
        setRunning(conversationId, botId, false)
      }
    })
    runner.chain = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  const executeBotRun = async (input: {
    group: Group
    conversationId: string
    botId: string
    prompt: string
    kind: "message" | "task" | "peer" | "review"
    parent?: string
    displayText?: string
    sourceMessageId?: string
    signal: AbortSignal
  }): Promise<BotRunResult> => {
    const { group, conversationId, botId, kind, parent, signal } = input
    const replyMessageId = groupMessageId()

    if (signal.aborted) return undefined

    const ctx = ctxFor(group.serverKey)
    if (!ctx) {
      appendMessage(group.id, conversationId, {
        id: replyMessageId,
        kind: kind === "task" ? "task" : "bot",
        botId,
        ...(parent ? { parent } : {}),
        text: "",
        status: "error",
        error: language.t("groups.error.offline"),
        at: Date.now(),
      })
      return undefined
    }

    let result: BotRunResult

    try {
      result = await runBotPrompt({
        group,
        conversationId,
        ctx,
        botId,
        prompt: input.prompt,
        kind,
        ...(parent ? { parent } : {}),
        ...(input.displayText !== undefined ? { displayText: input.displayText } : {}),
        ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
        replyMessageId,
        signal,
      })
    } catch (error) {
      if (signal.aborted) return undefined

      appendMessage(group.id, conversationId, {
        id: replyMessageId,
        kind: kind === "task" ? "task" : "bot",
        botId,
        ...(parent ? { parent } : {}),
        text: "",
        status: "error",
        error: formatServerError(error, language.t, language.t("groups.error.replyFailed")),
        at: Date.now(),
      })
      return undefined
    }

    if (!result || signal.aborted) return undefined

    const roster = rosterFor(currentGroup(group.id) ?? group)
    const parsed = extractBotBtw({ text: result.text, bots: roster, from: botId })
    const messageKind: GroupMessageKind = kind === "task" ? "task" : "bot"
    const text = parsed.text || (result.error ? "" : language.t("groups.message.empty"))
    appendMirrored(group, conversationId, {
      id: replyMessageId,
      kind: messageKind,
      botId,
      ...(parent ? { parent } : {}),
      text,
      ...(result.error ? { status: "error", error: result.error } : {}),
      at: Date.now(),
    })

    return {
      text: parsed.text,
      messageId: replyMessageId,
      ...(result.error ? { error: result.error } : {}),
      ...(parsed.messages.length > 0 && !result.error ? { btw: parsed.messages } : {}),
    }
  }

  const dispatchToBot = (input: {
    group: Group
    conversationId: string
    roster: readonly RosterEntry[]
    botId: string
    prompt: string
    kind: "message" | "task" | "peer"
    parent?: string
    displayText?: string
    sourceMessageId?: string
    turn: MentionTurn
  }): Promise<void> => {
    const { group, conversationId, roster, botId, kind, parent, turn } = input

    return enqueueBotTask(group, conversationId, botId, async (signal) => {
      const result = await executeBotRun({
        group,
        conversationId,
        botId,
        prompt: input.prompt,
        kind,
        ...(parent ? { parent } : {}),
        ...(input.displayText !== undefined ? { displayText: input.displayText } : {}),
        ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
        signal,
      })
      if (!result || signal.aborted) return

      if (kind === "task") {
        // A delegated task ends with the delegating bot reviewing the reply and reporting back to the user.
        if (!parent || parent === botId || !roster.some((entry) => entry.id === parent)) return
        void enqueueBotTask(group, conversationId, parent, async (reviewSignal) => {
          const prompt = buildReviewPrompt({
            groupName: group.name,
            roster,
            botId: parent,
            helperId: botId,
            userText: turn.userText,
            reply: result.text,
            ...(result.error ? { error: result.error } : {}),
          })
          await executeBotRun({
            group,
            conversationId,
            botId: parent,
            prompt,
            kind: "review",
            ...(result.messageId ? { sourceMessageId: result.messageId } : {}),
            signal: reviewSignal,
          })
        })
        return
      }

      if (result.error) return

      // Every explicit @mention of a teammate delivers the bot's message: addressed bots get a peer reply turn,
      // new bots get a delegated task. The shared budget stops endless bot-to-bot ping-pong.
      const plan = planMentionDeliveries({
        text: result.text,
        bots: roster,
        from: botId,
        engaged: turn.engaged,
        budget: GROUP_MENTION_MAX_DELIVERIES - turn.deliveries,
      })

      // Quick <btw> notes are delivered like peer messages and share the same per-turn budget.
      let remaining = GROUP_MENTION_MAX_DELIVERIES - turn.deliveries - plan.targets.length
      let limitReached = plan.limitReached
      const notes: BotBtwMessage[] = []
      for (const note of result.btw ?? []) {
        if (note.botId === botId || !roster.some((entry) => entry.id === note.botId)) continue
        if (remaining <= 0) {
          limitReached = true
          break
        }
        remaining--
        notes.push(note)
      }

      if (limitReached && !turn.limitReached) {
        turn.limitReached = true
        appendSystem(group.id, conversationId, language.t("groups.mention.limit"))
      }

      const busyNow = (id: string) => runtime.running[conversationId]?.[id] === true

      for (const target of plan.targets) {
        turn.deliveries++
        turn.engaged.add(target.botId)

        if (target.mode === "peer") {
          void dispatchToBot({
            group,
            conversationId,
            roster,
            botId: target.botId,
            prompt: buildPeerPrompt({
              groupName: group.name,
              roster,
              botId: target.botId,
              from: botId,
              message: result.text,
              busy: busyNow(target.botId),
            }),
            kind: "peer",
            ...(result.messageId ? { sourceMessageId: result.messageId } : {}),
            turn,
          })
          continue
        }

        appendSystem(
          group.id,
          conversationId,
          language.t("groups.task.delegated", { from: nameOf(roster, botId), to: nameOf(roster, target.botId) }),
        )
        void dispatchToBot({
          group,
          conversationId,
          roster,
          botId: target.botId,
          prompt: buildTaskPrompt({
            groupName: group.name,
            roster,
            botId: target.botId,
            from: botId,
            request: result.text,
            userText: turn.userText,
          }),
          kind: "task",
          parent: botId,
          ...(result.messageId ? { sourceMessageId: result.messageId } : {}),
          turn,
        })
      }

      for (const note of notes) {
        turn.deliveries++
        turn.engaged.add(note.botId)
        void dispatchToBot({
          group,
          conversationId,
          roster,
          botId: note.botId,
          prompt: buildPeerPrompt({
            groupName: group.name,
            roster,
            botId: note.botId,
            from: botId,
            message: note.text,
            busy: busyNow(note.botId),
          }),
          kind: "peer",
          ...(result.messageId ? { sourceMessageId: result.messageId } : {}),
          turn,
        })
      }
    })
  }

  const sendMessage = async (groupId: string, rawText: string) => {
    const text = rawText.trim()
    if (!text) return
    let group = currentGroup(groupId)
    if (!group) return
    let conversation: GroupConversation | undefined = activeConversation(group.conversations)
    if (!conversation) return

    // Hold new sends until an in-flight renewal swaps in the fresh bot sessions.
    const pendingRenew = renewingConversations.get(`${groupId}\0${conversation.id}`)
    if (pendingRenew) {
      await pendingRenew.catch(() => undefined)
      group = currentGroup(groupId)
      conversation = group ? activeConversation(group.conversations) : undefined
      if (!group || !conversation) return
    }

    const conversationId = conversation.id
    const userMessageId = groupMessageId()

    appendMessage(group.id, conversationId, { id: userMessageId, kind: "user", text, at: Date.now() })

    const command = parseGroupCommand(text)
    if (command) {
      await handleCommand(group, conversationId, command)
      return
    }

    if (text.startsWith("/")) {
      appendSystem(group.id, conversationId, language.t("groups.command.unknown", { command: text.split(/\s/, 1)[0] }))
      return
    }

    // Every bot's session mirrors the new human message (only the addressed bots are woken below).
    mirrorToAll(group, conversationId)

    if (!ctxFor(group.serverKey)) {
      appendSystem(group.id, conversationId, language.t("groups.error.offline"))
      return
    }

    const roster = rosterFor(group)
    const route = routeGroupMessage(text, roster)
    if (route.mode === "none") {
      appendSystem(group.id, conversationId, language.t("groups.error.noBots"))
      return
    }

    const turn: MentionTurn = {
      userText: text,
      engaged: new Set(route.targets),
      deliveries: 0,
      limitReached: false,
    }
    const running = Object.keys(runtime.running[conversationId] ?? {})
    const epoch = conversationEpochs.get(conversationId) ?? 0

    // Every addressed bot answers in parallel; each keeps its own isolated session and sees teammates' replies
    // as they land. A conversation reset/delete bumps the epoch and abandons any dispatch still starting up.
    void Promise.all(
      route.targets.map(async (botId) => {
        if ((conversationEpochs.get(conversationId) ?? 0) !== epoch) return
        const latest = currentGroup(group.id)
        const latestConversation = latest?.conversations.find((item) => item.id === conversationId)
        if (!latest || !latestConversation) return
        const latestRoster = rosterFor(latest)
        await dispatchToBot({
          group: latest,
          conversationId,
          roster: latestRoster,
          botId,
          prompt: groupPrompt(latest, latestRoster, botId, text, running),
          kind: "message",
          displayText: text,
          sourceMessageId: userMessageId,
          turn,
        })
      }),
    )
  }

  const createGroup = (input: {
    serverKey: string
    name: string
    description?: string
    directory: string
    bots: GroupBotRef[]
  }): Group => {
    const now = Date.now()
    const id = nextGroupId(
      input.name,
      state.groups.map((group) => group.id),
    )
    const group: Group = {
      id,
      serverKey: input.serverKey,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      directory: input.directory,
      bots: input.bots.map((bot) => ({ botId: bot.botId })),
      conversations: [
        {
          id: groupConversationId(),
          title: language.t("groups.conversation.defaultTitle", { number: 1 }),
          sessions: {},
          cursors: {},
          messages: [],
          createdAt: now,
          updatedAt: now,
          active: true,
        },
      ],
      createdAt: now,
      updatedAt: now,
    }

    setState("groups", (groups) => [...groups, group])
    return group
  }

  const updateGroup = (
    id: string,
    patch: { name: string; description?: string; directory: string; bots: GroupBotRef[] },
  ): Group | undefined => {
    const current = currentGroup(id)
    if (!current) return undefined

    const nextBots = patch.bots.map((bot) => ({ botId: bot.botId }))
    const directoryChanged = patch.directory !== current.directory
    const ctx = ctxFor(current.serverKey)

    const nextConversations = current.conversations.map((conversation) => {
      const sessions: Record<string, string> = {}
      const cursors: Record<string, string> = {}
      const removed: string[] = []

      for (const [botId, sessionID] of Object.entries(conversation.sessions)) {
        const next = nextBots.find((bot) => bot.botId === botId)
        const changed = directoryChanged || !next

        if (changed) {
          removed.push(sessionID)
          continue
        }

        sessions[botId] = sessionID
        const cursor = conversation.cursors[botId]
        if (cursor) cursors[botId] = cursor
      }

      if (ctx) {
        for (const sessionID of removed) {
          void ctx.sdk.api.session.remove({ sessionID }).catch(() => undefined)
        }
      }

      return { ...conversation, sessions, cursors }
    })

    const next: Group = {
      ...current,
      name: patch.name.trim(),
      description: patch.description?.trim() ?? "",
      directory: patch.directory,
      bots: nextBots,
      conversations: nextConversations,
      updatedAt: Date.now(),
    }
    const index = state.groups.findIndex((group) => group.id === id)
    if (index >= 0) {
      setState(
        "groups",
        produce((groups) => {
          groups[index] = next
        }),
      )
    }
    return next
  }

  const removeGroup = async (id: string) => {
    const group = currentGroup(id)
    if (!group) return

    stopAllRuntimes(group)
    const ctx = ctxFor(group.serverKey)
    const sessions = group.conversations.flatMap((conversation) => Object.values(conversation.sessions))

    setState(
      "groups",
      state.groups.filter((item) => item.id !== id),
    )

    if (!ctx) return
    await Promise.allSettled(sessions.map((sessionID) => ctx.sdk.api.session.remove({ sessionID })))
  }

  const stopConversation = async (groupId: string, conversationId: string) => {
    const group = currentGroup(groupId)
    if (!group) return

    await interruptConversation(group, conversationId)
  }

  const stopGroup = async (groupId: string) => {
    const group = currentGroup(groupId)
    if (!group) return

    await Promise.all(group.conversations.map((conversation) => interruptConversation(group, conversation.id)))
  }

  const conversations = (groupId: string) => {
    const group = currentGroup(groupId)

    return group ? [...group.conversations].sort((left, right) => left.createdAt - right.createdAt) : []
  }

  const activeConversationId = (groupId: string) => {
    const group = currentGroup(groupId)

    return group ? activeConversation(group.conversations)?.id : undefined
  }

  const messages = (groupId: string, conversationId?: string) => {
    const group = currentGroup(groupId)
    if (!group) return []
    const conversation = conversationId
      ? group.conversations.find((item) => item.id === conversationId)
      : activeConversation(group.conversations)

    return conversation?.messages ?? []
  }

  const createConversation = (groupId: string): GroupConversation | undefined => {
    const group = currentGroup(groupId)
    if (!group) return undefined

    const now = Date.now()
    const conversation: GroupConversation = {
      id: groupConversationId(),
      title: language.t("groups.conversation.defaultTitle", {
        number: nextConversationNumber(group.conversations.map((item) => item.title)),
      }),
      sessions: {},
      cursors: {},
      messages: [],
      createdAt: now,
      updatedAt: now,
      active: true,
    }

    withGroup(groupId, (draft) => {
      for (const item of draft.conversations) delete item.active
      draft.conversations = [...draft.conversations, conversation]
      draft.updatedAt = now
    })
    return conversation
  }

  const selectConversation = (groupId: string, conversationId: string) => {
    withGroup(groupId, (group) => {
      if (!group.conversations.some((item) => item.id === conversationId)) return
      for (const item of group.conversations) {
        if (item.id === conversationId) item.active = true
        else delete item.active
      }
    })
  }

  const renameConversation = (groupId: string, conversationId: string, title: string) => {
    const next = title.trim().slice(0, 120)
    if (!next) return
    const now = Date.now()

    withGroup(groupId, (group) => {
      const conversation = group.conversations.find((item) => item.id === conversationId)
      if (!conversation) return
      conversation.title = next
      conversation.updatedAt = now
      group.updatedAt = now
    })
  }

  const removeConversation = async (groupId: string, conversationId: string) => {
    const group = currentGroup(groupId)
    const conversation = group?.conversations.find((item) => item.id === conversationId)
    if (!group || !conversation) return

    stopConversationRuntimes(group, conversationId)
    const ctx = ctxFor(group.serverKey)
    const sessions = Object.values(conversation.sessions)
    const now = Date.now()

    withGroup(groupId, (draft) => {
      const index = draft.conversations.findIndex((item) => item.id === conversationId)
      if (index < 0) return
      const wasActive = draft.conversations[index]?.active === true
      draft.conversations.splice(index, 1)

      if (draft.conversations.length > 0 && (wasActive || !draft.conversations.some((item) => item.active === true))) {
        for (const item of draft.conversations) delete item.active
        const next = draft.conversations[Math.min(index, draft.conversations.length - 1)]
        if (next) next.active = true
      }
      draft.updatedAt = now
    })

    if (!ctx) return
    await Promise.allSettled(sessions.map((sessionID) => ctx.sdk.api.session.remove({ sessionID })))
  }

  const isRunning = (groupId: string, botId: string, conversationId?: string) => {
    const group = currentGroup(groupId)
    const target = conversationId ?? (group ? activeConversation(group.conversations)?.id : undefined)

    return target ? runtime.running[target]?.[botId] === true : false
  }

  const anyRunning = (groupId: string, conversationId?: string) => {
    if (conversationId !== undefined) return Object.keys(runtime.running[conversationId] ?? {}).length > 0
    const group = currentGroup(groupId)
    if (!group) return false

    return group.conversations.some((conversation) => Object.keys(runtime.running[conversation.id] ?? {}).length > 0)
  }

  return {
    state,
    runtime,
    group: currentGroup,
    groupsFor(serverKey: string) {
      return state.groups
        .filter((group) => group.serverKey === serverKey)
        .slice()
        .sort((left, right) => right.updatedAt - left.updatedAt)
    },
    conversations,
    activeConversationId,
    messages,
    createConversation,
    selectConversation,
    renameConversation,
    removeConversation,
    renewConversation,
    exportConversation,
    isRunning,
    anyRunning,
    botName,
    createGroup,
    updateGroup,
    removeGroup,
    sendMessage,
    removeMessage(groupId: string, conversationId: string, messageId: string) {
      return trimConversation(groupId, conversationId, messageId, "delete")
    },
    revertToMessage(groupId: string, conversationId: string, messageId: string) {
      return trimConversation(groupId, conversationId, messageId, "revert")
    },
    stopGroup,
    stopConversation,
  }
}

export const { use: useGroups, provider: GroupsProvider } = createSimpleContext({
  name: "Groups",
  gate: false,
  init: groupsContext,
})
