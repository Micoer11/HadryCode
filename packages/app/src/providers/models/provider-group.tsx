import { Badge } from "@hadrycode/ui/badge"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { type IconName } from "@hadrycode/ui/icons/provider"
import { Glyph } from "@hadrycode/ui/logo"
import { Menu } from "@hadrycode/ui/menu"
import { ProviderIcon } from "@hadrycode/ui/provider-icon"
import type { JSX } from "solid-js"
import { createMemo, For, Match, Show, Switch } from "solid-js"
import type { ProviderUsageInfo } from "@hadrycode/client/promise"
import { consoleProviderGroup, consoleProviderName } from "@/providers/catalog/console"
import { resolveProviderIconID } from "@/providers/models/provider-icon-id"
import { providerDisplayName } from "@/providers/models/provider-name"
import { QuotaRing } from "@/providers/models/quota-ring"
import { useLanguage } from "@/runtime/i18n/language"
import "@/settings/settings.css"

type ModelProvider = { id: string; canonical?: string; name: string }

type ModelItem = { provider: ModelProvider & { integrationID?: string }; cost?: { input: number } }

type ModelGroup<T> = { category: string; items: T[] }

export const CONSOLE_GROUP_KEY = "console:hadrycode"

export function ProviderModelIcon(props: { provider: ModelProvider; class?: string; hideFallback?: boolean }) {
  const icon = () =>
    [
      props.provider.canonical,
      props.provider.canonical?.replace(/-token-plan$/, ""),
      props.provider.id.replace(/^console-/, ""),
    ]
      .map(resolveProviderIconID)
      .find((id): id is IconName => !!id)

  return (
    <Switch>
      <Match when={props.provider.id === "hadrycode-free"}>
        <Glyph class={`h-4 w-auto ${props.class ?? ""}`} />
      </Match>
      <Match when={icon()} keyed>
        {(id) => <ProviderIcon id={id} width={16} height={16} class={props.class} />}
      </Match>
      <Match when={!props.hideFallback}>
        <Glyph class={`h-4 w-auto ${props.class ?? ""}`} />
      </Match>
    </Switch>
  )
}

/** Detects the Console workspace from every listed model, so a search that hides some providers keeps the group. */
export function consoleModelGroup<T extends ModelItem>(items: readonly T[]) {
  return consoleProviderGroup([...new Map(items.map((item) => [item.provider.id, item.provider])).values()])
}

