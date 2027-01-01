import { createMemo, For, Show } from "solid-js"
import { Icon } from "@hadrycode/ui/icon"
import { ScrollView } from "@hadrycode/ui/scroll-view"
import { createKeyed, useExtension, type MountedSession, type SessionRef } from "../sdk"
import type definition from "./index"

const NEUTRAL_AGENT = "light-dark(var(--v2-text-text-base), #ffffff)"

type SwarmRowData = {
  readonly id: string
  readonly depth: number
  readonly root: boolean
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

function compareRows(created: (id: string) => number) {
  return (left: string, right: string) => {
    const delta = created(left) - created(right)

    if (delta !== 0) return delta

    return left < right ? -1 : left > right ? 1 : 0
  }
}

function SwarmRow(props: {
  session: MountedSession
  id: string
  depth: number
  root: boolean
  onSelect: (id: string) => void
}) {
  const ctx = useExtension<typeof definition>()
  const info = () => props.session.server.data.session.get(props.id)
  const running = () => props.session.server.data.session.status(props.id) === "running"
  const outcome = () => info()?.outcome
  const current = () => props.session.id === props.id

  const agent = () => {
    const value = info()?.agent?.trim()

    return value ? value : undefined
  }

  const agentColor = () => {
    const value = agent()

    return value ? `var(--v2-agent-${value.toLowerCase()}-solid, ${NEUTRAL_AGENT})` : NEUTRAL_AGENT
  }

  const agentLabel = () => {
    const value = agent()

    return value ? capitalize(value) : ctx.t("agent.default")
  }

  const title = () => info()?.title?.trim() || ctx.t(props.root ? "untitled.root" : "untitled.child")
  const role = () => ctx.t(props.root ? "role.root" : "role.worker")

  const statusKey = () => {
    if (running()) return "status.running"

    switch (outcome()) {
      case "succeeded":
        return "outcome.succeeded"
      case "failed":
        return "outcome.failed"
      case "interrupted":
        return "outcome.interrupted"
      default:
        return "status.idle"
    }
  }

  const statusTone = () => {
    if (running()) return "text-v2-text-text-base"

    switch (outcome()) {
      case "succeeded":
        return "text-v2-state-fg-success"
      case "failed":
        return "text-v2-state-fg-danger"
      case "interrupted":
        return "text-v2-state-fg-warning"
      default:
        return "text-v2-text-text-faint"
    }
  }

  const statusIcon = () => {
    switch (outcome()) {
      case "succeeded":
        return "check"
      case "failed":
        return "circle-xmark"
      case "interrupted":
        return "circle-exclamation"
      default:
        return "clock"
    }
  }

  const indent = () => `${Math.max(0, props.depth - 1) * 14}px`

  return (
    <div style={{ "padding-inline-start": props.root ? undefined : indent() }}>
      <button
        type="button"
        aria-current={current() ? "page" : undefined}
        data-swarm-session={props.id}
        data-swarm-depth={props.depth}
        data-swarm-root={props.root ? "" : undefined}
        class="group flex w-full min-w-0 items-start gap-2.5 rounded-[10px] border px-2.5 py-2.5 text-start outline-none transition-colors focus-visible:bg-v2-overlay-simple-overlay-hover"
        classList={{
          "cursor-default border-v2-border-border-base bg-v2-background-bg-layer-02": current(),
          "border-v2-border-border-muted bg-v2-background-bg-layer-01 hover:bg-v2-overlay-simple-overlay-hover":
            !current() && props.root,
          "border-transparent hover:bg-v2-overlay-simple-overlay-hover": !current() && !props.root,
        }}
        onClick={() => props.onSelect(props.id)}
      >
        <span class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-v2-background-bg-layer-02">
          <span class="size-2 rounded-full bg-current" style={{ color: agentColor() }} />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex min-w-0 items-start justify-between gap-2">
            <span class="min-w-0 truncate text-13-medium leading-[1.35] text-v2-text-text-base">{title()}</span>
            <span
              class={`inline-flex shrink-0 items-center gap-1 rounded-full border border-v2-border-border-muted bg-v2-background-bg-base px-1.5 py-0.5 text-[10px] font-[550] leading-none ${statusTone()}`}
            >
              <Show
                when={running()}
                fallback={<Icon name={statusIcon()} size="small" class="size-3 shrink-0" />}
              >
                <span class="size-1.5 shrink-0 animate-pulse rounded-full bg-current" />
              </Show>
              <span>{ctx.t(statusKey())}</span>
            </span>
          </span>
          <span class="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] font-[440] leading-[1.35] text-v2-text-text-muted">
            <span class="truncate">{agentLabel()}</span>
            <span aria-hidden="true" class="shrink-0 text-v2-text-text-faint">
              •
            </span>
            <span class="shrink-0">{role()}</span>
          </span>
        </span>
      </button>
    </div>
  )
}

export default function SwarmPanel(props: { session: MountedSession }) {
  const ctx = useExtension<typeof definition>()
  const layout = ctx.layout
  const router = ctx.router
  const data = () => props.session.server.data

  const rootID = createMemo(() => {
    const session = props.session

    return session.server.data.session.root(session.id)
  })

  const familyKey = createMemo(() => [rootID(), ...data().session.family(rootID())].join("\u0000"))

  // Syncs the family tree: each loaded member lists its direct children, and registering new children changes the key,
  // so the walk continues recursively until no new descendants appear.
  createKeyed(familyKey, (key) => {
    const current = data()

    for (const id of new Set(key.split("\u0000"))) {
      void current.session.sync(id, { children: true }).catch(() => undefined)
    }
  })

  const rows = createMemo<readonly SwarmRowData[]>(() => {
    const current = data()
    const root = rootID()
    const family = new Set([root, ...current.session.family(root)])
    const created = (id: string) => current.session.get(id)?.time.created ?? Number.MAX_SAFE_INTEGER
    const compare = compareRows(created)
    const children = new Map<string, string[]>()

    for (const id of family) {
      if (id === root) continue
      const parent = current.session.get(id)?.parentID
      const owner = parent && parent !== id && family.has(parent) ? parent : root
      const list = children.get(owner)

      if (list) list.push(id)
      else children.set(owner, [id])
    }

    for (const list of children.values()) list.sort(compare)

    const result: SwarmRowData[] = [{ id: root, depth: 0, root: true }]
    const seen = new Set([root])

    const visit = (id: string, depth: number) => {
      for (const child of children.get(id) ?? []) {
        if (seen.has(child)) continue
        seen.add(child)
        result.push({ id: child, depth, root: false })
        visit(child, depth + 1)
      }
    }

    visit(root, 1)

    // A cycle of parent links leaves members unreachable from the root; keep them visible under the root.
    for (const id of [...family].sort(compare)) {
      if (seen.has(id)) continue
      seen.add(id)
      result.push({ id, depth: 1, root: false })
    }

    return result
  })

  const rootRow = createMemo(() => rows()[0])
  const workerRows = createMemo(() => rows().slice(1))

  const selectSession = (id: string) => {
    const session = props.session

    if (id === session.id) return
    const server = session.server
    router.openSession(server, id)

    const target: SessionRef = {
      key: `${server.id}\n${id}`,
      id,
      tab: session.tab,
      server,
      get pending() {
        return server.data.session.creating(id)
      },
      get location() {
        return server.data.session.get(id)?.location
      },
    }

    layout.open(`${ctx.id}:main`, target, { tab: "select" })
  }

  return (
    <div class="flex h-full min-h-0 flex-col bg-v2-background-bg-base" data-slot="session-swarm-panel">
      <div class="flex shrink-0 items-center gap-3 border-b border-v2-border-border-muted px-4 py-3">
        <div class="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-v2-border-border-muted bg-v2-background-bg-layer-01 text-v2-icon-icon-muted">
          <Icon name="split" />
        </div>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-13-medium leading-[1.35] text-v2-text-text-base">{ctx.t("panel.title")}</h2>
          <div class="truncate text-[11px] leading-[1.35] text-v2-text-text-muted">
            {ctx.plural("panel.workers", workerRows().length)}
          </div>
        </div>
      </div>

      <ScrollView class="min-h-0 flex-1">
        <div class="flex flex-col gap-4 px-3 py-3.5">
          <section class="flex flex-col gap-1" aria-label={ctx.t("panel.root")}>
            <div class="px-2 pb-0.5">
              <span class="text-[10px] font-[620] uppercase tracking-[0.08em] text-v2-text-text-faint">
                {ctx.t("panel.root")}
              </span>
            </div>
            <Show when={rootRow()}>
              {(row) => (
                <SwarmRow session={props.session} id={row().id} depth={row().depth} root onSelect={selectSession} />
              )}
            </Show>
          </section>

          <section class="flex flex-col gap-1" aria-label={ctx.t("panel.workers.title")}>
            <div class="flex items-center justify-between gap-2 px-2 pb-0.5">
              <span class="text-[10px] font-[620] uppercase tracking-[0.08em] text-v2-text-text-faint">
                {ctx.t("panel.workers.title")}
              </span>
              <Show when={workerRows().length > 0}>
                <span class="text-[10px] font-[550] leading-none text-v2-text-text-faint">
                  {workerRows().length}
                </span>
              </Show>
            </div>

            <Show
              when={workerRows().length > 0}
              fallback={
                <div class="mx-1 flex flex-col items-center gap-2 rounded-[10px] border border-dashed border-v2-border-border-muted px-4 py-7 text-center">
                  <span class="flex size-9 items-center justify-center rounded-full bg-v2-background-bg-layer-01 text-v2-icon-icon-faint">
                    <Icon name="branch-out" />
                  </span>
                  <span class="text-12-medium leading-[1.35] text-v2-text-text-base">
                    {ctx.t("panel.empty")}
                  </span>
                  <span class="max-w-[220px] text-[11px] leading-[1.5] text-v2-text-text-muted">
                    {ctx.t("panel.empty.description")}
                  </span>
                </div>
              }
            >
              <div class="flex flex-col gap-0.5">
                <For each={workerRows()}>
                  {(row) => (
                    <SwarmRow
                      session={props.session}
                      id={row.id}
                      depth={row.depth}
                      root={false}
                      onSelect={selectSession}
                    />
                  )}
                </For>
              </div>
            </Show>
          </section>
        </div>
      </ScrollView>
    </div>
  )
}
