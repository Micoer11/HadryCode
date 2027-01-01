import { describe, expect } from "bun:test"
import { Cause, DateTime, Effect, Exit, Layer } from "effect"
import { CodeModeCatalog } from "@hadrycode/core/codemode/catalog"
import { AppNodeBuilder } from "@hadrycode/core/effect/app-node-builder"
import { Image } from "@hadrycode/core/image"
import { Permission } from "@hadrycode/core/permission"
import { Project } from "@hadrycode/core/project"
import { Session } from "@hadrycode/core/session"
import { SessionMessage } from "@hadrycode/core/session/message"
import { Tool } from "@hadrycode/core/tool"
import { ConversationTools } from "@hadrycode/core/tool/plugin/conversation"
import { Agent } from "@hadrycode/schema/agent"
import { Location } from "@hadrycode/schema/location"
import { Model } from "@hadrycode/schema/model"
import { Money } from "@hadrycode/schema/money"
import { Provider } from "@hadrycode/schema/provider"
import { AbsolutePath } from "@hadrycode/schema/schema"
import { testEffect } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import {
  codeModeListings,
  executeTool,
  registerToolPlugin,
  toolDefinitions,
  toolIdentity,
  type ToolExecution,
} from "./lib/tool"

const sessionID = Session.ID.make("ses_caller")
const projectID = Project.ID.make("prj_alpha")
const otherProjectID = Project.ID.make("prj_beta")

const at = (value: string) => DateTime.makeUnsafe(value)
const msgID = (value: string) => SessionMessage.ID.make(`msg_${value}`)

const build = Agent.ID.make("build")
const plan = Agent.ID.make("plan")

const flash = Model.Ref.make({ providerID: Provider.ID.make("deepseek"), id: Model.ID.make("flash") })
const thinking = Model.Ref.make({
  providerID: Provider.ID.make("deepseek"),
  id: Model.ID.make("flash"),
  variant: Model.VariantID.make("thinking"),
})

const it = testEffect(
  AppNodeBuilder.build(Tool.node, [Image.node.replace(imagePassthrough), Permission.node.replace(permissionLayer())]),
)

const location = Location.Ref.make({ directory: AbsolutePath.make("/work/alpha") })

const sessionInfo = (input: {
  id: string
  title?: string
  projectID?: typeof projectID
  parentID?: string
  created: string
  updated: string
  archived?: string
  model?: Model.Ref
  agent?: Agent.ID
}) =>
  Session.Info.make({
    id: Session.ID.make(input.id),
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.parentID === undefined ? {} : { parentID: Session.ID.make(input.parentID) }),
    projectID: input.projectID ?? projectID,
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.agent === undefined ? {} : { agent: input.agent }),
    cost: Money.USD.make(0),
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: {
      created: at(input.created),
      updated: at(input.updated),
      ...(input.archived === undefined ? {} : { archived: at(input.archived) }),
    },
    location,
  })

const userMessage = (id: string, text: string, created: string) =>
  SessionMessage.User.make({ id: msgID(id), type: "user", text, time: { created: at(created) } })

const assistantMessage = (
  id: string,
  text: string,
  input: {
    created: string
    completed?: string
    streamed?: string
    model?: Model.Ref
    agent?: Agent.ID
    tools?: Array<{ name: string; status: "streaming" | "running" | "completed" | "error" }>
    reasoning?: string
  },
) =>
  SessionMessage.Assistant.make({
    id: msgID(id),
    type: "assistant",
    agent: input.agent ?? build,
    model: input.model ?? flash,
    content: [
      ...(text.length === 0 ? [] : [SessionMessage.AssistantText.make({ type: "text", text })]),
      ...(input.reasoning === undefined
        ? []
        : [SessionMessage.AssistantReasoning.make({ type: "reasoning", text: input.reasoning })]),
      ...(input.tools ?? []).map((tool, index) =>
        SessionMessage.AssistantTool.make({
          type: "tool",
          id: `call_${index}`,
          name: tool.name,
          executed: true,
          state:
            tool.status === "completed"
              ? { status: "completed", input: {}, content: [{ type: "text", text: "ok" }] }
              : tool.status === "error"
                ? {
                    status: "error",
                    input: {},
                    error: { type: "unknown", message: "failed" },
                  }
                : tool.status === "running"
                  ? { status: "running", input: {}, metadata: {} }
                  : { status: "streaming", input: "{}" },
          time: { created: at(input.created) },
        }),
      ),
    ],
    finish: "stop",
    time: {
      created: at(input.created),
      ...(input.streamed === undefined ? {} : { streamed: at(input.streamed) }),
      ...(input.completed === undefined ? {} : { completed: at(input.completed) }),
    },
  })

const compactionMessage = (id: string, summary: string, created: string, model?: Model.Ref) =>
  SessionMessage.CompactionCompleted.make({
    id: msgID(id),
    type: "compaction",
    status: "completed",
    reason: "auto",
    ...(model === undefined ? {} : { model }),
    summary,
    time: { created: at(created) },
  })

const idleMessage = (id: string, created: string) =>
  SessionMessage.Idle.make({
    id: msgID(id),
    type: "idle",
    outcome: "succeeded",
    time: { created: at(created) },
  })

const projects = [
  Project.Info.make({
    id: projectID,
    canonical: AbsolutePath.make("/work/alpha"),
    name: "Alpha App",
    time: { created: 0, updated: 0, active: 0 },
    sandboxes: [],
  }),
  Project.Info.make({
    id: otherProjectID,
    canonical: AbsolutePath.make("/work/beta"),
    time: { created: 0, updated: 0, active: 0 },
    sandboxes: [],
  }),
]

type ListInput = NonNullable<Parameters<Session.Interface["list"]>[0]>
type MessagesInput = Parameters<Session.Interface["messages"]>[0]

