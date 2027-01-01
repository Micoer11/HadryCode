import { describe, expect, test } from "bun:test"
import {
  GROUP_MENTION_MAX_DELIVERIES,
  activeConversation,
  assistantText,
  buildGroupContextNote,
  buildGroupPrompt,
  buildPeerPrompt,
  buildReviewPrompt,
  buildTaskPrompt,
  deleteBlockEnd,
  extractBotBtw,
  formatGroupTranscript,
  groupConversationId,
  groupMessageId,
  groupMessageLine,
  groupSlug,
  isMirrorableGroupMessage,
  legacyConversationId,
  mentionedBotIds,
  migrateGroupsState,
  mirrorMessageId,
  nextConversationNumber,
  nextGroupId,
  parseGroupCommand,
  planMentionDeliveries,
  planMirrorBatch,
  routeGroupMessage,
  trimMessages,
  type GroupConversation,
  type GroupMessage,
  type MentionBot,
} from "./model"

const bots: MentionBot[] = [
  { id: "research", name: "Research" },
  { id: "research-bot", name: "Deep Research" },
  { id: "bot", name: "Helper" },
  { id: "bot-2", name: "Checker" },
]

describe("mentionedBotIds", () => {
  test("matches @id and @name case-insensitively", () => {
    expect(mentionedBotIds("@RESEARCH, please look", bots, { plain: false })).toEqual(["research"])
    expect(mentionedBotIds("ask @research-bot first", bots, { plain: false })).toEqual(["research-bot"])
    expect(mentionedBotIds("ask @Deep Research and @bot-2", bots, { plain: false })).toEqual([
      "research-bot",
      "bot-2",
    ])
    expect(mentionedBotIds("ask @checker and @Helper", bots, { plain: false })).toEqual(["bot-2", "bot"])
  })

  test("prefers the longest overlapping name", () => {
    expect(mentionedBotIds("ask @research bot now", [{ id: "r1", name: "Research Bot" }, { id: "r2", name: "Research" }])).toEqual([
      "r1",
    ])
  })

  test("respects word boundaries", () => {
    expect(mentionedBotIds("email me at me@bot.com", bots, { plain: false })).toEqual([])
    expect(mentionedBotIds("ping @bot-2", [{ id: "bot" }], { plain: false })).toEqual([])
    expect(mentionedBotIds("ping @bot-2", bots, { plain: false })).toEqual(["bot-2"])
    expect(mentionedBotIds("ping @bot.", [{ id: "bot" }], { plain: false })).toEqual(["bot"])
    expect(mentionedBotIds("ping @bot_2", [{ id: "bot" }], { plain: false })).toEqual([])
  })

  test("plain names match unless plain is disabled", () => {
    expect(mentionedBotIds("research please", [{ id: "r", name: "Research" }])).toEqual(["r"])
    expect(mentionedBotIds("research please", [{ id: "r", name: "Research" }], { plain: false })).toEqual([])
    expect(mentionedBotIds("@research please", [{ id: "r", name: "Research" }], { plain: false })).toEqual(["r"])
  })

  test("returns each bot once in appearance order", () => {
    expect(mentionedBotIds("@bot-2 and @bot and @bot-2", bots, { plain: false })).toEqual(["bot-2", "bot"])
  })
})

describe("routeGroupMessage", () => {
  test("broadcasts when nobody is mentioned and targets mentions otherwise", () => {
    expect(routeGroupMessage("hello", [])).toEqual({ mode: "none", targets: [] })
    expect(routeGroupMessage("hello @ghost", bots.slice(0, 2))).toEqual({
      mode: "broadcast",
      targets: ["research", "research-bot"],
    })
    expect(routeGroupMessage("bot-2 can you check?", bots)).toEqual({ mode: "targeted", targets: ["bot-2"] })
  })

  test("explicit mentions win so other bot names stay plain text", () => {
    expect(routeGroupMessage("@Helper watch Checker and report", bots)).toEqual({
      mode: "targeted",
      targets: ["bot"],
    })
  })

  test("matches Arabic names with attached prefixes and a vocative addressee", () => {
    const arabic: MentionBot[] = [
      { id: "programmer", name: "المبرمج" },
      { id: "philosopher", name: "الفيلسوف" },
    ]

    expect(routeGroupMessage("للمبرمج اكتب دالة", arabic)).toEqual({ mode: "targeted", targets: ["programmer"] })
    expect(routeGroupMessage("يا فيلسوف راقب المبرمج", arabic)).toEqual({
      mode: "targeted",
      targets: ["philosopher"],
    })
    expect(routeGroupMessage("@الفيلسوف راقب المبرمج", arabic)).toEqual({
      mode: "targeted",
      targets: ["philosopher"],
    })
    expect(routeGroupMessage("المبرمج والفيلسوف شكراً", arabic)).toEqual({
      mode: "targeted",
      targets: ["programmer", "philosopher"],
    })
    expect(routeGroupMessage("مبرمج اكتب دالة", arabic)).toEqual({ mode: "targeted", targets: ["programmer"] })
  })
})

