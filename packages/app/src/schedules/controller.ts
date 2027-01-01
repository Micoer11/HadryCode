import { createMemo, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type {
  ExperimentalScheduleCreateInput,
  ExperimentalScheduleUpdateInput,
  ScheduleInfo,
  SessionInfo,
} from "@hadrycode/client/promise"
import type { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import type { useLayout } from "@/shell/state/layout"
import type { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { errorMessage } from "@/shell/layout/helpers"
import { botList } from "@/bots/store"

type Global = ReturnType<typeof useGlobal>
type Layout = ReturnType<typeof useLayout>
type Language = ReturnType<typeof useLanguage>

export type ScheduleEntry = {
  info: ScheduleInfo
  session?: SessionInfo
}

export type CreateScheduleInput = {
  name: string
  prompt: string
  when: NonNullable<ExperimentalScheduleCreateInput["when"]>
  ends?: { times?: number; at?: string }
  model?: { providerID: string; id: string }
  /** Bot agent to run the task with. Undefined uses the default agent. */
  bot?: { id: string; model?: { providerID: string; id: string } }
}

export type UpdateScheduleInput = Omit<ExperimentalScheduleUpdateInput, "scheduleID">

export type ScheduleModel = {
  providerID: string
  id: string
  name: string
}

const MARKER = "hadrycode.schedules"

/**
 * Scheduled tasks live in shared scheduler Sessions inside an isolated workspace, not in a project folder. One
 * Session for the default agent and one per bot keeps task results together and lets checks run without a project.
 */
export function useSchedulesController(input: { global: Global; layout: Layout; language: Language }) {
  const platform = usePlatform()
  const [state, setState] = createStore<{
    loading: boolean
    refreshing: boolean
    rows: ScheduleEntry[]
    workspace?: string
    error?: string
  }>({ loading: true, refreshing: false, rows: [] })

  const [modelState, setModelState] = createStore<{
    directory?: string
    loading: boolean
    items: ScheduleModel[]
    preferred?: { providerID: string; id: string }
  }>({ loading: false, items: [] })

  let generation = 0
  let disposed = false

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

  const bots = createMemo(() => {
    const conn = connection()
    return conn ? botList(ServerConnection.key(conn)) : []
  })

  const projectName = (directory: string) => {
    const project = projects().find((item) => item.worktree === directory)
    return project?.name?.trim() || project?.worktree.split(/[\\/]/).filter(Boolean).at(-1) || directory
  }

  const botName = (id: string) => bots().find((bot) => bot.id === id)?.name?.trim() || id

  const modelLabel = (model: { providerID: string; id: string }) =>
    modelState.items.find((item) => item.providerID === model.providerID && item.id === model.id)?.name ??
    `${model.providerID}/${model.id}`

  const load = async (silent = false) => {
    const current = context()
    if (!current || disposed) return

    const run = ++generation
    if (!silent) setState("loading", true)
    else setState("refreshing", true)

    try {
      const [sessions, schedules, workspace] = await Promise.all([
        current.sdk.api.session.list({ limit: 200, order: "desc" }),
        current.sdk.api.experimental.schedule.list({}),
        current.sdk.api.experimental.schedule.workspace(),
      ])
      const workspaceSessions = await current.sdk.api
        .session.list({ directory: workspace.directory, limit: 200, order: "desc" })
        .catch(() => ({ data: [] as SessionInfo[] }))
      if (disposed || run !== generation) return

      const byID = new Map(
        [...sessions.data, ...workspaceSessions.data].map((session) => [session.id, session] as const),
      )
      const rows = schedules
        .map((info) => ({ info, session: info.sessionID ? byID.get(info.sessionID) : undefined }))
        .sort((a, b) => {
          const rank = { active: 0, paused: 1, done: 2 }
          const status = rank[a.info.status] - rank[b.info.status]
          if (status !== 0) return status

          return (a.info.nextDueAt ?? Number.POSITIVE_INFINITY) - (b.info.nextDueAt ?? Number.POSITIVE_INFINITY)
        })

      setState({
        loading: false,
        refreshing: false,
        rows,
        workspace: workspace.directory,
        error: undefined,
      })
    } catch (error) {
      if (disposed || run !== generation) return
      setState({
        loading: false,
        refreshing: false,
        error: formatServerError(error, input.language.t, input.language.t("schedules.loadFailed")),
      })
    }
  }

  const pendingSessions = new Map<string, Promise<SessionInfo>>()

  const workspaceDirectory = async () => {
    const current = context()
    if (!current) throw new Error(input.language.t("schedules.loadFailed"))
    if (state.workspace) return state.workspace

    const result = await current.sdk.api.experimental.schedule.workspace()
    if (!disposed) setState("workspace", result.directory)
    return result.directory
  }

  const schedulerSession = async () => {
    const current = context()
    if (!current) throw new Error(input.language.t("schedules.loadFailed"))
    const directory = await workspaceDirectory()
    const pending = pendingSessions.get(directory)
    if (pending) return pending

    const promise = (async () => {
      const title = input.language.t("schedules.sessionTitle")
      const find = (sessions: SessionInfo[]) =>
        sessions.find(
          (session) => session.metadata?.[MARKER] === true && session.metadata?.bot === undefined,
        )
      const searched = await current.sdk.api.session.list({
        directory,
        limit: 100,
        order: "desc",
        search: title,
      })
      // A renamed session, or one created under another locale, falls outside the title search.
      const existing =
        find(searched.data) ??
        find((await current.sdk.api.session.list({ directory, limit: 200, order: "desc" })).data)
      if (existing) return existing

      const created = await current.sdk.api.session.create({
        title,
        location: { directory },
        metadata: { [MARKER]: true },
        // Scheduled tasks run while nobody is watching, so the task session does not wait on permission asks.
        permissions: [{ action: "*", resource: "*", effect: "allow" as const }],
      })
      current.data.session.remember(created)
      return created
    })()

    pendingSessions.set(directory, promise)
    try {
      return await promise
    } finally {
      pendingSessions.delete(directory)
    }
  }

  /**
   * Models a task can run with, from the scheduler workspace's location. Each task stores its own model so changing
   * the session's model later does not silently change every task.
   */
  // Plain locals on purpose: the dialog calls this from an effect, and store reads there would retrigger it in a loop.
  let modelDirectory: string | undefined
  let modelReady = false

  const loadModels = async (directory: string) => {
    const current = context()
    if (!current || !directory || disposed) return
    if (modelDirectory === directory && modelReady) return

    modelDirectory = directory
    modelReady = false
    setModelState({ directory, loading: true, items: [], preferred: undefined })
    try {
      const [list, preferred] = await Promise.all([
        current.sdk.api.model.list({ location: { directory }, types: ["chat"] }),
        current.sdk.api.model.default({ location: { directory } }),
      ])
      if (disposed || modelDirectory !== directory) return
      setModelState({
        loading: false,
        items: list.data
          .filter((model) => model.enabled)
          .map((model) => ({ providerID: model.providerID, id: model.id, name: model.name })),
        preferred: preferred.data ? { providerID: preferred.data.providerID, id: preferred.data.id } : undefined,
      })
      modelReady = true
    } catch {
      if (disposed || modelDirectory !== directory) return
      setModelState({ loading: false, items: [], preferred: undefined })
    }
  }

  const create = async (value: CreateScheduleInput) => {
    const current = context()
    if (!current) throw new Error(input.language.t("schedules.loadFailed"))

    const model = value.model ?? value.bot?.model
    const session = await schedulerSession()
    const info = await current.sdk.api.experimental.schedule.create({
      sessionID: session.id,
      name: value.name.trim() || undefined,
      when: value.when,
      ends: value.ends,
      prompt: value.prompt,
      model,
      ...(value.bot ? { bot: value.bot.id } : {}),
    })

    await load(true)
    return info
  }

  const update = async (entry: ScheduleEntry, value: UpdateScheduleInput) => {
    const current = context()
    if (!current) throw new Error(input.language.t("schedules.loadFailed"))

    const info = await current.sdk.api.experimental.schedule.update({
      scheduleID: entry.info.id,
      ...value,
    })

    await load(true)
    return info
  }

  const pause = async (entry: ScheduleEntry) => {
    const current = context()
    if (!current) return

    try {
      await current.sdk.api.experimental.schedule.pause({ scheduleID: entry.info.id })
      await load(true)
      showToast({ title: input.language.t("schedules.toast.paused") })
    } catch (error) {
      showToast({
        title: input.language.t("schedules.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("schedules.toast.failed")),
      })
    }
  }

  const resume = async (entry: ScheduleEntry) => {
    const current = context()
    if (!current) return

    try {
      await current.sdk.api.experimental.schedule.resume({ scheduleID: entry.info.id })
      await load(true)
      showToast({ title: input.language.t("schedules.toast.resumed") })
    } catch (error) {
      showToast({
        title: input.language.t("schedules.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("schedules.toast.failed")),
      })
    }
  }

  const remove = async (entry: ScheduleEntry) => {
    const current = context()
    if (!current) return

    try {
      await current.sdk.api.experimental.schedule.delete({ scheduleID: entry.info.id })
      await load(true)
      showToast({ title: input.language.t("schedules.toast.deleted") })
    } catch (error) {
      showToast({
        title: input.language.t("schedules.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("schedules.toast.failed")),
      })
    }
  }

  const runNow = async (entry: ScheduleEntry) => {
    const current = context()
    if (!current || !entry.info.sessionID) return

    try {
      const now = Date.now()
      await current.sdk.api.session.prompt({
        sessionID: entry.info.sessionID,
        text: entry.info.action.prompt,
        delivery: "steer",
        metadata: {
          schedule: {
            id: entry.info.id,
            ...(entry.info.name === undefined ? {} : { name: entry.info.name }),
            run: entry.info.runCount + 1,
            dueAt: now,
            late: false,
            ...(entry.info.action.model === undefined ? {} : { model: entry.info.action.model }),
          },
        },
      })
      showToast({
        title: input.language.t("schedules.toast.run"),
        description: input.language.t("schedules.toast.run.description"),
      })
    } catch (error) {
      showToast({
        title: input.language.t("schedules.toast.failed"),
        description: formatServerError(error, input.language.t, input.language.t("schedules.toast.failed")),
      })
    }
  }

  const canRevealWorkspace = createMemo(() => {
    const conn = connection()
    return !!conn && platform.platform === "desktop" && !!platform.revealPath && ServerConnection.local(conn)
  })

  const revealWorkspace = () => {
    const directory = state.workspace
    if (!directory || !platform.revealPath || !canRevealWorkspace()) return
    void platform
      .revealPath(directory)
      .then((revealed) => {
        if (revealed) return
        showToast({
          variant: "error",
          title: input.language.t("schedules.workspace.missing.title"),
          description: input.language.t("schedules.workspace.missing.description"),
        })
      })
      .catch((cause: unknown) =>
        showToast({
          title: input.language.t("common.requestFailed"),
          description: errorMessage(cause, input.language.t("common.requestFailed")),
        }),
      )
  }

  let timer: ReturnType<typeof setInterval> | undefined

  onMount(() => {
    void load()
    timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true)
    }, 10_000)
  })

  onCleanup(() => {
    disposed = true
    if (timer) clearInterval(timer)
  })

  return {
    state,
    modelState,
    connection,
    projects,
    bots,
    projectName,
    botName,
    modelLabel,
    load,
    loadModels,
    create,
    update,
    pause,
    resume,
    remove,
    runNow,
    canRevealWorkspace,
    revealWorkspace,
  }
}
