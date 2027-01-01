import { Popover } from "@kobalte/core/popover"
import type { ProviderUsageInfo } from "@hadrycode/client/promise"
import { Component, ComponentProps, createEffect, createMemo, For, JSX, onMount, Show, Suspense, lazy, on } from "solid-js"
import { createStore } from "solid-js/store"
import { createMediaQuery } from "@solid-primitives/media"
import { useLocal, type ModelSelection } from "@/providers/models/selection"
import { isFreeModel } from "@/providers/models/models"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { providerGroupOrder } from "@/providers/catalog/order"
import { Button } from "@hadrycode/ui/button"
import { Badge } from "@hadrycode/ui/badge"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@hadrycode/ui/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { TextInput } from "@hadrycode/ui/text-input"
import { ModelTooltip } from "./tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import { providerDisplayName } from "./provider-name"
import { ExternalLink } from "@/runtime/platform/external-link"
import { useData, useServer } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"
import { decode64 } from "@/runtime/persistence/base64"
import { matchesModelSearch } from "./search"
import { SettingsList } from "@/settings/list"
import { permissionModeLabelKeys, permissionModes, type PermissionMode } from "@/settings/model"
import { botList } from "@/bots/store"
import { BotLogo, BotSidebarLogo } from "@/bots/logo"
import type { BotMeta } from "@/bots/model"
import {
  CONSOLE_GROUP_KEY,
  consoleModelGroup,
  ProviderModelIcon,
  ProviderModelSections,
} from "@/providers/models/provider-group"
import { consoleProviderName } from "@/providers/catalog/console"
import { ModelSelectorPopoverView } from "./popover-view"
import type { ComposerAppearance } from "@/composer/appearance"
import "@/settings/settings.css"
import "./select-dialog.css"

const MobilePanelDrawer = lazy(async () => {
  const { MobilePanelDrawer } = await import("@/shell/mobile-panel-drawer")

  return { default: MobilePanelDrawer }
})

type ModelState = ModelSelection

export type ModelItem = ReturnType<ModelState["list"]>[number]

export const modelKey = (model: ModelItem) => `${model.provider.id}:${model.id}`

export const botKey = (bot: { id: string }) => `bot:${bot.id}`

const sortModelGroups = (a: { category: string; items: ModelItem[] }, b: { category: string; items: ModelItem[] }) => {
  const aRank = providerGroupOrder(a.category)
  const bRank = providerGroupOrder(b.category)

  if (aRank !== undefined && bRank !== undefined) return aRank - bRank

  if (aRank !== undefined) return -1

  if (bRank !== undefined) return 1

  return a.items[0].provider.name.localeCompare(b.items[0].provider.name)
}

