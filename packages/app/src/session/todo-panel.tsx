import { For, Match, Show, Switch, createEffect } from "solid-js"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { Loader } from "@hadrycode/ui/loader"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import type { Todo, TodoStatus } from "./todo"
import type { SessionTodoState } from "./todo-state"
import "./todo-panel.css"

const rowStatusLabel = (
  language: ReturnType<typeof useLanguage>,
  status: TodoStatus,
) => {
  if (status === "in_progress") return language.t("session.todo.status.in_progress")

  if (status === "completed") return language.t("session.todo.status.completed")

  if (status === "cancelled") return language.t("session.todo.status.cancelled")

  return language.t("session.todo.status.pending")
}

function TodoMarker(props: { status: TodoStatus }) {
  return (
    <Switch
      fallback={<span class="block size-2 rounded-full border-[1.5px] border-current" />}
    >
      <Match when={props.status === "in_progress"}>
        <Loader width={14} height={14} class="text-v2-text-text-accent" />
      </Match>
      <Match when={props.status === "completed"}>
        <Icon name="circle-check" size="small" class="text-v2-state-fg-success" />
      </Match>
      <Match when={props.status === "cancelled"}>
        <Icon name="circle-xmark" size="small" class="text-v2-state-fg-danger" />
      </Match>
    </Switch>
  )
}

function TodoRow(props: { todo: Todo }) {
  const language = useLanguage()
  const active = () => props.todo.status === "in_progress"
  const completed = () => props.todo.status === "completed"
  const cancelled = () => props.todo.status === "cancelled"
  const pending = () => props.todo.status === "pending"

  return (
    <div
      data-component="session-todo-row"
      role="listitem"
      class="flex min-w-0 items-start gap-2 rounded-md px-1.5 py-1.5"
      classList={{
        "bg-v2-overlay-simple-overlay-hover": active(),
      }}
    >
      <span
        class="flex h-4 w-4 shrink-0 items-center justify-center"
        classList={{
          "text-v2-text-text-accent": active(),
          "text-v2-state-fg-success": completed(),
          "text-v2-text-text-faint": pending(),
          "text-v2-state-fg-danger": cancelled(),
        }}
        aria-hidden="true"
      >
        <TodoMarker status={props.todo.status} />
      </span>
      <span class="sr-only">{rowStatusLabel(language, props.todo.status)}</span>
      <span
        dir="auto"
        class="min-w-0 flex-1 break-words text-[13px] leading-[var(--line-height-compact)]"
        classList={{
          "font-[530] text-v2-text-text-accent": active(),
          "text-v2-text-text-muted": completed(),
          "text-v2-text-text-faint line-through": cancelled(),
          "text-v2-text-text-faint": pending(),
        }}
      >
        {props.todo.content}
      </span>
    </div>
  )
}

// Pullout above the composer while work is live; an inline card at the end of its
// owning turn once every task is terminal, so later messages follow it in order.
export function TodoPanel(props: { todo: SessionTodoState; variant: "composer" | "timeline" }) {
  const language = useLanguage()
  const counts = () => props.todo.counts()
  const scrolls = () => counts().total > 4
  const progress = () => language.t("session.todo.progress", { completed: counts().completed, total: counts().total })
  let list: HTMLDivElement | undefined

  // Keep the task being worked on (or the newest task when nothing is active) in view while the list scrolls.
  createEffect(() => {
    if (props.todo.hidden() || !scrolls()) return
    const todos = props.todo.todos()
    const active = todos.findIndex((todo) => todo.status === "in_progress")
    const index = active === -1 ? todos.length - 1 : active
    const row = list?.querySelectorAll<HTMLElement>('[data-component="session-todo-row"]')[index]

    if (!list || !row) return
    const view = list.getBoundingClientRect()
    const item = row.getBoundingClientRect()
    const offset = item.top < view.top ? item.top - view.top : item.bottom > view.bottom ? item.bottom - view.bottom : 0

    if (offset === 0) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    list.scrollTo({ top: list.scrollTop + offset, behavior: reduce ? "auto" : "smooth" })
  })

  return (
    <div
      data-component="session-todo-panel"
      role="region"
      aria-label={language.t("session.todo.title")}
      classList={{
        "relative z-0 -mb-3 rounded-xl bg-v2-background-bg-base px-1.5 pt-1.5 pb-[18px] shadow-[inset_0_0_0_0.5px_var(--v2-border-border-base)]":
          props.variant === "composer",
        "relative rounded-xl bg-v2-background-bg-base px-1.5 pt-1.5 pb-1.5 shadow-[inset_0_0_0_0.5px_var(--v2-border-border-base)]":
          props.variant === "timeline",
      }}
    >
      <Show
        when={!props.todo.hidden()}
        fallback={
          <button
            type="button"
            aria-label={language.t("session.todo.show")}
            class="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-start hover:bg-v2-overlay-simple-overlay-hover"
            onClick={() => props.todo.show()}
          >
            <span class="flex min-w-0 items-center gap-1.5">
              <Icon name="checklist" size="small" class="shrink-0 text-v2-text-text-muted" />
              <span class="truncate text-[12px] font-[530] leading-[var(--line-height-compact)] text-v2-text-text-muted">
                {language.t("session.todo.title")}
              </span>
              <span class="shrink-0 whitespace-nowrap text-[12px] font-[440] leading-[var(--line-height-compact)] text-v2-text-text-faint [font-variant-numeric:tabular-nums]">
                {progress()}
              </span>
            </span>
            <Icon name="outline-chevron-down" size="small" class="shrink-0 text-v2-text-text-muted" />
          </button>
        }
      >
        <div class="flex items-center justify-between gap-2 pb-1 pe-1 ps-1.5">
          <div class="flex min-w-0 items-baseline gap-2">
            <span class="text-[11px] font-[530] uppercase leading-[var(--line-height-tight)] tracking-[0.05px] text-v2-text-text-muted">
              {language.t("session.todo.title")}
            </span>
            <span class="whitespace-nowrap text-[11px] font-[440] leading-[var(--line-height-tight)] text-v2-text-text-faint [font-variant-numeric:tabular-nums]">
              {progress()}
            </span>
          </div>
          <Tooltip placement="top" value={language.t("session.todo.hide")}>
            <IconButton
              type="button"
              size="small"
              variant="ghost-muted"
              icon={<Icon name="outline-eye-slash" />}
              aria-label={language.t("session.todo.hide")}
              onClick={() => props.todo.hide()}
            />
          </Tooltip>
        </div>
        <div
          ref={list}
          role="list"
          data-scrollable={scrolls() ? "" : undefined}
          class="flex flex-col gap-px"
          classList={{ "max-h-[148px] overflow-y-auto": scrolls() }}
          style={{
            "mask-image": scrolls()
              ? "linear-gradient(to bottom, transparent, black 8px, black calc(100% - 12px), transparent)"
              : undefined,
          }}
        >
          <For each={props.todo.todos()}>{(todo) => <TodoRow todo={todo} />}</For>
        </div>
      </Show>
    </div>
  )
}
