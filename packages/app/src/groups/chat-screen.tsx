import { For, Match, Show, Switch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate, useParams } from "@solidjs/router"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { Menu } from "@hadrycode/ui/menu"
import { ScrollView } from "@hadrycode/ui/scroll-view"
import { TextShimmer } from "@hadrycode/ui/text-shimmer"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { Markdown } from "@hadrycode/session-ui/markdown"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import { formatServerError } from "@/runtime/server/errors"
import { sessionHref } from "@/shell/routes/session"
import { showToast } from "@/shell/notifications/toast"
import { saveSessionExport } from "@/session/commands/export"
import { SessionPanelFrame } from "@/session/session-frame"
import { botById, botList } from "@/bots/store"
import { BotLogo } from "@/bots/logo"
import { ComposerEditor } from "@/composer/editor/editor"
import { createComposerEditor } from "@/composer/editor/interaction"
import { createMemoryComposerState } from "@/composer/state"
import type { ComposerSuggestion } from "@/composer/types"
import { NEW_SESSION_CONTENT_WIDTH } from "@/new-session/layout"
import { NewSessionWordmark } from "@/new-session/wordmark"
import { ComposerSnow, NewSessionSnow } from "@/new-session/effects"
import { detectHemisphere, snowSeason } from "@/new-session/season"
import { useSettings } from "@/settings/model"
import { DialogDeleteGroup, DialogGroup } from "./dialog"
import { useGroups } from "./store"
import { decodeGroupId, GROUP_COMMANDS, type GroupCommandName, type GroupMessage } from "./model"
import "@/bots/bots.css"
import "@/new-session/backdrop.css"
import "./groups.css"

const commandDescriptionKey = (name: GroupCommandName) => `groups.command.${name}.description` as const

