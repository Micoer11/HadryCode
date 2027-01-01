export * as ConversationTools from "./conversation.js"

import { ToolFailure } from "@hadrycode/ai/effect"
import type { Context } from "@hadrycode/plugin/effect/plugin"
import { Agent } from "@hadrycode/schema/agent"
import { Model } from "@hadrycode/schema/model"
import { optional } from "@hadrycode/schema/schema"
import { DateTime, Effect, Schema } from "effect"
import { Permission } from "../../permission.js"
import { Project } from "../../project.js"
import { Session } from "../../session.js"
import { SessionMessage } from "../../session/message.js"

const MAX_SESSIONS = 500
const MAX_SEARCH_SESSIONS = 100
const MAX_SEARCH_MESSAGES_PER_SESSION = 2000
const MAX_DIGEST_MESSAGES = 2000
const PAGE_SIZE = 100

const MessageType = Schema.Literals([
  "agent-switched",
  "model-switched",
  "location-switched",
  "user",
  "synthetic",
  "system",
  "skill",
  "shell",
  "assistant",
  "compaction",
  "idle",
])
type MessageType = typeof MessageType.Type

const DefaultMessageTypes: ReadonlyArray<MessageType> = ["user", "assistant", "compaction"]

export interface ToolCallView extends Schema.Schema.Type<typeof ToolCallView> {}
export const ToolCallView = Schema.Struct({
  name: Schema.String,
  status: Schema.Literals(["streaming", "running", "completed", "error"]),
}).annotate({ identifier: "ConversationTools.ToolCallView" })

export interface ConversationSummary extends Schema.Schema.Type<typeof ConversationSummary> {}
export const ConversationSummary = Schema.Struct({
  sessionID: Session.ID,
  title: Schema.String,
  projectID: Project.ID,
  projectLabel: Schema.String,
  parentID: Session.ID.pipe(optional),
  archived: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  model: Model.Ref.pipe(optional),
  agent: Agent.ID.pipe(optional),
}).annotate({ identifier: "ConversationTools.ConversationSummary" })

export interface MessageView extends Schema.Schema.Type<typeof MessageView> {}
export const MessageView = Schema.Struct({
  id: SessionMessage.ID,
  type: MessageType,
  createdAt: Schema.String,
  completedAt: Schema.String.pipe(optional),
  text: Schema.String,
  textLength: Schema.Int,
  truncated: Schema.Boolean,
  agent: Agent.ID.pipe(optional),
  model: Model.Ref.pipe(optional),
  finish: Schema.String.pipe(optional),
  tools: Schema.Array(ToolCallView).pipe(optional),
}).annotate({ identifier: "ConversationTools.MessageView" })

export interface SearchMatch extends Schema.Schema.Type<typeof SearchMatch> {}
export const SearchMatch = Schema.Struct({
  sessionID: Session.ID,
  title: Schema.String,
  projectID: Project.ID,
  projectLabel: Schema.String,
  messageID: SessionMessage.ID.pipe(optional),
  messageType: MessageType.pipe(optional),
  createdAt: Schema.String.pipe(optional),
  model: Model.Ref.pipe(optional),
  titleMatch: Schema.Boolean,
  snippet: Schema.String,
}).annotate({ identifier: "ConversationTools.SearchMatch" })

export interface ListOutput extends Schema.Schema.Type<typeof ListOutput> {}
export const ListOutput = Schema.Struct({
  conversations: Schema.Array(ConversationSummary),
  total: Schema.Int,
  truncated: Schema.Boolean,
}).annotate({ identifier: "ConversationTools.ListOutput" })

export interface SearchOutput extends Schema.Schema.Type<typeof SearchOutput> {}
export const SearchOutput = Schema.Struct({
  query: Schema.String,
  matches: Schema.Array(SearchMatch),
  scannedConversations: Schema.Int,
  truncated: Schema.Boolean,
}).annotate({ identifier: "ConversationTools.SearchOutput" })

export interface MessagesOutput extends Schema.Schema.Type<typeof MessagesOutput> {}
export const MessagesOutput = Schema.Struct({
  conversation: ConversationSummary,
  messages: Schema.Array(MessageView),
  next: SessionMessage.ID.pipe(optional).annotate({
    description: "Pass as `before` to read older messages.",
  }),
  hasMore: Schema.Boolean,
}).annotate({ identifier: "ConversationTools.MessagesOutput" })

