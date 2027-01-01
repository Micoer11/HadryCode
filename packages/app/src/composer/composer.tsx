import { createMemo, Show } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Button } from "@hadrycode/ui/button"
import { Icon } from "@hadrycode/ui/icon"
import { Keybind } from "@hadrycode/ui/keybind"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { useLocal } from "@/providers/models/selection"
import { BotLogo } from "@/bots/logo"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { ComposerEditor } from "./editor/editor"
import { ModelSelectorPopover } from "@/providers/models/select-dialog"
import { formatKeybind, useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import { effortLabel } from "@/composer/effort"
import { appearanceAttrs, type ComposerAppearance } from "@/composer/appearance"
import { useServerSDK } from "@/runtime/server/client"
import { projectSettingsKey, useSettings, type PermissionMode } from "@/settings/model"
import type { ComposerModel } from "./model"

export function Composer(props: {
  class?: string
  model: ComposerModel
  borderUnderlay?: boolean
  readOnly?: boolean
  suggestionBoundary?: () => HTMLElement | undefined
  appearance?: ComposerAppearance
  permissionProjectID?: () => string | undefined
}) {
  const command = useCommand()
  const language = useLanguage()

  return (
    <div class="flex flex-col gap-3">
      <ComposerEditor
        controller={props.model}
        borderUnderlay={props.borderUnderlay}
        readOnly={props.readOnly}
        class={props.class}
        appearance={props.appearance}
        modelControlsVisible={!props.model.model.loading}
        attachKeybind={command.keybindParts("file.attach")}
        attachShortcut={command.keybind("file.attach")}
        alternateKeybind={[formatKeybind("mod", language.t), "â†µ"]}
        exitShellKeybind={[formatKeybind("esc", language.t)]}
        suggestionBoundary={props.suggestionBoundary}
        modelControl={
          <ComposerModelControl
            loading={props.model.model.loading}
            paid={props.model.model.paid}
            title={language.t("command.model.choose")}
            keybind={command.keybindParts("model.choose")}
            model={props.model.model.selection}
            provider={props.model.model.selection.current()?.provider}
            auto={props.model.model.selection.auto?.current() ?? false}
            modelName={props.model.model.selection.current()?.name ?? language.t("dialog.model.select.title")}
            onClose={props.model.restoreFocus}
            appearance={props.appearance}
            permissionProjectID={props.permissionProjectID}
          />
        }
      />
    </div>
  )
}

function ComposerModelControl(props: {
  loading: boolean
  paid: boolean
  title: string
  keybind: string[]
  model: ComposerModel["model"]["selection"]
  provider?: { id: string; canonical?: string; name: string }
  auto: boolean
  modelName: string
  onClose: () => void
  appearance?: ComposerAppearance
  permissionProjectID?: () => string | undefined
}) {
  const shouldAnimate = createMemo<boolean>((previous) => previous ?? props.loading)
  const mobile = createMediaQuery("(max-width: 767px)")
  const language = useLanguage()
  const settings = useSettings()
  const serverSDK = useServerSDK()
  const local = useLocal()
  const activeBot = () => local.agent.bot()

  const permissionProject = () => {
    const projectID = props.permissionProjectID?.()

    return projectID ? projectSettingsKey(serverSDK.scope, projectID) : undefined
  }

  const permissionMode = () => settings.permissions.mode(permissionProject())

  // From a session the picker sets this project's mode, falling back to the default when they match.
  const setPermissionMode = (mode: PermissionMode) => {
    const project = permissionProject()

    if (!project) return settings.permissions.setModeDefault(mode)
    settings.permissions.setModeOverride(project, mode === settings.permissions.modeDefault() ? undefined : mode)
  }

  const content = () => (
    <Show
      when={activeBot()}
      fallback={
        <>
          <Show when={props.provider}>
            {(provider) => (
              <ProviderModelIcon
                provider={provider()}
                class="shrink-0 opacity-40 transition-opacity duration-150 group-hover:opacity-100"
              />
            )}
          </Show>
          {/* Auto names the mode; the model after it is the one currently answering. */}
          <Show when={props.auto}>
            <span
              data-slot="composer-model-auto"
              class="shrink-0 rounded-[4px] bg-v2-background-bg-layer-03 px-1.5 py-px text-[11px] font-[530] leading-4 text-v2-text-text-contrast"
            >
              {language.t("dialog.model.auto")}
            </span>
          </Show>
          {/* Long provider-prefixed model names clip with an ellipsis; the tooltip and picker keep the full name. */}
          <span dir="ltr" class="max-w-[min(136px,32vw)] truncate leading-4 text-v2-text-text-contrast">
            {props.modelName}
          </span>
          <Show when={props.model.variant.current()}>
            {(variant) => (
              <span
                data-slot="composer-model-effort"
                class="shrink-0 rounded-[4px] bg-v2-background-bg-layer-03 px-1.5 py-px text-[11px] font-[530] leading-4 text-v2-text-text-muted"
              >
                {effortLabel(language, variant())}
              </span>
            )}
          </Show>

          <span class="-ml-0.5 -mr-1 flex shrink-0">
            <Icon name="chevron-down" />
          </span>
        </>
      }
    >
      {(bot) => (
        <>
          <BotLogo logo={bot().logo} size="tiny" />
          <span
            data-slot="composer-model-bot-name"
            dir="auto"
            class="max-w-[min(148px,36vw)] truncate leading-4 text-v2-text-text-contrast"
          >
            {bot().name}
          </span>
          <span class="-ml-0.5 -mr-1 flex shrink-0 items-center gap-0.5">
            <Icon name="lock" size="small" class="text-v2-icon-icon-faint" />
            <Icon name="chevron-down" />
          </span>
        </>
      )}
    </Show>
  )

  return (
    <Show when={!props.loading}>
      <Tooltip
        inactive={mobile()}
        placement="top"
        gutter={4}
        contentAttrs={appearanceAttrs(props.appearance)}
        value={
          <span class="flex flex-col gap-0.5">
            <span class="text-v2-text-text-contrast">{activeBot()?.name ?? props.modelName}</span>
            <Show
              when={activeBot()}
              fallback={
                <span class="flex items-center gap-1.5">
                  {props.title}
                  <Keybind keys={props.keybind} variant="neutral" />
                </span>
              }
            >
              <span class="flex items-center gap-1.5 text-[12px] leading-4">
                <Icon name="lock" size="small" />
                {language.t("dialog.model.botLocked")}
              </span>
            </Show>
          </span>
        }
      >
        <ModelSelectorPopover
          model={props.model}
          unpaid={!props.paid}
          appearance={props.appearance}
          permissionMode={permissionMode()}
          onPermissionMode={setPermissionMode}
          trigger={(triggerProps) => (
            <Button
              {...triggerProps}
              variant="ghost-muted"
              size="normal"
              style={{ height: "28px" }}
              class="min-w-0 max-w-[min(340px,42vw)] justify-start ![font-weight:440] group"
              classList={{ "animate-in fade-in": shouldAnimate() }}
              data-action="composer-model"
              data-control-type={mobile() ? "drawer" : "popover"}
              data-bot-active={activeBot() ? "true" : undefined}
              title={activeBot()?.name ?? props.modelName}
            >
              {content()}
            </Button>
          )}
          onClose={props.onClose}
        />
      </Tooltip>
    </Show>
  )
}
