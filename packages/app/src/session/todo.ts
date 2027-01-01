import { Option, Schema } from "effect"
import type { JsonValue, SessionMessageInfo } from "@hadrycode/client/promise"

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled"

export type Todo = {
  content: string
  status: TodoStatus
}

export type SessionTodoSnapshot = {
  todos: Todo[]
  beforeLastUser: boolean
  /** The timeline turn that owns the latest completed `todowrite` call. */
  turnID?: string
}

const TodoItemSchema = Schema.Struct({
  content: Schema.String,
  status: Schema.Literals(["pending", "in_progress", "completed", "cancelled"]),
})

const decodeTodoItem = Schema.decodeUnknownOption(TodoItemSchema)

const decodeTodoList = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))

export function parseTodos(value: JsonValue | undefined): Todo[] {
  return Option.match(decodeTodoList(value), {
    onNone: () => [],
    onSome: (items) =>
      items.flatMap((item) =>
        Option.match(decodeTodoItem(item), {
          onNone: () => [],
          onSome: (todo) => (todo.content ? [todo] : []),
        }),
      ),
  })
}

/** The current list is the input of the latest completed `todowrite` call before the revert boundary. */
export function sessionTodoSnapshot(
  messages: ReadonlyArray<SessionMessageInfo>,
  boundary?: string,
): SessionTodoSnapshot {
  const boundaryIndex = boundary ? messages.findIndex((message) => message.id === boundary) : -1
  const visible = messages.slice(0, boundaryIndex === -1 ? messages.length : boundaryIndex)

  let turnID: string | undefined
  let shellTurn = false
  let latest: { index: number; todos: JsonValue | undefined; turnID?: string } | undefined

  visible.forEach((message, index) => {
    if (message.type === "user") {
      turnID = message.id
      shellTurn = false

      return
    }

    if (message.type === "shell") {
      // An assistant message after a shell starts its own turn.
      turnID = undefined
      shellTurn = true

      return
    }

    if (message.type === "idle") {
      // Projection only opens a turn for a failed idle when it follows a shell or closes no turn yet.
      if (message.outcome === "failed" && message.error && (turnID === undefined || shellTurn)) {
        turnID = message.id
        shellTurn = false
      }

      return
    }

    if (message.type !== "assistant") return

    if (turnID === undefined || shellTurn) {
      // A leading assistant message, or one after a shell, owns its turn.
      turnID = message.id
      shellTurn = false
    }

    for (const item of message.content) {
      if (item.type !== "tool" || item.name !== "todowrite" || item.state.status !== "completed") continue
      latest = { index, todos: item.state.input.todos, turnID }
    }
  })

  const lastUserIndex = visible.findLastIndex((message) => message.type === "user")

  return {
    todos: parseTodos(latest?.todos),
    beforeLastUser: latest !== undefined && latest.index < lastUserIndex,
    turnID: latest?.turnID,
  }
}

export function sessionTodos(messages: ReadonlyArray<SessionMessageInfo>, boundary?: string): Todo[] {
  return sessionTodoSnapshot(messages, boundary).todos
}