describe("planMentionDeliveries", () => {
  const group: MentionBot[] = [
    { id: "lead", name: "Lead" },
    { id: "writer", name: "Writer" },
    { id: "checker", name: "Checker" },
  ]

  test("delivers explicit mentions only and skips the sender", () => {
    expect(
      planMentionDeliveries({ text: "Writer please draft this", bots: group, from: "lead", engaged: [], budget: 8 }),
    ).toEqual({ targets: [], limitReached: false })
    expect(
      planMentionDeliveries({ text: "@writer draft this", bots: group, from: "lead", engaged: [], budget: 8 }).targets,
    ).toEqual([{ botId: "writer", mode: "task" }])
    expect(
      planMentionDeliveries({ text: "@lead @writer @checker", bots: group, from: "lead", engaged: [], budget: 8 }).targets,
    ).toEqual([
      { botId: "writer", mode: "task" },
      { botId: "checker", mode: "task" },
    ])
  })

  test("sends peer messages to engaged bots and tasks to new ones", () => {
    const plan = planMentionDeliveries({
      text: "@writer and @checker please look",
      bots: group,
      from: "lead",
      engaged: ["lead", "writer"],
      budget: 8,
    })

    expect(plan.targets).toEqual([
      { botId: "writer", mode: "peer" },
      { botId: "checker", mode: "task" },
    ])
  })

  test("stops at the per-turn delivery budget", () => {
    expect(GROUP_MENTION_MAX_DELIVERIES).toBeGreaterThan(1)

    const first = planMentionDeliveries({ text: "@writer @checker", bots: group, from: "lead", engaged: [], budget: 1 })
    expect(first.targets).toEqual([{ botId: "writer", mode: "task" }])
    expect(first.limitReached).toBe(true)
    expect(
      planMentionDeliveries({ text: "@writer", bots: group, from: "lead", engaged: [], budget: 0 }),
    ).toEqual({ targets: [], limitReached: true })
    expect(
      planMentionDeliveries({ text: "no mentions", bots: group, from: "lead", engaged: [], budget: 0 }),
    ).toEqual({ targets: [], limitReached: false })
  })

  test("delivers Arabic name mentions between bots", () => {
    const arabic: MentionBot[] = [
      { id: "programming-bot", name: "المبرمج" },
      { id: "philosophy-bot", name: "الفيلسوف" },
    ]

    expect(
      planMentionDeliveries({
        text: "أهلاً @الفيلسوف، ما رأيك؟",
        bots: arabic,
        from: "programming-bot",
        engaged: ["programming-bot", "philosophy-bot"],
        budget: 8,
      }).targets,
    ).toEqual([{ botId: "philosophy-bot", mode: "peer" }])
    expect(
      planMentionDeliveries({
        text: "@philosophy-bot أرجو المراجعة",
        bots: arabic,
        from: "programming-bot",
        engaged: ["programming-bot"],
        budget: 8,
      }).targets,
    ).toEqual([{ botId: "philosophy-bot", mode: "task" }])
  })
})

