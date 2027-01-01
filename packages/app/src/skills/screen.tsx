import { For, Show, createEffect, createMemo, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { SkillInfo } from "@hadrycode/client/promise"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { Spinner } from "@hadrycode/ui/spinner"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { DialogAddSkill } from "./add-dialog"
import "@/connections/connections.css"
import "./skills.css"

const dirname = (path: string) => {
  const at = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"))

  return at <= 0 ? path : path.slice(0, at)
}

const isDefaultSkill = (skill: SkillInfo) => skill.path.startsWith("/builtin/")

export function SkillsScreen() {
  const language = useLanguage()
  const data = useData()
  const serverSdk = useServerSDK()
  const dialog = useDialog()

  const cached = data.location.skill.list()

  const [state, setState] = createStore<{
    search: string
    loading: boolean
    refreshing: boolean
    error?: string
  }>({
    search: "",
    loading: cached === undefined,
    refreshing: false,
    error: undefined,
  })

  let generation = 0
  let disposed = false
  let resyncTimer: number | undefined

  onCleanup(() => {
    disposed = true

    if (resyncTimer !== undefined) window.clearTimeout(resyncTimer)
  })

  const syncSkills = async () => {
    if (!data.location.default().directory) await data.location.syncInfo()

    const location = data.location.default()

    if (!location.directory) return false

    data.location.skill.invalidate(location)
    await data.location.skill.sync(location)

    return true
  }

  const load = async (silent = false) => {
    const run = ++generation

    if (silent) setState("refreshing", true)
    else setState("loading", true)

    try {
      await syncSkills()

      if (disposed || run !== generation) return

      setState({ loading: false, refreshing: false, error: undefined })
    } catch (error) {
      if (disposed || run !== generation) return

      setState({
        loading: false,
        refreshing: false,
        error: formatServerError(error, language.t, language.t("skills.loadFailed")),
      })
    }
  }

  createEffect(() => {
    if (serverSdk.connection.status() !== "connected") return

    void load()
  })

  // The skill watcher rescans asynchronously, so read once now and again after the scan settles.
  const refreshSkills = async () => {
    try {
      await syncSkills()
    } catch {
      return
    }

    if (disposed) return

    setState("error", undefined)

    if (resyncTimer !== undefined) window.clearTimeout(resyncTimer)

    resyncTimer = window.setTimeout(() => {
      resyncTimer = undefined
      void syncSkills().catch(() => undefined)
    }, 600)
  }

  const configDirectory = async () => {
    const entries = await serverSdk.api.config.get().catch(() => [])
    // `config.get` is ordered lowest to highest priority with a directory entry
    // closing each root, so the last document before the first directory is the
    // global file that new skills are written beside.
    const boundary = entries.findIndex((entry) => entry.type === "directory")
    const global = boundary === -1 ? entries : entries.slice(0, boundary)
    const file = global.flatMap((entry) => (entry.type === "document" && entry.path ? [entry.path] : [])).at(-1)

    return file === undefined
      ? entries.flatMap((entry) => (entry.type === "directory" ? [entry.path] : []))[0]
      : dirname(file)
  }

  const openAdd = async () => {
    const directory = await configDirectory()

    if (!directory) {
      showToast({
        variant: "error",
        title: language.t("settings.extensions.skill.failed"),
        description: language.t("settings.extensions.skill.noDirectory"),
      })

      return
    }

    dialog.push(() => <DialogAddSkill directory={directory} onSaved={refreshSkills} />)
  }

  const openEdit = (skill: SkillInfo) => {
    if (isDefaultSkill(skill)) return

    const snapshot = {
      id: skill.id,
      name: skill.name,
      description: skill.description,
      autoinvoke: skill.autoinvoke,
      path: skill.path,
      content: skill.content,
    }

    dialog.push(() => <DialogAddSkill skill={snapshot} onSaved={refreshSkills} />)
  }

  const searching = () => state.search.trim().length > 0

  const skills = createMemo(() => {
    const list = data.location.skill.list() ?? []
    const builtin = list.filter(isDefaultSkill)

    const custom = list
      .filter((skill) => !isDefaultSkill(skill))
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name))

    return [...builtin, ...custom]
  })

  const visible = createMemo(() => {
    const query = state.search.trim().toLowerCase()

    if (!query) return skills()

    return skills().filter((skill) =>
      [skill.name, skill.id, skill.description].some((value) => value?.toLowerCase().includes(query)),
    )
  })

  return (
    <div class="connections-screen">
      <section class="connections-panel" aria-labelledby="skills-title">
        <header class="connections-header">
          <div class="connections-heading">
            <h1 id="skills-title">{language.t("skills.title")}</h1>
            <p class="connections-description">{language.t("skills.description")}</p>
          </div>

          <div class="connections-header-actions">
            <Button icon="plus" variant="contrast" onClick={() => void openAdd()}>
              {language.t("skills.add")}
            </Button>
            <IconButton
              type="button"
              variant="ghost-muted"
              size="large"
              icon={<Icon name="refresh" size="small" />}
              aria-label={language.t("skills.refresh")}
              onClick={() => void load(true)}
            />
          </div>
        </header>

        <div class="connections-toolbar">
          <label class="connections-search">
            <Icon name="magnifying-glass" size="small" class="connections-search-icon" />
            <input
              type="search"
              value={state.search}
              placeholder={language.t("skills.search.placeholder")}
              aria-label={language.t("skills.search.placeholder")}
              onInput={(event) => setState("search", event.currentTarget.value)}
            />
            <Show when={searching()}>
              <button
                type="button"
                class="connections-search-clear"
                aria-label={language.t("common.clear")}
                onClick={() => setState("search", "")}
              >
                <Icon name="close" size="small" />
              </button>
            </Show>
          </label>
        </div>

        <div class="connections-body">
          <Show when={state.error}>
            {(error) => (
              <div class="connections-message" role="alert">
                <p>{error()}</p>
                <Button variant="ghost" size="small" onClick={() => void load()}>
                  {language.t("skills.retry")}
                </Button>
              </div>
            )}
          </Show>

          <Show
            when={!state.loading}
            fallback={
              <div class="connections-message">
                <Spinner class="size-5" />
                <p>{language.t("skills.loading")}</p>
              </div>
            }
          >
            <Show
              when={visible().length > 0}
              fallback={
                <Show when={!state.error}>
                  <div class="connections-empty">
                    <span class="connections-empty-icon">
                      <Icon name={searching() ? "magnifying-glass" : "post-skill"} size="large" />
                    </span>
                    <Show
                      when={searching()}
                      fallback={
                        <>
                          <h2>{language.t("skills.empty.title")}</h2>
                          <p>{language.t("skills.empty.description")}</p>
                          <Button
                            icon="plus"
                            variant="contrast"
                            onClick={() => void openAdd()}
                          >
                            {language.t("skills.empty.action")}
                          </Button>
                        </>
                      }
                    >
                      <h2>{language.t("skills.search.empty.title")}</h2>
                      <p>{language.t("skills.search.empty.description")}</p>
                    </Show>
                  </div>
                </Show>
              }
            >
              <div class="connections-grid">
                <For each={visible()}>
                  {(skill) => <SkillCard skill={skill} onEdit={openEdit} />}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </section>
    </div>
  )
}

function SkillCard(props: { skill: SkillInfo; onEdit: (skill: SkillInfo) => void }) {
  const language = useLanguage()
  const skill = () => props.skill
  const isDefault = () => isDefaultSkill(skill())

  return (
    <article class="connections-card" data-kind="skill">
      <div class="connections-card-top">
        <span class="skills-card-icon">
          <Icon name="post-skill" size="small" />
        </span>
        <div class="connections-card-names">
          <span class="connections-card-name" dir="auto">
            {skill().name}
          </span>
          <span class="connections-card-id" dir="ltr">
            {skill().id}
          </span>
        </div>
        <Show
          when={isDefault()}
          fallback={
            <IconButton
              type="button"
              variant="ghost-muted"
              size="small"
              icon={<Icon name="edit" size="small" />}
              aria-label={language.t("skills.edit", { name: skill().name })}
              onClick={() => props.onEdit(skill())}
            />
          }
        >
          <span class="skills-card-badge">{language.t("skills.badge.default")}</span>
        </Show>
      </div>

      <p class="connections-card-description skills-card-description" dir="auto">
        {skill().description ?? ""}
      </p>
    </article>
  )
}
