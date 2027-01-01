import { createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { Option, Schema } from "effect"
import type { ExperimentalMcpAddInput, McpServer } from "@hadrycode/client/promise"
import type { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import type { useLayout } from "@/shell/state/layout"
import type { useLanguage } from "@/runtime/i18n/language"
import { openAuthorizationPage } from "@/runtime/platform/open-auth"
import { usePlatform } from "@/runtime/platform/platform"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { catalogTarget, COMPOSIO_ENTRY_ID, mcpCatalog, type McpCatalogEntry, type McpPlatform } from "./catalog"
import { persistConnection } from "./config"
import { catalogConfig, recordAdded, recordRemoved } from "./overlay"

type Global = ReturnType<typeof useGlobal>

type Layout = ReturnType<typeof useLayout>

type Language = ReturnType<typeof useLanguage>

export type ConnectionEntry = {
  server: McpServer
  catalog?: McpCatalogEntry
}

export type McpServerConfig = ExperimentalMcpAddInput["config"]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const CACHE_KEY = "hadrycode.mcp.linked-cache.v2"

const COMPOSIO_NOTICE_KEY = "hadrycode.mcp.composio-notice.v1"

const CACHE_LIMIT = 200

// The Composio onboarding notice is a one-time prompt: showing it or dismissing it marks it seen
// for good, so it never returns after the user closes it, connects, or reopens the screen.
function readComposioNoticeSeen() {
  try {
    return localStorage.getItem(COMPOSIO_NOTICE_KEY) === "1"
  } catch {
    return false
  }
}

function writeComposioNoticeSeen() {
  try {
    localStorage.setItem(COMPOSIO_NOTICE_KEY, "1")
  } catch {
    // Seen state is a preference; storage pressure must not break the connection screen.
  }
}

const CachedStatus = Schema.Union([
  Schema.Struct({ status: Schema.Literal("connected") }),
  Schema.Struct({ status: Schema.Literal("pending") }),
  Schema.Struct({ status: Schema.Literal("disabled") }),
  Schema.Struct({ status: Schema.Literal("failed"), error: Schema.String }),
  Schema.Struct({ status: Schema.Literal("needs_auth"), error: Schema.String }),
])

const LinkedCacheSchema = Schema.Struct({
  directory: Schema.optional(Schema.String),
  servers: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: CachedStatus,
      title: Schema.optional(Schema.String),
    }),
  ),
})

const decodeLinkedCache = Schema.decodeUnknownOption(Schema.fromJsonString(LinkedCacheSchema))

type LinkedCache = { directory?: string; servers: McpServer[] }

function readLinkedCache(): LinkedCache | undefined {
  try {
    const raw = localStorage.getItem(CACHE_KEY)

    if (!raw) return undefined

    const parsed = decodeLinkedCache(raw)

    if (Option.isNone(parsed)) return undefined

    return {
      directory: parsed.value.directory,
      servers: parsed.value.servers.slice(0, CACHE_LIMIT).map((server) => ({ ...server })),
    }
  } catch {
    return undefined
  }
}

const cachePayload = (directory: string, servers: McpServer[]) => ({
  directory,
  servers: servers.slice(0, CACHE_LIMIT).map((server) => ({
    name: server.name,
    status: server.status,
    title: server.title,
  })),
})

function writeLinkedCache(directory: string, servers: McpServer[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cachePayload(directory, servers)))
  } catch {
    // Cache is an optimization; storage pressure must not affect live connection state.
  }
}

// The cache only carries what the cards display. Comparing those fields keeps a poll from
// replacing server objects (and rebuilding cards) when only host-side metadata differs.
function sameServers(left: ReadonlyArray<McpServer>, right: ReadonlyArray<McpServer>) {
  return (
    left.length === right.length &&
    left.every(
      (server, index) =>
        server.name === right[index]!.name &&
        server.title === right[index]!.title &&
        JSON.stringify(server.status) === JSON.stringify(right[index]!.status),
    )
  )
}