describe("parseGroupCommand", () => {
  test("parses known commands case-insensitively with optional args", () => {
    expect(parseGroupCommand("  /help  ")).toEqual({ name: "help", args: "" })
    expect(parseGroupCommand("/STOP now")).toEqual({ name: "stop", args: "now" })
    expect(parseGroupCommand("/clear all")).toEqual({ name: "clear", args: "all" })
  })

  test("ignores plain text, unknown commands, and malformed commands", () => {
    expect(parseGroupCommand("hello")).toBeUndefined()
    expect(parseGroupCommand("/unknown")).toBeUndefined()
    expect(parseGroupCommand("/help@bot")).toBeUndefined()
    expect(parseGroupCommand("/")).toBeUndefined()
  })
})

describe("messages", () => {
  test("assistantText joins trimmed text parts and ignores non-text", () => {
    expect(
      assistantText({
        content: [
          { type: "reasoning", text: "hidden" },
          { type: "text", text: "  First  " },
          { type: "text", text: "   " },
          { type: "text", text: "Second" },
        ],
      }),
    ).toBe("First\n\nSecond")
    expect(assistantText({ content: [{ type: "text", text: " " }] })).toBe("")
  })

  test("trimMessages keeps the newest messages without mutating the input", () => {
    const messages: GroupMessage[] = Array.from({ length: 5 }, (_, index) => ({
      id: `m${index}`,
      kind: "system",
      text: String(index),
      at: index,
    }))
    const trimmed = trimMessages(messages, 3)

    expect(trimmed.map((message) => message.text)).toEqual(["2", "3", "4"])
    expect(messages).toHaveLength(5)
    expect(trimMessages(messages, 10)).toEqual(messages)
    expect(trimMessages(messages, 10)).not.toBe(messages)
  })

  test("deleteBlockEnd removes a whole user turn but only a lone bot or system entry", () => {
    const turn: GroupMessage[] = [
      { id: "u1", kind: "user", text: "one", at: 1 },
      { id: "b1", kind: "bot", botId: "a", text: "reply", at: 2 },
      { id: "s1", kind: "system", text: "note", at: 3 },
      { id: "b2", kind: "bot", botId: "b", text: "reply", at: 4 },
      { id: "u2", kind: "user", text: "two", at: 5 },
      { id: "b3", kind: "bot", botId: "a", text: "reply", at: 6 },
    ]

    expect(deleteBlockEnd(turn, 0)).toBe(4)
    expect(deleteBlockEnd(turn, 1)).toBe(2)
    expect(deleteBlockEnd(turn, 2)).toBe(3)
    expect(deleteBlockEnd(turn, 4)).toBe(6)
    expect(deleteBlockEnd(turn, -1)).toBe(-1)
  })

  test("group ids slug names and stay unique", () => {
    expect(groupSlug("Research Team!")).toBe("research-team")
    expect(nextGroupId("Research Team", ["research-team"])).toBe("research-team-2")
    expect(nextGroupId("فريق البحث", [])).toBe("فريق-البحث")
    expect(groupMessageId()).toStartWith("m-")
    expect(groupMessageId()).not.toBe(groupMessageId())
  })
})