/** Provider sections for a model list, with Console workspace providers nested under one OpenCode Console section. */
export function ProviderModelSections<T extends ModelItem>(props: {
  groups: ModelGroup<T>[]
  managed: ReturnType<typeof consoleModelGroup<T>>
  expanded: (key: string) => boolean
  disabled: boolean
  onExpandedChange: (key: string, expanded: boolean) => void
  rows: (items: T[]) => JSX.Element
  /** Trailing control in a direct provider's header. */
  action?: (group: ModelGroup<T>) => JSX.Element
  onSetVisibility?: (providerID: string, visible: boolean) => void
  /** Plan usage of a provider, shown beside its name when the provider reports it. */
  quota?: (providerID: string) => ProviderUsageInfo | undefined
  ref?: (providerID: string, element: HTMLElement) => void
}) {
  type Section = {
    group?: ModelGroup<T>
    managed?: { group: NonNullable<ReturnType<typeof consoleModelGroup<T>>>; providers: ModelGroup<T>[] }
  }

  const language = useLanguage()

  const sections = createMemo<Section[]>(() => {
    const managed = props.managed
    const ids = new Set(managed?.providers.map((provider) => provider.id))
    const nested = props.groups.filter((group) => ids.has(group.category))

    if (!managed || nested.length === 0) return props.groups.map((group) => ({ group }))
    const first = props.groups.findIndex((group) => ids.has(group.category))

    return props.groups.flatMap<Section>((group, index) => {
      if (!ids.has(group.category)) return [{ group }]

      if (index !== first) return []

      return [{ managed: { group: managed, providers: nested } }]
    })
  })

  // Every provider section uses the same display name as the model picker, so the free gateway shows its own brand
  // while the OpenCode catalog keeps its provider name.
  const name = (group: ModelGroup<T>) => providerDisplayName(group.items[0].provider, language)

  function Header(input: {
    id: string
    icon: JSX.Element
    title: JSX.Element
    badge?: string
    quota?: ProviderUsageInfo
    action?: JSX.Element
  }) {
    return (
      <h3 class="settings-models-group-header" classList={{ "justify-between": !!input.action }}>
        <button
          type="button"
          class="settings-models-group-trigger"
          aria-expanded={props.expanded(input.id)}
          disabled={props.disabled}
          onClick={() => props.onExpandedChange(input.id, !props.expanded(input.id))}
        >
          <span class="settings-models-group-chevron">
            <Icon name="chevron-down" size="small" classList={{ collapsed: !props.expanded(input.id) }} />
          </span>
          <span class="settings-models-group-label">
            {input.icon}
            <bdi class="settings-models-group-title">{input.title}</bdi>
            <Show when={input.badge}>{(badge) => <Badge>{badge()}</Badge>}</Show>
            <QuotaRing usage={input.quota} size="compact" />
          </span>
        </button>
        {input.action}
      </h3>
    )
  }

  return (
    <For each={sections()}>
      {(section) => (
        <Show
          when={section.managed}
          fallback={
            <Show when={section.group}>
              {(group) => (
                <section
                  ref={(element) => props.ref?.(group().category, element)}
                  class="settings-section"
                  data-component="settings-models-provider"
                  data-expanded={props.expanded(group().category) ? "" : undefined}
                >
                  <Header
                    id={group().category}
                    icon={<ProviderModelIcon provider={group().items[0].provider} class="shrink-0" />}
                    title={name(group())}
                    quota={props.quota?.(group().category)}
                    action={props.action?.(group())}
                  />
                  <Show when={props.expanded(group().category)}>{props.rows(group().items)}</Show>
                </section>
              )}
            </Show>
          }
        >
          {(managed) => (
            <section
              class="settings-section"
              data-component="settings-models-console"
              data-expanded={props.expanded(CONSOLE_GROUP_KEY) ? "" : undefined}
            >
              <Header
                id={CONSOLE_GROUP_KEY}
                icon={<ProviderModelIcon provider={managed().group.root} class="shrink-0" />}
                title={language.t("provider.connect.hadrycode.name")}
                badge={managed().group.workspace}
                quota={props.quota?.(managed().group.root.id)}
              />
              <Show when={props.expanded(CONSOLE_GROUP_KEY)}>
                <div class="provider-model-groups settings-models-console-groups">
                  <For each={managed().providers}>
                    {(group) => (
                      <ProviderModelGroup
                        ref={(element) => props.ref?.(group.category, element)}
                        provider={group.items[0].provider}
                        name={consoleProviderName(
                          managed().group,
                          providerDisplayName(group.items[0].provider, language),
                        )}
                        quota={
                          group.category === managed().group.root.id ? undefined : props.quota?.(group.category)
                        }
                        expanded={props.expanded(group.category)}
                        disabled={props.disabled}
                        onSetVisibility={
                          props.onSetVisibility
                            ? (visible) => props.onSetVisibility?.(group.category, visible)
                            : undefined
                        }
                        onExpandedChange={(value) => props.onExpandedChange(group.category, value)}
                      >
                        {props.rows(group.items)}
                      </ProviderModelGroup>
                    )}
                  </For>
                </div>
              </Show>
            </section>
          )}
        </Show>
      )}
    </For>
  )
}

export function ProviderModelGroup(props: {
  provider: ModelProvider
  name?: string
  quota?: ProviderUsageInfo
  expanded: boolean
  disabled?: boolean
  onSetVisibility?: (visible: boolean) => void
  children: JSX.Element
  ref?: (element: HTMLElement) => void
  onExpandedChange: (expanded: boolean) => void
}) {
  const language = useLanguage()

  return (
    <section
      ref={props.ref}
      class="provider-model-group"
      data-component="provider-model-group"
      data-provider={props.provider.id}
      data-expanded={props.expanded ? "" : undefined}
    >
      <h3 class="provider-model-group-header">
        <button
          type="button"
          class="provider-model-group-trigger"
          aria-expanded={props.expanded}
          disabled={props.disabled}
          onClick={() => props.onExpandedChange(!props.expanded)}
        >
          <span class="provider-model-group-label">
            <ProviderModelIcon provider={props.provider} class="shrink-0" />
            <bdi class="provider-model-group-title">
              {props.name ?? providerDisplayName(props.provider, language)}
            </bdi>
            <QuotaRing usage={props.quota} size="compact" />
            <Icon
              name="chevron-down"
              size="small"
              classList={{ "provider-model-group-chevron": true, collapsed: !props.expanded }}
            />
          </span>
        </button>
        <Show when={props.onSetVisibility} keyed>
          {(setVisibility) => (
            <div class="provider-model-group-actions">
              <Menu gutter={4} modal={false} placement="bottom-end">
                <Menu.Trigger
                  as={IconButton}
                  variant="ghost-muted"
                  size="small"
                  icon={<Icon name="outline-dots" />}
                  aria-label={language.t("common.moreOptions")}
                />
                <Menu.Portal>
                  <Menu.Content>
                    <Menu.Item onSelect={() => setVisibility(true)}>{language.t("settings.models.enableAll")}</Menu.Item>
                    <Menu.Item onSelect={() => setVisibility(false)}>
                      {language.t("settings.models.disableAll")}
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Portal>
              </Menu>
            </div>
          )}
        </Show>
      </h3>
      <Show when={props.expanded}>
        <div class="provider-model-group-models">{props.children}</div>
      </Show>
    </section>
  )
}
