import { createSignal, For, Show } from "solid-js"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Button } from "@hadrycode/ui/button"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { Spinner } from "@hadrycode/ui/spinner"
import { useLanguage } from "@/runtime/i18n/language"
import { useGlobal } from "@/runtime/server/runtime"
import { useLayout } from "@/shell/state/layout"
import { usePlatform } from "@/runtime/platform/platform"
import { useConnectionsController, type ConnectionEntry } from "./controller"
import { catalogTarget, type McpCatalogEntry } from "./catalog"
import { DialogAddConnection, DialogGitHubToken } from "./dialog"
import "./connections.css"

const statusLabels = {
  connected: "mcp.status.connected",
  pending: "mcp.status.pending",
  disabled: "mcp.status.disabled",
  failed: "mcp.status.failed",
  needs_auth: "mcp.status.needs_auth",
} as const

/** Composio Connect dashboard, where connected apps and their accounts are managed. */
const COMPOSIO_CONNECT_URL = "https://connect.composio.dev"

// The shared Composio card and the app cards that route through it use localized copies so the
// per-app requirements (Pages only, Business/Creator only, Auth-only Firebase) read in Arabic too.
function localizedDescriptionKey(id?: string) {
  switch (id) {
    case "composio":
      return "connections.composio.description" as const
    case "composio-gmail":
      return "connections.composioApp.gmail.description" as const
    case "composio-google-calendar":
      return "connections.composioApp.googleCalendar.description" as const
    case "composio-google-drive":
      return "connections.composioApp.googleDrive.description" as const
    case "composio-youtube":
      return "connections.composioApp.youtube.description" as const
    case "composio-facebook":
      return "connections.composioApp.facebook.description" as const
    case "composio-instagram":
      return "connections.composioApp.instagram.description" as const
    case "composio-whatsapp":
      return "connections.composioApp.whatsapp.description" as const
    default:
      return undefined
  }
}