export interface ReadTextOutput extends Schema.Schema.Type<typeof ReadTextOutput> {}
export const ReadTextOutput = Schema.Struct({
  sessionID: Session.ID,
  messageID: SessionMessage.ID,
  type: MessageType,
  createdAt: Schema.String,
  completedAt: Schema.String.pipe(optional),
  model: Model.Ref.pipe(optional),
  offset: Schema.Int,
  limit: Schema.Int,
  text: Schema.String,
  textLength: Schema.Int,
  next: Schema.Int.pipe(optional).annotate({
    description: "Pass as `offset` to continue reading.",
  }),
}).annotate({ identifier: "ConversationTools.ReadTextOutput" })

export interface DigestExcerpt extends Schema.Schema.Type<typeof DigestExcerpt> {}
export const DigestExcerpt = Schema.Struct({
  messageID: SessionMessage.ID,
  createdAt: Schema.String,
  text: Schema.String,
  textLength: Schema.Int,
  truncated: Schema.Boolean,
  model: Model.Ref.pipe(optional),
}).annotate({ identifier: "ConversationTools.DigestExcerpt" })

export interface ToolUsage extends Schema.Schema.Type<typeof ToolUsage> {}
export const ToolUsage = Schema.Struct({
  name: Schema.String,
  count: Schema.Int,
}).annotate({ identifier: "ConversationTools.ToolUsage" })

export interface ConversationDigest extends Schema.Schema.Type<typeof ConversationDigest> {}
export const ConversationDigest = Schema.Struct({
  conversation: ConversationSummary,
  messageCount: Schema.Int,
  userMessageCount: Schema.Int,
  assistantMessageCount: Schema.Int,
  compactionCount: Schema.Int,
  firstAt: Schema.String.pipe(optional),
  lastAt: Schema.String.pipe(optional),
  models: Schema.Array(Model.Ref),
  agents: Schema.Array(Agent.ID),
  toolsUsed: Schema.Array(ToolUsage),
  userRequests: Schema.Array(DigestExcerpt),
  assistantReplies: Schema.Array(DigestExcerpt),
  compactionSummaries: Schema.Array(DigestExcerpt),
  truncated: Schema.Boolean,
}).annotate({ identifier: "ConversationTools.ConversationDigest" })

const ListInput = Schema.Struct({
  query: Schema.String.pipe(optional).annotate({
    description: "Case-insensitive text to match in conversation titles or session IDs.",
  }),
  projectID: Project.ID.pipe(optional).annotate({
    description: "Only list conversations in this project.",
  }),
  includeArchived: Schema.Boolean.pipe(optional).annotate({
    description: "Include archived conversations. Default: false.",
  }),
  includeChildren: Schema.Boolean.pipe(optional).annotate({
    description: "Include child (subagent) conversations. Default: false.",
  }),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
    .pipe(optional)
    .annotate({ description: "Maximum conversations to return. Default: 20." }),
})

const SearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: "Case-insensitive text to find in conversation titles and message text.",
  }),
  sessionID: Session.ID.pipe(optional).annotate({
    description: "Search only this conversation.",
  }),
  projectID: Project.ID.pipe(optional).annotate({
    description: "Search only conversations in this project.",
  }),
  includeArchived: Schema.Boolean.pipe(optional).annotate({
    description: "Include archived conversations. Default: false.",
  }),
  includeChildren: Schema.Boolean.pipe(optional).annotate({
    description: "Include child (subagent) conversations. Default: false.",
  }),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
    .pipe(optional)
    .annotate({ description: "Maximum matches to return. Default: 10." }),
})

const MessagesInput = Schema.Struct({
  sessionID: Session.ID.annotate({ description: "Conversation session ID." }),
  types: Schema.Array(MessageType).pipe(optional).annotate({
    description:
      'Message types to include. Default: ["user", "assistant", "compaction"]. Use "idle", "model-switched", and other event types to inspect state changes.',
  }),
  before: SessionMessage.ID.pipe(optional).annotate({
    description: "Return messages older than this message ID. Use the previous result's `next` value.",
  }),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
    .pipe(optional)
    .annotate({ description: "Maximum messages to return. Default: 10." }),
  previewChars: Schema.Int.check(Schema.isBetween({ minimum: 80, maximum: 4000 }))
    .pipe(optional)
    .annotate({ description: "Maximum characters of each message text to preview. Default: 600." }),
})