export function GroupChatScreen() {
  const language = useLanguage()
  const dialog = useDialog()
  const navigate = useNavigate()
  const params = useParams<{ id: string }>()
  const groups = useGroups()
  const global = useGlobal()
  const settings = useSettings()
  const platform = usePlatform()

  const [state, setState] = createStore<{ stick: boolean; jump: boolean }>({ stick: true, jump: false })
  const [sessionBusy, setSessionBusy] = createStore<{ renewing: boolean; exporting: boolean }>({
    renewing: false,
    exporting: false,
  })
  const composerState = createMemoryComposerState()

  let transcript: HTMLDivElement | undefined
  let startScene: HTMLDivElement | undefined

  // An empty conversation uses the same start-screen scene (backdrop, snowfall, centered hero and composer)
  // as the regular new-session view, with the group's logo/name and bot roster in place of the wordmark.
  const theme = () => settings.general.newSessionTheme()
  const glass = () => theme() === "glass"
  const backdrop = () => theme() !== "classic"

  const resolvedLocale = Intl.DateTimeFormat().resolvedOptions()
  const hemisphere = detectHemisphere(
    typeof navigator === "undefined" ? [] : (navigator.languages ?? [navigator.language]),
    resolvedLocale.locale,
    resolvedLocale.timeZone,
  )
  const [now, setNow] = createSignal(new Date())
  const snow = createMemo(
    () => settings.general.newSessionEffects().snow === true && snowSeason(now(), hemisphere),
  )

  // Non-ASCII group ids arrive percent-encoded from the router; match the stored id (raw or legacy numeric).
  const groupId = createMemo(() => decodeGroupId(params.id))
  const group = createMemo(() => groups.group(groupId()))
  const serverKey = () => group()?.serverKey ?? ""
  const conversations = createMemo(() => {
    const current = group()
    return current ? groups.conversations(current.id) : []
  })
  const conversation = createMemo(() => {
    const list = conversations()
    return list.find((item) => item.active === true) ?? list[0]
  })
  const conversationId = () => conversation()?.id
  const conversationTitle = createMemo(() => {
    const current = conversation()
    if (!current) return ""
    if (current.title) return current.title
    const index = conversations().findIndex((item) => item.id === current.id)
    return language.t("groups.conversation.defaultTitle", { number: Math.max(0, index) + 1 })
  })
  const messages = createMemo(() => {
    const current = group()
    const active = conversation()
    return current && active ? groups.messages(current.id, active.id) : []
  })
  const roster = createMemo(() =>
    (group()?.bots ?? []).map((ref) => ({
      ref,
      bot: botById(serverKey(), ref.botId),
      name: groups.botName(serverKey(), ref.botId),
    })),
  )
  const running = createMemo(() => {
    const current = group()
    const active = conversation()
    if (!current || !active) return []
    return current.bots.map((ref) => ref.botId).filter((botId) => groups.isRunning(current.id, botId, active.id))
  })
  const anyRunning = () => running().length > 0
  const sessionCount = () => Object.keys(conversation()?.sessions ?? {}).length
  const startScreen = createMemo(
    () => !!group() && !!conversation() && messages().length === 0 && running().length === 0,
  )

  const commandSuggestions = createMemo<ComposerSuggestion[]>(() =>
    GROUP_COMMANDS.map((name) => ({
      id: `group.command.${name}`,
      kind: "command" as const,
      label: `/${name}`,
      trigger: name,
      title: `/${name}`,
      description: language.t(commandDescriptionKey(name)),
    })),
  )

  const mentionSuggestions = createMemo<ComposerSuggestion[]>(() =>
    roster().map((member) => {
      const suggestion: ComposerSuggestion = {
        id: `group.bot.${member.ref.botId}`,
        kind: "agent",
        label: `@${member.name}`,
        mention: { type: "agent", name: member.name, content: `@${member.name}`, start: 0, end: 0 },
      }

      if (member.bot?.description) suggestion.description = member.bot.description

      return suggestion
    }),
  )

  const editor = createComposerEditor({
    store: composerState.store,
    commands: commandSuggestions,
    context: mentionSuggestions,
    searchContextFiles: () => [],
    allowShell: false,
    onSuggestionSelect(item) {
      if (item.kind !== "command") return

      // Group commands take no arguments, so choosing one runs it immediately, like no-argument slash commands in chat.
      return () => {
        const current = group()
        if (!current || !conversation()) return
        composerState.reset()
        setState({ stick: true, jump: false })
        void groups.sendMessage(current.id, item.label)
        editor.restoreFocus()
      }
    },
    view: {
      placeholder: () => language.t("groups.chat.placeholder"),
      submit: {
        stopping: () => anyRunning(),
        working: () => anyRunning(),
        onSubmit: () => void submit(),
        onStop: () => {
          const current = group()
          const active = conversation()
          if (current && active) void groups.stopConversation(current.id, active.id)
        },
      },
    },
  })

  async function submit() {
    const current = group()
    const text = editor.value().trim()
    if (!current || !conversation() || !text) return
    composerState.reset()
    editor.dispatch({ type: "popover.close" })
    setState({ stick: true, jump: false })
    await groups.sendMessage(current.id, text)
    editor.restoreFocus()
  }

  const scrollToBottom = () => {
    if (transcript) transcript.scrollTop = transcript.scrollHeight
  }

  const handleTranscriptScroll = () => {
    if (!transcript) return
    const max = transcript.scrollHeight - transcript.clientHeight
    const distance = max - transcript.scrollTop
    const overflow = max > 1
    // Same thresholds as the session timeline: follow within 80px, offer the jump control beyond a screen.
    const stick = distance < 80
    const jump = overflow && distance > Math.max(400, transcript.clientHeight)
    if (state.stick !== stick) setState("stick", stick)
    if (state.jump !== jump) setState("jump", jump)
  }

  const jumpToLatest = () => {
    if (!transcript) return
    setState({ stick: true, jump: false })
    transcript.scrollTo({ top: transcript.scrollHeight, behavior: "smooth" })
  }

  createEffect(
    on(
      () => [groupId(), conversationId()] as const,
      () => {
        composerState.reset()
        editor.dispatch({ type: "popover.close" })
        setState({ stick: true, jump: false })
        queueMicrotask(scrollToBottom)
      },
    ),
  )

  createEffect(() => {
    const current = group()
    if (!current) return
    void messages().length
    void running().length
    if (!state.stick) return
    queueMicrotask(scrollToBottom)
  })

  onMount(() => {
    scrollToBottom()
    if (startScreen()) editor.restoreFocus()
  })

  onMount(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    onCleanup(() => window.clearInterval(timer))
  })

  const groupCtx = () => {
    const current = group()
    if (!current) return undefined
    const conn = global.servers.list().find((item) => ServerConnection.key(item) === current.serverKey)
    return conn ? global.ensureServerCtx(conn) : undefined
  }

  const openEdit = () => {
    const current = group()
    if (!current) return
    dialog.push(() => (
      <DialogGroup
        serverKey={current.serverKey}
        group={current}
        bots={() => botList(current.serverKey)}
        projects={() => groupCtx()?.projects.list() ?? []}
        defaultDirectory={groupCtx()?.projects.last() ?? groupCtx()?.projects.list()[0]?.worktree ?? ""}
        onSaved={() => undefined}
      />
    ))
  }

  const openDelete = () => {
    const current = group()
    if (!current) return
    dialog.push(() => <DialogDeleteGroup group={current} onDeleted={() => navigate("/groups")} />)
  }

  const openNewConversation = () => {
    const current = group()
    if (!current) return
    composerState.reset()
    editor.dispatch({ type: "popover.close" })
    setState({ stick: true, jump: false })
    groups.createConversation(current.id)
    editor.restoreFocus()
  }

  const openBotSession = (serverKey: string, botId: string) => {
    const sessionID = conversation()?.sessions[botId]
    if (!sessionID) return
    navigate(sessionHref(ServerConnection.Key.make(serverKey), sessionID))
  }

  const renewConversation = async () => {
    const current = group()
    const active = conversation()
    if (!current || !active || sessionBusy.renewing || sessionCount() === 0) return
    setSessionBusy("renewing", true)
    try {
      const renewed = await groups.renewConversation(current.id, active.id)
      if (renewed === 0) return
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("groups.session.renew.success.title"),
        description: language.t("groups.session.renew.success.description"),
      })
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("groups.session.renew.failed.title"),
        description: formatServerError(error, language.t, language.t("groups.session.renew.failed.description")),
      })
    } finally {
      setSessionBusy("renewing", false)
    }
  }

  const exportConversation = async () => {
    const current = group()
    const active = conversation()
    if (!current || !active || sessionBusy.exporting) return
    setSessionBusy("exporting", true)
    try {
      const exported = await groups.exportConversation(current.id, active.id)
      if (!(await saveSessionExport(exported.filename, exported.data, platform))) return
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("toast.session.export.success.title"),
        description: language.t("toast.session.export.success.description", { filename: exported.filename }),
      })
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("toast.session.export.failed.title"),
        description: formatServerError(error, language.t, language.t("toast.session.export.failed.description")),
      })
    } finally {
      setSessionBusy("exporting", false)
    }
  }

  const sessionMenu = () => (
    <Menu gutter={4} placement="bottom-end">
      <Menu.Trigger
        as={IconButton}
        type="button"
        variant="ghost-muted"
        size="small"
        data-action="group-session-menu"
        icon={<Icon name="outline-dots" size="small" />}
        aria-label={language.t("common.moreOptions")}
      />
      <Menu.Portal>
        <Menu.Content data-menu-glass class="w-[164px] rounded-[18px]">
          <Menu.Item
            data-action="group-renew-session"
            disabled={sessionBusy.renewing || sessionBusy.exporting || anyRunning() || sessionCount() === 0}
            onSelect={() => void renewConversation()}
          >
            <Icon name="refresh" size="small" />
            <span class="min-w-0 flex-1 truncate">{language.t("common.renewSession")}</span>
          </Menu.Item>
          <Menu.Item
            data-action="group-export-session"
            disabled={sessionBusy.exporting || !conversation()}
            onSelect={() => void exportConversation()}
          >
            <Icon name="download" size="small" />
            <span class="min-w-0 flex-1 truncate">{language.t("common.export")}…</span>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )

  return (
    <Show
      when={group()}
      fallback={
        <div class="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
          <span class="flex size-12 items-center justify-center rounded-[16px] border border-v2-border-border-muted bg-v2-background-bg-layer-03 text-v2-text-text-muted">
            <Icon name="speech-bubble" size="large" />
          </span>
          <h2 class="text-[14px] font-semibold leading-5 text-v2-text-text-base">
            {language.t("groups.chat.notFound.title")}
          </h2>
          <p class="max-w-[360px] text-[12px] leading-4 text-v2-text-text-faint">
            {language.t("groups.chat.notFound.description")}
          </p>
          <Button variant="contrast" onClick={() => navigate("/groups")}>
            {language.t("groups.chat.back")}
          </Button>
        </div>
      }
    >
      {(current) => (
        <div class="relative flex size-full flex-col px-[var(--shell-inline-inset,8px)] pb-[var(--shell-bottom-inset,8px)] pt-[var(--shell-top-inset,8px)]">
          <div
            class="relative flex min-h-0 flex-1 flex-col"
            data-slot="session-chat-panel"
            data-group-chat={current().id}
            data-chat-glass={startScreen() && glass() ? "" : undefined}
          >
            <SessionPanelFrame raised>
              <Show
                when={startScreen()}
                fallback={
                  <>
              <header class="groups-chat-header">
                <div class="groups-chat-heading">
                  <h1 id="group-chat-title" dir="auto">
                    {conversationTitle() || current().name}
                  </h1>
                  <p class="groups-chat-subtitle" dir="auto">
                    <span>{current().name}</span>
                    <Show when={current().description}>
                      <span class="groups-chat-subtitle-sep">·</span>
                      <span class="groups-chat-subtitle-text">{current().description}</span>
                    </Show>
                  </p>
                </div>
                <div class="groups-chat-members" aria-label={language.t("groups.card.members")}>
                  <For each={roster()}>
                    {(member) => {
                      const sessionID = () => conversation()?.sessions[member.ref.botId]
                      const running = () => groups.isRunning(current().id, member.ref.botId, conversation()?.id)
                      const label = () =>
                        sessionID() ? language.t("groups.session.view", { bot: member.name }) : member.name
                      return (
                        <Show
                          when={sessionID()}
                          fallback={
                            <span class="groups-header-member" data-running={running()} title={member.name}>
                              <BotLogo logo={member.bot?.logo} size="small" />
                            </span>
                          }
                        >
                          <Tooltip
                            appearance="compact"
                            value={label()}
                            placement="top"
                            gutter={4}
                            class="groups-header-member-trigger"
                          >
                            <button
                              type="button"
                              class="groups-header-member groups-header-member-button"
                              data-action="group-open-bot-session"
                              data-bot-id={member.ref.botId}
                              data-running={running()}
                              aria-label={label()}
                              onClick={() => openBotSession(current().serverKey, member.ref.botId)}
                            >
                              <BotLogo logo={member.bot?.logo} size="small" />
                            </button>
                          </Tooltip>
                        </Show>
                      )
                    }}
                  </For>
                </div>
                <div class="groups-chat-actions">
                  <IconButton
                    type="button"
                    variant="ghost-muted"
                    size="small"
                    data-action="group-new-conversation"
                    icon={<Icon name="plus" size="small" />}
                    aria-label={language.t("groups.conversation.create")}
                    title={language.t("groups.conversation.create")}
                    onClick={openNewConversation}
                  />
                  <IconButton
                    type="button"
                    variant="ghost-muted"
                    size="small"
                    data-action="group-edit"
                    icon={<Icon name="edit" size="small" />}
                    aria-label={language.t("groups.card.edit", { name: current().name })}
                    title={language.t("groups.card.edit", { name: current().name })}
                    onClick={openEdit}
                  />
                  <IconButton
                    type="button"
                    variant="ghost-muted"
                    size="small"
                    data-action="group-delete"
                    icon={<Icon name="trash" size="small" />}
                    aria-label={language.t("groups.card.delete", { name: current().name })}
                    title={language.t("groups.card.delete", { name: current().name })}
                    onClick={openDelete}
                  />
                  {sessionMenu()}
                </div>
              </header>

              <Show
                when={conversation()}
                fallback={
                  <div class="groups-chat-empty">
                    <span class="groups-chat-empty-icon">
                      <Icon name="speech-bubble" size="large" />
                    </span>
                    <h2>{language.t("groups.conversation.none.title")}</h2>
                    <p>{language.t("groups.conversation.none.description")}</p>
                    <Button icon="plus" variant="contrast" onClick={openNewConversation}>
                      {language.t("groups.conversation.create")}
                    </Button>
                  </div>
                }
              >
                <div class="groups-transcript-wrap">
                  <ScrollView
                    class="groups-transcript"
                    viewportRef={(element) => (transcript = element)}
                    onScroll={handleTranscriptScroll}
                  >
                    <div class="groups-transcript-inner">
                      <Show
                        when={messages().length > 0 || running().length > 0}
                        fallback={
                          <div class="groups-chat-empty">
                            <span class="groups-chat-empty-icon">
                              <Icon name="speech-bubble" size="large" />
                            </span>
                            <h2>{language.t("groups.chat.empty.title")}</h2>
                            <p>{language.t("groups.chat.empty.description")}</p>
                          </div>
                        }
                      >
                        <For each={messages()}>
                          {(message) => (
                            <MessageRow
                              message={message}
                              serverKey={current().serverKey}
                              sessionID={message.botId ? conversation()?.sessions[message.botId] : undefined}
                              onOpenSession={
                                message.botId
                                  ? () => openBotSession(current().serverKey, message.botId!)
                                  : undefined
                              }
                              onRevert={() => {
                                const id = conversation()?.id
                                if (id) return groups.revertToMessage(current().id, id, message.id)
                              }}
                              onDelete={() => {
                                const id = conversation()?.id
                                if (id) return groups.removeMessage(current().id, id, message.id)
                              }}
                            />
                          )}
                        </For>
                      </Show>

                      <For each={running()}>
                        {(botId) => {
                          const bot = () => botById(current().serverKey, botId)
                          const sessionID = () => conversation()?.sessions[botId]
                          const label = () =>
                            language.t("groups.session.view", { bot: groups.botName(current().serverKey, botId) })

                          return (
                            <div class="groups-typing" role="status">
                              <BotLogo logo={bot()?.logo} size="small" animated />
                              <span class="groups-typing-name" dir="auto">
                                {groups.botName(current().serverKey, botId)}
                              </span>
                              <span class="groups-typing-label">
                                <TextShimmer text={language.t("groups.chat.running")} active />
                              </span>
                              <Show when={sessionID()}>
                                <Tooltip
                                  appearance="compact"
                                  value={label()}
                                  placement="top"
                                  gutter={4}
                                  class="groups-typing-session-trigger"
                                >
                                  <IconButton
                                    type="button"
                                    variant="ghost-muted"
                                    size="small"
                                    data-action="group-view-bot-session"
                                    data-bot-id={botId}
                                    icon={<Icon name="outline-eye" size="small" />}
                                    aria-label={label()}
                                    onClick={() => openBotSession(current().serverKey, botId)}
                                  />
                                </Tooltip>
                              </Show>
                            </div>
                          )
                        }}
                      </For>
                    </div>
                  </ScrollView>
                  <div class="groups-jump-latest" data-visible={state.jump}>
                    <button
                      type="button"
                      class="groups-jump-latest-button"
                      aria-label={language.t("groups.chat.jumpToLatest")}
                      title={language.t("groups.chat.jumpToLatest")}
                      aria-hidden={!state.jump}
                      tabIndex={state.jump ? 0 : -1}
                      onClick={jumpToLatest}
                    >
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M12.3333 8.66665L8 13L3.66667 8.66665M8 12.6667V2.83332"
                          stroke="currentColor"
                          stroke-linecap="square"
                        />
                      </svg>
                    </button>
                  </div>
                </div>

                <div
                  data-component="session-composer-dock"
                  class="groups-composer-dock w-full shrink-0 flex flex-col justify-center items-center pb-3 pointer-events-none bg-v2-background-bg-base"
                >
                  <div class="w-full px-3 pointer-events-auto md:max-w-session md:mx-auto">
                    <div class="relative z-[70]">
                      <ComposerEditor
                        controller={editor}
                        modelControlsVisible={false}
                        suggestionBoundary={() => transcript}
                      />
                    </div>
                  </div>
                </div>
              </Show>
                  </>
                }
              >
                <div
                  ref={(element) => (startScene = element)}
                  data-component="group-start"
                  data-new-session-theme={theme()}
                  class="relative flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <Show when={backdrop()}>
                    {/* Same night-lake scene as the regular new-session start screen. */}
                    <div
                      aria-hidden="true"
                      data-slot="new-session-backdrop"
                      data-theme={theme()}
                      class="pointer-events-none absolute inset-0"
                    >
                      <div data-slot="new-session-backdrop-image" />
                      <div data-slot="new-session-backdrop-dim" />
                      <div data-slot="new-session-backdrop-beam" />
                      <div data-slot="new-session-backdrop-cool" />
                      <div data-slot="new-session-backdrop-warm" />
                      <div data-slot="new-session-backdrop-motes" />
                    </div>
                  </Show>
                  <Show when={snow()}>
                    <NewSessionSnow />
                  </Show>
                  {/* Top bar of the start scene: the active conversation's own title sits centered with
                      the group mark, while group actions stay pinned to the inline end. */}
                  <div class="groups-start-top" data-slot="groups-start-top">
                    <div class="groups-start-title" data-slot="groups-start-title">
                      <span class="groups-start-title-logo" aria-hidden="true">
                        <Icon name="speech-bubble" size="small" />
                      </span>
                      <h1
                        class="groups-start-title-text"
                        dir="auto"
                        title={conversationTitle() || current().name}
                      >
                        {conversationTitle() || current().name}
                      </h1>
                    </div>
                    <div class="groups-start-actions" data-slot="groups-start-actions">
                      <IconButton
                        type="button"
                        variant="ghost-muted"
                        size="small"
                        data-action="group-new-conversation"
                        icon={<Icon name="plus" size="small" />}
                        aria-label={language.t("groups.conversation.create")}
                        title={language.t("groups.conversation.create")}
                        onClick={openNewConversation}
                      />
                      <IconButton
                        type="button"
                        variant="ghost-muted"
                        size="small"
                        data-action="group-edit"
                        icon={<Icon name="edit" size="small" />}
                        aria-label={language.t("groups.card.edit", { name: current().name })}
                        title={language.t("groups.card.edit", { name: current().name })}
                        onClick={openEdit}
                      />
                      <IconButton
                        type="button"
                        variant="ghost-muted"
                        size="small"
                        data-action="group-delete"
                        icon={<Icon name="trash" size="small" />}
                        aria-label={language.t("groups.card.delete", { name: current().name })}
                        title={language.t("groups.card.delete", { name: current().name })}
                        onClick={openDelete}
                      />
                      {sessionMenu()}
                    </div>
                  </div>
                  {/* Own compositing layer above snow, matching NewSessionView. */}
                  <div
                    data-slot="new-session-content"
                    class="absolute inset-0 z-[1] flex flex-col items-center justify-center overflow-y-auto px-6 pb-8 pt-14"
                    style={{ transform: "translateZ(0)", isolation: "isolate" }}
                  >
                    <div class={`${NEW_SESSION_CONTENT_WIDTH} relative my-auto`} dir={language.direction()}>
                      <div
                        aria-hidden="true"
                        data-slot="new-session-ambient"
                        class="pointer-events-none absolute left-1/2 top-[-150px] h-[380px] w-[640px] max-w-[110vw] -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(99,118,255,0.17),rgba(99,118,255,0.05)_48%,transparent_78%)]"
                      />
                      <div class="relative">
                        {/* Same centered HadryCode wordmark as the regular new-session start screen. */}
                        <NewSessionWordmark />
                        <div class="mt-5 flex flex-col gap-3">
                          {/* Bot roster under the wordmark, keeping the regular start-screen rhythm. */}
                          <Show when={roster().length > 0}>
                            <div
                              class="groups-start-bots"
                              data-slot="groups-start-bots"
                              aria-label={language.t("groups.card.members")}
                            >
                              <For each={roster()}>
                                {(member) => (
                                  <span class="groups-start-bot" title={member.name}>
                                    <BotLogo logo={member.bot?.logo} size="small" />
                                    <span class="groups-start-bot-name" dir="auto">
                                      {member.name}
                                    </span>
                                  </span>
                                )}
                              </For>
                            </div>
                          </Show>
                          <div class="relative">
                            <ComposerEditor
                              controller={editor}
                              modelControlsVisible={false}
                              suggestionBoundary={() => (startScreen() ? startScene : transcript)}
                            />
                            <Show when={snow()}>
                              <ComposerSnow />
                            </Show>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </Show>
            </SessionPanelFrame>
          </div>
        </div>
      )}
    </Show>
  )
}