export function ConnectionsScreen() {
  const language = useLanguage()
  const layout = useLayout()
  const global = useGlobal()
  const dialog = useDialog()
  const controller = useConnectionsController({ global, layout, language })

  const searching = () => controller.search().trim().length > 0

  const openAdd = () =>
    dialog.push(() => (
      <DialogAddConnection onSubmit={(name, config) => controller.addCustom(name, config)} />
    ))

  return (
    <div class="connections-screen">
      <section class="connections-panel" aria-labelledby="connections-title">
        <header class="connections-header">
          <div class="connections-heading">
            <h1 id="connections-title">{language.t("connections.title")}</h1>
            <p class="connections-description">{language.t("connections.description")}</p>
          </div>

          <div class="connections-header-actions">
            <Button icon="plus" variant="contrast" onClick={openAdd}>
              {language.t("connections.add.button")}
            </Button>
            <IconButton
              type="button"
              variant="ghost-muted"
              size="large"
              icon={<Icon name="refresh" size="small" />}
              aria-label={language.t("connections.refresh")}
              onClick={() => void controller.load(true, true)}
            />
          </div>
        </header>

        <Show when={controller.composioNoticeVisible()}>
          <div class="connections-notice" role="status">
            <img class="connections-notice-logo" src="/assets/connections/composio.svg" alt="" />
            <div class="connections-notice-copy">
              <p class="connections-notice-title">{language.t("connections.composioNotice.title")}</p>
              <p class="connections-notice-description">
                {language.t("connections.composioNotice.description")}
              </p>
            </div>
            <div class="connections-notice-actions">
              <Button
                size="small"
                variant="contrast"
                disabled={controller.composioNoticeBusy()}
                onClick={() => void controller.authorizeComposio()}
              >
                {controller.composioNoticeBusy()
                  ? language.t("connections.connecting")
                  : language.t("connections.composioNotice.authorize")}
              </Button>
              <IconButton
                type="button"
                variant="ghost-muted"
                size="small"
                icon={<Icon name="close" size="small" />}
                aria-label={language.t("connections.composioNotice.dismiss")}
                onClick={controller.dismissComposioNotice}
              />
            </div>
          </div>
        </Show>

        <div class="connections-toolbar">
          <div class="connections-tabs" role="tablist" aria-label={language.t("connections.title")}>
            <button
              type="button"
              role="tab"
              class="connections-tab"
              data-active={controller.tab() === "available"}
              aria-selected={controller.tab() === "available"}
              onClick={() => controller.setTab("available")}
            >
              <span>{language.t("connections.tab.available")}</span>
              <span class="connections-tab-count">{controller.availableCount()}</span>
            </button>
            <button
              type="button"
              role="tab"
              class="connections-tab"
              data-active={controller.tab() === "linked"}
              aria-selected={controller.tab() === "linked"}
              onClick={() => controller.setTab("linked")}
            >
              <span>{language.t("connections.tab.linked")}</span>
              <span class="connections-tab-count">{controller.linkedCount()}</span>
            </button>
          </div>

          <label class="connections-search">
            <Icon name="magnifying-glass" size="small" class="connections-search-icon" />
            <input
              type="search"
              value={controller.search()}
              placeholder={language.t("connections.search.placeholder")}
              aria-label={language.t("connections.search.placeholder")}
              onInput={(event) => controller.setSearch(event.currentTarget.value)}
            />
            <Show when={searching()}>
              <button
                type="button"
                class="connections-search-clear"
                aria-label={language.t("common.clear")}
                onClick={() => controller.setSearch("")}
              >
                <Icon name="close" size="small" />
              </button>
            </Show>
          </label>
        </div>

        <div class="connections-body" role="tabpanel">
          <Show when={controller.state.error}>
            {(error) => (
              <div class="connections-message" role="alert">
                <p>{error()}</p>
                <Button variant="ghost" size="small" onClick={() => void controller.load()}>
                  {language.t("connections.retry")}
                </Button>
              </div>
            )}
          </Show>

          <Show when={controller.tab() === "available"} fallback={
            <Show
              when={!controller.state.loading}
              fallback={
                <div class="connections-message">
                  <Spinner class="size-5" />
                  <p>{language.t("connections.loading")}</p>
                </div>
              }
            >
              <Show
                when={controller.visibleLinked().length > 0}
                fallback={
                  <Show when={!controller.state.error}>
                    <div class="connections-empty">
                      <span class="connections-empty-icon">
                        <Icon name="outline-globe-plus" size="large" />
                      </span>
                      <Show
                        when={searching()}
                        fallback={
                          <>
                            <h2>{language.t("connections.linked.empty.title")}</h2>
                            <p>{language.t("connections.linked.empty.description")}</p>
                            <Button
                              variant="contrast"
                              onClick={() => controller.setTab("available")}
                            >
                              {language.t("connections.linked.empty.action")}
                            </Button>
                          </>
                        }
                      >
                        <h2>{language.t("connections.empty.search.title")}</h2>
                        <p>{language.t("connections.empty.search.description")}</p>
                      </Show>
                    </div>
                  </Show>
                }
              >
                <div class="connections-grid">
                  <For each={controller.visibleLinked()}>
                    {(entry) => <LinkedCard entry={entry} controller={controller} />}
                  </For>
                </div>
              </Show>
            </Show>
          }>
            <Show
              when={!controller.state.loading}
              fallback={
                <div class="connections-message">
                  <Spinner class="size-5" />
                  <p>{language.t("connections.loading")}</p>
                </div>
              }
            >
              <Show
                when={controller.available().length > 0}
                fallback={
                  <Show when={!controller.state.error}>
                    <div class="connections-empty">
                      <span class="connections-empty-icon">
                        <Icon name="check" size="large" />
                      </span>
                      <Show
                        when={searching()}
                        fallback={
                          <>
                            <h2>{language.t("connections.available.empty.title")}</h2>
                            <p>{language.t("connections.available.empty.description")}</p>
                          </>
                        }
                      >
                        <h2>{language.t("connections.empty.search.title")}</h2>
                        <p>{language.t("connections.empty.search.description")}</p>
                      </Show>
                    </div>
                  </Show>
                }
              >
                <div class="connections-grid">
                  <For each={controller.available()}>
                    {(entry) => <AvailableCard entry={entry} controller={controller} />}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </div>
      </section>
    </div>
  )
}

