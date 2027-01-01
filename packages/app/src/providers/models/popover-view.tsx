import type { ProviderUsageInfo } from "@hadrycode/client/promise"
import { Component, ComponentProps, createEffect, createMemo, For, JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Badge } from "@hadrycode/ui/badge"
import { Icon } from "@hadrycode/ui/icon"
import { Menu } from "@hadrycode/ui/menu"
import { Spinner } from "@hadrycode/ui/spinner"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import { providerDisplayName } from "./provider-name"
import { effortLabel } from "@/composer/effort"
import { appearanceAttrs, type ComposerAppearance } from "@/composer/appearance"
import { QuotaRing } from "./quota-ring"
import { ProviderModelIcon } from "./provider-group"
import { createMenuDismissController } from "@/shell/commands/menu-dismiss"
import { createEventListener } from "@solid-primitives/event-listener"
import { isFreeModel } from "./models"
import { BotLogo, BotSidebarLogo } from "@/bots/logo"
import type { BotMeta } from "@/bots/model"
import {
  permissionModeDescriptionKeys,
  permissionModeLabelKeys,
  permissionModes,
  type PermissionMode,
} from "@/settings/model"
import "./popover.css"
import type { ModelItem } from "./select-dialog"

type ModelSelectorTriggerProps = Omit<ComponentProps<typeof Menu.Trigger>, "as" | "ref">

export type ModelSelectorTrigger = (props: ModelSelectorTriggerProps) => JSX.Element

const manageKey = "action:manage"

const botOptionKey = (bot: { id: string }) => `bot:${bot.id}`

/** Effort colours climb from cool blue through cyan, green, amber and orange up to red. */
const effortSpectrum = [
  { at: 0, hue: 215, saturation: 78, lightness: 58 },
  { at: 0.2, hue: 188, saturation: 80, lightness: 52 },
  { at: 0.4, hue: 145, saturation: 68, lightness: 48 },
  { at: 0.6, hue: 44, saturation: 92, lightness: 52 },
  { at: 0.8, hue: 22, saturation: 92, lightness: 56 },
  { at: 1, hue: 0, saturation: 78, lightness: 58 },
] as const

function effortColor(index: number, count: number) {
  const ratio = count <= 1 ? 0 : Math.min(Math.max(index, 0), count - 1) / (count - 1)
  const upperIndex = effortSpectrum.findIndex((stop) => stop.at >= ratio)

  if (upperIndex <= 0) {
    const stop = effortSpectrum[Math.max(0, upperIndex)]!
    return `hsl(${stop.hue} ${stop.saturation}% ${stop.lightness}%)`
  }

  const lower = effortSpectrum[upperIndex - 1]!
  const upper = effortSpectrum[upperIndex]!
  const span = upper.at - lower.at
  const progress = span <= 0 ? 0 : (ratio - lower.at) / span
  const mix = (from: number, to: number) => Math.round(from + (to - from) * progress)

  return `hsl(${mix(lower.hue, upper.hue)} ${mix(lower.saturation, upper.saturation)}% ${mix(lower.lightness, upper.lightness)}%)`
}

const surface = "overflow-hidden rounded-[22px] border-0 p-0.5 focus:outline-none"

const rowBase =
  "flex h-8 w-full shrink-0 items-center gap-2 rounded-[10px] px-2 text-start text-[13px] font-[440] leading-compact tracking-[-0.04px] text-v2-text-text-base outline-none transition-colors"

const row = `${rowBase} hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover`

const menuRow =
  "flex h-8 w-full shrink-0 items-center gap-2 rounded-[10px] px-2.5 text-start text-[13px] font-[440] leading-compact tracking-[-0.04px] text-v2-text-text-base outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover"

type View = "root" | "model" | "effort" | "permissions"