async function writeClipboardText(text: string): Promise<boolean> {
  const body = typeof document === "undefined" ? undefined : document.body

  if (body) {
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    textarea.style.pointerEvents = "none"
    body.appendChild(textarea)
    textarea.select()
    let copied = false
    try {
      copied = document.execCommand("copy")
    } catch {
      copied = false
    }
    body.removeChild(textarea)
    if (copied) return true
  }

  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  return clipboard.writeText(text).then(
    () => true,
    () => false,
  )
}

function MessageActionButton(props: {
  icon: "check" | "outline-copy" | "reset" | "outline-trash"
  label: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip appearance="compact" value={props.label} placement="top" gutter={4}>
      <IconButton
        type="button"
        icon={<Icon name={props.icon} size="small" />}
        size="normal"
        variant="ghost-muted"
        disabled={props.disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation()
          props.onClick()
        }}
        aria-label={props.label}
      />
    </Tooltip>
  )
}

function MessageRow(props: {
  message: GroupMessage
  serverKey: string
  sessionID?: string
  onOpenSession?: () => void
  onRevert: () => Promise<void> | void
  onDelete: () => Promise<void> | void
}) {
  const language = useLanguage()
  const [state, setState] = createStore<{
    copied: boolean
    confirm: "revert" | "delete" | undefined
    busy: boolean
  }>({ copied: false, confirm: undefined, busy: false })
  let copiedTimer: number | undefined
  let confirmTimer: number | undefined

  onCleanup(() => {
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    if (confirmTimer !== undefined) window.clearTimeout(confirmTimer)
  })

  const message = () => props.message
  const bot = () => (message().botId ? botById(props.serverKey, message().botId!) : undefined)
  const author = () => bot()?.name || message().botId || ""
  const parentName = () => {
    const parent = message().parent
    if (!parent) return ""
    return botById(props.serverKey, parent)?.name || parent
  }

  const copyLabel = () => (state.copied ? language.t("ui.message.copied") : language.t("ui.message.copyMessage"))
  const revertLabel = () =>
    state.confirm === "revert" ? language.t("groups.message.revertConfirm") : language.t("ui.message.revertMessage")
  const deleteLabel = () =>
    state.confirm === "delete" ? language.t("ui.message.deleteMessageConfirm") : language.t("ui.message.deleteMessage")

  const copy = async () => {
    if (!(await writeClipboardText(message().text))) return
    setState("copied", true)
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => {
      copiedTimer = undefined
      setState("copied", false)
    }, 1500)
  }

  const run = async (kind: "revert" | "delete") => {
    if (state.busy) return
    if (state.confirm !== kind) {
      setState("confirm", kind)
      if (confirmTimer !== undefined) window.clearTimeout(confirmTimer)
      confirmTimer = window.setTimeout(() => {
        confirmTimer = undefined
        setState("confirm", undefined)
      }, 4000)
      return
    }
    if (confirmTimer !== undefined) {
      window.clearTimeout(confirmTimer)
      confirmTimer = undefined
    }
    setState({ confirm: undefined, busy: true })
    try {
      if (kind === "revert") await props.onRevert()
      else await props.onDelete()
    } finally {
      setState("busy", false)
    }
  }

  const actions = () => (
    <>
      <MessageActionButton
        icon={state.confirm === "revert" ? "check" : "reset"}
        label={revertLabel()}
        disabled={state.busy}
        onClick={() => void run("revert")}
      />
      <MessageActionButton
        icon={state.confirm === "delete" ? "check" : "outline-trash"}
        label={deleteLabel()}
        disabled={state.busy}
        onClick={() => void run("delete")}
      />
      <Show when={message().text}>
        <MessageActionButton
          icon={state.copied ? "check" : "outline-copy"}
          label={copyLabel()}
          onClick={() => void copy()}
        />
      </Show>
    </>
  )

  return (
    <Switch>
      <Match when={message().kind === "system"}>
        <div class="groups-system" dir="auto">
          {message().text}
        </div>
      </Match>
      <Match when={message().kind === "user"}>
        <div data-component="user-message" class="groups-user-message" data-confirming={state.confirm}>
          <div data-slot="user-message-body">
            <div data-slot="user-message-text" dir="auto">
              <span data-slot="user-message-text-content">{message().text}</span>
            </div>
          </div>
          <div data-slot="user-message-copy-wrapper" data-busy={state.busy}>
            {actions()}
          </div>
        </div>
      </Match>
      <Match when={message().kind === "bot" || message().kind === "task"}>
        <div class="groups-message groups-message-bot" data-task={message().kind === "task"}>
          <BotLogo logo={bot()?.logo} size="small" animated />
          <div class="groups-message-body">
            <div class="groups-message-head">
              <span class="groups-message-author" dir="auto">
                {author()}
              </span>
              <Show when={props.sessionID}>
                <Tooltip
                  appearance="compact"
                  value={language.t("groups.session.view", { bot: author() })}
                  placement="top"
                  gutter={4}
                  class="groups-message-session-trigger"
                >
                  <IconButton
                    type="button"
                    variant="ghost-muted"
                    size="small"
                    data-action="group-message-view-bot-session"
                    data-bot-id={message().botId}
                    icon={<Icon name="outline-eye" size="small" />}
                    aria-label={language.t("groups.session.view", { bot: author() })}
                    onClick={() => props.onOpenSession?.()}
                  />
                </Tooltip>
              </Show>
              <Show when={message().kind === "task" && message().parent}>
                <span class="groups-message-task" dir="auto">
                  {language.t("groups.chat.taskFrom", { bot: parentName() })}
                </span>
              </Show>
            </div>
            <Show when={message().text}>
              <div class="groups-message-content">
                <Markdown text={message().text} cacheKey={message().id} />
              </div>
            </Show>
            <Show when={message().error}>
              {(error) => (
                <div class="groups-message-error" role="alert">
                  {language.t("groups.chat.failed", { error: error() })}
                </div>
              )}
            </Show>
            <div class="groups-message-actions" data-confirming={state.confirm}>
              {actions()}
            </div>
          </div>
        </div>
      </Match>
    </Switch>
  )
}