type Controller = ReturnType<typeof useConnectionsController>

function AvailableCard(props: { entry: McpCatalogEntry; controller: Controller }) {
  const language = useLanguage()
  const platform = usePlatform()
  const busy = () => props.controller.state.busy[catalogTarget(props.entry)] === true
  const viaComposio = () => props.entry.via === "composio"
  // Once the shared Composio connection is live, its app cards remain visible as the catalog of
  // services it unlocks and hand off to Composio's own dashboard to connect or manage each app.
  const readyViaComposio = () => viaComposio() && props.controller.composioConnected()

  const description = () => {
    const key = localizedDescriptionKey(props.entry.id)

    return key ? language.t(key) : props.entry.description
  }

  const label = () => {
    if (busy()) {
      return language.t(
        props.entry.auth === "browser" || viaComposio() ? "connections.connecting" : "connections.adding",
      )
    }

    if (readyViaComposio()) return language.t("connections.manageInComposio")

    return language.t(
      viaComposio()
        ? "connections.connectViaComposio"
        : props.entry.auth === "browser"
          ? "connections.connect"
          : "connections.add",
    )
  }

  const activate = () => {
    if (readyViaComposio()) {
      void platform.openExternal(COMPOSIO_CONNECT_URL)

      return
    }

    if (viaComposio()) {
      void props.controller.authorizeComposio()

      return
    }

    void props.controller.add(props.entry)
  }

  return (
    <article class="connections-card" data-kind="available" data-composio={viaComposio() ? "true" : undefined}>
      <div class="connections-card-top">
        <ConnectionLogo name={props.entry.name} logo={props.entry.logo} color={props.entry.color} />
        <div class="connections-card-names">
          <span class="connections-card-name" dir="auto">
            {props.entry.name}
          </span>
          <Show when={viaComposio()}>
            <span class="connections-tag">{language.t("connections.tag.viaComposio")}</span>
          </Show>
          <Show when={readyViaComposio()}>
            <span class="connections-tag" data-ready="true">
              {language.t("connections.tag.composioReady")}
            </span>
          </Show>
          <Show when={props.entry.auth !== "none" && !viaComposio()}>
            <span class="connections-tag">
              {language.t(props.entry.auth === "browser" ? "connections.tag.browser" : "connections.tag.oauth")}
            </span>
          </Show>
          <Show when={props.entry.command}>
            <span class="connections-tag">{language.t("connections.tag.local")}</span>
          </Show>
        </div>
        <Show when={props.entry.source}>
          <IconButton
            type="button"
            variant="ghost-muted"
            size="small"
            icon={<Icon name="outline-arrow-up-right" size="small" />}
            aria-label={language.t("connections.docs", { name: props.entry.name })}
            onClick={() => platform.openExternal(props.entry.source)}
          />
        </Show>
      </div>

      <p class="connections-card-description" dir="auto">
        {description()}
      </p>

      <div class="connections-card-actions">
        <Button
          size="small"
          variant="contrast"
          icon={
            readyViaComposio()
              ? "outline-arrow-up-right"
              : props.entry.auth === "browser"
                ? undefined
                : "plus"
          }
          class="connections-add"
          disabled={busy()}
          onClick={activate}
        >
          {label()}
        </Button>
      </div>
    </article>
  )
}