describe("group transcripts and prompts", () => {
  const roster: MentionBot[] = [
    { id: "lead", name: "Lead" },
    { id: "checker", name: "Checker" },
  ]
  const history: GroupMessage[] = [
    { id: "s1", kind: "system", text: "/clear done", at: 1 },
    { id: "u1", kind: "user", text: "Plan the release", at: 2 },
    { id: "b1", kind: "bot", botId: "lead", text: "I will draft\nthe plan.", at: 3 },
    { id: "b2", kind: "bot", botId: "checker", text: "I will review it.", at: 4 },
    { id: "e1", kind: "bot", botId: "checker", text: "", error: "boom", status: "error", at: 5 },
    { id: "t1", kind: "task", botId: "checker", parent: "lead", text: "Check step 2", at: 6 },
  ]

  test("labels user lines separately from bot lines and keeps entries single-line", () => {
    expect(formatGroupTranscript({ messages: history, bots: roster })).toBe(
      [
        "User: Plan the release",
        "Lead (bot, @lead): I will draft the plan.",
        "Checker (bot, @checker): I will review it.",
        "Checker (bot, @checker, task from Lead): Check step 2",
      ].join("\n"),
    )
  })

  test("keeps only the newest entries that fit the bounds", () => {
    expect(formatGroupTranscript({ messages: history, bots: roster, limit: 2 })).toBe(
      "Checker (bot, @checker): I will review it.\nChecker (bot, @checker, task from Lead): Check step 2",
    )
    expect(
      formatGroupTranscript({ messages: history, bots: roster, limit: 4, maxChars: 120 }),
    ).not.toContain("Plan the release")
  })

  test("group prompt distinguishes the human turn from teammate messages", () => {
    const prompt = buildGroupPrompt({
      groupName: "Release",
      roster,
      botId: "lead",
      userText: "Now write the notes",
      transcript: formatGroupTranscript({ messages: history, bots: roster }),
    })

    expect(prompt).toContain("you are Lead (bot, @lead)")
    expect(prompt).toContain("Other bots in this group: @Checker (@checker).")
    expect(prompt).toContain('Only messages labeled "User:" are written by the human user')
    expect(prompt).toContain("every @mention of a teammate in a bot's message is delivered to that bot")
    expect(prompt).toContain("User's latest message (answer this):\nNow write the notes")
    expect(prompt).toContain("Checker (bot, @checker): I will review it.")
  })

  test("group prompt reports teammate status and the supervision follow-up", () => {
    const prompt = buildGroupPrompt({
      groupName: "Release",
      roster,
      botId: "lead",
      userText: "Watch Checker",
      transcript: "",
      running: ["checker"],
    })

    expect(prompt).toContain("Teammate status right now: @Checker (working on a task right now).")
    expect(prompt).toContain("follow-up turn to review its reply and write the report for the user")
  })

  test("review prompt asks the delegator to report on the finished task without delegating again", () => {
    const prompt = buildReviewPrompt({
      groupName: "Release",
      roster,
      botId: "lead",
      helperId: "checker",
      userText: "Plan the release",
      reply: "Steps 1-3 are ready",
      transcript: formatGroupTranscript({
        messages: [
          ...history,
          { id: "t2", kind: "task", botId: "checker", parent: "lead", text: "Steps 1-3 are ready", at: 7 },
        ],
        bots: roster,
      }),
    })

    expect(prompt).toContain("you are Lead (bot, @lead)")
    expect(prompt).toContain("You delegated part of the user's task to Checker (bot, @checker)")
    expect(prompt).toContain("Checker's reply to your request:\nSteps 1-3 are ready")
    expect(prompt).toContain("post your report to the user")
    expect(prompt).toContain("Do not delegate further")
    expect(prompt).toContain("User's original message:\nPlan the release")

    const failed = buildReviewPrompt({
      groupName: "Release",
      roster,
      botId: "lead",
      helperId: "checker",
      userText: "Plan the release",
      reply: "",
      error: "model unavailable",
      transcript: "",
    })

    expect(failed).toContain("Checker's task failed with this error:\nmodel unavailable")
  })

  test("task prompt tells the delegate who asked and keeps the shared transcript", () => {
    const prompt = buildTaskPrompt({
      groupName: "Release",
      roster,
      botId: "checker",
      from: "lead",
      request: "@checker review step 2",
      userText: "Plan the release",
      transcript: formatGroupTranscript({ messages: history, bots: roster }),
    })

    expect(prompt).toContain("you are Checker (bot, @checker)")
    expect(prompt).toContain("Other bots in this group: @Lead (@lead).")
    expect(prompt).toContain("Lead (bot, @lead) asked for your help")
    expect(prompt).toContain("Lead's request to you:\n@checker review step 2")
    expect(prompt).toContain("Lead (bot, @lead): I will draft the plan.")
    expect(prompt).toContain("User's original message:\nPlan the release")
  })

  test("peer prompt tells a mentioned bot who messaged it and how to reply", () => {
    const prompt = buildPeerPrompt({
      groupName: "Release",
      roster,
      botId: "checker",
      from: "lead",
      message: "@checker can you review step 2?",
      transcript: formatGroupTranscript({ messages: history, bots: roster }),
    })

    expect(prompt).toContain("you are Checker (bot, @checker)")
    expect(prompt).toContain("Other bots in this group: @Lead (@lead).")
    expect(prompt).toContain("Lead (bot, @lead) sent you a message by mentioning you")
    expect(prompt).toContain("every @mention of a teammate is delivered to that bot")
    expect(prompt).toContain("Lead's message to you:\n@checker can you review step 2?")
    expect(prompt).toContain("Lead (bot, @lead): I will draft the plan.")

    const busy = buildPeerPrompt({
      groupName: "Release",
      roster,
      botId: "checker",
      from: "lead",
      message: "@checker quick question",
      busy: true,
    })

    expect(busy).toContain("while you were busy with other work")
    expect(busy).toContain("quick note (btw)")
    expect(busy).toContain("without restarting or repeating your earlier work")
  })

  test("btw tags are stripped from replies and routed to the named teammate only", () => {
    const parsed = extractBotBtw({
      text: 'Here is my plan.\n<btw to="@Checker">Did you check step 2?</btw>\n<btw to="lead">Self note</btw>\n<btw to="@Unknown">Ignore me</btw>',
      bots: roster,
      from: "lead",
    })

    expect(parsed.messages).toEqual([{ botId: "checker", text: "Did you check step 2?" }])
    expect(parsed.text).toBe("Here is my plan.")
    expect(extractBotBtw({ text: "Plain reply", bots: roster, from: "lead" })).toEqual({
      text: "Plain reply",
      messages: [],
    })
  })
})