export function useConnectionsController(input: { global: Global; layout: Layout; language: Language }) {
  const platform = usePlatform()
  const platformOS = (): McpPlatform | undefined => (platform.platform === "desktop" ? platform.os : undefined)
  const catalog = createMemo(() => mcpCatalog(platformOS()))

  const connection = createMemo(() => {
    const servers = input.global.servers.list()
    const selected = input.layout.home.selection().server

    return servers.find((item) => ServerConnection.key(item) === selected) ?? servers[0]
  })

  const context = createMemo(() => {
    const conn = connection()

    return conn ? input.global.ensureServerCtx(conn) : undefined
  })

  const projects = createMemo(() => context()?.projects.list() ?? [])

  const currentDirectory = createMemo(() => {
    const route = input.layout.route()

    if (route.type === "session") return context()?.data.session.get(route.sessionId)?.location.directory

    return undefined
  })

  const lastDirectory = createMemo(() => {
    const current = context()

    if (!current) return undefined

    return current.projects.last() ?? current.projects.list()[0]?.worktree
  })

  const defaultDirectory = createMemo(() => {
    const route = input.layout.route()
    const sessionDirectory = route.type === "session" ? currentDirectory() : undefined
    const list = projects()

    if (sessionDirectory && list.some((project) => project.worktree === sessionDirectory)) return sessionDirectory

    return lastDirectory() ?? list[0]?.worktree
  })

  // A saved snapshot is only a first paint for the project it was saved for. The screen starts
  // with it (or with the loading state), and later reads always replace it with live data.
  const initialDirectory = defaultDirectory()
  const initialCache = readLinkedCache()
  const initial = initialCache && initialCache.directory === initialDirectory ? initialCache : undefined

  const [state, setState] = createStore<{
    loading: boolean
    busy: Record<string, boolean>
    linked: McpServer[]
    composioNoticeDismissed: boolean
    error?: string
  }>({
    loading: !initial,
    busy: {},
    linked: initial?.servers ?? [],
    composioNoticeDismissed: readComposioNoticeSeen(),
  })

  const [tab, setTab] = createSignal<"available" | "linked">("available")
  const [search, setSearch] = createSignal("")
  let disposed = false
  let hydrated = initial !== undefined
  let activeDirectory: string | undefined = initial ? initialDirectory : undefined
  let loadInFlight = false
  let reloadQueued = false

  let cacheSnapshot: string | undefined = initial
    ? JSON.stringify(cachePayload(initialDirectory!, initial.servers))
    : undefined

  // First resolve (when the project list was still empty at mount): adopt the snapshot once, for
  // its own project only. Later loads never go back to it, so cards cannot flip between states.
  const hydrate = (directory: string) => {
    if (hydrated) return

    hydrated = true
    activeDirectory = directory
    const entry = readLinkedCache()

    if (entry && entry.directory === directory) {
      cacheSnapshot = JSON.stringify(cachePayload(directory, entry.servers))
      setState({ loading: false, linked: entry.servers })

      return
    }

    if (!state.loading || state.linked.length > 0) setState({ loading: true, linked: [] })
  }

  // Switching projects must never show the previous project's links under the new one.
  const switchDirectory = (directory: string) => {
    const entry = readLinkedCache()

    if (entry && entry.directory === directory) {
      cacheSnapshot = JSON.stringify(cachePayload(directory, entry.servers))
      setState({ loading: false, linked: entry.servers, error: undefined })

      return
    }

    cacheSnapshot = undefined
    setState({ loading: true, linked: [], error: undefined })
  }

  const catalogEntry = (name: string) => catalog().find((entry) => entry.id === name)

  // Catalog order is intentional (local tools first, then popularity), so linked cards follow it too.
  const catalogOrder = createMemo(() => new Map(catalog().map((entry, index) => [entry.id, index])))

  // Cards keep their identity across polls while their server status is unchanged, so a refresh
  // never tears down and rebuilds the visible cards.
  const entryCache = new Map<string, { signature: string; entry: ConnectionEntry }>()

  const linked = createMemo<ConnectionEntry[]>(() => {
    const order = catalogOrder()
    const present = new Set<string>()

    const entries = [...state.linked]
      .sort(
        (left, right) =>
          (order.get(left.name) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.name) ?? Number.MAX_SAFE_INTEGER),
      )
      .map((server) => {
        const signature = JSON.stringify(server)
        const hit = entryCache.get(server.name)

        present.add(server.name)

        if (hit?.signature === signature) return hit.entry

        const entry = { server, catalog: catalogEntry(server.name) }

        entryCache.set(server.name, { signature, entry })

        return entry
      })

    for (const name of entryCache.keys()) {
      if (!present.has(name)) entryCache.delete(name)
    }

    return entries
  })

  const linkedNames = createMemo(() => new Set(state.linked.map((server) => server.name)))

  const matches = (query: string, values: ReadonlyArray<string | undefined>) =>
    values.some((value) => value?.toLowerCase().includes(query))

  // Linked entries move to the Linked tab; Available lists every other entry with its Add action.
  // Composio app cards stay in Available after Composio is linked: they are shortcuts to the
  // shared connection, not servers of their own, so they never move to Linked themselves.
  const catalogList = createMemo(() => catalog().filter((entry) => !linkedNames().has(entry.id)))

  const available = createMemo(() => {
    const query = search().trim().toLowerCase()
    const list = catalogList()

    if (!query) return list

    return list.filter((entry) => matches(query, [entry.name, entry.id, entry.description, ...(entry.keywords ?? [])]))
  })

  const availableCount = createMemo(() => catalogList().length)

  const linkedCount = createMemo(() => linked().length)

  const visibleLinked = createMemo(() => {
    const query = search().trim().toLowerCase()

    if (!query) return linked()

    return linked().filter((entry) =>
      matches(query, [
        entry.server.name,
        entry.server.title,
        entry.catalog?.name,
        entry.catalog?.id,
        entry.catalog?.description,
        ...(entry.catalog?.keywords ?? []),
      ]),
    )
  })

  const linkedFor = (name: string) => linked().find((entry) => entry.server.name === name)

  const composioConnected = createMemo(
    () => linkedFor(COMPOSIO_ENTRY_ID)?.server.status.status === "connected",
  )

  // The shared Composio connection unlocks every app card below it, so the notice stays visible
  // (and its Authorize action stays one click away) until Composio itself reports connected.
  // It does not wait on loading, so it is part of the first paint instead of shifting the page later.
  const composioNoticeVisible = createMemo(() => {
    if (state.composioNoticeDismissed) return false

    return linkedFor(COMPOSIO_ENTRY_ID)?.server.status.status !== "connected"
  })

  const composioNoticeBusy = createMemo(() => {
    if (state.busy[COMPOSIO_ENTRY_ID]) return true

    return linkedFor(COMPOSIO_ENTRY_ID)?.server.status.status === "pending"
  })

  const dismissComposioNotice = () => {
    setState("composioNoticeDismissed", true)
    writeComposioNoticeSeen()
  }

  const authorizeComposio = async () => {
    const entry = catalogEntry(COMPOSIO_ENTRY_ID)

    if (!entry || state.busy[entry.id]) return

    const linked = linkedFor(entry.id)?.server

    // Not linked yet: adding Composio starts disabled, so the explicit connect right after it is
    // what asks the host for the OAuth sign-in URL.
    if (!linked) {
      const added = await add(entry)

      if (added) await connect(entry.id)

      return
    }

    const status = linked.status.status

    if (status === "connected" || status === "pending") return

    if (status === "needs_auth") await authorize(entry.id)
    else await connect(entry.id)
  }

  const rememberCache = (directory: string, servers: McpServer[]) => {
    const snapshot = JSON.stringify(cachePayload(directory, servers))

    if (snapshot === cacheSnapshot) return

    cacheSnapshot = snapshot
    writeLinkedCache(directory, servers)
  }

  const load = async (_silent = false, retryIfBusy = false) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory || disposed) return

    if (loadInFlight) {
      if (retryIfBusy) reloadQueued = true

      return
    }

    loadInFlight = true

    if (!hydrated) hydrate(directory)
    else if (activeDirectory !== directory) {
      activeDirectory = directory
      switchDirectory(directory)
    }

    try {
      const list = await current.sdk.api.mcp.list({ location: { directory } })

      if (disposed) return

      // A newer project selection superseded this read; the queued load fetches the right one.
      if (defaultDirectory() !== directory) {
        reloadQueued = true

        return
      }

      if (!sameServers(state.linked, list.data)) setState("linked", list.data)

      rememberCache(directory, list.data)

      if (state.loading || state.error !== undefined) setState({ loading: false, error: undefined })

      // The first paint that actually shows the notice consumes its one-time appearance. Later
      // mounts read the stored flag and never show it again.
      if (composioNoticeVisible()) writeComposioNoticeSeen()
    } catch (error) {
      if (disposed) return

      setState({
        loading: false,
        error: formatServerError(error, input.language.t, input.language.t("connections.loadFailed")),
      })
    } finally {
      loadInFlight = false

      if (reloadQueued && !disposed) {
        reloadQueued = false
        void load(true)
      }
    }
  }

  const runtime = () => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory) throw new Error(input.language.t("connections.loadFailed"))

    return { sdk: current.sdk, location: { directory } }
  }

  const runtimeAdd = async (name: string, config: McpServerConfig) => {
    const { sdk, location } = runtime()
    await sdk.api.mcp.add({ server: name, config, location })
  }

  const runtimeRemove = async (name: string) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory) return

    // Hiding it at runtime also covers configs that live in a lower-precedence document.
    await current.sdk.api.mcp.remove({ server: name, location: { directory } }).catch(() => undefined)
  }

  const persist = async (servers: Record<string, McpServerConfig | null>) => {
    const current = context()

    if (!current) throw new Error(input.language.t("connections.loadFailed"))

    // The app's own overlay is authoritative; a failed config write must not undo a live connection.
    await current.sdk.api.config.update({ mcp: { servers } }).catch(() => undefined)
    // The config store reloads on a short debounce, so give it a beat before reading the registry.
    await sleep(300)
    await load(true)
  }

  const add = async (selected: McpCatalogEntry) => {
    // Composio app cards are shortcuts to the shared Composio connection, never servers of their own.
    const entry = selected.via ? catalogEntry(catalogTarget(selected)) : selected

    if (!entry || state.busy[entry.id]) return false

    setState("busy", entry.id, true)
    let added = false

    try {
      // Servers that need no sign-in (the bundled local tools) connect as soon as they are added.
      // Sign-in servers start disabled so adding never waits on a handshake and the first explicit
      // connect can start the OAuth flow instead of silently reporting "connected".
      const connectOnAdd = entry.auth === "none"
      const config = catalogConfig(entry, !connectOnAdd)
      await runtimeAdd(entry.id, config)
      recordAdded(entry.id, config)
      await persist({ [entry.id]: config })
      showToast({ variant: "success", title: input.language.t("connections.toast.added"), description: entry.name })
      setTab("linked")
      added = true

      // Browser-authorized connectors open their sign-in window straight from the catalog action.
      if (entry.auth === "browser") await startBrowserAuth(entry.id, entry)
    } catch (error) {
      showToast({
        variant: "error",
        title: input.language.t("connections.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("connections.toast.failed")),
      })
    } finally {
      setState("busy", entry.id, false)
    }

    // Picking an app in Available is a request to use that app, so the shared Composio sign-in starts
    // right away instead of leaving the new Linked card waiting for a second click.
    if (added && selected.via === "composio") await connect(entry.id)

    return added
  }

  const addCustom = async (name: string, config: McpServerConfig) => {
    if (state.busy[name]) return

    setState("busy", name, true)

    // The form's "connect now" opt-out is explicit; anything else is saved disabled.
    const saved: McpServerConfig = { ...config, disabled: config.disabled !== false }

    try {
      await runtimeAdd(name, saved)
      recordAdded(name, saved)
      await persist({ [name]: saved })
      showToast({ title: input.language.t("connections.toast.added"), description: name })
      setTab("linked")
    } finally {
      setState("busy", name, false)
    }

    if (saved.disabled === false) await connect(name)
  }

  const remove = async (name: string) => {
    if (state.busy[name]) return

    setState("busy", name, true)

    try {
      await runtimeRemove(name)
      recordRemoved(name)
      await persist({ [name]: null })
      showToast({ title: input.language.t("connections.toast.removed") })
    } catch (error) {
      showToast({
        variant: "error",
        title: input.language.t("connections.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("connections.toast.failed")),
      })
    } finally {
      setState("busy", name, false)
    }
  }

  // Starts the sign-in flow for a local connector. The connector opens the service's normal login page
  // in the user's ready default browser. The login flag is passed only in the runtime config; the
  // saved copy stays enabled without it.
  const startBrowserAuth = async (name: string, entry: McpCatalogEntry) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory) return

    const firebase = entry.id === "firebase"

    showToast({
      title: input.language.t(firebase ? "connections.firebaseAuth.title" : "connections.browserAuth.title"),
      description: input.language.t(
        firebase ? "connections.firebaseAuth.description" : "connections.browserAuth.description",
      ),
      duration: 15_000,
    })

    const config = catalogConfig(entry, false)
    recordAdded(name, config)
    await current.sdk.api.config.update({ mcp: { servers: { [name]: config } } }).catch(() => undefined)
    await sleep(400)

    if (config.type !== "local") return

    const loginConfig: McpServerConfig = {
      ...config,
      environment: {
        ...config.environment,
        HADRYCODE_MCP_LOGIN: "1",
        // A fresh attempt token makes every Authorize click restart the connector, even when a
        // previous attempt failed or was cancelled and the login flag is still in the runtime config.
        HADRYCODE_MCP_AUTH_ATTEMPT: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      },
    }

    await current.sdk.api.mcp.add({ server: name, config: loginConfig, location: { directory } })
    await sleep(500)
    await load(true)
  }

  // Starts the browser OAuth flow for a server that needs authorization. Callers own the busy flag
  // so connect() can reuse this without tripping its own guard.
  const authorization = async (name: string) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory) return

    const local = catalogEntry(name)

    if (local?.auth === "browser") {
      await startBrowserAuth(name, local)

      return
    }

    const list = async () =>
      (await current.sdk.api.mcp.list({ location: { directory } })).data.find((item) => item.name === name)

    // A just-added server takes a moment to appear in the MCP registry, so wait for it before
    // deciding whether this entry needs an OAuth sign-in.
    let server: McpServer | undefined

    for (let attempt = 0; attempt < 20 && !server; attempt++) {
      if (attempt > 0) await sleep(500)
      server = await list()
    }

    if (!server) return

    // Wait out the startup probe so we read the settled status instead of the transient one.
    for (let attempt = 0; attempt < 20 && server?.status.status === "pending"; attempt++) {
      await sleep(500)
      server = await list()
    }

    if (!server || server.status.status === "connected") return

    if (server.status.status !== "needs_auth") {
      await current.sdk.api.mcp.connect({ server: name, location: { directory } })
      await persistConnection(current.sdk, name, true)
      server = await list()
    }

    if (!server || server.status.status !== "needs_auth" || !server.integrationID) return

    const integration = await current.sdk.api.integration.get({
      integrationID: server.integrationID,
      location: { directory },
    })

    const method = integration.data?.methods.find((item) => item.type === "oauth" && !item.form?.length)

    if (!method || method.type !== "oauth") throw new Error(input.language.t("mcp.auth.interactiveForm", { name }))

    const attempt = await current.sdk.api.integration.oauth.connect({
      integrationID: server.integrationID,
      methodID: method.id,
      location: { directory },
    })

    await openAuthorizationPage(platform, attempt.data.url)
  }

  const authorize = async (name: string) => {
    if (!context() || !defaultDirectory() || state.busy[name]) return

    setState("busy", name, true)

    try {
      await authorization(name)
      await load(true)
    } catch (error) {
      showToast({
        variant: "error",
        title: input.language.t("connections.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("connections.toast.failed")),
      })
    } finally {
      setState("busy", name, false)
    }
  }

  // GitHub's MCP server does not expose a usable OAuth client-registration path, so it connects with a
  // personal access token sent as a bearer header instead.
  const setToken = async (name: string, token: string) => {
    const current = context()
    const directory = defaultDirectory()
    const entry = catalogEntry(name)
    const value = token.trim()

    if (!current || !directory || !entry?.url) throw new Error(input.language.t("connections.loadFailed"))

    if (!value) throw new Error(input.language.t("connections.github.tokenRequired"))

    setState("busy", name, true)

    try {
      const config: McpServerConfig = {
        type: "remote",
        url: entry.url,
        headers: { Authorization: `Bearer ${value}` },
        disabled: true,
      }

      await current.sdk.api.mcp.add({ server: name, config, location: { directory } })
      recordAdded(name, config)
      await persist({ [name]: config })
      await current.sdk.api.mcp.connect({ server: name, location: { directory } })
      await persistConnection(current.sdk, name, true)
      await load(true)
      const server = (await current.sdk.api.mcp.list({ location: { directory } })).data.find((item) => item.name === name)

      if (server && (server.status.status === "needs_auth" || server.status.status === "failed"))
        throw new Error(input.language.t("connections.github.failed"))
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error))
    } finally {
      setState("busy", name, false)
    }
  }

  const connect = async (name: string) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory || state.busy[name]) return

    setState("busy", name, true)

    try {
      if (catalogEntry(name)?.auth === "browser") {
        await startBrowserAuth(name, catalogEntry(name)!)
      } else {
        await current.sdk.api.mcp.connect({ server: name, location: { directory } })
        await persistConnection(current.sdk, name, true)
        // The first explicit connect continues into the sign-in flow when the server asks for it.
        await authorization(name)
      }

      await load(true)
    } catch (error) {
      showToast({
        variant: "error",
        title: input.language.t("connections.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("connections.toast.failed")),
      })
    } finally {
      setState("busy", name, false)
    }
  }

  const disconnect = async (name: string) => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory || state.busy[name]) return

    setState("busy", name, true)

    try {
      await current.sdk.api.mcp.disconnect({ server: name, location: { directory } })
      await persistConnection(current.sdk, name, false)
      await load(true)
    } catch (error) {
      showToast({
        variant: "error",
        title: input.language.t("connections.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("connections.toast.failed")),
      })
    } finally {
      setState("busy", name, false)
    }
  }

  const [timer, setTimer] = createSignal<ReturnType<typeof setInterval>>()

  createEffect(() => {
    const current = context()
    const directory = defaultDirectory()

    if (!current || !directory || disposed) return

    if (directory !== activeDirectory || !hydrated) void load(false, true)
  })

  onMount(() => {
    setTimer(
      setInterval(() => {
        if (document.visibilityState === "visible") void load(true)
      }, 5_000),
    )
  })

  onCleanup(() => {
    disposed = true
    const current = timer()

    if (current) clearInterval(current)
  })

  return {
    state,
    tab,
    setTab,
    search,
    setSearch,
    available,
    availableCount,
    linked,
    linkedCount,
    visibleLinked,
    linkedFor,
    composioConnected,
    composioNoticeVisible,
    composioNoticeBusy,
    dismissComposioNotice,
    authorizeComposio,
    catalogEntry,
    connection,
    defaultDirectory,
    load,
    add,
    addCustom,
    remove,
    authorize,
    setToken,
    connect,
    disconnect,
  }
}