function LinkedCard(props: { entry: ConnectionEntry; controller: Controller }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const name = () => props.entry.server.name
  const busy = () => props.controller.state.busy[name()] === true
  const status = () => props.entry.server.status.status
  const title = () => props.entry.catalog?.name ?? props.entry.server.title ?? name()
  const isGithub = () => props.entry.catalog?.id === "github" || name() === "github"

  const openGithub = () =>
    dialog.push(() => <DialogGitHubToken onSubmit={(token) => props.controller.setToken(name(), token)} />)

  const description = () => {
    const catalog = props.entry.catalog

    if (!catalog) return language.t("connections.linked.external")

    const key = localizedDescriptionKey(catalog.id)

    return key ? language.t(key) : catalog.description
  }

  return (
    <article class="connections-card" data-kind="linked">
      <div class="connections-card-top">
        <ConnectionLogo
          name={title()}
          logo={props.entry.catalog?.logo}
          color={props.entry.catalog?.color ?? "#4C8DFF"}
        />
        <div class="connections-card-names">
          <span class="connections-card-name" dir="auto">
            {title()}
          </span>
          <Show when={name() !== title()}>
            <span class="connections-card-id" dir="ltr">
              {name()}
            </span>
          </Show>
        </div>
        <span class="connections-status" data-status={status()}>
          {language.t(statusLabels[status()])}
        </span>
      </div>

      <p class="connections-card-description" dir="auto">
        {description()}
      </p>

      <div class="connections-card-actions">
        <Show when={status() === "pending"}>
          <span class="connections-pending">
            <Spinner class="size-4" />
            {language.t("mcp.status.pending")}
          </span>
        </Show>

        <Show when={status() === "needs_auth"}>
          <Button
            size="small"
            variant="contrast"
            disabled={busy()}
            onClick={() => (isGithub() ? openGithub() : void props.controller.authorize(name()))}
          >
            {isGithub() ? language.t("connections.github.connect") : language.t("connections.authorize")}
          </Button>
        </Show>

        <Show when={status() === "connected"}>
          <Button
            size="small"
            variant="ghost"
            disabled={busy()}
            onClick={() => void props.controller.disconnect(name())}
          >
            {language.t("connections.disconnect")}
          </Button>
        </Show>

        <Show when={status() === "failed" || status() === "disabled"}>
          <Button
            size="small"
            variant="contrast"
            disabled={busy()}
            onClick={() => (isGithub() ? openGithub() : void props.controller.connect(name()))}
          >
            {isGithub() ? language.t("connections.github.connect") : language.t("connections.connect")}
          </Button>
        </Show>

        <Show when={props.entry.catalog?.source}>
          {(source) => (
            <Button
              size="small"
              variant="ghost"
              icon="outline-arrow-up-right"
              onClick={() => platform.openExternal(source())}
            >
              {language.t("connections.docs.label")}
            </Button>
          )}
        </Show>

        <Button
          size="small"
          variant="ghost"
          icon="trash"
          class="connections-danger"
          disabled={busy()}
          onClick={() => void props.controller.remove(name())}
        >
          {language.t("connections.remove")}
        </Button>
      </div>
    </article>
  )
}

function ConnectionLogo(props: { name: string; logo?: string; color: string }) {
  const [failed, setFailed] = createSignal(false)

  const monogram = () => {
    const words = props.name.split(/\s+/).filter(Boolean)

    if (words.length > 1) return words.slice(0, 2).map((word) => word[0]).join("").toUpperCase()

    return props.name.slice(0, 2).toUpperCase()
  }

  return (
    <span class="connections-logo" aria-hidden="true">
      <Show
        when={props.logo && !failed()}
        fallback={
          <span
            class="connections-logo-monogram"
            style={{ background: props.color, color: inkFor(props.color) }}
          >
            {monogram()}
          </span>
        }
      >
        <img
          src={props.logo}
          alt=""
          draggable={false}
          decoding="async"
          referrerpolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      </Show>
    </span>
  )
}

function inkFor(color: string) {
  const value = color.replace("#", "")

  if (value.length !== 6) return "#fff"

  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16) / 255

    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#111" : "#fff"
}
