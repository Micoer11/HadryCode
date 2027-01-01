import { For, Show, createEffect, createMemo, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { Spinner } from "@hadrycode/ui/spinner"
import { useLanguage } from "@/runtime/i18n/language"
import { useData, useServer } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { normalizeAgentList } from "@/runtime/server/global-sync/utils"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { DialogBot, DialogDeleteBot } from "./dialog"
import { ensureBotSkill, resolveConfigDirectory } from "./fs"
import { BotLogo } from "./logo"
import { botList, botConfigDirectory, refreshBotMeta, syncBotAgents } from "./store"
import type { BotMeta } from "./model"
import "@/connections/connections.css"
import "./bots.css"

export function BotsScreen() {
  const language = useLanguage()
  const data = useData()
  const server = useServer()
  const serverSdk = useServerSDK()
  const dialog = useDialog()

  const [state, setState] = createStore<{
    search: string
    loading: boolean
    refreshing: boolean
    error?: string
  }>({
    search: "",
    loading: true,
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

  const syncBots = async () => {
    if (!data.location.default().directory) await data.location.syncInfo()

    const location = data.location.default()

    if (!location.directory) return false

    data.location.agent.invalidate(location)
    await data.location.agent.sync(location)
    const agents = data.location.agent.list(location)

    if (agents !== undefined) syncBotAgents(server.key, location.directory, normalizeAgentList(agents))
    await refreshBotMeta(server.key, serverSdk.api, serverSdk.server)

    return true
  }

  const load = async (silent = false) => {
    const run = ++generation

    if (silent) setState("refreshing", true)
    else setState("loading", true)

    try {
      const synced = await syncBots()

      if (disposed || run !== generation) return

      setState({ loading: false, refreshing: false, error: undefined })

      if (!synced) return
      const directory = botConfigDirectory(server.key) ?? (await resolveConfigDirectory(serverSdk.api))

      if (directory) {
        void ensureBotSkill({
          api: serverSdk.api,
          conn: server.conn,
          directory,
          workspace: data.location.default().directory,
        })
      }
    } catch (error) {
      if (disposed || run !== generation) return

      setState({
        loading: false,
        refreshing: false,
        error: formatServerError(error, language.t, language.t("bots.loadFailed")),
      })
    }
  }

  createEffect(() => {
    if (serverSdk.connection.status() !== "connected") return

    void load()
  })

  // The agent watcher rescans asynchronously, so read once now and again after the scan settles.
  const refreshBots = async () => {
    try {
      await syncBots()
    } catch {
      return
    }

    if (disposed) return

    setState("error", undefined)

    if (resyncTimer !== undefined) window.clearTimeout(resyncTimer)

    resyncTimer = window.setTimeout(() => {
      resyncTimer = undefined
      void syncBots().catch(() => undefined)
    }, 600)
  }

  const openAdd = async () => {
    const directory = botConfigDirectory(server.key) ?? (await resolveConfigDirectory(serverSdk.api))

    if (!directory) {
      showToast({
        variant: "error",
        title: language.t("bots.toast.noDirectory.title"),
        description: language.t("bots.toast.noDirectory.description"),
      })

      return
    }

    dialog.push(() => (
      <DialogBot
        directory={directory}
        workspace={data.location.default().directory}
        bots={botList(server.key)}
        onSaved={refreshBots}
      />
    ))
  }

  const openEdit = (bot: BotMeta) => {
    const directory = botConfigDirectory(server.key)

    if (!directory) return

    dialog.push(() => (
      <DialogBot
        directory={directory}
        workspace={data.location.default().directory}
        bot={bot}
        bots={botList(server.key)}
        onSaved={refreshBots}
      />
    ))
  }

  const openDelete = (bot: BotMeta) => {
    const directory = botConfigDirectory(server.key)

    if (!directory) return

    dialog.push(() => (
      <DialogDeleteBot
        directory={directory}
        bot={bot}
        onDeleted={async () => {
          await refreshBots()
        }}
      />
    ))
  }

  const bots = createMemo(() => botList(server.key))
  const searching = () => state.search.trim().length > 0

  const visible = createMemo(() => {
    const query = state.search.trim().toLowerCase()

    if (!query) return bots()

    return bots().filter((bot) =>
      [bot.name, bot.id, bot.description].some((value) => value.toLowerCase().includes(query)),
    )
  })

  return (
    <div class="connections-screen">
      <section class="connections-panel" aria-labelledby="bots-title">
        <header class="connections-header">
          <div class="connections-heading">
            <h1 id="bots-title">{language.t("bots.title")}</h1>
            <p class="connections-description">{language.t("bots.description")}</p>
          </div>

          <div class="connections-header-actions">
            <Button icon="plus" variant="contrast" onClick={() => void openAdd()}>
              {language.t("bots.add")}
            </Button>
            <IconButton
              type="button"
              variant="ghost-muted"
              size="large"
              icon={<Icon name="refresh" size="small" />}
              aria-label={language.t("bots.refresh")}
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
              placeholder={language.t("bots.search.placeholder")}
              aria-label={language.t("bots.search.placeholder")}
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
                  {language.t("bots.retry")}
                </Button>
              </div>
            )}
          </Show>

          <Show
            when={!state.loading}
            fallback={
              <div class="connections-message">
                <Spinner class="size-5" />
                <p>{language.t("bots.loading")}</p>
              </div>
            }
          >
            <Show
              when={visible().length > 0}
              fallback={
                <Show when={!state.error}>
                  <div class="connections-empty">
                    <span class="connections-empty-icon">
                      <Icon name={searching() ? "magnifying-glass" : "subagent"} size="large" />
                    </span>
                    <Show
                      when={searching()}
                      fallback={
                        <>
                          <h2>{language.t("bots.empty.title")}</h2>
                          <p>{language.t("bots.empty.description")}</p>
                          <Button icon="plus" variant="contrast" onClick={() => void openAdd()}>
                            {language.t("bots.empty.action")}
                          </Button>
                        </>
                      }
                    >
                      <h2>{language.t("bots.search.empty.title")}</h2>
                      <p>{language.t("bots.search.empty.description")}</p>
                    </Show>
                  </div>
                </Show>
              }
            >
              <div class="connections-grid">
                <For each={visible()}>
                  {(bot) => (
                    <BotCard bot={bot} onEdit={openEdit} onDelete={openDelete} />
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </section>
    </div>
  )
}

function BotCard(props: {
  bot: BotMeta
  onEdit: (bot: BotMeta) => void
  onDelete: (bot: BotMeta) => void
}) {
  const language = useLanguage()
  const bot = () => props.bot

  return (
    <article class="connections-card" data-kind="bot">
      <div class="connections-card-top">
        <BotLogo logo={bot().logo} size="medium" />
        <div class="connections-card-names">
          <span class="connections-card-name" dir="auto">
            {bot().name}
          </span>
          <span class="connections-card-id" dir="ltr">
            {bot().id}
          </span>
        </div>
        <div class="bots-card-actions">
          <IconButton
            type="button"
            variant="ghost-muted"
            size="small"
            icon={<Icon name="edit" size="small" />}
            aria-label={language.t("bots.card.edit", { name: bot().name })}
            onClick={() => props.onEdit(bot())}
          />
          <IconButton
            type="button"
            variant="ghost-muted"
            size="small"
            icon={<Icon name="trash" size="small" />}
            aria-label={language.t("bots.card.delete", { name: bot().name })}
            onClick={() => props.onDelete(bot())}
          />
        </div>
      </div>

      <p class="connections-card-description bots-card-description" dir="auto">
        {bot().description}
      </p>

      <div class="bots-card-meta">
        <span class="bots-tag">
          <span class="bots-tag-label">{language.t(`bots.permission.${bot().permissionMode}.short`)}</span>
        </span>
        <span class="bots-tag">
          <span class="bots-tag-label">{language.plural("bots.card.tools", bot().tools.length)}</span>
        </span>
        <Show when={bot().skills.length > 0}>
          <span class="bots-tag">
            <span class="bots-tag-label">{language.plural("bots.card.skills", bot().skills.length)}</span>
          </span>
        </Show>
        <Show when={bot().model}>
          {(model) => (
            <span class="bots-tag" dir="ltr" title={`${model().providerID}/${model().modelID}`}>
              <span class="bots-tag-label">{model().modelID}</span>
            </span>
          )}
        </Show>
      </div>
    </article>
  )
}