const ReadTextInput = Schema.Struct({
  sessionID: Session.ID.annotate({ description: "Conversation session ID." }),
  messageID: SessionMessage.ID.annotate({ description: "Message ID from conversation_messages or conversation_search." }),
  offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
    .pipe(optional)
    .annotate({ description: "Character offset to start reading from. Default: 0." }),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8000 }))
    .pipe(optional)
    .annotate({ description: "Maximum characters to return. Default: 4000." }),
})

const LearnInput = Schema.Struct({
  sessionID: Session.ID.annotate({ description: "Conversation session ID to distill." }),
  maxUserMessages: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
    .pipe(optional)
    .annotate({ description: "Maximum recent user requests to include. Default: 5." }),
  maxAssistantReplies: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
    .pipe(optional)
    .annotate({ description: "Maximum recent assistant replies to include. Default: 5." }),
  excerptChars: Schema.Int.check(Schema.isBetween({ minimum: 80, maximum: 2000 }))
    .pipe(optional)
    .annotate({ description: "Maximum characters per excerpt. Default: 400." }),
})

function clip(text: string, limit: number) {
  if (text.length <= limit) return text
  let end = limit
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return text.slice(0, end)
}

function sliceRange(text: string, offset: number, limit: number) {
  let start = Math.min(Math.max(offset, 0), text.length)
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start)
    if (code >= 0xdc00 && code <= 0xdfff) start -= 1
  }
  let end = Math.min(text.length, start + limit)
  if (end < text.length) {
    const code = text.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) end -= 1
  }
  // A limit of one on a high surrogate must still advance by the whole pair,
  // otherwise `next` would point back at the same offset forever.
  if (end <= start && start < text.length) end = Math.min(text.length, start + 2)
  return { start, end, text: text.slice(start, end) }
}

function primaryText(message: SessionMessage.Info): string {
  switch (message.type) {
    case "user":
    case "synthetic":
    case "system":
    case "skill":
      return message.text
    case "shell":
      return [message.command, message.output?.output].filter((part) => part !== undefined && part.length > 0).join("\n")
    case "assistant":
      return message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n\n")
    case "compaction":
      return "summary" in message ? message.summary : message.error.message
    default:
      return ""
  }
}

function modelOf(message: SessionMessage.Info): Model.Ref | undefined {
  if (message.type === "assistant") return message.model
  if (message.type === "compaction" && message.status === "completed") return message.model
  return undefined
}

function agentOf(message: SessionMessage.Info): Agent.ID | undefined {
  return message.type === "assistant" ? message.agent : undefined
}

function completedAtOf(message: SessionMessage.Info): DateTime.Utc | undefined {
  if (message.type === "assistant") return message.time.completed ?? message.time.streamed
  if (message.type === "shell") return message.time.completed
  return undefined
}

function toolsOf(message: SessionMessage.Info): ToolCallView[] | undefined {
  if (message.type !== "assistant") return undefined
  const tools = message.content
    .filter((part) => part.type === "tool")
    .map((part) => ({ name: part.name, status: part.state.status }))
  return tools.length > 0 ? tools : undefined
}

function modelLabel(model: Model.Ref) {
  return `${model.providerID}/${model.id}${model.variant === undefined ? "" : `#${model.variant}`}`
}

function toMessageView(message: SessionMessage.Info, previewChars: number): MessageView {
  const full = primaryText(message)
  const text = clip(full, previewChars)
  const completedAt = completedAtOf(message)
  return {
    id: message.id,
    type: message.type,
    createdAt: DateTime.formatIso(message.time.created),
    completedAt: completedAt === undefined ? undefined : DateTime.formatIso(completedAt),
    text,
    textLength: full.length,
    truncated: text.length < full.length,
    agent: agentOf(message),
    model: modelOf(message),
    finish: message.type === "assistant" ? message.finish : undefined,
    tools: toolsOf(message),
  }
}