describe("conversations and ids", () => {
  test("conversation and legacy ids are distinct and well formed", () => {
    expect(groupConversationId()).toStartWith("c-")
    expect(groupConversationId()).not.toBe(groupConversationId())
    expect(legacyConversationId("122")).toBe("122-main")
  })

  test("nextConversationNumber continues the highest numbered title", () => {
    expect(nextConversationNumber([])).toBe(1)
    expect(nextConversationNumber([""])).toBe(2)
    expect(nextConversationNumber(["Conversation 1"])).toBe(2)
    expect(nextConversationNumber(["Conversation 1", "Conversation 3"])).toBe(4)
  })

  test("activeConversation prefers the flagged conversation and falls back to the first", () => {
    const base = { sessions: {}, cursors: {}, messages: [], createdAt: 1, updatedAt: 1 }
    const first: GroupConversation = { ...base, id: "a", title: "A" }
    const second: GroupConversation = { ...base, id: "b", title: "B", active: true }

    expect(activeConversation([first, second])?.id).toBe("b")
    expect(activeConversation([first])?.id).toBe("a")
    expect(activeConversation([])).toBeUndefined()
  })
})

describe("migrateGroupsState", () => {
  test("moves flat group sessions and root messages into the first conversation", () => {
    const migrated = migrateGroupsState({
      groups: [
        {
          id: "122",
          serverKey: "local",
          name: "General",
          description: "Daily talk",
          directory: "C:/work",
          bots: [{ botId: "alpha" }],
          sessions: { alpha: "ses_a" },
          createdAt: 10,
          updatedAt: 20,
        },
      ],
      messages: {
        "122": [
          { id: "m1", kind: "user", text: "hello", at: 11 },
          { id: "m2", kind: "bot", botId: "alpha", text: "hi", at: 12 },
        ],
      },
    })

    expect(migrated.directChats).toEqual([])
    expect(migrated.groups).toHaveLength(1)
    const group = migrated.groups[0] as Record<string, unknown>
    expect(group.id).toBe("122")
    expect(group).not.toHaveProperty("sessions")
    expect(group.conversations).toEqual([
      {
        id: "122-main",
        title: "",
        sessions: { alpha: "ses_a" },
        cursors: {},
        messages: [
          { id: "m1", kind: "user", text: "hello", at: 11 },
          { id: "m2", kind: "bot", botId: "alpha", text: "hi", at: 12 },
        ],
        createdAt: 10,
        updatedAt: 20,
        active: true,
      },
    ])
  })

  test("keeps migrated conversations, normalizes the active flag, and preserves valid direct chats", () => {
    const migrated = migrateGroupsState({
      groups: [
        {
          id: "team",
          serverKey: "local",
          name: "Team",
          description: "",
          directory: "C:/work",
          bots: [],
          conversations: [
            { id: "c1", title: "Conversation 1", sessions: {}, cursors: {}, messages: [], createdAt: 1, updatedAt: 2 },
            { id: "c2", title: "Conversation 2", sessions: {}, cursors: { a: "m9" }, messages: [], createdAt: 3, updatedAt: 4 },
          ],
          createdAt: 1,
          updatedAt: 4,
        },
      ],
      directChats: [
        { id: "d1", serverKey: "local", botId: "alpha", title: "Alpha", sessionID: "ses_1", createdAt: 1, updatedAt: 2 },
        { id: "bad", serverKey: "local", botId: "alpha", title: "Missing session", createdAt: 1, updatedAt: 2 },
      ],
    })

    const group = migrated.groups[0] as { conversations: GroupConversation[] }
    expect(group.conversations.map((conversation) => conversation.id)).toEqual(["c1", "c2"])
    expect(group.conversations.map((conversation) => conversation.active === true)).toEqual([true, false])
    expect(group.conversations[1]?.cursors).toEqual({ a: "m9" })
    expect(migrated.directChats).toHaveLength(1)
    expect((migrated.directChats[0] as { id: string }).id).toBe("d1")

    const flagged = migrateGroupsState({
      groups: [
        {
          id: "team",
          serverKey: "local",
          name: "Team",
          description: "",
          directory: "C:/work",
          bots: [],
          conversations: [
            { id: "c1", title: "One", sessions: {}, cursors: {}, messages: [], createdAt: 1, updatedAt: 2, active: true },
            { id: "c2", title: "Two", sessions: {}, cursors: {}, messages: [], createdAt: 3, updatedAt: 4, active: true },
          ],
          createdAt: 1,
          updatedAt: 4,
        },
      ],
    })
    const flaggedGroup = flagged.groups[0] as { conversations: GroupConversation[] }
    expect(flaggedGroup.conversations.filter((conversation) => conversation.active === true).map((c) => c.id)).toEqual([
      "c1",
    ])
  })
})