const ModelList: Component<{
  mobile?: boolean
  open?: boolean
  provider?: string
  quota?: (providerID: string) => ProviderUsageInfo | undefined
  onSelect: () => void
  model?: ModelState
}> = (props) => {
  const language = useLanguage()

  const controller = createModelSelectorController({
    model: props.model,
    provider: () => props.provider,
    onSelect: props.onSelect,
  })

  const initialActive = () => {
    const bot = controller.activeBot()

    return bot ? botKey(bot) : (controller.current() ?? "")
  }

  const [store, setStore] = createStore<{ search: string; active: string; collapsed: Record<string, boolean> }>({
    search: "",
    active: props.mobile ? initialActive() : "",
    collapsed: {},
  })

  createEffect(
    on(
      () => props.open,
      (open) => {
        if (!props.mobile || !open) return
        setStore({ search: "", active: initialActive() })
      },
    ),
  )
  const models = createMemo(() => controller.models(store.search))
  const bots = createMemo(() => controller.bots(store.search))
  const modelGroups = createMemo(() => controller.groups(models()))
  const managed = createMemo(() => consoleModelGroup(controller.all()))
  const expanded = (provider: string) => store.search.length > 0 || !store.collapsed[provider]
  const managedIDs = createMemo(() => new Set(managed()?.providers.map((provider) => provider.id) ?? []))

  const visibleModels = () =>
    models().filter(
      (item) => expanded(item.provider.id) && (!managedIDs().has(item.provider.id) || expanded(CONSOLE_GROUP_KEY)),
    )

  let scrollRef: HTMLDivElement | undefined

  const setSearch = (value: string) => {
    const bot = controller.bots(value)[0]
    const first = controller
      .models(value)
      .find((item) => value.length > 0 || !store.collapsed[item.provider.id])

    setStore({ search: value, active: bot ? botKey(bot) : first ? modelKey(first) : "" })
  }

  const moveActive = (delta: number) => {
    const keys = [...bots().map(botKey), ...visibleModels().map(modelKey)]

    if (keys.length === 0) return
    const index = keys.indexOf(store.active)
    const start = index === -1 ? (delta > 0 ? -1 : 0) : index
    setStore("active", keys[(start + delta + keys.length) % keys.length])
    queueMicrotask(() => {
      scrollRef
        ?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(store.active)}"]`)
        ?.scrollIntoView({ block: "nearest" })
    })
  }

  const selectActive = () => {
    const bot = bots().find((item) => botKey(item) === store.active)

    if (bot) {
      controller.selectBot(bot)

      return
    }

    const item = visibleModels().find((item) => modelKey(item) === store.active)

    if (item) controller.select(item)
  }

  function BotRows(props: { items: BotMeta[] }) {
    return (
      <SettingsList variant="catalog">
        <For each={props.items}>
          {(bot) => (
            <button
              type="button"
              data-component="settings-row"
              data-option-key={botKey(bot)}
              data-bot-id={bot.id}
              aria-pressed={controller.activeBot()?.id === bot.id}
              class="-mx-4 w-[calc(100%+32px)] px-4 text-start first:rounded-t-lg last:rounded-b-lg hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
              classList={{
                "bg-v2-overlay-simple-overlay-hover": store.active === botKey(bot),
              }}
              onMouseEnter={() => setStore("active", botKey(bot))}
              onMouseLeave={() => setStore("active", "")}
              onClick={() => controller.selectBot(bot)}
            >
              <div data-slot="settings-row-copy">
                <div data-slot="settings-row-title" class="flex min-w-0 items-center gap-2">
                  <BotLogo logo={bot.logo} size="tiny" />
                  <span class="min-w-0 truncate">{bot.name}</span>
                </div>
              </div>
              <div data-slot="settings-row-control" class="size-4">
                <Show when={controller.activeBot()?.id === bot.id}>
                  <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                </Show>
              </div>
            </button>
          )}
        </For>
      </SettingsList>
    )
  }

  function ModelRows(props: { items: ModelItem[]; mobile?: boolean }) {
    return (
      <SettingsList variant="catalog">
        <For each={props.items}>
          {(item) => (
              <button
                type="button"
                data-component="settings-row"
                data-option-key={modelKey(item)}
                aria-pressed={controller.current() === modelKey(item)}
                class="-mx-4 w-[calc(100%+32px)] px-4 text-start first:rounded-t-lg last:rounded-b-lg hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
                classList={{
                  "bg-v2-overlay-simple-overlay-hover": store.active === modelKey(item),
                }}
                onMouseEnter={() => setStore("active", modelKey(item))}
                onMouseLeave={() => setStore("active", "")}
                onClick={() => controller.select(item)}
              >
                <div data-slot="settings-row-copy">
                  <div data-slot="settings-row-title" class="flex items-center gap-2">
                    <Tooltip
                      inactive={props.mobile}
                      placement="left-start"
                      gutter={12}
                      openDelay={0}
                      value={<ModelTooltip model={item} latest={item.latest} free={isFreeModel(item)} v2 />}
                    >
                      <span class="min-w-0 truncate">{item.name}</span>
                    </Tooltip>
                    <Show when={isFreeModel(item)}>
                      <Badge class="shrink-0">{language.t("model.tag.free")}</Badge>
                    </Show>
                    <Show when={item.latest}>
                      <Badge class="shrink-0">{language.t("model.tag.latest")}</Badge>
                    </Show>
                  </div>
                </div>
                <div data-slot="settings-row-control" class="size-4">
                  <Show when={controller.current() === modelKey(item)}>
                    <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                  </Show>
                </div>
              </button>
          )}
        </For>
      </SettingsList>
    )
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div data-slot="model-selector-search" class="shrink-0 pt-px pb-3" classList={{ "px-4": !props.mobile }}>
        <TextInput
          type="search"
          appearance="base"
          class="!w-full self-stretch"
          placeholder={language.t("dialog.model.search.placeholder")}
          value={store.search}
          autofocus={!props.mobile}
          spellcheck={false}
          autocorrect="off"
          autocomplete="off"
          autocapitalize="off"
          onInput={(event) => setSearch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey) return

            if (event.key === "ArrowDown") {
              event.preventDefault()
              moveActive(1)

              return
            }

            if (event.key === "ArrowUp") {
              event.preventDefault()
              moveActive(-1)

              return
            }

            if (event.key === "Enter" && !event.isComposing) {
              event.preventDefault()
              selectActive()
            }
          }}
          aria-label={language.t("dialog.model.search.placeholder")}
          showClearButton={!!store.search}
          clearIcon="circle-xmark"
          clearLabel={language.t("common.clear")}
          onClearClick={() => setSearch("")}
        />
      </div>
      <div class="relative min-h-0" classList={{ "flex-1": !props.mobile }}>
        <div
          ref={(element) => (scrollRef = element)}
          class="settings-panel settings-models pt-1 pb-4"
          classList={{ "h-full px-4": !props.mobile, "max-h-[min(360px,40dvh)]": props.mobile }}
        >
          <Show
            when={models().length > 0 || bots().length > 0}
            fallback={<div class="settings-models-status">{language.t("dialog.model.empty")}</div>}
          >
            <Show when={bots().length > 0}>
              <section class="settings-section" data-component="settings-models-bots">
                <h3 class="settings-models-group-header">
                  <span class="settings-models-group-trigger">
                    <span class="settings-models-group-label">
                      <BotSidebarLogo />
                      <bdi class="settings-models-group-title">{language.t("model.group.bots")}</bdi>
                    </span>
                  </span>
                </h3>
                <BotRows items={bots()} />
              </section>
            </Show>
            <ProviderModelSections
              groups={modelGroups()}
              managed={managed()}
              expanded={expanded}
              disabled={store.search.length > 0}
              quota={props.quota}
              onExpandedChange={(key, value) => setStore("collapsed", key, !value)}
              rows={(items) => <ModelRows items={items} mobile={props.mobile} />}
            />
          </Show>
        </div>
      </div>
    </div>
  )
}

