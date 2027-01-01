import { lazy, onCleanup, Suspense } from "solid-js"
import { Icon } from "@hadrycode/ui/icon"
import { Command, MenuItem, onIdle, Panel, type PanelTab, type Setup } from "../sdk"
import type Swarm from "./index"

const setup: Setup<typeof Swarm> = (ctx) => {
  const SwarmPanel = lazy(() => import("./panel"))
  onCleanup(onIdle(() => void SwarmPanel.preload()))

  const sessions = ctx.sessions
  const layout = ctx.layout

  // One stable tab object for every session, so strip updates and session switches do not rebuild the trigger.
  const tab: PanelTab = {
    id: "main",
    get title() {
      return ctx.t("tab.title")
    },
    label: () => (
      <div class="flex min-w-0 items-center gap-1.5">
        <Icon name="split" size="small" />
        <span class="truncate">{ctx.t("tab.title")}</span>
      </div>
    ),
  }

  const open = () => {
    const session = sessions.current()

    if (!session) return
    layout.open(`${ctx.id}:main`, session, { tab: "select" })
  }

  ctx.add(
    Command,
    (): Command => ({
      id: "open",
      get title() {
        return ctx.t("command.open")
      },
      get description() {
        return ctx.t("command.description")
      },
      get group() {
        return ctx.t("command.category.session")
      },
      section: "session",
      slash: { name: "swarm", arguments: true },
      enabled: !!sessions.current(),
      run: open,
    }),
  )

  ctx.add(MenuItem, (): MenuItem | undefined => {
    if (!sessions.current()) return undefined

    return {
      menu: "session.panel",
      id: "open",
      get title() {
        return ctx.t("tab.title")
      },
      get description() {
        return ctx.t("menu.description")
      },
      icon: "split",
      order: 50,
      run: open,
    }
  })

  ctx.add(Panel, {
    id: "main",
    region: "side",
    list: (input) => (input.open.includes("main") ? [tab] : []),
    render: (props) => (
      <Suspense>
        <SwarmPanel session={props.session} />
      </Suspense>
    ),
  })
}

export default setup