describe("mirroring group messages into bot sessions", () => {
  const roster: MentionBot[] = [
    { id: "lead", name: "Lead" },
    { id: "checker", name: "Checker" },
  ]
  const messages: GroupMessage[] = [
    { id: "u1", kind: "user", text: "Plan the release", at: 1 },
    { id: "s1", kind: "system", text: "checker asked lead for help", at: 2 },
    { id: "b1", kind: "bot", botId: "lead", text: "Drafting now", at: 3 },
    { id: "e1", kind: "bot", botId: "checker", text: "", error: "boom", status: "error", at: 4 },
    { id: "u2", kind: "user", text: "/help", at: 5 },
    { id: "t1", kind: "task", botId: "checker", parent: "lead", text: "Review step 2", at: 6 },
    { id: "b2", kind: "bot", botId: "checker", text: "Looks good", at: 7 },
    { id: "x1", kind: "bot", botId: "lead", text: "   ", at: 8 },
  ]

  test("isMirrorableGroupMessage hides system, command, error, empty, and own messages", () => {
    expect(messages.map((message) => isMirrorableGroupMessage(message))).toEqual([
      true,
      false,
      true,
      false,
      false,
      true,
      true,
      false,
    ])
    expect(
      messages.filter((message) => isMirrorableGroupMessage(message, "lead")).map((message) => message.id),
    ).toEqual(["u1", "t1", "b2"])
  })

  test("planMirrorBatch mirrors incrementally from the cursor and advances past filtered entries", () => {
    const first = planMirrorBatch({ messages, selfBotId: "checker" })
    expect(first.entries.map((entry) => entry.id)).toEqual(["u1", "b1"])
    expect(first.cursor).toBe("x1")

    const next = planMirrorBatch({ messages, cursor: "b1", selfBotId: "lead" })
    expect(next.entries.map((entry) => entry.id)).toEqual(["t1", "b2"])
    expect(next.cursor).toBe("x1")

    const noBots = planMirrorBatch({ messages: [{ id: "s", kind: "system", text: "only system", at: 1 }] })
    expect(noBots.entries).toEqual([])
    expect(noBots.cursor).toBe("s")
    expect(planMirrorBatch({ messages: [] })).toEqual({ entries: [] })
  })

  test("planMirrorBatch seeds the newest messages when there is no cursor and honors stop bounds", () => {
    const seeded = planMirrorBatch({ messages, seedLimit: 2 })
    expect(seeded.entries.map((entry) => entry.id)).toEqual(["b2"])
    expect(seeded.cursor).toBe("x1")

    const inclusive = planMirrorBatch({ messages, stop: { id: "b1", inclusive: true } })
    expect(inclusive.entries.map((entry) => entry.id)).toEqual(["u1", "b1"])
    expect(inclusive.cursor).toBe("b1")

    const exclusive = planMirrorBatch({ messages, stop: { id: "b1", inclusive: false } })
    expect(exclusive.entries.map((entry) => entry.id)).toEqual(["u1"])
    expect(exclusive.cursor).toBe("s1")

    const missing = planMirrorBatch({ messages, cursor: "b1", stop: { id: "gone", inclusive: true } })
    expect(missing.entries.map((entry) => entry.id)).toEqual(["t1", "b2"])
  })

  test("mirrorMessageId is deterministic per conversation, message, and bot", () => {
    const id = mirrorMessageId("c1", "m1", "botA")
    expect(id).toBe(mirrorMessageId("c1", "m1", "botA"))
    expect(id).toStartWith("msg_")
    expect(id).not.toBe(mirrorMessageId("c2", "m1", "botA"))
    expect(id).not.toBe(mirrorMessageId("c1", "m2", "botA"))
    expect(id).not.toBe(mirrorMessageId("c1", "m1", "botB"))
  })

  test("groupMessageLine labels user and teammate messages and skips hidden entries", () => {
    expect(groupMessageLine(messages[0]!, roster)).toEqual({
      text: "User: Plan the release",
      description: "User: Plan the release",
    })
    expect(groupMessageLine(messages[2]!, roster)).toEqual({
      text: "Lead (bot, @lead): Drafting now",
      description: "Lead (bot, @lead): Drafting now",
    })
    expect(groupMessageLine(messages[5]!, roster)?.text).toBe(
      "Checker (bot, @checker, task from Lead): Review step 2",
    )
    expect(groupMessageLine({ id: "m", kind: "user", text: "line one\n\nline two", at: 1 }, roster)?.text).toBe(
      "User: line one line two",
    )
    expect(groupMessageLine(messages[1]!, roster)).toBeUndefined()
    expect(groupMessageLine(messages[3]!, roster)).toBeUndefined()
    expect(groupMessageLine(messages[7]!, roster)).toBeUndefined()
  })

  test("context note names the other bots and marks labels as bot or user messages", () => {
    const note = buildGroupContextNote({ groupName: "Release", roster, botId: "lead" })
    expect(note).toContain('you are Lead (bot, @lead)')
    expect(note).toContain("Other bots in this group: @Checker (@checker).")
    expect(note).toContain('Only messages labeled "User:" are from the human user')

    const alone = buildGroupContextNote({ groupName: "Solo", roster: [roster[0]!], botId: "lead" })
    expect(alone).toContain("You are the only bot in this group.")
  })

  test("prompts omit the old transcript when sessions mirror it and always end with the context note", () => {
    const base = { groupName: "Release", roster, botId: "lead", userText: "Go" }
    const prompt = buildGroupPrompt(base)
    expect(prompt).not.toContain("Recent group transcript")
    expect(prompt.endsWith(buildGroupContextNote(base))).toBe(true)
    expect(buildGroupPrompt({ ...base, transcript: "" })).toContain("Recent group transcript")
    expect(
      buildTaskPrompt({ groupName: "Release", roster, botId: "checker", from: "lead", request: "Check", userText: "Go" }),
    ).not.toContain("Recent group transcript")
    expect(
      buildPeerPrompt({ groupName: "Release", roster, botId: "checker", from: "lead", message: "Hi" }),
    ).not.toContain("Recent group transcript")
    expect(
      buildReviewPrompt({
        groupName: "Release",
        roster,
        botId: "lead",
        helperId: "checker",
        userText: "Go",
        reply: "Done",
      }).endsWith(buildGroupContextNote(base)),
    ).toBe(true)
  })
})