type ModelSelectorTriggerProps = Omit<ComponentProps<typeof Popover.Trigger>, "as" | "ref">

type ModelSelectorTrigger = (props: ModelSelectorTriggerProps) => JSX.Element

export function ModelSelectorPopover(props: {
  provider?: string
  model?: ModelState
  unpaid?: boolean
  trigger: ModelSelectorTrigger
  onClose?: () => void
  appearance?: ComposerAppearance
  permissionMode?: PermissionMode
  onPermissionMode?: (mode: PermissionMode) => void
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const mobile = createMediaQuery("(max-width: 767px)")
  const data = useData()
  const location = useWorkspaceLocation()

  const controller = createModelSelectorController({
    model: props.model,
    provider: () => props.provider,
    onSelect: () => props.onClose?.(),
  })

  const [refreshState, setRefreshState] = createStore<{ refreshing: boolean }>({ refreshing: false })

  const refreshCatalog = async () => {
    if (refreshState.refreshing) return
    setRefreshState("refreshing", true)

    try {
      const refreshed = await controller.refreshCatalog()

      if (!refreshed) showToast({ title: language.t("dialog.model.manage.refreshFailed"), variant: "error" })
    } catch {
      showToast({ title: language.t("dialog.model.manage.refreshFailed"), variant: "error" })
    } finally {
      setRefreshState("refreshing", false)
    }
  }

  const chatgptPlan = () => {
    if (!controller.current()?.startsWith("openai:")) return false

    const connection = data.location.integration
      .list(location().ref)
      ?.find((integration) => integration.id === "openai")?.connections[0]

    return connection?.type === "credential" && connection.method === "oauth"
  }

  const managed = createMemo(() => consoleModelGroup(controller.all()))
  const managedIDs = createMemo(() => new Set(managed()?.providers.map((provider) => provider.id) ?? []))

  const providerUsage = (providerID: string) =>
    data.location.usage.providers(location().ref)?.find((entry) => entry.providerID === providerID)

  const manage = async () => {
    const { DialogManageModels } = await import("./manage")
    void dialog.show(() => <DialogManageModels />)
  }

  const connect = async () => {
    const { DialogConnectProvider } = await import("@/providers/connect/dialog")
    void dialog.show(() => <DialogConnectProvider directory={location().directory} />)
  }

  // Free providers can add models without an app update, so every open reads the server's current catalog and quotas.
  const refreshModels = () => {
    data.location.model.invalidate(location().ref)
    void data.location.model.sync(location().ref)
    void data.location.usage.refreshProviders(location().ref).catch(() => undefined)
  }

  return (
    <Show
      when={mobile()}
      fallback={
        <ModelSelectorPopoverView
          trigger={props.trigger}
          appearance={props.appearance}
          all={controller.all}
          models={controller.models}
          groups={controller.groups}
          bots={controller.bots}
          activeBot={controller.activeBot()}
          selectBot={controller.selectBot}
          current={controller.current()}
          auto={props.model?.auto?.current()}
          onAuto={(value) => props.model?.auto?.set(value)}
          permissionMode={props.permissionMode}
          onPermissionMode={props.onPermissionMode}
          chatgptPlan={chatgptPlan()}
          select={controller.select}
          onManage={manage}
          onClose={() => props.onClose?.()}
          onOpen={refreshModels}
          onRefresh={refreshCatalog}
          refreshing={refreshState.refreshing}
          variant={() => props.model?.variant.current()}
          variants={() => props.model?.variant.list() ?? []}
          onVariant={(value) => props.model?.variant.set(value)}
          refresh={() => props.model?.variant.refresh()}
          optionTooltip={(item) => <ModelTooltip model={item} latest={item.latest} free={isFreeModel(item)} v2 />}
          providerIcon={(group) => <ProviderModelIcon provider={group.items[0].provider} class="shrink-0" />}
          providerLabel={(group) => {
            const workspace = managedIDs().has(group.category) ? managed() : undefined

            if (!workspace) return providerDisplayName(group.items[0].provider, language)

            return consoleProviderName(workspace, providerDisplayName(group.items[0].provider, language))
          }}
          quota={providerUsage}
        />
      }
    >
      <ModelSelectorDrawer
        trigger={props.trigger}
        model={props.model}
        provider={props.provider}
        onConnect={props.unpaid ? connect : undefined}
        permissionMode={props.permissionMode}
        onPermissionMode={props.onPermissionMode}
        chatgptPlan={chatgptPlan()}
        onClose={() => props.onClose?.()}
        onOpen={refreshModels}
        onManage={manage}
        onRefresh={refreshCatalog}
        refreshing={refreshState.refreshing}
        quota={providerUsage}
      />{" "}
    </Show>
  )
}

function ModelSelectorDrawer(props: {
  trigger: ModelSelectorTrigger
  model?: ModelState
  provider?: string
  chatgptPlan?: boolean
  quota?: (providerID: string) => ProviderUsageInfo | undefined
  permissionMode?: PermissionMode
  onPermissionMode?: (mode: PermissionMode) => void
  onClose: () => void
  onOpen?: () => void
  onManage: () => void
  onRefresh?: () => void | Promise<void>
  refreshing?: boolean
  onConnect?: () => void
}) {
  const language = useLanguage()
  const activeBot = () => useLocal().agent.bot()

  const [store, setStore] = createStore<{
    open: boolean
    loaded: boolean
    restoreTrigger: boolean
    action?: "select" | "manage" | "connect"
  }>({
    open: false,
    loaded: false,
    restoreTrigger: true,
  })

  let trigger: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined

  return (
    <>
      <div ref={trigger} class="min-w-0">
        {props.trigger({
          "aria-haspopup": "dialog",
          get "aria-expanded"() {
            return store.open
          },
          onClick: () => {
            props.onOpen?.()
            setStore({ open: true, loaded: true, restoreTrigger: true })
          },
        })}
      </div>
      <Show when={store.loaded}>
        <Suspense>
          <MobilePanelDrawer
            hideHeader
            title={language.t("dialog.model.select.title")}
            open={store.open}
            onOpenChange={(open) => setStore("open", open)}
            initialFocus={() => content}
            returnFocus={() => trigger?.querySelector("button") ?? undefined}
            onFinalFocus={(event) => {
              if (!store.restoreTrigger) event.preventDefault()
            }}
            onContentPresentChange={(present) => {
              if (present) return
              const action = store.action
              setStore("action", undefined)

              if (action === "manage") {
                props.onManage()

                return
              }

              if (action === "connect") {
                props.onConnect?.()

                return
              }

              if (action === "select") queueMicrotask(props.onClose)
            }}
          >
            <div
              ref={content}
              tabIndex={-1}
              data-slot="model-selector-drawer"
              class="flex min-h-0 flex-col gap-2 outline-none"
            >
              <div class="flex min-h-0 flex-col">
                <ModelList
                  mobile
                  open={store.open}
                  model={props.model}
                  provider={props.provider}
                  quota={props.quota}
                  onSelect={() => setStore({ open: false, action: "select", restoreTrigger: false })}
                />
              </div>
              <div data-slot="model-selector-actions" class="flex flex-col gap-2">
                <Show
                  when={!activeBot()}
                  fallback={
                    <div
                      data-slot="model-selector-bot-locked"
                      class="flex min-h-10 items-center gap-2 rounded-lg border border-v2-border-border-muted px-3 py-2 text-[12px] leading-5 text-v2-text-text-muted"
                    >
                      <Icon name="lock" size="small" class="shrink-0" />
                      <span class="min-w-0 flex-1">{language.t("dialog.model.botLocked")}</span>
                    </div>
                  }
                >
                  <Show when={props.permissionMode && props.onPermissionMode}>
                    <div
                      data-slot="model-selector-permissions"
                      class="flex flex-col gap-1 rounded-lg border border-v2-border-border-muted p-1.5"
                    >
                      <span class="px-1.5 text-[11px] font-[530] leading-4 text-v2-text-text-faint">
                        {language.t("composer.model.permissions")}
                      </span>
                      <div class="grid grid-cols-3 gap-1">
                        <For each={permissionModes}>
                          {(mode) => (
                            <Button
                              variant={props.permissionMode === mode ? "neutral" : "ghost"}
                              size="normal"
                              class="w-full !h-8 !justify-center !px-2"
                              aria-pressed={props.permissionMode === mode}
                              onClick={() => props.onPermissionMode?.(mode)}
                            >
                              {language.t(permissionModeLabelKeys[mode])}
                            </Button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>
                  <Show when={props.model?.auto}>
                    {(auto) => (
                      <Button
                        variant="ghost"
                        class="w-full !h-10 !justify-start"
                        icon={auto().current() ? "check" : "outline-rotate-clockwise"}
                        onClick={() => auto().set(!auto().current())}
                      >
                        {language.t("dialog.model.auto")}
                      </Button>
                    )}
                  </Show>
                  <Button
                    variant="ghost"
                    class="w-full !h-10 !justify-start"
                    icon="refresh"
                    disabled={props.refreshing}
                    onClick={() => void props.onRefresh?.()}
                  >
                    {props.refreshing
                      ? language.t("dialog.model.manage.refreshing")
                      : language.t("dialog.model.refresh")}
                  </Button>
                  <Button
                    variant="ghost"
                    class="w-full !h-10 !justify-start"
                    icon="outline-sliders"
                    onClick={() => setStore({ open: false, action: "manage", restoreTrigger: false })}
                  >
                    {language.t("dialog.model.manage")}
                  </Button>
                  <Show when={props.onConnect}>
                    <Button
                      variant="ghost"
                      class="w-full !h-10 !justify-start"
                      icon="plus"
                      onClick={() => setStore({ open: false, action: "connect", restoreTrigger: false })}
                    >
                      {language.t("command.provider.connect")}
                    </Button>
                  </Show>
                  <Show when={props.chatgptPlan}>
                    <div class="flex min-h-10 items-center gap-2 border-t border-v2-border-border-muted px-3 py-2 text-[13px] leading-5 text-v2-text-text-base">
                      <ProviderModelIcon provider={{ id: "openai", name: "OpenAI" }} class="shrink-0" />
                      <span class="min-w-0 flex-1 truncate">{language.t("dialog.model.chatgptPlan")}</span>
                      <ExternalLink
                        href="https://chatgpt.com/settings/usage"
                        class="flex shrink-0 items-center gap-1 rounded-sm text-v2-text-text-muted no-underline hover:text-v2-text-text-base focus-visible:outline focus-visible:outline-2"
                      >
                        {language.t("dialog.model.chatgptManageUsage")}
                        <Icon name="arrow-up-right" size="small" />
                      </ExternalLink>
                    </div>
                  </Show>
                </Show>
              </div>
            </div>
          </MobilePanelDrawer>
        </Suspense>
      </Show>
    </>
  )
}

function createModelSelectorController(input: {
  provider: () => string | undefined
  model?: ModelState
  onSelect: () => void
}) {
  const local = useLocal()
  const server = useServer()
  const model = input.model ?? local.model

  const allModels = createMemo(() =>
    model
      .list()
      .filter((item) => model.visible({ modelID: item.id, providerID: item.provider.id }))
      .filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
  )
  const allBots = createMemo(() => botList(server.key).filter((bot) => !bot.hidden))

  return {
    all: () => model.list().filter((item) => (input.provider() ? item.provider.id === input.provider() : true)),
    models: (search: string) => {
      const query = search.trim()

      const filtered = query
        ? allModels().filter((item) => matchesModelSearch(query, [item.name, item.id, item.provider.name]))
        : allModels()

      return [...filtered].sort((a, b) => a.name.localeCompare(b.name))
    },
    groups: (models: ModelItem[]) => {
      const byProvider = new Map<string, ModelItem[]>()

      for (const item of models) {
        byProvider.set(item.provider.id, [...(byProvider.get(item.provider.id) ?? []), item])
      }

      return Array.from(byProvider, ([category, items]) => ({ category, items })).sort(sortModelGroups)
    },
    bots: (search: string) => {
      const query = search.trim()

      return query
        ? allBots().filter((bot) => matchesModelSearch(query, [bot.name, bot.id, bot.description]))
        : allBots()
    },
    activeBot: () => local.agent.bot(),
    current: () => {
      const value = model.current()

      return value ? modelKey(value) : undefined
    },
    refreshCatalog: () => model.refreshCatalog(),
    selectBot: (bot: BotMeta) => {
      // Drop any draft model pick so the bot's fixed model is the one that applies everywhere.
      model.set(undefined)
      local.agent.set(bot.id)
      input.onSelect()
    },
    select: (item: ModelItem) => {
      // A bot's model is fixed by its settings, so picking a normal model leaves the bot first.
      if (local.agent.bot()) local.agent.set(local.agent.defaultName())
      model.set({ modelID: item.id, providerID: item.provider.id }, { recent: true })
      input.onSelect()
    },
  }
}

export { ModelSelectorPopoverView }

export const DialogSelectModel: Component<{ provider?: string; model?: ModelState }> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const local = useLocal()
  const data = useData()
  const directory = () => decode64(local.slug())

  const ref = () => {
    const dir = directory()

    return dir ? { directory: dir } : undefined
  }

  const quota = (providerID: string) =>
    data.location.usage.providers(ref())?.find((entry) => entry.providerID === providerID)

  onMount(() => {
    const target = ref()

    if (target) void data.location.usage.refreshProviders(target).catch(() => undefined)
  })

  const provider = () => {
    void import("@/providers/connect/dialog").then((x) => {
      void dialog.show(() => <x.DialogConnectProvider directory={directory()} />)
    })
  }

  const manage = () => {
    void import("./manage").then((x) => {
      dialog.show(() => <x.DialogManageModels />)
    })
  }

  return (
    <Dialog size="large" variant="settings">
      <DialogHeader hideClose closeLabel={language.t("common.close")}>
        <DialogTitleGroup title={language.t("dialog.model.select.title")} />
        <Button icon="plus" onClick={provider}>
          {language.t("command.provider.connect")}
        </Button>
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col">
        <ModelList
          provider={props.provider}
          model={props.model}
          quota={quota}
          onSelect={() => dialog.close()}
        />
        <div class="shrink-0 border-t border-v2-border-border-muted px-4 py-3">
          <button
            type="button"
            class="flex h-9 w-full items-center gap-2 rounded-md px-3 text-left text-[13px] font-[530] leading-text-compact tracking-[-0.04px] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover focus-visible:outline-none"
            onClick={manage}
          >
            <Icon name="outline-sliders" size="small" />
            <span class="min-w-0 flex-1 truncate">{language.t("dialog.model.manage")}</span>
          </button>
        </div>
      </DialogBody>
    </Dialog>
  )
}
