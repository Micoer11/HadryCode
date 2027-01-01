import { describe, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import type { McpServer } from "@hadrycode/client/promise"

mock.module("@/runtime/platform/platform", () => ({
  usePlatform: () => ({ platform: "desktop", os: "windows", openExternal: () => undefined }),
}))

mock.module("@/runtime/platform/open-auth", () => ({ openAuthorizationPage: async () => undefined }))

mock.module("@/shell/notifications/toast", () => ({ showToast: () => undefined }))

mock.module("@/runtime/server/errors", () => ({ formatServerError: () => "error" }))

mock.module("@/runtime/server/registry", () => ({
  ServerConnection: { key: (connection: { key?: string }) => connection.key ?? "server" },
}))

const { useConnectionsController } = await import("@/connections/controller")

const DIRECTORY = "C:\\Users\\DELL\\Documents\\HadryCode Project"

const CACHE_KEY = "hadrycode.mcp.linked-cache.v2"

const OVERLAY_KEY = "hadrycode.mcp.overlay.v1"

type Deferred = { resolve: (value: { data: McpServer[] }) => void }

const settle = async () => {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function harness(initial: McpServer[], options: { hold?: boolean } = {}) {
  let live = initial
  let hold = options.hold ?? false
  let adds = 0
  const pending: Deferred[] = []

  const context = {
    projects: { list: () => [{ worktree: DIRECTORY }], last: () => undefined },
    data: { session: { get: () => undefined } },
    sdk: {
      api: {
        mcp: {
          list: () => {
            if (hold) return new Promise<{ data: McpServer[] }>((resolve) => pending.push({ resolve }))

            return Promise.resolve({ data: live })
          },
          add: async () => {
            adds += 1
          },
          remove: async () => undefined,
          connect: async () => undefined,
          disconnect: async () => undefined,
        },
        config: { update: async () => undefined, get: async () => [] },
      },
    },
  }

  const global = { servers: { list: () => [{ key: "local" }] }, ensureServerCtx: () => context }

  const layout = { home: { selection: () => ({ server: "local" }) }, route: () => ({ type: "connections" }) }

  const language = { t: (key: string) => key }

  let controller!: ReturnType<typeof useConnectionsController>

  const dispose = createRoot((dispose) => {
    // SAFETY: the fakes cover every member the controller reads in these tests.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
    controller = useConnectionsController({
      global,
      layout,
      language,
    } as unknown as Parameters<typeof useConnectionsController>[0])

    return dispose
  })

  return {
    controller,
    pending,
    get adds() {
      return adds
    },
    setHold(value: boolean) {
      hold = value
    },
    setLive(value: McpServer[]) {
      live = value
    },
    flush: settle,
    dispose,
  }
}

function writeSnapshot(directory: string, servers: McpServer[]) {
  localStorage.setItem(CACHE_KEY, JSON.stringify({ directory, servers }))
}

describe("connections screen state", () => {
  test("keeps live connections while a refresh is in flight instead of reverting to the saved snapshot", async () => {
    localStorage.clear()
    writeSnapshot(DIRECTORY, [{ name: "composio", status: { status: "connected" } }])
    localStorage.setItem(
      OVERLAY_KEY,
      JSON.stringify({
        added: { composio: { type: "remote", url: "https://connect.composio.dev/mcp", disabled: false } },
        removed: {},
      }),
    )

    const live: McpServer[] = [
      { name: "composio", status: { status: "connected" } },
      { name: "github", status: { status: "needs_auth", error: "sign in" } },
    ]

    const h = harness(live)

    await h.controller.load()
    expect(h.controller.state.linked.map((server) => server.name)).toEqual(["composio", "github"])
    // Opening the screen reads the live list; the stored overlay belongs to app startup.
    expect(h.adds).toBe(0)

    h.setHold(true)
    const refresh = h.controller.load(true)

    expect(h.controller.state.linked.map((server) => server.name)).toEqual(["composio", "github"])

    h.pending.shift()!.resolve({ data: live })
    h.setHold(false)
    await refresh

    expect(h.controller.state.linked.map((server) => server.name)).toEqual(["composio", "github"])
    h.dispose()
  })

  test("keeps a linked card's identity across unchanged refreshes and status updates of other servers", async () => {
    localStorage.clear()
    const composio: McpServer = { name: "composio", status: { status: "connected" } }
    writeSnapshot(DIRECTORY, [composio])

    const h = harness([composio])

    await h.controller.load()
    const before = h.controller.visibleLinked()[0]
    expect(before?.server.name).toBe("composio")

    await h.controller.load(true)
    expect(h.controller.visibleLinked()[0]).toBe(before)

    h.setLive([composio, { name: "github", status: { status: "disabled" } }])
    await h.controller.load(true)

    expect(h.controller.visibleLinked().map((entry) => entry.server.name)).toEqual(["composio", "github"])
    expect(h.controller.visibleLinked().find((entry) => entry.server.name === "composio")).toBe(before)
    h.dispose()
  })

  test("keeps Composio app cards available after Composio is linked", async () => {
    localStorage.clear()
    const composio: McpServer = { name: "composio", status: { status: "connected" } }

    const h = harness([composio])

    await h.controller.load()

    const ids = h.controller.available().map((entry) => entry.id)
    expect(ids).toContain("composio-gmail")
    expect(ids).toContain("composio-google-drive")
    expect(ids).toContain("composio-google-calendar")
    expect(ids).toContain("composio-whatsapp")
    expect(ids).not.toContain("composio")
    expect(h.controller.composioConnected()).toBe(true)
    h.dispose()
  })

  test("shows the Composio notice once and never again after it is dismissed", async () => {
    localStorage.clear()
    const disabled: McpServer = { name: "composio", status: { status: "disabled" } }

    const first = harness([disabled])

    await first.controller.load()
    expect(first.controller.composioNoticeVisible()).toBe(true)

    first.controller.dismissComposioNotice()
    expect(first.controller.composioNoticeVisible()).toBe(false)
    first.dispose()

    const second = harness([disabled])

    await second.controller.load()
    expect(second.controller.composioNoticeVisible()).toBe(false)
    second.dispose()
  })

  test("hides the Composio notice as soon as Composio is connected", async () => {
    localStorage.clear()
    const connected: McpServer = { name: "composio", status: { status: "connected" } }

    const h = harness([connected])

    await h.controller.load()
    expect(h.controller.composioNoticeVisible()).toBe(false)
    h.dispose()
  })

  test("shows loading instead of another project's saved snapshot", async () => {
    localStorage.clear()
    writeSnapshot("/other-project", [{ name: "composio", status: { status: "connected" } }])

    const h = harness([], { hold: true })

    expect(h.controller.state.loading).toBe(true)
    expect(h.controller.state.linked).toEqual([])

    const initial = h.controller.load()

    await h.flush()
    expect(h.controller.state.loading).toBe(true)
    expect(h.controller.state.linked).toEqual([])

    h.pending.shift()!.resolve({ data: [] })
    await h.flush()
    expect(h.controller.state.loading).toBe(false)
    h.dispose()
  })
})