function excerptOf(message: SessionMessage.Info, full: string, limit: number): DigestExcerpt {
  const text = clip(full, limit)
  return {
    messageID: message.id,
    createdAt: DateTime.formatIso(message.time.created),
    text,
    textLength: full.length,
    truncated: text.length < full.length,
    model: modelOf(message),
  }
}

function snippetAround(text: string, index: number, queryLength: number) {
  const start = Math.max(0, index - 80)
  const end = Math.min(text.length, index + queryLength + 120)
  const snippet = text.slice(start, end).replace(/\s+/g, " ").trim()
  return `${start > 0 ? "…" : ""}${snippet}${end < text.length ? "…" : ""}`
}

function toolFailure(message: string, error: unknown) {
  if (error instanceof ToolFailure) return error
  if (error instanceof Permission.BlockedError || error instanceof Permission.CorrectedError) {
    return new ToolFailure({ message: error.message, error })
  }
  return new ToolFailure({ message, error })
}

export const Plugin = {
  id: "hadrycode.tool.conversation",
  effect: Effect.fn("ConversationTools.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const projects = yield* Project.Service
    const permission = yield* Permission.Service

    const authorize = (context: { readonly sessionID: Session.ID; readonly agent: Agent.ID; readonly messageID: SessionMessage.ID; readonly id: string }, sessionID?: Session.ID) => {
      const resource = sessionID === undefined ? "session:*" : `session:${sessionID}`
      return permission.assert({
        action: "read",
        resources: [resource],
        save: [resource],
        sessionID: context.sessionID,
        agent: context.agent,
        source: { type: "tool", messageID: context.messageID, id: context.id },
      })
    }

    const projectLabels = Effect.fnUntraced(function* () {
      const labels = new Map<string, string>()
      for (const project of yield* projects.list({ archived: true })) {
        labels.set(project.id, project.name?.trim() || project.canonical)
      }
      return labels
    })

    const summaryOf = (session: Session.Info, labels: ReadonlyMap<string, string>): ConversationSummary => ({
      sessionID: session.id,
      title: session.title?.trim() || session.id,
      projectID: session.projectID,
      projectLabel: labels.get(session.projectID) ?? session.projectID,
      parentID: session.parentID,
      archived: session.time.archived !== undefined,
      createdAt: DateTime.formatIso(session.time.created),
      updatedAt: DateTime.formatIso(session.time.updated),
      model: session.model,
      agent: session.agent,
    })

    const requireSession = (sessionID: Session.ID) =>
      sessions.get(sessionID).pipe(
        Effect.mapError((error) =>
          error instanceof Session.NotFoundError
            ? new ToolFailure({ message: `Conversation not found: ${sessionID}`, error })
            : error,
        ),
      )

    const loadAllSessions = Effect.fnUntraced(function* (archived: boolean | undefined) {
      const loaded: Session.Info[] = []
      let cursor: Session.ListCursor | undefined
      let truncated = false
      while (true) {
        const page = yield* sessions.list({ order: "desc", archived, limit: PAGE_SIZE, cursor })
        loaded.push(...page.data)
        if (page.cursor.next === undefined) break
        if (loaded.length >= MAX_SESSIONS) {
          truncated = true
          break
        }
        cursor = page.cursor.next
      }
      return { sessions: loaded, truncated }
    })

    const readMessagePage = (sessionID: Session.ID, cursor?: { id: SessionMessage.ID; direction: "next" }) =>
      sessions
        .messages({ sessionID, limit: PAGE_SIZE, order: "desc", ...(cursor === undefined ? {} : { cursor }) })
        .pipe(
          Effect.catchTag("Session.NotFoundError", () => Effect.succeed([] as SessionMessage.Info[])),
        )

    yield* ctx.tool
      .transform((editor) => {
        editor.namespace({
          name: "conversation",
          description:
            "Tools for finding and reading other conversations on demand when the user references them or asks about past work. They return bounded previews, page large text, and never load full transcripts inline.",
        })

        editor.add({
          name: "list",
          description:
            "List conversations with their project, timestamps, and model, newest first. Use to find a referenced conversation by title or session ID. Excludes child (subagent) conversations by default.",
          input: ListInput,
          output: ListOutput,
          options: { namespace: "conversation", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* authorize(context)
              const labels = yield* projectLabels()
              const loaded = yield* loadAllSessions(input.includeArchived ? undefined : false)
              const needle = input.query?.trim().toLocaleLowerCase()
              const filtered = loaded.sessions.filter(
                (session) =>
                  (input.includeChildren === true || session.parentID === undefined) &&
                  (input.projectID === undefined || session.projectID === input.projectID) &&
                  (needle === undefined ||
                    needle.length === 0 ||
                    (session.title ?? "").toLocaleLowerCase().includes(needle) ||
                    session.id.toLocaleLowerCase().includes(needle)),
              )
              const limit = input.limit ?? 20
              const conversations = filtered.slice(0, limit).map((session) => summaryOf(session, labels))
              const truncated = loaded.truncated || filtered.length > conversations.length
              return {
                output: { conversations, total: filtered.length, truncated },
                content: [
                  `Conversations: ${filtered.length}${truncated ? "+" : ""} (showing ${conversations.length})`,
                  ...(conversations.length === 0
                    ? ["No conversations found."]
                    : conversations.map(
                        (item) =>
                          `- ${item.title} (${item.sessionID}) — project ${item.projectLabel} — updated ${item.updatedAt}${item.archived ? " — archived" : ""}${item.model ? ` — model ${modelLabel(item.model)}` : ""}${item.parentID ? ` — child of ${item.parentID}` : ""}`,
                      )),
                ].join("\n"),
              }
            }).pipe(Effect.mapError((error) => toolFailure("Unable to list conversations", error))),
        })

        editor.add({
          name: "search",
          description:
            "Search conversation titles and message text for a case-insensitive literal query. Returns bounded snippets with session IDs, message IDs, timestamps, and models. Pass sessionID to search inside one conversation.",
          input: SearchInput,
          output: SearchOutput,
          options: { namespace: "conversation", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const query = input.query.trim()
              if (query.length === 0) return yield* new ToolFailure({ message: "Search query must not be empty." })
              yield* authorize(context, input.sessionID)
              const labels = yield* projectLabels()
              const needle = query.toLocaleLowerCase()
              let candidates: Session.Info[]
              let truncated = false
              if (input.sessionID !== undefined) {
                candidates = [yield* requireSession(input.sessionID)]
              } else {
                const loaded = yield* loadAllSessions(input.includeArchived ? undefined : false)
                truncated = loaded.truncated
                candidates = loaded.sessions.filter(
                  (session) =>
                    (input.includeChildren === true || session.parentID === undefined) &&
                    (input.projectID === undefined || session.projectID === input.projectID),
                )
              }
              if (candidates.length > MAX_SEARCH_SESSIONS) {
                candidates = candidates.slice(0, MAX_SEARCH_SESSIONS)
                truncated = true
              }
              const limit = input.limit ?? 10
              const matches: SearchMatch[] = []
              let scannedConversations = 0
              let reachedLimit = false
              for (const session of candidates) {
                if (matches.length >= limit) {
                  reachedLimit = true
                  break
                }
                scannedConversations++
                const conversation = summaryOf(session, labels)
                const title = session.title?.trim() || session.id
                if (title.toLocaleLowerCase().includes(needle) || session.id.toLocaleLowerCase().includes(needle)) {
                  matches.push({
                    sessionID: session.id,
                    title: conversation.title,
                    projectID: session.projectID,
                    projectLabel: conversation.projectLabel,
                    titleMatch: true,
                    snippet: clip(title, 200),
                  })
                  if (matches.length >= limit) {
                    reachedLimit = true
                    break
                  }
                }
                let cursor: { id: SessionMessage.ID; direction: "next" } | undefined
                let scannedMessages = 0
                let sessionCapped = false
                while (scannedMessages < MAX_SEARCH_MESSAGES_PER_SESSION) {
                  const page = yield* readMessagePage(session.id, cursor)
                  if (page.length === 0) break
                  for (const message of page) {
                    scannedMessages++
                    const text = primaryText(message)
                    if (text.length === 0) continue
                    const index = text.toLocaleLowerCase().indexOf(needle)
                    if (index === -1) continue
                    matches.push({
                      sessionID: session.id,
                      title: conversation.title,
                      projectID: session.projectID,
                      projectLabel: conversation.projectLabel,
                      messageID: message.id,
                      messageType: message.type,
                      createdAt: DateTime.formatIso(message.time.created),
                      model: modelOf(message),
                      titleMatch: false,
                      snippet: snippetAround(text, index, query.length),
                    })
                    if (matches.length >= limit) {
                      reachedLimit = true
                      break
                    }
                  }
                  if (reachedLimit) break
                  if (page.length < PAGE_SIZE) break
                  if (scannedMessages >= MAX_SEARCH_MESSAGES_PER_SESSION) {
                    sessionCapped = true
                    break
                  }
                  cursor = { id: page[page.length - 1]!.id, direction: "next" }
                }
                if (sessionCapped) truncated = true
                if (reachedLimit) break
              }
              if (reachedLimit) truncated = true
              return {
                output: { query, matches, scannedConversations, truncated },
                content: [
                  `Search for ${JSON.stringify(query)}: ${matches.length}${truncated ? "+" : ""} match(es) in ${scannedConversations} conversation(s)`,
                  ...(matches.length === 0
                    ? ["No matches found."]
                    : matches.map((match) => {
                        const where = match.titleMatch
                          ? "title"
                          : `${match.messageType} ${match.messageID} at ${match.createdAt}${match.model === undefined ? "" : ` [${modelLabel(match.model)}]`}`
                        return `- ${match.title} (${match.sessionID}) — project ${match.projectLabel} — ${where}: ${JSON.stringify(match.snippet)}`
                      })),
                ].join("\n"),
              }
            }).pipe(Effect.mapError((error) => toolFailure("Unable to search conversations", error))),
        })

        editor.add({
          name: "messages",
          description:
            "Read recent messages from a conversation, newest first, with timestamps, model and agent names, finish reason, tool activity, and bounded text previews. Page older messages with `before`; use conversation_read_text for previews marked truncated or large text.",
          input: MessagesInput,
          output: MessagesOutput,
          options: { namespace: "conversation", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* authorize(context, input.sessionID)
              const session = yield* requireSession(input.sessionID)
              const labels = yield* projectLabels()
              const conversation = summaryOf(session, labels)
              const wanted = new Set<MessageType>(input.types ?? DefaultMessageTypes)
              const limit = input.limit ?? 10
              const previewChars = input.previewChars ?? 600
              const messages: MessageView[] = []
              let cursor: { id: SessionMessage.ID; direction: "next" } | undefined =
                input.before === undefined ? undefined : { id: input.before, direction: "next" }
              let hasMore = false
              let lastExamined: SessionMessage.ID | undefined
              let scanned = 0
              while (messages.length < limit && scanned < 5000) {
                const page = yield* readMessagePage(session.id, cursor)
                if (page.length === 0) break
                let index = 0
                for (; index < page.length && messages.length < limit; index++) {
                  const message = page[index]!
                  scanned++
                  lastExamined = message.id
                  if (wanted.has(message.type)) messages.push(toMessageView(message, previewChars))
                }
                if (messages.length >= limit) {
                  hasMore = index < page.length || page.length === PAGE_SIZE
                  break
                }
                if (page.length < PAGE_SIZE) break
                lastExamined = page[page.length - 1]!.id
                cursor = { id: lastExamined, direction: "next" }
                if (scanned >= 5000) hasMore = true
              }
              const next = hasMore ? lastExamined : undefined
              const lines = [
                `Conversation: ${conversation.title} (${conversation.sessionID}) — project ${conversation.projectLabel}`,
              ]
              if (messages.length === 0) lines.push("No matching messages.")
              for (const message of messages) {
                const meta = [
                  message.type,
                  message.createdAt,
                  message.completedAt === undefined ? undefined : `completed ${message.completedAt}`,
                  message.model === undefined ? undefined : `model ${modelLabel(message.model)}`,
                  message.agent === undefined ? undefined : `agent ${message.agent}`,
                  message.finish === undefined ? undefined : `finish ${message.finish}`,
                ]
                  .filter((part) => part !== undefined)
                  .join(", ")
                const tools =
                  message.tools === undefined
                    ? ""
                    : ` — tools: ${message.tools.map((tool) => `${tool.name}(${tool.status})`).join(", ")}`
                lines.push(`- ${message.id} [${meta}]${tools}:`)
                lines.push(message.text.length === 0 ? "  (no text)" : message.text)
                if (message.truncated) {
                  lines.push(
                    `  (preview truncated; full text is ${message.textLength} chars — call conversation_read_text with sessionID "${conversation.sessionID}", messageID "${message.id}", offset 0)`,
                  )
                }
              }
              if (next !== undefined) lines.push(`Older messages: pass before: "${next}".`)
              return {
                output: { conversation, messages, next, hasMore },
                content: lines.join("\n"),
              }
            }).pipe(Effect.mapError((error) => toolFailure("Unable to read conversation messages", error))),
        })

        editor.add({
          name: "read_text",
          description:
            "Read a bounded character range of one message's text in a conversation. Use when conversation_messages marks a preview truncated or a message is large; pass the previous result's `next` as `offset` to continue. Never loads the whole text at once.",
          input: ReadTextInput,
          output: ReadTextOutput,
          options: { namespace: "conversation", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* authorize(context, input.sessionID)
              const session = yield* requireSession(input.sessionID)
              const message = yield* sessions.message({ sessionID: session.id, messageID: input.messageID })
              if (message === undefined) {
                return yield* new ToolFailure({
                  message: `Message ${input.messageID} was not found in conversation ${input.sessionID}.`,
                })
              }
              const full = primaryText(message)
              const offset = input.offset ?? 0
              if (offset > full.length) {
                return yield* new ToolFailure({
                  message: `Offset ${offset} is past the end of the message text (${full.length} characters). Use offset 0 to start.`,
                })
              }
              const limit = input.limit ?? 4000
              const range = sliceRange(full, offset, limit)
              const next = range.end < full.length ? range.end : undefined
              const createdAt = DateTime.formatIso(message.time.created)
              const completedAt = completedAtOf(message)
              const model = modelOf(message)
              const title = session.title?.trim() || session.id
              const lines = [
                `Conversation: ${title} (${session.id}) — ${message.type} ${message.id} at ${createdAt}${completedAt === undefined ? "" : ` (completed ${DateTime.formatIso(completedAt)})`}${model === undefined ? "" : ` — model ${modelLabel(model)}`}`,
                `Characters ${range.start}-${range.end} of ${full.length}${next === undefined ? " (end of text)" : ` — pass offset ${next} to continue`}.`,
                "",
                range.text.length === 0 ? "(no text in range)" : range.text,
              ]
              return {
                output: {
                  sessionID: session.id,
                  messageID: message.id,
                  type: message.type,
                  createdAt,
                  completedAt: completedAt === undefined ? undefined : DateTime.formatIso(completedAt),
                  model,
                  offset: range.start,
                  limit,
                  text: range.text,
                  textLength: full.length,
                  next,
                },
                content: lines.join("\n"),
              }
            }).pipe(Effect.mapError((error) => toolFailure("Unable to read conversation message text", error))),
        })

        editor.add({
          name: "learn",
          description:
            "Build a compact learning digest of another conversation without dumping its transcript inline: message counts, time range, models, agents, tool usage, recent user requests, recent assistant replies, and compaction summaries. Use conversation_messages and conversation_read_text to inspect details.",
          input: LearnInput,
          output: ConversationDigest,
          options: { namespace: "conversation", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* authorize(context, input.sessionID)
              const session = yield* requireSession(input.sessionID)
              const labels = yield* projectLabels()
              const conversation = summaryOf(session, labels)
              const excerptChars = input.excerptChars ?? 400
              const maxUser = input.maxUserMessages ?? 5
              const maxAssistant = input.maxAssistantReplies ?? 5
              const users: DigestExcerpt[] = []
              const assistants: DigestExcerpt[] = []
              const compactions: DigestExcerpt[] = []
              const models = new Map<string, Model.Ref>()
              const agents = new Set<Agent.ID>()
              const tools = new Map<string, number>()
              let messageCount = 0
              let userMessageCount = 0
              let assistantMessageCount = 0
              let compactionCount = 0
              let firstAt: string | undefined
              let lastAt: string | undefined
              let truncated = false
              let scanned = 0
              let cursor: { id: SessionMessage.ID; direction: "next" } | undefined
              while (scanned < MAX_DIGEST_MESSAGES) {
                const page = yield* readMessagePage(session.id, cursor)
                if (page.length === 0) break
                const remaining = MAX_DIGEST_MESSAGES - scanned
                if (page.length > remaining) truncated = true
                const slice = page.length > remaining ? page.slice(0, remaining) : page
                for (const message of slice) {
                  scanned++
                  messageCount++
                  const at = DateTime.formatIso(message.time.created)
                  if (firstAt === undefined || at < firstAt) firstAt = at
                  if (lastAt === undefined || at > lastAt) lastAt = at
                  const model = modelOf(message)
                  if (model !== undefined) {
                    models.set(`${model.providerID}/${model.id}${model.variant === undefined ? "" : `#${model.variant}`}`, model)
                  }
                  if (message.type === "user") {
                    userMessageCount++
                    if (users.length < maxUser) users.push(excerptOf(message, primaryText(message), excerptChars))
                  } else if (message.type === "assistant") {
                    assistantMessageCount++
                    if (message.agent !== undefined) agents.add(message.agent)
                    for (const part of message.content) {
                      if (part.type === "tool") tools.set(part.name, (tools.get(part.name) ?? 0) + 1)
                    }
                    const text = primaryText(message)
                    if (text.trim().length > 0 && assistants.length < maxAssistant) {
                      assistants.push(excerptOf(message, text, excerptChars))
                    }
                  } else if (message.type === "compaction") {
                    compactionCount++
                    const text = primaryText(message)
                    if (text.trim().length > 0 && compactions.length < 3) {
                      compactions.push(excerptOf(message, text, excerptChars))
                    }
                  }
                }
                if (truncated) break
                if (page.length < PAGE_SIZE) break
                if (scanned >= MAX_DIGEST_MESSAGES) {
                  truncated = true
                  break
                }
                cursor = { id: page[page.length - 1]!.id, direction: "next" }
              }
              users.reverse()
              assistants.reverse()
              compactions.reverse()
              const digest: ConversationDigest = {
                conversation,
                messageCount,
                userMessageCount,
                assistantMessageCount,
                compactionCount,
                firstAt,
                lastAt,
                models: [...models.values()],
                agents: [...agents],
                toolsUsed: [...tools.entries()]
                  .map(([name, count]) => ({ name, count }))
                  .toSorted((left, right) => right.count - left.count || left.name.localeCompare(right.name)),
                userRequests: users,
                assistantReplies: assistants,
                compactionSummaries: compactions,
                truncated,
              }
              const excerptLine = (excerpt: DigestExcerpt) =>
                `- ${excerpt.messageID} at ${excerpt.createdAt}${excerpt.model === undefined ? "" : ` [${modelLabel(excerpt.model)}]`}: ${JSON.stringify(excerpt.text)} (${excerpt.textLength} chars${excerpt.truncated ? ", excerpt" : ""})`
              const lines = [
                `Conversation: ${conversation.title} (${conversation.sessionID}) — project ${conversation.projectLabel}`,
                `Messages scanned: ${messageCount} (${userMessageCount} user, ${assistantMessageCount} assistant, ${compactionCount} compaction)${truncated ? " — older messages omitted from scan" : ""}`,
                ...(firstAt !== undefined && lastAt !== undefined ? [`Time range: ${firstAt} → ${lastAt}`] : []),
                ...(digest.models.length === 0 ? [] : [`Models: ${digest.models.map(modelLabel).join(", ")}`]),
                ...(digest.agents.length === 0 ? [] : [`Agents: ${digest.agents.join(", ")}`]),
                ...(digest.toolsUsed.length === 0
                  ? []
                  : [`Tools: ${digest.toolsUsed.map((tool) => `${tool.name}×${tool.count}`).join(", ")}`]),
                ...(digest.userRequests.length === 0
                  ? []
                  : ["", "Recent user requests (oldest to newest):", ...digest.userRequests.map(excerptLine)]),
                ...(digest.assistantReplies.length === 0
                  ? []
                  : ["", "Recent assistant replies (oldest to newest):", ...digest.assistantReplies.map(excerptLine)]),
                ...(digest.compactionSummaries.length === 0
                  ? []
                  : ["", "Compaction summaries:", ...digest.compactionSummaries.map(excerptLine)]),
                "",
                "Bounded digest only. Use conversation_messages for recent messages or conversation_read_text to inspect a message in full.",
              ]
              return { output: digest, content: lines.join("\n") }
            }).pipe(Effect.mapError((error) => toolFailure("Unable to build conversation digest", error))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