const memory = (
  seed: { sessions: Session.Info[]; messages: Record<string, SessionMessage.Info[]> },
  pageSize = 100,
) => {
  const sessions = [...seed.sessions]
  const history = new Map(Object.entries(seed.messages).map(([id, rows]) => [id, [...rows]] as const))

  const list = (input?: ListInput) =>
    Effect.sync(() => {
      const filter = input ?? {}
      let rows = sessions.toSorted(
        (left, right) => DateTime.toEpochMillis(right.time.updated) - DateTime.toEpochMillis(left.time.updated),
      )
      if (filter.archived === false) rows = rows.filter((session) => session.time.archived === undefined)
      if (filter.archived === true) rows = rows.filter((session) => session.time.archived !== undefined)
      const offset = filter.cursor === undefined ? 0 : Number(filter.cursor)
      const limit = Math.min(filter.limit ?? 50, pageSize)
      const data = rows.slice(offset, offset + limit)
      const next = offset + limit < rows.length ? (String(offset + limit) as Session.ListCursor) : undefined
      return { data, cursor: { next } }
    })

  const get = (id: Session.ID) => {
    const found = sessions.find((session) => session.id === id)
    return found ? Effect.succeed(found) : Effect.fail(new Session.NotFoundError({ sessionID: id }))
  }

  const readMessages = (input: MessagesInput) =>
    Effect.sync(() => {
      let rows = (history.get(input.sessionID) ?? []).toReversed()
      if (input.cursor?.direction === "next") {
        const index = rows.findIndex((message) => message.id === input.cursor!.id)
        rows = index === -1 ? [] : rows.slice(index + 1)
      }
      return rows.slice(0, input.limit ?? 50)
    })

  const message = (input: { sessionID: Session.ID; messageID: SessionMessage.ID }) =>
    Effect.sync(() => (history.get(input.sessionID) ?? []).find((item) => item.id === input.messageID))

  const revert: Session.Interface["revert"] = {
    stage: () => Effect.die("unused"),
    clear: () => Effect.die("unused"),
    commit: () => Effect.die("unused"),
  }

  return { sessions, history, list, get, messages: readMessages, message, revert }
}

const setup = (
  seed: { sessions: Session.Info[]; messages: Record<string, SessionMessage.Info[]> },
  options?: { assert?: Permission.Interface["assert"]; pageSize?: number },
) =>
  Effect.gen(function* () {
    const store = memory(seed, options?.pageSize)
    const assertions: Permission.AssertInput[] = []
    yield* registerToolPlugin(ConversationTools.Plugin).pipe(
      Effect.provide(Layer.mock(Session.Service, store)),
      Effect.provide(Layer.mock(Project.Service, { list: () => Effect.succeed(projects) })),
      Effect.provide(
        permissionLayer({
          assert: (input) => {
            assertions.push(input)
            return options?.assert ? options.assert(input) : Effect.void
          },
        }),
      ),
    )
    return { registry: yield* Tool.Service, assertions, ...store }
  })

const call = (registry: Tool.Interface, name: string, input: unknown, caller = sessionID) =>
  executeTool(registry, {
    sessionID: caller,
    ...toolIdentity,
    call: {
      type: "tool-call",
      id: `call-conversation-${name}`,
      name: "execute",
      input: { code: `return await tools.conversation.${name}(${JSON.stringify(input)})` },
    },
  })

/** Runs a Code Mode call and parses the declared output. */
const run = (registry: Tool.Interface, name: string, input: unknown) =>
  call(registry, name, input).pipe(
    Effect.map((result) => {
      expect(result.status).toBe("completed")
      const text = result.content?.[0]?.type === "text" ? result.content[0].text : ""
      return JSON.parse(text) as Record<string, any>
    }),
  )

const direct = (registry: Tool.Interface, name: string, input: unknown) =>
  registry.snapshot([{ action: "execute", resource: "*", effect: "deny" }]).pipe(
    Effect.flatMap((tools) =>
      tools.execute({
        sessionID,
        ...toolIdentity,
        call: { type: "tool-call", id: `call-direct-${name}`, name: `conversation_${name}`, input },
      }),
    ),
    Effect.orDie,
  )

const failureText = (result: Pick<ToolExecution, "content">) =>
  result.content?.map((part) => (part.type === "text" ? part.text : "")).join("") ?? ""

const baseSeed = (): { sessions: Session.Info[]; messages: Record<string, SessionMessage.Info[]> } => {
  const alpha1 = sessionInfo({
    id: "ses_alpha1",
    title: "Fix login flow",
    created: "2026-12-01T08:00:00Z",
    updated: "2026-12-01T10:00:00Z",
    model: flash,
    agent: build,
  })
  const child = sessionInfo({
    id: "ses_child",
    title: "auth subagent",
    parentID: "ses_alpha1",
    created: "2026-12-01T08:10:00Z",
    updated: "2026-12-01T09:30:00Z",
  })
  const alpha2 = sessionInfo({
    id: "ses_alpha2",
    created: "2026-12-01T08:20:00Z",
    updated: "2026-12-01T09:00:00Z",
  })
  const beta1 = sessionInfo({
    id: "ses_beta1",
    title: "Refactor auth",
    projectID: otherProjectID,
    created: "2026-12-01T08:30:00Z",
    updated: "2026-12-01T08:30:00Z",
  })
  const archived = sessionInfo({
    id: "ses_archived",
    title: "Old auth notes",
    created: "2026-12-01T07:00:00Z",
    updated: "2026-12-01T07:00:00Z",
    archived: "2026-12-01T07:30:00Z",
  })
  return {
    sessions: [beta1, archived, alpha2, child, alpha1],
    messages: {
      [alpha1.id]: [
        userMessage("alpha1_user", "Why does JWT expire after an hour?", "2026-12-01T09:00:00Z"),
        assistantMessage("alpha1_reply", "The token lifetime is set by the server.", {
          created: "2026-12-01T09:01:00Z",
          completed: "2026-12-01T09:01:05Z",
        }),
      ],
      [child.id]: [userMessage("child_user", "Check the JWT validator helper", "2026-12-01T09:10:00Z")],
      [alpha2.id]: [userMessage("alpha2_user", "Unrelated question about CSS", "2026-12-01T08:40:00Z")],
      [beta1.id]: [userMessage("beta1_user", "Refactor the login guard", "2026-12-01T08:35:00Z")],
      [archived.id]: [userMessage("archived_user", "Ancient JWT decision", "2026-12-01T07:05:00Z")],
    },
  }
}

