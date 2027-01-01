import { Schema } from "effect"
import { createMemo } from "solid-js"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { getSessionMessageHandoff } from "./handoff"
import type { SessionModel } from "./model"
import { applyTimelineMessageHandoff, visibleTimelineMessages } from "./timeline/controller-projection"
import { sessionTodoSnapshot, type Todo } from "./todo"

function sameSnapshot(
  previous: ReturnType<typeof sessionTodoSnapshot>,
  next: ReturnType<typeof sessionTodoSnapshot>,
) {
  return (
    previous.beforeLastUser === next.beforeLastUser &&
    previous.turnID === next.turnID &&
    sameTodos(previous.todos, next.todos)
  )
}

function sameTodos(previous: readonly Todo[], next: readonly Todo[]) {
  return (
    previous.length === next.length &&
    previous.every((todo, index) => todo.content === next[index]?.content && todo.status === next[index]?.status)
  )
}

export function createSessionTodoState(session: SessionModel) {
  const [visibility, setVisibility, , ready] = persisted(
    Persist.global("session.todo"),
    Persistence.struct({ hidden: Persistence.record(Schema.Boolean) }),
    { hidden: {} },
  )

  const snapshot = createMemo(
    () => {
      const id = session.identity.sessionID()

      // Mirror the timeline projection: hidden queued inputs and reverted history cannot own its rows,
      // and the optimistic handoff prompt projects after the revert boundary it commits.
      const visible = visibleTimelineMessages(
        session.history.messages(),
        id ? session.shared.data.session.pending.list(id) : [],
        session.data.revertMessageID(),
      )

      const projected = applyTimelineMessageHandoff(
        visible,
        getSessionMessageHandoff(session.identity.sessionKey()),
        session.data.info(),
      )

      return sessionTodoSnapshot(projected)
    },
    undefined,
    { equals: sameSnapshot },
  )

  const todos = () => snapshot().todos
  const turnID = () => snapshot().turnID

  const finished = createMemo(() => {
    const list = todos()

    return (
      list.length > 0 &&
      list.every((todo) => todo.status === "completed" || todo.status === "cancelled") &&
      (session.data.status().type !== "busy" || snapshot().beforeLastUser)
    )
  })

  const active = createMemo(() => todos().length > 0 && !finished())

  const counts = createMemo(() => {
    const list = todos()

    return {
      total: list.length,
      completed: list.filter((todo) => todo.status === "completed").length,
    }
  })

  const sessionKey = () => session.identity.sessionKey()

  return {
    todos,
    turnID,
    counts,
    finished,
    active,
    hidden: () => !ready() || visibility.hidden[sessionKey()] === true,
    hide: () => setVisibility("hidden", sessionKey(), true),
    show: () => setVisibility("hidden", sessionKey(), false),
  }
}

export type SessionTodoState = ReturnType<typeof createSessionTodoState>
