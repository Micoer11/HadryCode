import { For, Show, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate } from "@solidjs/router"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { useLanguage } from "@/runtime/i18n/language"
import { useData, useServer } from "@/runtime/server/current"
import { botById, botList } from "@/bots/store"
import { BotLogo } from "@/bots/logo"
import { DialogDeleteGroup, DialogGroup } from "./dialog"
import { useGroups } from "./store"
import type { Group } from "./model"
import "@/connections/connections.css"
import "@/bots/bots.css"
import "./groups.css"

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) || path

export function GroupsScreen() {
  const language = useLanguage()
  const server = useServer()
  const data = useData()
  const dialog = useDialog()
  const navigate = useNavigate()
  const groups = useGroups()

  const [state, setState] = createStore<{ search: string }>({ search: "" })

  const list = createMemo(() => groups.groupsFor(server.key))
  const searching = () => state.search.trim().length > 0

  const visible = createMemo(() => {
    const query = state.search.trim().toLowerCase()

    if (!query) return list()

    return list().filter((group) =>
      [group.name, group.id, group.description, group.directory].some((value) => value.toLowerCase().includes(query)),
    )
  })

  const defaultDirectory = () =>
    server.ctx.projects.last() ?? server.ctx.projects.list()[0]?.worktree ?? data.location.default().directory ?? ""

  const openCreate = () => {
    dialog.push(() => (
      <DialogGroup
        serverKey={server.key}
        bots={() => botList(server.key)}
        projects={() => server.ctx.projects.list()}
        defaultDirectory={defaultDirectory()}
        onSaved={(group, created) => {
          if (created) navigate(`/groups/${group.id}`)
        }}
      />
    ))
  }

  const openEdit = (group: Group) => {
    dialog.push(() => (
      <DialogGroup
        serverKey={server.key}
        group={group}
        bots={() => botList(server.key)}
        projects={() => server.ctx.projects.list()}
        defaultDirectory={defaultDirectory()}
        onSaved={() => undefined}
      />
    ))
  }

  const openDelete = (group: Group) => {
    dialog.push(() => <DialogDeleteGroup group={group} />)
  }

  const openNewConversation = (group: Group) => {
    const conversation = groups.createConversation(group.id)
    if (!conversation) return
    navigate(`/groups/${group.id}`)
  }

  return (
    <div class="connections-screen">
      <section class="connections-panel" aria-labelledby="groups-title">
        <header class="connections-header">
          <div class="connections-heading">
            <h1 id="groups-title">{language.t("groups.title")}</h1>
            <p class="connections-description">{language.t("groups.description")}</p>
          </div>

          <div class="connections-header-actions">
            <Button icon="plus" variant="contrast" onClick={openCreate}>
              {language.t("groups.new")}
            </Button>
          </div>
        </header>

        <div class="connections-toolbar">
          <label class="connections-search">
            <Icon name="magnifying-glass" size="small" class="connections-search-icon" />
            <input
              type="search"
              value={state.search}
              placeholder={language.t("groups.search.placeholder")}
              aria-label={language.t("groups.search.placeholder")}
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
          <Show
            when={visible().length > 0}
            fallback={
              <div class="connections-empty">
                <span class="connections-empty-icon">
                  <Icon name={searching() ? "magnifying-glass" : "speech-bubble"} size="large" />
                </span>
                <Show
                  when={searching()}
                  fallback={
                    <>
                      <h2>{language.t("groups.empty.title")}</h2>
                      <p>{language.t("groups.empty.description")}</p>
                      <Button icon="plus" variant="contrast" onClick={openCreate}>
                        {language.t("groups.empty.action")}
                      </Button>
                    </>
                  }
                >
                  <h2>{language.t("groups.search.empty.title")}</h2>
                  <p>{language.t("groups.search.empty.description")}</p>
                </Show>
              </div>
            }
          >
            <div class="groups-rows">
              <For each={visible()}>
                {(group) => (
                  <GroupCard
                    group={group}
                    serverKey={server.key}
                    onOpen={() => openNewConversation(group)}
                    onEdit={() => openEdit(group)}
                    onDelete={() => openDelete(group)}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </section>
    </div>
  )
}

function GroupCard(props: {
  group: Group
  serverKey: string
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const language = useLanguage()
  const groups = useGroups()
  const group = () => props.group
  const members = () => group().bots.slice(0, 5)

  return (
    <article class="connections-card groups-card" data-kind="group">
      <div class="connections-card-top">
        <span class="groups-card-icon">
          <Icon name="speech-bubble" size="small" />
        </span>
        <div class="connections-card-names">
          <span class="connections-card-name" dir="auto">
            {group().name}
          </span>
          <span class="connections-card-id" dir="ltr">
            {group().id}
          </span>
        </div>
        <div class="bots-card-actions">
          <IconButton
            type="button"
            variant="ghost-muted"
            size="small"
            icon={<Icon name="edit" size="small" />}
            aria-label={language.t("groups.card.edit", { name: group().name })}
            onClick={props.onEdit}
          />
          <IconButton
            type="button"
            variant="ghost-muted"
            size="small"
            icon={<Icon name="trash" size="small" />}
            aria-label={language.t("groups.card.delete", { name: group().name })}
            onClick={props.onDelete}
          />
        </div>
      </div>

      <p class="connections-card-description bots-card-description" dir="auto">
        {group().description || language.t("groups.card.noDescription")}
      </p>

      <div class="groups-card-members" aria-label={language.t("groups.card.members")}>
        <For each={members()}>
          {(ref) => {
            const bot = () => botById(props.serverKey, ref.botId)
            return (
              <span class="groups-card-member" title={groups.botName(props.serverKey, ref.botId)}>
                <BotLogo logo={bot()?.logo} size="small" />
              </span>
            )
          }}
        </For>
        <Show when={group().bots.length > members().length}>
          <span class="groups-card-more">{`+${group().bots.length - members().length}`}</span>
        </Show>
        <span class="groups-card-member-names" dir="auto">
          {language.list(group().bots.map((ref) => groups.botName(props.serverKey, ref.botId)))}
        </span>
      </div>

      <div class="bots-card-meta">
        <span class="bots-tag">
          <span class="bots-tag-label">{language.plural("groups.card.bots", group().bots.length)}</span>
        </span>
        <span class="bots-tag">
          <span class="bots-tag-label">
            {language.plural("groups.card.conversations", group().conversations.length)}
          </span>
        </span>
        <span class="bots-tag">
          <span class="bots-tag-label" dir="auto">
            {baseName(group().directory)}
          </span>
        </span>
        <Show when={groups.anyRunning(group().id)}>
          <span class="bots-tag groups-tag-running">
            <span class="bots-tag-label">{language.t("groups.status.running")}</span>
          </span>
        </Show>
      </div>

      <div class="groups-card-footer">
        <Button variant="neutral" size="small" icon="plus" class="groups-card-open" onClick={props.onOpen}>
          {language.t("groups.conversation.create")}
        </Button>
      </div>
    </article>
  )
}
