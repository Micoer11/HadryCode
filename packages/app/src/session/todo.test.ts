import { describe, expect, test } from "bun:test"
import type {
  JsonValue,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionMessageUser,
} from "@hadrycode/client/promise"
import { parseTodos, sessionTodoSnapshot, sessionTodos } from "./todo"

const model = { id: "model", providerID: "provider" }

function user(id: string): SessionMessageUser {
  return { id, type: "user", text: id, time: { created: 0 } }
}

function assistant(id: string, content: SessionMessageAssistant["content"]): SessionMessageAssistant {
  return { id, type: "assistant", agent: "blueprint", model, content, time: { created: 0 } }
}

function completedTodo(id: string, todos: JsonValue): SessionMessageAssistantTool {
  return {
    type: "tool",
    id,
    name: "todowrite",
    state: { status: "completed", input: { todos }, content: [{ type: "text", text: "Todos updated" }] },
    time: { created: 1, completed: 2 },
  }
}

function streamingTodo(id: string): SessionMessageAssistantTool {
  return {
    type: "tool",
    id,
    name: "todowrite",
    state: { status: "streaming", input: "" },
    time: { created: 1 },
  }
}

describe("parseTodos", () => {
  test("keeps only well-formed items in order", () => {
    expect(
      parseTodos([
        null,
        1,
        { content: "Missing status" },
        { content: 2, status: "pending" },
        { content: "", status: "pending" },
        { content: "Unknown status", status: "done" },
        { content: "Write plan", status: "completed" },
        { content: "Implement plan", status: "in_progress" },
        { content: "Verify", status: "pending" },
        { content: "Skipped", status: "cancelled" },
      ]),
    ).toEqual([
      { content: "Write plan", status: "completed" },
      { content: "Implement plan", status: "in_progress" },
      { content: "Verify", status: "pending" },
      { content: "Skipped", status: "cancelled" },
    ])
  })

  test("treats missing or non-list input as empty", () => {
    expect(parseTodos(undefined)).toEqual([])
    expect(parseTodos(null)).toEqual([])
    expect(parseTodos("pending")).toEqual([])
    expect(parseTodos({ content: "Not a list", status: "pending" })).toEqual([])
    expect(parseTodos([])).toEqual([])
  })
})

describe("sessionTodos", () => {
  test("uses the latest completed todowrite call", () => {
    const messages: SessionMessageInfo[] = [
      user("msg_user"),
      assistant("msg_first", [
        completedTodo("tool_first", [{ content: "First", status: "in_progress" }]),
        completedTodo("tool_second", [
          { content: "First", status: "completed" },
          { content: "Second", status: "in_progress" },
        ]),
      ]),
      assistant("msg_pending", [
        completedTodo("tool_third", [{ content: "Third", status: "pending" }]),
        streamingTodo("tool_streaming"),
      ]),
    ]

    expect(sessionTodos(messages)).toEqual([{ content: "Third", status: "pending" }])
  })

  test("ignores other tools and stops at the revert boundary", () => {
    const messages: SessionMessageInfo[] = [
      user("msg_user"),
      assistant("msg_visible", [completedTodo("tool_visible", [{ content: "Visible", status: "completed" }])]),
      user("msg_reverted"),
      assistant("msg_reverted_tools", [completedTodo("tool_hidden", [{ content: "Hidden", status: "pending" }])]),
      assistant("msg_other", [
        {
          type: "tool",
          id: "tool_read",
          name: "read",
          state: {
            status: "completed",
            input: { todos: [{ content: "Not a todo", status: "pending" }] },
            content: [{ type: "text", text: "ok" }],
          },
          time: { created: 1, completed: 2 },
        },
      ]),
    ]

    expect(sessionTodos(messages, "msg_reverted")).toEqual([{ content: "Visible", status: "completed" }])
    expect(sessionTodos(messages, "msg_missing")).toEqual([{ content: "Hidden", status: "pending" }])
    expect(sessionTodos(messages.slice(4))).toEqual([])
  })

  test("reports whether the latest list predates the last user message", () => {
    const first = assistant("msg_first", [
      completedTodo("tool_first", [{ content: "First", status: "completed" }]),
    ])

    const messages: SessionMessageInfo[] = [user("msg_user_1"), first]

    expect(sessionTodoSnapshot(messages)).toEqual({
      todos: [{ content: "First", status: "completed" }],
      beforeLastUser: false,
      turnID: "msg_user_1",
    })

    expect(sessionTodoSnapshot([...messages, user("msg_user_2")])).toEqual({
      todos: [{ content: "First", status: "completed" }],
      beforeLastUser: true,
      turnID: "msg_user_1",
    })

    const second = assistant("msg_second", [
      completedTodo("tool_second", [{ content: "Second", status: "in_progress" }]),
    ])

    expect(sessionTodoSnapshot([...messages, user("msg_user_2"), second])).toEqual({
      todos: [{ content: "Second", status: "in_progress" }],
      beforeLastUser: false,
      turnID: "msg_user_2",
    })
  })

  test("keeps the owning turn when later user messages and turns arrive", () => {
    const first = assistant("msg_first", [
      completedTodo("tool_first", [{ content: "First", status: "completed" }]),
    ])

    const messages: SessionMessageInfo[] = [user("msg_user_1"), first]

    expect(sessionTodoSnapshot(messages).turnID).toBe("msg_user_1")

    const followUp: SessionMessageInfo[] = [
      ...messages,
      user("msg_user_2"),
      assistant("msg_follow_up", [{ type: "text", text: "No new list" }]),
    ]

    expect(sessionTodoSnapshot(followUp)).toEqual({
      todos: [{ content: "First", status: "completed" }],
      beforeLastUser: true,
      turnID: "msg_user_1",
    })
  })

  test("anchors a leading assistant tool call to its own turn", () => {
    const messages: SessionMessageInfo[] = [
      assistant("msg_leading", [completedTodo("tool_leading", [{ content: "Leading", status: "completed" }])]),
    ]

    expect(sessionTodoSnapshot(messages)).toEqual({
      todos: [{ content: "Leading", status: "completed" }],
      beforeLastUser: false,
      turnID: "msg_leading",
    })
  })

  test("anchors a failed idle turn after a shell to the assistant that follows", () => {
    const messages = [
      {
        id: "msg_shell",
        type: "shell",
        shellID: "sh_1",
        command: "exit 1",
        status: "exited",
        exit: 1,
        time: { created: 0 },
      },
      {
        id: "msg_idle",
        type: "idle",
        outcome: "failed",
        error: { type: "provider.error", message: "Shell failed" },
        time: { created: 0 },
      },
      assistant("msg_after_idle", [
        completedTodo("tool_after_idle", [{ content: "After idle", status: "completed" }]),
      ]),
    ] satisfies SessionMessageInfo[]

    expect(sessionTodoSnapshot(messages)).toEqual({
      todos: [{ content: "After idle", status: "completed" }],
      beforeLastUser: false,
      turnID: "msg_idle",
    })
  })

  test("returns an empty list when the latest call has malformed todos", () => {
    const messages: SessionMessageInfo[] = [
      user("msg_user"),
      assistant("msg_invalid", [completedTodo("tool_invalid", { todos: [] })]),
    ]

    expect(sessionTodos(messages)).toEqual([])
    expect(sessionTodoSnapshot(messages).beforeLastUser).toBe(false)
    expect(sessionTodoSnapshot([])).toEqual({ todos: [], beforeLastUser: false, turnID: undefined })
  })
})