describe("ConversationTools", () => {
  it.effect("registers conversation tools under a conversation namespace with Code Mode access", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup(baseSeed())
      const snapshot = yield* registry.snapshot()
      const definitions = yield* toolDefinitions(registry, [{ action: "execute", resource: "*", effect: "deny" }])
      expect(definitions.map((definition) => definition.name)).toEqual(
        expect.arrayContaining([
          "conversation_list",
          "conversation_search",
          "conversation_messages",
          "conversation_read_text",
          "conversation_learn",
        ]),
      )
      expect(codeModeListings(snapshot.codeModeCatalog!).map((tool) => tool.path)).toEqual(
        expect.arrayContaining([
          "conversation.list",
          "conversation.search",
          "conversation.messages",
          "conversation.read_text",
          "conversation.learn",
        ]),
      )
      const summary = CodeModeCatalog.summarize(snapshot.codeModeCatalog!, { budget: Infinity })
      const namespace = summary.namespaces.find((entry) => entry.name === "conversation")
      expect(namespace?.description).toContain("conversations")
      expect(namespace?.count).toBe(5)
    }),
  )

  it.effect("lists non-archived root conversations newest first with project labels and filters", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup(baseSeed())

      const all = yield* run(registry, "list", {})
      expect(all.conversations.map((item: any) => item.sessionID)).toEqual(["ses_alpha1", "ses_alpha2", "ses_beta1"])
      expect(all.total).toBe(3)
      expect(all.truncated).toBe(false)
      expect(all.conversations[0]).toMatchObject({
        sessionID: "ses_alpha1",
        title: "Fix login flow",
        projectID: "prj_alpha",
        projectLabel: "Alpha App",
        archived: false,
        createdAt: "2026-12-01T08:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
        model: flash,
        agent: "build",
      })
      expect(all.conversations[0].parentID).toBeUndefined()
      expect(all.conversations[1]).toMatchObject({ sessionID: "ses_alpha2", title: "ses_alpha2" })
      expect(all.conversations[2]).toMatchObject({
        sessionID: "ses_beta1",
        title: "Refactor auth",
        projectLabel: "/work/beta",
      })

      const html = yield* direct(registry, "list", {})
      expect(failureText(html)).toContain("Conversations: 3 (showing 3)")
      expect(failureText(html)).toContain("- Fix login flow (ses_alpha1) — project Alpha App")
      expect(failureText(html)).toContain("model deepseek/flash")

      expect((yield* run(registry, "list", { query: "AUTH" })).conversations).toMatchObject([
        { sessionID: "ses_beta1", title: "Refactor auth" },
      ])
      expect((yield* run(registry, "list", { query: "auth", includeChildren: true })).conversations).toMatchObject([
        { sessionID: "ses_child", title: "auth subagent", parentID: "ses_alpha1" },
        { sessionID: "ses_beta1", title: "Refactor auth" },
      ])
      expect(yield* run(registry, "list", { query: "ses_alpha2" })).toMatchObject({
        conversations: [{ sessionID: "ses_alpha2" }],
        total: 1,
      })
      expect(yield* run(registry, "list", { projectID: "prj_beta" })).toMatchObject({
        conversations: [{ sessionID: "ses_beta1" }],
        total: 1,
      })
      expect(yield* run(registry, "list", { includeArchived: true })).toMatchObject({
        total: 4,
        conversations: [
          { sessionID: "ses_alpha1" },
          { sessionID: "ses_alpha2" },
          { sessionID: "ses_beta1" },
          { sessionID: "ses_archived", archived: true, title: "Old auth notes" },
        ],
      })
      const archivedText = yield* direct(registry, "list", { includeArchived: true })
      expect(failureText(archivedText)).toContain("— archived")
      expect(yield* run(registry, "list", { includeArchived: true, query: "auth" })).toMatchObject({
        conversations: [
          { sessionID: "ses_beta1" },
          { sessionID: "ses_archived" },
        ],
        total: 2,
      })

      expect(yield* run(registry, "list", { limit: 2 })).toMatchObject({
        total: 3,
        truncated: true,
        conversations: [{ sessionID: "ses_alpha1" }, { sessionID: "ses_alpha2" }],
      })
      expect(yield* run(registry, "list", { limit: 3 })).toMatchObject({ total: 3, truncated: false })
      expect(yield* run(registry, "list", { query: "nothing matches this" })).toMatchObject({
        conversations: [],
        total: 0,
        truncated: false,
      })
    }),
  )

  it.effect("walks store cursors when conversations span multiple list pages", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      const start = DateTime.makeUnsafe("2026-12-01T09:00:00Z")
      seed.sessions = Array.from({ length: 5 }, (_, index) =>
        sessionInfo({
          id: `ses_page_${index}`,
          title: `Page ${index}`,
          created: "2026-12-01T08:00:00Z",
          updated: DateTime.formatIso(DateTime.add(start, { hours: index })),
        }),
      )
      seed.messages = {}
      // The store hands out two conversations per call even though the tool asks for 100.
      const { registry } = yield* setup(seed, { pageSize: 2 })

      const result = yield* run(registry, "list", { limit: 50 })
      expect(result.total).toBe(5)
      expect(result.truncated).toBe(false)
      expect(result.conversations.map((item: any) => item.sessionID)).toEqual([
        "ses_page_4",
        "ses_page_3",
        "ses_page_2",
        "ses_page_1",
        "ses_page_0",
      ])

      // The search scan also walks those pages before matching text.
      const search = yield* run(registry, "search", { query: "PAGE 0" })
      expect(search.matches).toMatchObject([{ sessionID: "ses_page_0", titleMatch: true }])
      expect(search.scannedConversations).toBe(5)
    }),
  )

  it.effect("searches titles and message text case-insensitively with bounded snippets", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      const filler = "a".repeat(400)
      seed.messages[Session.ID.make("ses_alpha1")]!.push(
        userMessage("alpha1_long", `${filler} jwt rotation notes ${filler}`, "2026-12-01T09:05:00Z"),
      )
      const { registry } = yield* setup(seed)

      const byTitle = yield* run(registry, "search", { query: "LOGIN" })
      const titleMatch = byTitle.matches.find((match: any) => match.sessionID === "ses_alpha1" && match.titleMatch)
      expect(titleMatch).toMatchObject({
        sessionID: "ses_alpha1",
        title: "Fix login flow",
        projectID: "prj_alpha",
        projectLabel: "Alpha App",
        titleMatch: true,
        snippet: "Fix login flow",
      })
      expect(titleMatch.messageID).toBeUndefined()
      expect(byTitle.matches).toContainEqual(
        expect.objectContaining({ sessionID: "ses_beta1", titleMatch: false, snippet: "Refactor the login guard" }),
      )

      const byText = yield* run(registry, "search", { query: "jwt" })
      expect(byText.query).toBe("jwt")
      expect(byText.matches.map((match: any) => [match.sessionID, match.messageID, match.titleMatch])).toEqual([
        ["ses_alpha1", "msg_alpha1_long", false],
        ["ses_alpha1", "msg_alpha1_user", false],
      ])
      const longMatch = byText.matches[0]
      expect(longMatch).toMatchObject({
        sessionID: "ses_alpha1",
        title: "Fix login flow",
        messageID: "msg_alpha1_long",
        messageType: "user",
        createdAt: "2026-12-01T09:05:00.000Z",
        titleMatch: false,
      })
      expect(longMatch.snippet.startsWith("…")).toBe(true)
      expect(longMatch.snippet.endsWith("…")).toBe(true)
      expect(longMatch.snippet.length).toBeLessThan(320)
      expect(longMatch.snippet).toContain("jwt rotation notes")
      expect(longMatch.model).toBeUndefined()

      const replyMatch = byText.matches.find((match: any) => match.messageID === "msg_alpha1_reply")
      expect(replyMatch).toBeUndefined()
      const answerSearch = yield* run(registry, "search", { query: "token lifetime" })
      expect(answerSearch.matches).toMatchObject([
        {
          sessionID: "ses_alpha1",
          messageID: "msg_alpha1_reply",
          messageType: "assistant",
          createdAt: "2026-12-01T09:01:00.000Z",
          model: flash,
          snippet: "The token lifetime is set by the server.",
        },
      ])

      // Child and archived conversations stay out unless asked for, and one conversation can be searched alone.
      expect((yield* run(registry, "search", { query: "JWT" })).matches.map((match: any) => match.sessionID)).not.toContain(
        "ses_child",
      )
      expect(
        (yield* run(registry, "search", { query: "JWT", includeChildren: true })).matches.map(
          (match: any) => match.sessionID,
        ),
      ).toContain("ses_child")
      const scoped = yield* run(registry, "search", { query: "JWT", sessionID: "ses_child" })
      expect(scoped.matches).toMatchObject([
        { sessionID: "ses_child", messageID: "msg_child_user", messageType: "user" },
      ])
      expect(scoped.scannedConversations).toBe(1)
      expect((yield* run(registry, "search", { query: "JWT", sessionID: "ses_alpha2" })).matches).toEqual([])
      expect(
        (yield* run(registry, "search", { query: "JWT", includeArchived: true })).matches.map(
          (match: any) => match.sessionID,
        ),
      ).toContain("ses_archived")

      const limited = yield* run(registry, "search", { query: "JWT", limit: 1 })
      expect(limited.matches).toHaveLength(1)
      expect(limited.truncated).toBe(true)

      const text = yield* direct(registry, "search", { query: "LOGIN" })
      expect(failureText(text)).toContain('Search for "LOGIN": 2 match(es) in 3 conversation(s)')
      expect(failureText(text)).toContain('\n- Fix login flow (ses_alpha1) — project Alpha App — title: "Fix login flow"')
      expect(failureText(text)).toContain(
        '\n- Refactor auth (ses_beta1) — project /work/beta — user msg_beta1_user at 2026-12-01T08:35:00.000Z: "Refactor the login guard"',
      )
      const authText = yield* direct(registry, "search", { query: "auth" })
      expect(failureText(authText)).toContain('Refactor auth (ses_beta1) — project /work/beta — title: "Refactor auth"')

      const missing = yield* call(registry, "search", { query: "JWT", sessionID: "ses_missing" })
      expect(missing.metadata).toMatchObject({ error: true })
      expect(failureText(missing)).toContain("Conversation not found: ses_missing")

      const empty = yield* call(registry, "search", { query: "   " })
      expect(empty.metadata).toMatchObject({ error: true })
      expect(failureText(empty)).toContain("Search query must not be empty.")

      const invalid = yield* call(registry, "search", { query: "JWT", limit: 0 })
      expect(invalid.metadata).toMatchObject({ error: true })
    }),
  )

  it.effect("returns recent messages newest first with previews, tools, models and a paging cursor", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      const longReply = `Long answer ${"z".repeat(900)}`
      seed.sessions.push(
        sessionInfo({
          id: "ses_detail",
          title: "Detailed thread",
          created: "2026-12-01T10:00:00Z",
          updated: "2026-12-01T10:30:00Z",
        }),
      )
      seed.messages[Session.ID.make("ses_detail")] = [
        userMessage("d1", "First request", "2026-12-01T10:00:00Z"),
        assistantMessage("d2", "First answer", {
          created: "2026-12-01T10:01:00Z",
          completed: "2026-12-01T10:01:30Z",
          tools: [
            { name: "read", status: "completed" },
            { name: "grep", status: "error" },
          ],
        }),
        idleMessage("d3", "2026-12-01T10:02:00Z"),
        compactionMessage("d4", "Summary of early work", "2026-12-01T10:03:00Z", thinking),
        userMessage("d5", "Second request", "2026-12-01T10:04:00Z"),
        assistantMessage("d6", "Second answer", {
          created: "2026-12-01T10:05:00Z",
          streamed: "2026-12-01T10:05:10Z",
          model: thinking,
          agent: plan,
          reasoning: "thinking out loud",
          tools: [{ name: "bash", status: "running" }],
        }),
        userMessage("d7", "Third request", "2026-12-01T10:06:00Z"),
        assistantMessage("d8", longReply, { created: "2026-12-01T10:07:00Z" }),
      ]
      const { registry } = yield* setup(seed)

      const recent = yield* run(registry, "messages", { sessionID: "ses_detail" })
      expect(recent.conversation).toMatchObject({
        sessionID: "ses_detail",
        title: "Detailed thread",
        projectLabel: "Alpha App",
      })
      expect(recent.messages.map((message: any) => message.id)).toEqual([
        "msg_d8",
        "msg_d7",
        "msg_d6",
        "msg_d5",
        "msg_d4",
        "msg_d2",
        "msg_d1",
      ])
      expect(recent.next).toBeUndefined()
      expect(recent.hasMore).toBe(false)
      expect(recent.messages[0]).toMatchObject({
        id: "msg_d8",
        type: "assistant",
        createdAt: "2026-12-01T10:07:00.000Z",
        agent: "build",
        model: flash,
        finish: "stop",
        textLength: longReply.length,
        truncated: true,
      })
      expect(recent.messages[0].text).toHaveLength(600)
      expect(recent.messages[0].text.startsWith("Long answer zzz")).toBe(true)
      expect(recent.messages[0].tools).toBeUndefined()
      // Without a settled completion time or streamed timestamp there is no completion instant to report.
      expect(recent.messages[0].completedAt).toBeUndefined()

      // A streamed reply without a settled completion time uses the streamed timestamp.
      expect(recent.messages[2]).toMatchObject({
        id: "msg_d6",
        model: thinking,
        agent: "plan",
        completedAt: "2026-12-01T10:05:10.000Z",
        tools: [{ name: "bash", status: "running" }],
        truncated: false,
      })
      expect(recent.messages[2].text).toBe("Second answer")
      expect(recent.messages[3]).toMatchObject({ id: "msg_d5", type: "user", text: "Second request" })
      expect(recent.messages[4]).toMatchObject({
        id: "msg_d4",
        type: "compaction",
        model: thinking,
        text: "Summary of early work",
      })
      expect(recent.messages[5]).toMatchObject({
        id: "msg_d2",
        completedAt: "2026-12-01T10:01:30.000Z",
        tools: [
          { name: "read", status: "completed" },
          { name: "grep", status: "error" },
        ],
      })
      expect(recent.messages[6]).toMatchObject({ id: "msg_d1", type: "user", text: "First request" })

      const firstPage = yield* run(registry, "messages", { sessionID: "ses_detail", limit: 2 })
      expect(firstPage.messages.map((message: any) => message.id)).toEqual(["msg_d8", "msg_d7"])
      expect(firstPage.hasMore).toBe(true)
      expect(firstPage.next).toBe("msg_d7")

      const secondPage = yield* run(registry, "messages", {
        sessionID: "ses_detail",
        limit: 2,
        before: firstPage.next,
      })
      expect(secondPage.messages.map((message: any) => message.id)).toEqual(["msg_d6", "msg_d5"])
      expect(secondPage.hasMore).toBe(true)
      expect(secondPage.next).toBe("msg_d5")

      const thirdPage = yield* run(registry, "messages", {
        sessionID: "ses_detail",
        limit: 2,
        before: secondPage.next,
      })
      expect(thirdPage.messages.map((message: any) => message.id)).toEqual(["msg_d4", "msg_d2"])
      expect(thirdPage.next).toBe("msg_d2")

      const fourthPage = yield* run(registry, "messages", { sessionID: "ses_detail", limit: 2, before: thirdPage.next })
      expect(fourthPage.messages.map((message: any) => message.id)).toEqual(["msg_d1"])
      expect(fourthPage.hasMore).toBe(false)
      expect(fourthPage.next).toBeUndefined()

      const idleOnly = yield* run(registry, "messages", { sessionID: "ses_detail", types: ["idle"] })
      expect(idleOnly.messages).toMatchObject([{ id: "msg_d3", type: "idle", text: "", textLength: 0 }])

      const usersOnly = yield* run(registry, "messages", { sessionID: "ses_detail", types: ["user"], limit: 50 })
      expect(usersOnly.messages.map((message: any) => message.id)).toEqual(["msg_d7", "msg_d5", "msg_d1"])

      const tiny = yield* run(registry, "messages", { sessionID: "ses_detail", limit: 1, previewChars: 80 })
      expect(tiny.messages[0]).toMatchObject({ id: "msg_d8", textLength: longReply.length, truncated: true })
      expect(tiny.messages[0].text).toHaveLength(80)

      const text = yield* direct(registry, "messages", { sessionID: "ses_detail", limit: 1, previewChars: 80 })
      const rendered = failureText(text)
      expect(rendered).toContain("Conversation: Detailed thread (ses_detail) — project Alpha App")
      expect(rendered).toContain("model deepseek/flash")
      expect(rendered).toContain("finish stop")
      expect(rendered).toContain("preview truncated; full text is")
      expect(rendered).toContain('call conversation_read_text with sessionID "ses_detail", messageID "msg_d8", offset 0')
      expect(rendered).toContain('Older messages: pass before: "msg_d8".')

      const compactOnly = yield* direct(registry, "messages", {
        sessionID: "ses_detail",
        types: ["compaction"],
        previewChars: 80,
      })
      expect(failureText(compactOnly)).toContain("[compaction, 2026-12-01T10:03:00.000Z, model deepseek/flash#thinking]")

      const missing = yield* call(registry, "messages", { sessionID: "ses_missing" })
      expect(missing.metadata).toMatchObject({ error: true })
      expect(failureText(missing)).toContain("Conversation not found: ses_missing")

      expect((yield* call(registry, "messages", { sessionID: "ses_detail", previewChars: 10 })).metadata).toMatchObject({
        error: true,
      })
      expect((yield* call(registry, "messages", { sessionID: "ses_detail", limit: 51 })).metadata).toMatchObject({
        error: true,
      })
    }),
  )

  it.effect("pages through more than one store page of messages", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      seed.sessions.push(
        sessionInfo({
          id: "ses_bulk",
          title: "Bulk thread",
          created: "2026-12-01T10:00:00Z",
          updated: "2026-12-01T12:00:00Z",
        }),
      )
      const start = DateTime.toEpochMillis(at("2026-12-01T10:00:00Z"))
      seed.messages[Session.ID.make("ses_bulk")] = Array.from({ length: 130 }, (_, index) =>
        index % 2 === 0
          ? userMessage(`bulk_${index}`, `Request ${index}`, DateTime.formatIso(DateTime.makeUnsafe(start + index * 1000)))
          : assistantMessage(`bulk_${index}`, `Reply ${index}`, {
              created: DateTime.formatIso(DateTime.makeUnsafe(start + index * 1000)),
            }),
      )
      const { registry } = yield* setup(seed)

      const digest = yield* run(registry, "learn", { sessionID: "ses_bulk" })
      expect(digest).toMatchObject({
        messageCount: 130,
        userMessageCount: 65,
        assistantMessageCount: 65,
        compactionCount: 0,
        truncated: false,
      })
      expect(digest.userRequests.map((entry: any) => entry.messageID)).toEqual([
        "msg_bulk_120",
        "msg_bulk_122",
        "msg_bulk_124",
        "msg_bulk_126",
        "msg_bulk_128",
      ])
      expect(digest.assistantReplies.map((entry: any) => entry.messageID)).toEqual([
        "msg_bulk_121",
        "msg_bulk_123",
        "msg_bulk_125",
        "msg_bulk_127",
        "msg_bulk_129",
      ])

      const recent = yield* run(registry, "messages", { sessionID: "ses_bulk", types: ["user"], limit: 50 })
      expect(recent.messages).toHaveLength(50)
      expect(recent.messages[0].id).toBe("msg_bulk_128")
      expect(recent.hasMore).toBe(true)

      let before: string | undefined = recent.next
      let collected = recent.messages.map((message: any) => message.id)
      while (before !== undefined) {
        const page: Record<string, any> = yield* run(registry, "messages", {
          sessionID: "ses_bulk",
          types: ["user"],
          limit: 50,
          before,
        })
        collected.push(...page.messages.map((message: any) => message.id))
        before = page.next
      }
      expect(collected).toHaveLength(65)
      expect(collected.at(-1)).toBe("msg_bulk_0")
      expect(new Set(collected).size).toBe(65)
    }),
  )

  it.effect("reads bounded character ranges of a message with surrogate-safe offsets", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      const longText = `start-${"x".repeat(3990)}😀${"y".repeat(5000)}`
      seed.sessions.push(
        sessionInfo({
          id: "ses_text",
          title: "Large text",
          created: "2026-12-01T10:00:00Z",
          updated: "2026-12-01T10:10:00Z",
        }),
      )
      seed.messages[Session.ID.make("ses_text")] = [
        assistantMessage("large", longText, {
          created: "2026-12-01T10:01:00Z",
          completed: "2026-12-01T10:01:02Z",
          model: thinking,
        }),
        SessionMessage.Assistant.make({
          id: msgID("parts"),
          type: "assistant",
          agent: build,
          model: flash,
          content: [
            SessionMessage.AssistantText.make({ type: "text", text: "first part" }),
            SessionMessage.AssistantText.make({ type: "text", text: "second part" }),
          ],
          time: { created: at("2026-12-01T10:02:00Z"), completed: at("2026-12-01T10:02:01Z") },
        }),
        userMessage("short", "Tiny message", "2026-12-01T10:03:00Z"),
      ]
      const { registry } = yield* setup(seed)

      const first = yield* run(registry, "read_text", { sessionID: "ses_text", messageID: "msg_large", limit: 200 })
      expect(first).toMatchObject({
        sessionID: "ses_text",
        messageID: "msg_large",
        type: "assistant",
        createdAt: "2026-12-01T10:01:00.000Z",
        completedAt: "2026-12-01T10:01:02.000Z",
        model: thinking,
        offset: 0,
        limit: 200,
        textLength: longText.length,
        next: 200,
      })
      expect(first.text).toBe(longText.slice(0, 200))

      const second = yield* run(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_large",
        offset: first.next,
        limit: 200,
      })
      expect(second).toMatchObject({ offset: 200, next: 400 })
      expect(second.text).toBe(longText.slice(200, 400))

      // Reading one unit at the start of a surrogate pair returns the pair instead of stalling.
      const emojiStart = longText.indexOf("😀")
      const pair = yield* run(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_large",
        offset: emojiStart,
        limit: 1,
      })
      expect(pair.text).toBe("😀")
      expect(pair.offset).toBe(emojiStart)
      expect(pair.next).toBe(emojiStart + 2)

      // An offset inside the pair snaps back to its start and keeps going forward.
      const snapped = yield* run(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_large",
        offset: emojiStart + 1,
        limit: 10,
      })
      expect(snapped.offset).toBe(emojiStart)
      expect(snapped.text).toBe(`😀${"y".repeat(8)}`)
      expect(snapped.next).toBe(emojiStart + 10)

      const end = yield* run(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_large",
        offset: longText.length,
      })
      expect(end).toMatchObject({ offset: longText.length, text: "" })
      expect(end.text).toBe("")
      expect(end.next).toBeUndefined()

      const middle = yield* run(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_large",
        offset: 3990,
        limit: 20,
      })
      expect(middle.text).toBe(`xxxxxx😀${"y".repeat(12)}`)
      expect(middle.next).toBe(4010)

      const parts = yield* run(registry, "read_text", { sessionID: "ses_text", messageID: "msg_parts" })
      expect(parts.text).toBe("first part\n\nsecond part")
      expect(parts.next).toBeUndefined()

      const short = yield* run(registry, "read_text", { sessionID: "ses_text", messageID: "msg_short", offset: 5, limit: 6 })
      expect(short).toMatchObject({ type: "user", text: "messag", offset: 5, textLength: 12, next: 11 })
      expect(short.model).toBeUndefined()
      const shortEnd = yield* run(registry, "read_text", { sessionID: "ses_text", messageID: "msg_short", offset: 5, limit: 7 })
      expect(shortEnd).toMatchObject({ text: "message", offset: 5, textLength: 12 })
      expect(shortEnd.next).toBeUndefined()

      const rendered = yield* direct(registry, "read_text", { sessionID: "ses_text", messageID: "msg_large", limit: 50 })
      expect(failureText(rendered)).toContain("Conversation: Large text (ses_text) — assistant msg_large at 2026-12-01T10:01:00.000Z")
      expect(failureText(rendered)).toContain("(completed 2026-12-01T10:01:02.000Z) — model deepseek/flash#thinking")
      expect(failureText(rendered)).toContain(`Characters 0-50 of ${longText.length} — pass offset 50 to continue.`)

      const past = yield* call(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_short",
        offset: 99,
      })
      expect(past.metadata).toMatchObject({ error: true })
      expect(failureText(past)).toContain("Offset 99 is past the end of the message text (12 characters).")

      const unknownMessage = yield* call(registry, "read_text", { sessionID: "ses_text", messageID: "msg_missing" })
      expect(unknownMessage.metadata).toMatchObject({ error: true })
      expect(failureText(unknownMessage)).toContain("Message msg_missing was not found in conversation ses_text.")

      const missingSession = yield* call(registry, "read_text", { sessionID: "ses_missing", messageID: "msg_short" })
      expect(missingSession.metadata).toMatchObject({ error: true })
      expect(failureText(missingSession)).toContain("Conversation not found: ses_missing")

      const invalidOffset = yield* call(registry, "read_text", {
        sessionID: "ses_text",
        messageID: "msg_short",
        offset: -1,
      })
      expect(invalidOffset.metadata).toMatchObject({ error: true })
    }),
  )

  it.effect("builds a bounded learning digest with counts, models, tools and recent excerpts", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      seed.sessions.push(
        sessionInfo({
          id: "ses_learn",
          title: "Learning thread",
          created: "2026-12-01T10:00:00Z",
          updated: "2026-12-01T10:07:00Z",
        }),
      )
      const thirdReply = `Third reply ${"q".repeat(300)}`
      seed.messages[Session.ID.make("ses_learn")] = [
        userMessage("l1", "first request", "2026-12-01T10:00:00Z"),
        assistantMessage("l2", "first reply", {
          created: "2026-12-01T10:01:00Z",
          model: flash,
          agent: build,
          tools: [
            { name: "read", status: "completed" },
            { name: "grep", status: "completed" },
          ],
        }),
        userMessage("l3", "second request", "2026-12-01T10:02:00Z"),
        assistantMessage("l4", "second reply", {
          created: "2026-12-01T10:03:00Z",
          model: thinking,
          agent: plan,
          tools: [{ name: "read", status: "error" }],
        }),
        userMessage("l5", "third request", "2026-12-01T10:04:00Z"),
        assistantMessage("l5_reply", thirdReply, {
          created: "2026-12-01T10:05:00Z",
          model: flash,
          agent: build,
          tools: [{ name: "bash", status: "completed" }],
        }),
        compactionMessage("l6", "compaction summary text", "2026-12-01T10:06:00Z", thinking),
        idleMessage("l7", "2026-12-01T10:07:00Z"),
      ]
      const { registry } = yield* setup(seed)

      const digest = yield* run(registry, "learn", { sessionID: "ses_learn" })
      expect(digest).toMatchObject({
        conversation: { sessionID: "ses_learn", title: "Learning thread", projectLabel: "Alpha App" },
        messageCount: 8,
        userMessageCount: 3,
        assistantMessageCount: 3,
        compactionCount: 1,
        firstAt: "2026-12-01T10:00:00.000Z",
        lastAt: "2026-12-01T10:07:00.000Z",
        models: [thinking, flash],
        agents: ["build", "plan"],
        toolsUsed: [
          { name: "read", count: 2 },
          { name: "bash", count: 1 },
          { name: "grep", count: 1 },
        ],
        truncated: false,
      })
      expect(digest.userRequests.map((entry: any) => [entry.messageID, entry.text])).toEqual([
        ["msg_l1", "first request"],
        ["msg_l3", "second request"],
        ["msg_l5", "third request"],
      ])
      expect(digest.assistantReplies.map((entry: any) => [entry.messageID, entry.model])).toEqual([
        ["msg_l2", flash],
        ["msg_l4", thinking],
        ["msg_l5_reply", flash],
      ])
      expect(digest.compactionSummaries).toMatchObject([
        { messageID: "msg_l6", text: "compaction summary text", model: thinking, truncated: false },
      ])

      const rendered = yield* direct(registry, "learn", { sessionID: "ses_learn" })
      const text = failureText(rendered)
      expect(text).toContain("Conversation: Learning thread (ses_learn) — project Alpha App")
      expect(text).toContain("Messages scanned: 8 (3 user, 3 assistant, 1 compaction)")
      expect(text).toContain("Time range: 2026-12-01T10:00:00.000Z → 2026-12-01T10:07:00.000Z")
      expect(text).toContain("Models: deepseek/flash#thinking, deepseek/flash")
      expect(text).toContain("Agents: build, plan")
      expect(text).toContain("Tools: read×2, bash×1, grep×1")
      expect(text).toContain("Recent user requests (oldest to newest):")
      expect(text).toContain('"first request"')
      expect(text).toContain("Recent assistant replies (oldest to newest):")
      expect(text).toContain("Compaction summaries:")
      expect(text).toContain("Bounded digest only.")

      const narrow = yield* run(registry, "learn", {
        sessionID: "ses_learn",
        maxUserMessages: 2,
        maxAssistantReplies: 1,
        excerptChars: 80,
      })
      expect(narrow.userRequests.map((entry: any) => entry.messageID)).toEqual(["msg_l3", "msg_l5"])
      expect(narrow.assistantReplies).toMatchObject([
        { messageID: "msg_l5_reply", textLength: thirdReply.length, truncated: true },
      ])
      expect(narrow.assistantReplies[0].text).toHaveLength(80)

      const missing = yield* call(registry, "learn", { sessionID: "ses_missing" })
      expect(missing.metadata).toMatchObject({ error: true })
      expect(failureText(missing)).toContain("Conversation not found: ses_missing")

      const invalid = yield* call(registry, "learn", { sessionID: "ses_learn", maxUserMessages: 21 })
      expect(invalid.metadata).toMatchObject({ error: true })
    }),
  )

  it.effect("authorizes reads with the canonical tool source and maps permission failures", () =>
    Effect.gen(function* () {
      const seed = baseSeed()
      const allowed = yield* setup(seed)
      yield* run(allowed.registry, "list", {})
      expect(allowed.assertions).toContainEqual({
        action: "read",
        resources: ["session:*"],
        save: ["session:*"],
        sessionID,
        agent: build,
        source: { type: "tool", messageID: toolIdentity.messageID, id: expect.any(String) },
      })

      yield* run(allowed.registry, "messages", { sessionID: "ses_alpha1" })
      expect(allowed.assertions).toContainEqual({
        action: "read",
        resources: ["session:ses_alpha1"],
        save: ["session:ses_alpha1"],
        sessionID,
        agent: build,
        source: { type: "tool", messageID: toolIdentity.messageID, id: expect.any(String) },
      })

      yield* run(allowed.registry, "search", { query: "JWT", sessionID: "ses_alpha1" })
      expect(allowed.assertions.at(-1)).toMatchObject({
        action: "read",
        resources: ["session:ses_alpha1"],
        save: ["session:ses_alpha1"],
      })

      const directResult = yield* direct(allowed.registry, "messages", { sessionID: "ses_alpha1", limit: 1 })
      expect(directResult.metadata?.error).toBeUndefined()
      expect(failureText(directResult)).toContain("Conversation: Fix login flow (ses_alpha1)")
      expect(allowed.assertions.at(-1)).toMatchObject({
        source: { type: "tool", messageID: toolIdentity.messageID, id: "call-direct-messages" },
      })

      const denied = yield* setup(seed, {
        assert: (input) =>
          Effect.fail(new Permission.BlockedError({ rules: [], permission: input.action, resources: input.resources })),
      })
      const blocked = yield* call(denied.registry, "list", {})
      expect(blocked.status).toBe("completed")
      expect(blocked.metadata).toMatchObject({ error: true })
      expect(failureText(blocked)).toContain("Permission denied: read")

      const corrected = yield* setup(seed, {
        assert: () =>
          Effect.fail(new Permission.CorrectedError({ feedback: "Ask before reading other conversations" })),
      })
      const feedback = yield* call(corrected.registry, "messages", { sessionID: "ses_alpha1" })
      expect(feedback.status).toBe("completed")
      expect(feedback.metadata).toMatchObject({ error: true })
      expect(failureText(feedback)).toContain("Ask before reading other conversations")

      // The real Permission.assert tunnels a user decline as a defect beneath leaf mapError blankets.
      const declined = yield* setup(seed, {
        assert: () => Effect.die(new Permission.DeclinedError()),
      })
      const exit = yield* Effect.exit(
        declined.registry.snapshot([{ action: "execute", resource: "*", effect: "deny" }]).pipe(
          Effect.flatMap((tools) =>
            tools.execute({
              sessionID,
              ...toolIdentity,
              call: { type: "tool-call", id: "call-declined", name: "conversation_list", input: {} },
            }),
          ),
        ),
      )
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(
          exit.cause.reasons.some(
            (reason) => Cause.isDieReason(reason) && reason.defect instanceof Permission.DeclinedError,
          ),
        ).toBe(true)
      }
    }),
  )

  it.effect("omits absent optional fields from encoded outputs", () =>
    Effect.gen(function* () {
      const { registry } = yield* setup(baseSeed())
      const listed = yield* direct(registry, "list", { limit: 1 })
      expect(listed.output).toMatchObject({
        total: 3,
        truncated: true,
        conversations: [{ sessionID: "ses_alpha1", title: "Fix login flow" }],
      })
      const first = (listed.output as { conversations: Array<Record<string, unknown>> }).conversations[0]!
      expect(Object.keys(first).toSorted()).toEqual(
        ["agent", "archived", "createdAt", "model", "projectID", "projectLabel", "sessionID", "title", "updatedAt"].toSorted(),
      )

      const read = yield* direct(registry, "read_text", { sessionID: "ses_alpha1", messageID: "msg_alpha1_reply" })
      const output = read.output as Record<string, unknown>
      expect(output.text).toBe("The token lifetime is set by the server.")
      expect(output.next).toBeUndefined()
      expect(findUndefined(output)).toEqual([])
    }),
  )
})

function findUndefined(value: unknown, path = ""): string[] {
  if (value === undefined) return [path]
  if (value === null || typeof value !== "object") return []
  return Object.entries(value).flatMap(([key, entry]) => findUndefined(entry, `${path}.${key}`))
}