export const ModelSelectorPopoverView: Component<{
  trigger: ModelSelectorTrigger
  appearance?: ComposerAppearance
  all: () => ModelItem[]
  models: (search: string) => ModelItem[]
  groups: (models: ModelItem[]) => { category: string; items: ModelItem[] }[]
  bots: (search: string) => BotMeta[]
  activeBot?: BotMeta
  selectBot: (bot: BotMeta) => void
  current: string | undefined
  auto?: boolean
  onAuto?: (value: boolean) => void
  permissionMode?: PermissionMode
  onPermissionMode?: (mode: PermissionMode) => void
  chatgptPlan?: boolean
  select: (item: ModelItem) => void
  onManage: () => void
  onClose: () => void
  onOpen?: () => void
  onRefresh?: () => void | Promise<void>
  refreshing?: boolean
  variant?: () => string | undefined
  variants?: () => string[]
  onVariant?: (value: string | undefined) => void
  refresh?: () => Promise<void> | void
  optionTooltip?: (item: ModelItem) => JSX.Element
  providerIcon?: (group: { category: string; items: ModelItem[] }) => JSX.Element
  providerLabel?: (group: { category: string; items: ModelItem[] }) => string
  quota?: (providerID: string) => ProviderUsageInfo | undefined
}> = (props) => {
  const language = useLanguage()

  const [store, setStore] = createStore<{ open: boolean; view: View; search: string; active: string; loading: boolean }>({
    open: false,
    view: "root",
    search: "",
    active: "",
    loading: false,
  })

  let searchRef: HTMLInputElement | undefined
  let contentRef: HTMLDivElement | undefined
  let effortTrackRef: HTMLDivElement | undefined
  let effortDragging = false
  const dismiss = createMenuDismissController(() => contentRef)

  const models = createMemo(() => props.models(store.search))
  const bots = createMemo(() => props.bots(store.search))
  const groups = createMemo(() => props.groups(models()))
  const selected = () => props.all().find((item) => `${item.provider.id}:${item.id}` === props.current)
  const activeBot = () => props.activeBot
  const label = (value: string | undefined) => effortLabel(language, value)
  const effort = () => props.variant?.()
  const effortOptions = () => ["default", ...(props.variants?.() ?? [])]
  const effortStops = createMemo(() =>
    effortOptions().map((item) => ({
      value: item === "default" ? undefined : item,
      label: item === "default" ? label(undefined) : label(item),
    })),
  )
  const effortIndex = createMemo(() => {
    const current = effort()?.toLowerCase()
    const index = effortStops().findIndex((stop) =>
      current === undefined
        ? stop.value === undefined
        : stop.value !== undefined && stop.value.toLowerCase() === current,
    )
    return index >= 0 ? index : 0
  })
  const keys = () => [
    ...bots().map(botOptionKey),
    ...models().map(modelKey),
    ...(activeBot() ? [] : [manageKey]),
  ]
  const width = () =>
    ({ root: "w-[252px]", model: "w-[320px]", effort: "w-[268px]", permissions: "w-[264px]" })[store.view]
  const chevron = () => (language.direction() === "rtl" ? "chevron-left" : "chevron-right")

  const close = (after?: () => void) => {
    dismiss.preventTriggerRestore()
    setStore({ open: false, view: "root", search: "", active: "", loading: false })
    dismiss.afterClose(() => {
      after?.()
      props.onClose()
    })
  }

  const focusSearch = () => {
    setTimeout(() =>
      requestAnimationFrame(() => {
        searchRef?.focus()
        activeItem()?.scrollIntoView({ block: "nearest" })
      }),
    )
  }

  const activeItem = () =>
    store.active ? contentRef?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(store.active)}"]`) : undefined

  const setView = (view: View) => {
    if (view === "model") {
      const current = selected()
      const bot = activeBot()

      setStore({
        view,
        search: "",
        active: bot
          ? botOptionKey(bot)
          : current
            ? modelKey(current)
            : models()[0]
              ? modelKey(models()[0]!)
              : manageKey,
        loading: false,
      })
    } else setStore({ view, active: "", loading: false })

    if (view === "model") focusSearch()

    // Levels can arrive from the provider's own `/models` answer, so ask again whenever Effort opens.
    if (view === "effort" && !activeBot() && props.refresh) refreshEffort()
  }

  const setOpen = (open: boolean) => {
    if (!open) {
      setStore({ open: false, view: "root", search: "", active: "", loading: false })
      dismiss.afterClose(props.onClose)

      return
    }

    dismiss.allowTriggerRestore()
    setStore({ open: true, view: "root", search: "", active: "", loading: false })
    props.onOpen?.()
  }

  const setSearch = (value: string) => {
    const bot = props.bots(value)[0]
    const first = props.models(value)[0]
    setStore({
      search: value,
      active: bot ? botOptionKey(bot) : first ? modelKey(first) : activeBot() ? "" : manageKey,
    })
  }

  const moveActive = (delta: number) => {
    const options = keys()

    if (options.length === 0) return

    const index = options.indexOf(store.active)
    const start = index === -1 ? 0 : index
    setStore("active", options[(start + delta + options.length) % options.length])
    queueMicrotask(() => activeItem()?.scrollIntoView({ block: "nearest" }))
  }

  const selectActive = () => {
    const bot = bots().find((item) => botOptionKey(item) === store.active)

    if (bot) {
      close(() => props.selectBot(bot))

      return
    }

    const item = models().find((item) => modelKey(item) === store.active)

    if (item) {
      close(() => props.select(item))

      return
    }

    if (!activeBot() && store.active === manageKey) close(props.onManage)
  }

  const selectEffortIndex = (index: number) => {
    const stops = effortStops()
    const next = stops[Math.max(0, Math.min(stops.length - 1, index))]
    if (!next) return
    const current = effort()?.toLowerCase()
    const value = next.value?.toLowerCase()
    if (value === current) return
    props.onVariant?.(next.value)
  }

  const effortIndexAt = (clientX: number) => {
    const track = effortTrackRef
    const count = effortStops().length
    if (!track || count <= 1) return 0
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return 0
    const ratio = (clientX - rect.left) / rect.width
    const direction = language.direction() === "rtl" ? 1 - ratio : ratio
    return Math.round(Math.min(1, Math.max(0, direction)) * (count - 1))
  }

  const onEffortPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (effortStops().length <= 1) return
    event.preventDefault()
    effortDragging = true
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    selectEffortIndex(effortIndexAt(event.clientX))
  }

  const onEffortPointerMove = (event: PointerEvent) => {
    if (!effortDragging) return
    selectEffortIndex(effortIndexAt(event.clientX))
  }

  const onEffortPointerUp = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (!effortDragging) return
    effortDragging = false
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const onEffortKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") return
    event.stopPropagation()
    const count = effortStops().length
    if (count <= 1) return
    const index = effortIndex()
    const rtl = language.direction() === "rtl"

    if (event.key === "ArrowRight") {
      event.preventDefault()
      selectEffortIndex(index + (rtl ? -1 : 1))
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      selectEffortIndex(index + (rtl ? 1 : -1))
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      selectEffortIndex(index + 1)
    } else if (event.key === "ArrowDown") {
      event.preventDefault()
      selectEffortIndex(index - 1)
    } else if (event.key === "Home") {
      event.preventDefault()
      selectEffortIndex(0)
    } else if (event.key === "End") {
      event.preventDefault()
      selectEffortIndex(count - 1)
    }
  }

  const refreshEffort = () => {
    if (!props.refresh || store.loading) return
    setStore("loading", true)
    void Promise.resolve(props.refresh()).finally(() => setStore("loading", false))
  }

  createEffect(() => {
    if (!store.open) return
    createEventListener(
      document,
      "keydown",
      (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented) return

        if (event.target === searchRef) return

        if (store.view !== "root") {
          // Step back to the root view without letting Kobalte close the whole menu.
          event.preventDefault()
          event.stopPropagation()
          setStore({ view: "root", search: "", active: "" })

          return
        }

        // At the root view Kobalte's own dismissal closes the menu; just keep focus from jumping back to the trigger.
        dismiss.preventTriggerRestore()
      },
      true,
    )
  })

  return (
    <Menu
      open={store.open}
      modal={false}
      placement={language.direction() === "rtl" ? "top-start" : "top-end"}
      gutter={8}
      flip={false}
      onOpenChange={setOpen}
    >
      <Menu.Trigger as={props.trigger} />
      <Menu.Portal>
        <Menu.Content
          ref={(element: HTMLDivElement) => (contentRef = element)}
          dir={language.direction()}
          data-slot="model-selector-menu"
          {...appearanceAttrs(props.appearance)}
          class={`${surface} shadow-[0_20px_44px_rgba(0,0,0,0.42)] ${width()} max-w-[calc(100vw-16px)]`}
          onPointerDownOutside={dismiss.preventTriggerRestore}
          onFocusOutside={dismiss.preventTriggerRestore}
          onCloseAutoFocus={dismiss.onCloseAutoFocus}
        >
          <Show when={store.view === "root"}>
            <Show
              when={activeBot()}
              fallback={
                <div class="flex flex-col">
                  <button
                    type="button"
                    data-slot="model-selector-row"
                    data-model-auto=""
                    class={menuRow}
                    aria-pressed={props.auto ? true : undefined}
                    onClick={() => close(() => props.onAuto?.(!props.auto))}
                  >
                    <span class="w-[60px] shrink-0 text-v2-text-text-faint">
                      {language.t("dialog.model.auto")}
                    </span>
                    <span class="min-w-0 flex-1 truncate text-end text-v2-text-text-contrast">
                      {props.auto ? language.t("dialog.model.auto.on") : language.t("dialog.model.auto.off")}
                    </span>
                    <Show when={props.auto}>
                      <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
                    </Show>
                  </button>
                  <button
                    type="button"
                    data-slot="model-selector-row"
                    class={menuRow}
                    onClick={() => setView("model")}
                  >
                    <span class="w-[60px] shrink-0 text-v2-text-text-faint">
                      {language.t("composer.model.current")}
                    </span>
                    <span
                      class="min-w-0 flex-1 truncate text-v2-text-text-contrast"
                      title={selected()?.name ?? props.current}
                    >
                      {selected()?.name ?? props.current}
                    </span>
                    <Show when={effort()}>
                      {(value) => (
                        <span class="shrink-0 rounded-[4px] bg-v2-background-bg-layer-03 px-1.5 py-0.5 text-[11px] font-[530] leading-4 text-v2-text-text-muted">
                          {label(value())}
                        </span>
                      )}
                    </Show>
                    <Icon name={chevron()} size="small" class="shrink-0 text-v2-icon-icon-faint" />
                  </button>
                  <button
                    type="button"
                    data-slot="model-selector-row"
                    class={menuRow}
                    onClick={() => setView("effort")}
                  >
                    <span class="w-[60px] shrink-0 text-v2-text-text-faint">
                      {language.t("composer.model.effort")}
                    </span>
                    <span class="min-w-0 flex-1 truncate text-end text-v2-text-text-contrast">
                      {label(effort())}
                    </span>
                    <Icon name={chevron()} size="small" class="shrink-0 text-v2-icon-icon-faint" />
                  </button>
                  <Show when={props.permissionMode}>
                    {(mode) => (
                      <button
                        type="button"
                        data-slot="model-selector-row"
                        data-action="model-permissions"
                        class={menuRow}
                        onClick={() => setView("permissions")}
                      >
                        <span class="w-[60px] shrink-0 text-v2-text-text-faint">
                          {language.t("composer.model.permissions")}
                        </span>
                        <span
                          data-slot="composer-permission-mode"
                          class="min-w-0 flex-1 truncate text-end text-v2-text-text-contrast"
                        >
                          {language.t(permissionModeLabelKeys[mode()])}
                        </span>
                        <Icon name={chevron()} size="small" class="shrink-0 text-v2-icon-icon-faint" />
                      </button>
                    )}
                  </Show>
                </div>
              }
            >
              {(bot) => (
                <div class="flex flex-col">
                  <button
                    type="button"
                    data-slot="model-selector-row"
                    data-model-bot=""
                    class={menuRow}
                    onClick={() => setView("model")}
                  >
                    <span class="w-[60px] shrink-0 text-v2-text-text-faint">
                      {language.t("composer.model.current")}
                    </span>
                    <span class="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                      <BotLogo logo={bot().logo} size="tiny" />
                      <span class="min-w-0 truncate text-v2-text-text-contrast" dir="auto">
                        {bot().name}
                      </span>
                    </span>
                    <Icon name={chevron()} size="small" class="shrink-0 text-v2-icon-icon-faint" />
                  </button>
                  <div
                    data-slot="model-selector-bot-locked"
                    class="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-[440] leading-4 text-v2-text-text-faint"
                  >
                    <Icon name="lock" size="small" class="shrink-0" />
                    <span class="min-w-0 flex-1">{language.t("dialog.model.botLocked")}</span>
                  </div>
                </div>
              )}
            </Show>
          </Show>

          <Show when={store.view === "model"}>
            <div class="flex flex-col">
              {/* Stays put while the list scrolls: it names the model in use, not whichever row is highlighted. */}
              <div
                data-slot="model-selector-current"
                class="flex h-9 shrink-0 items-center gap-2 border-b-[0.5px] border-v2-border-border-muted px-2.5"
              >
                <Show
                  when={activeBot()}
                  fallback={
                    <>
                      <Show when={selected()?.provider}>
                        {(provider) => (
                          <ProviderModelIcon provider={provider()} class="shrink-0 text-v2-icon-icon-base" />
                        )}
                      </Show>
                      <span
                        class="min-w-0 flex-1 truncate text-[12px] font-[530] leading-4 tracking-[-0.02px] text-v2-text-text-contrast"
                        title={selected()?.name ?? props.current}
                      >
                        {selected()?.name ?? props.current}
                      </span>
                      <Show when={props.auto}>
                        <span class="shrink-0 rounded-[3px] bg-v2-background-bg-layer-03 px-1 py-px text-[10px] font-[530] leading-[12px] text-v2-text-text-muted">
                          {language.t("dialog.model.auto")}
                        </span>
                      </Show>
                    </>
                  }
                >
                  {(bot) => (
                    <>
                      <BotLogo logo={bot().logo} size="tiny" />
                      <span
                        class="min-w-0 flex-1 truncate text-[12px] font-[530] leading-4 tracking-[-0.02px] text-v2-text-text-contrast"
                        dir="auto"
                        title={bot().name}
                      >
                        {bot().name}
                      </span>
                      <Icon name="lock" size="small" class="shrink-0 text-v2-icon-icon-faint" />
                    </>
                  )}
                </Show>
              </div>
              <div class="flex h-8 items-center gap-2 px-2.5 text-v2-icon-icon-muted">
                <Icon name="magnifying-glass" size="small" class="shrink-0" />
                <input
                  ref={(el) => (searchRef = el)}
                  value={store.search}
                  placeholder={language.t("composer.model.search.placeholder")}
                  aria-label={language.t("composer.model.search.placeholder")}
                  class="h-8 min-w-0 flex-1 border-0 bg-transparent text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint"
                  spellcheck={false}
                  autocorrect="off"
                  autocomplete="off"
                  autocapitalize="off"
                  onInput={(event) => setSearch(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Tab") return
                    event.stopPropagation()

                    if (event.key === "Escape") {
                      event.preventDefault()
                      setStore({ view: "root", search: "", active: "" })

                      return
                    }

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
                />
                <Show when={store.search.trim()}>
                  <button
                    type="button"
                    class="flex size-5 shrink-0 items-center justify-center rounded-sm bg-transparent text-v2-icon-icon-faint transition-colors hover:text-v2-icon-icon-base"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => setSearch("")}
                    aria-label={language.t("common.clear")}
                  >
                    <Icon name="circle-xmark" />
                  </button>
                </Show>
              </div>
              <div class="my-1 h-px bg-v2-border-border-muted" />
              <div class="flex max-h-[300px] min-h-0 flex-col overflow-auto scroll-pb-[18px] no-scrollbar">
                <Show
                  when={models().length > 0 || bots().length > 0}
                  fallback={
                    <div class="flex h-10 items-center px-2.5 text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-faint">
                      {language.t("dialog.model.empty")}
                    </div>
                  }
                >
                  <Show when={bots().length > 0}>
                    <div data-slot="model-selector-bots" class="flex flex-col">
                      <div class="flex h-6 items-center gap-1.5 px-2.5 text-[11px] font-[530] leading-4 tracking-[0.05px] text-v2-text-text-faint">
                        <BotSidebarLogo class="!size-3.5" />
                        <span class="min-w-0 truncate">{language.t("model.group.bots")}</span>
                      </div>
                      <For each={bots()}>
                        {(bot) => (
                          <BotOption
                            bot={bot}
                            active={store.active === botOptionKey(bot)}
                            selected={activeBot()?.id === bot.id}
                            onHover={() => setStore("active", botOptionKey(bot))}
                            onSelect={() => close(() => props.selectBot(bot))}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                  <For each={groups()}>
                    {(group) => (
                      <>
                        <div class="flex h-6 items-center gap-1.5 px-2.5 text-[11px] font-[530] leading-4 tracking-[0.05px] text-v2-text-text-faint">
                          {props.providerIcon?.(group)}
                          <span class="min-w-0 truncate">
                            {props.providerLabel?.(group) ??
                              providerDisplayName(group.items[0].provider, language)}
                          </span>
                          <QuotaRing usage={props.quota?.(group.category)} size="compact" tooltip />
                        </div>
                        <For each={group.items}>
                          {(item) => (
                            <Show when={props.optionTooltip} fallback={<ModelOption {...optionHandlers(item)} />}>
                              {(tooltip) => (
                                <Tooltip
                                  class="w-full"
                                  placement={language.direction() === "rtl" ? "right-start" : "left-start"}
                                  gutter={6}
                                  openDelay={0}
                                  contentAttrs={appearanceAttrs(props.appearance)}
                                  value={tooltip()(item)}
                                >
                                  <ModelOption {...optionHandlers(item)} />
                                </Tooltip>
                              )}
                            </Show>
                          )}
                        </For>
                      </>
                    )}
                  </For>
                </Show>
              </div>
              <div class="my-1 h-px bg-v2-border-border-muted" />
              <Show
                when={!activeBot()}
                fallback={
                  <div
                    data-slot="model-selector-bot-locked"
                    class="flex items-start gap-2 px-2.5 py-2 text-[11px] font-[440] leading-4 text-v2-text-text-faint"
                  >
                    <Icon name="lock" size="small" class="mt-px shrink-0" />
                    <span class="min-w-0 flex-1">{language.t("dialog.model.botLocked")}</span>
                  </div>
                }
              >
                <button
                  type="button"
                  data-slot="model-selector-row"
                  data-action="model-selector-refresh"
                  data-option-key="action:refresh"
                  class={row}
                  classList={{ "opacity-60": props.refreshing }}
                  disabled={props.refreshing}
                  onClick={() => void props.onRefresh?.()}
                >
                  <Show when={props.refreshing} fallback={<Icon name="refresh" size="small" />}>
                    <Spinner class="size-3.5 shrink-0" />
                  </Show>
                  <span class="min-w-0 flex-1 truncate text-v2-text-text-contrast">
                    {props.refreshing
                      ? language.t("dialog.model.manage.refreshing")
                      : language.t("dialog.model.refresh")}
                  </span>
                </button>
                <button
                  type="button"
                  data-slot="model-selector-row"
                  data-option-key={manageKey}
                  class={row}
                  classList={{ "bg-v2-overlay-simple-overlay-hover": store.active === manageKey }}
                  onMouseEnter={() => setStore("active", manageKey)}
                  onClick={() => close(props.onManage)}
                >
                  <Icon name="outline-sliders" size="small" />
                  <span class="min-w-0 flex-1 truncate text-v2-text-text-contrast">
                    {language.t("dialog.model.manage")}
                  </span>
                </button>
              </Show>
            </div>
          </Show>

          <Show when={store.view === "permissions"}>
            <div class="flex flex-col" data-slot="model-selector-permissions">
              <For each={permissionModes}>
                {(mode) => (
                  <button
                    type="button"
                    data-slot="model-selector-row"
                    data-permission-mode={mode}
                    aria-pressed={props.permissionMode === mode}
                    class="flex w-full shrink-0 items-start gap-2 rounded-[10px] px-2.5 py-2 text-start text-v2-text-text-base outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover"
                    onClick={() =>
                      close(() => {
                        props.onPermissionMode?.(mode)
                      })
                    }
                  >
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="text-[13px] font-[440] leading-compact tracking-[-0.04px] text-v2-text-text-contrast">
                        {language.t(permissionModeLabelKeys[mode])}
                      </span>
                      <span class="text-[11px] font-[440] leading-4 text-v2-text-text-faint">
                        {language.t(permissionModeDescriptionKeys[mode])}
                      </span>
                    </span>
                    <Show when={props.permissionMode === mode}>
                      <Icon name="check" size="small" class="mt-0.5 shrink-0 text-v2-icon-icon-base" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>

          <Show when={store.view === "effort"}>
            <div
              data-slot="effort-slider"
              data-level={effortIndex()}
              style={{ "--effort-color": effortColor(effortIndex(), effortStops().length) }}
              class="effort-slider"
            >
              <div class="effort-slider-head">
                <span class="effort-slider-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M9.2 1.6 3.4 9.1h4l-.6 5.3 5.8-7.5h-4l.6-5.3Z"
                      stroke="currentColor"
                      stroke-linejoin="round"
                    />
                  </svg>
                </span>
                <button
                  type="button"
                  class="effort-slider-model"
                  data-action="effort-open-model"
                  onClick={() => setView("model")}
                >
                  <span class="effort-slider-level" data-slot="effort-slider-level">
                    {effortStops()[effortIndex()]?.label ?? label(effort())}
                  </span>
                  <span class="effort-slider-model-line">
                    <span
                      class="effort-slider-model-name"
                      dir="ltr"
                      title={selected()?.name ?? props.current ?? ""}
                    >
                      {selected()?.name ?? props.current ?? ""}
                    </span>
                    <Icon name={chevron()} size="small" class="shrink-0" />
                  </span>
                </button>
                <button
                  type="button"
                  class="effort-slider-refresh"
                  data-action="effort-refresh"
                  disabled={store.loading || !props.refresh}
                  aria-label={language.t("dialog.model.refresh")}
                  title={language.t("dialog.model.refresh")}
                  onClick={refreshEffort}
                >
                  <Show when={store.loading} fallback={<Icon name="refresh" size="small" />}>
                    <Spinner class="size-3.5 shrink-0" />
                  </Show>
                </button>
              </div>
              {/* Keep the slider visible even when the model only offers the default level, so the
                  card always shows its level track. */}
              <div class="effort-slider-row">
                <div
                  ref={(element) => (effortTrackRef = element)}
                  data-slot="effort-slider-track"
                  class="effort-slider-track"
                  role="slider"
                  tabIndex={0}
                  aria-label={language.t("composer.model.effort")}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(0, effortStops().length - 1)}
                  aria-valuenow={effortIndex()}
                  aria-valuetext={effortStops()[effortIndex()]?.label ?? label(effort())}
                  style={{
                    "--effort-ratio": `${effortStops().length <= 1 ? 0 : effortIndex() / (effortStops().length - 1)}`,
                  }}
                  onPointerDown={onEffortPointerDown}
                  onPointerMove={onEffortPointerMove}
                  onPointerUp={onEffortPointerUp}
                  onPointerCancel={onEffortPointerUp}
                  onKeyDown={onEffortKeyDown}
                >
                  <div class="effort-slider-fill" />
                  <For each={effortStops()}>
                    {(stop, index) => (
                      <span
                        class="effort-slider-dot"
                        data-passed={index() <= effortIndex() ? "true" : undefined}
                        style={{
                          "--effort-pos": `${
                            effortStops().length <= 1 ? 0 : index() / (effortStops().length - 1)
                          }`,
                        }}
                      />
                    )}
                  </For>
                  <span class="effort-slider-knob" />
                </div>
                <span class="effort-slider-end" aria-hidden="true" />
              </div>
            </div>
          </Show>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )

  function optionHandlers(item: ModelItem) {
    const key = modelKey(item)

    return {
      item,
      active: store.active === key,
      selected: props.current === key,
      onHover: () => setStore("active", key),
      onSelect: () => close(() => props.select(item)),
    }
  }
}

const modelKey = (item: ModelItem) => `${item.provider.id}:${item.id}`

const BotOption: Component<{
  bot: BotMeta
  active: boolean
  selected: boolean
  onHover: () => void
  onSelect: () => void
}> = (props) => {
  return (
    <button
      type="button"
      data-slot="model-selector-row"
      data-option-key={botOptionKey(props.bot)}
      data-bot-id={props.bot.id}
      data-selected-bot={props.selected ? true : undefined}
      title={props.bot.name}
      class={`${rowBase} scroll-my-6 hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover`}
      classList={{ "bg-v2-overlay-simple-overlay-hover": props.active }}
      onMouseEnter={props.onHover}
      onClick={props.onSelect}
    >
      <BotLogo logo={props.bot.logo} size="tiny" />
      <span class="min-w-0 flex-1 truncate text-v2-text-text-contrast" dir="auto">
        {props.bot.name}
      </span>
      <Show when={props.selected}>
        <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
      </Show>
    </button>
  )
}

const ModelOption: Component<{
  item: ModelItem
  active: boolean
  selected: boolean
  onHover: () => void
  onSelect: () => void
}> = (props) => {
  const language = useLanguage()

  return (
    <button
      type="button"
      data-slot="model-selector-row"
      data-option-key={modelKey(props.item)}
      data-selected-model={props.selected ? true : undefined}
      title={props.item.name}
      class={`${rowBase} scroll-my-6 hover:bg-v2-overlay-simple-overlay-hover focus-visible:bg-v2-overlay-simple-overlay-hover`}
      classList={{ "bg-v2-overlay-simple-overlay-hover": props.active }}
      onMouseEnter={props.onHover}
      onClick={props.onSelect}
    >
      <span class="min-w-0 flex-1 truncate text-v2-text-text-contrast">{props.item.name}</span>
      <Show when={isFreeModel(props.item)}>
        <Badge class="shrink-0">{language.t("model.tag.free")}</Badge>
      </Show>
      <Show when={props.item.latest}>
        <Badge class="shrink-0">{language.t("model.tag.latest")}</Badge>
      </Show>
      <Show when={props.selected}>
        <Icon name="check" size="small" class="shrink-0 text-v2-icon-icon-base" />
      </Show>
    </button>
  )
}
