import { Popover } from "@kobalte/core/popover"
import { Button } from "@hadrycode/ui/button"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { TextInput } from "@hadrycode/ui/text-input"
import { type Component, createEffect, createMemo, createUniqueId, on, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import type { Model } from "@/runtime/server/types"
import {
  clampContextWindow,
  configuredProviderModels,
  contextWindowMaximum,
  contextWindowStep,
  parseContextWindow,
  withContextWindow,
} from "./context-limit"
import "./context-window.css"

/**
 * Edits a model's context window inside the provider config. The window can only be lowered from
 * the catalog default, and resetting removes the override so catalog updates flow through again.
 */
export const ModelContextMenu: Component<{
  providerID: string
  modelID: string
  modelName: string
  limit: Model["limit"]
  defaultLimit?: Model["limit"]
  directory?: string
}> = (props) => {
  const language = useLanguage()
  const data = useData()
  const serverSdk = useServerSDK()
  const inputId = createUniqueId()

  const [state, setState] = createStore<{ open: boolean; saving: boolean; draft: string }>({
    open: false,
    saving: false,
    draft: "",
  })

  const target = () => {
    const directory = props.directory

    return directory ? { directory } : undefined
  }

  const entries = () => {
    const ref = target()

    return data.location.config.list(ref) ?? data.location.config.list(undefined) ?? []
  }

  const configured = createMemo(() => configuredProviderModels(entries(), props.providerID))

  const maximum = createMemo(() => contextWindowMaximum(props.limit, props.defaultLimit))
  const minimum = createMemo(() => Math.min(1024, maximum()))

  const effective = createMemo(() => {
    const value = clampContextWindow(props.limit.context, maximum())

    return value
  })

  const step = createMemo(() => contextWindowStep(maximum()))

  const draftValue = () => {
    const parsed = parseContextWindow(state.draft)

    if (parsed === undefined) return effective()

    return clampContextWindow(parsed, maximum())
  }

  const custom = () => draftValue() < maximum()

  const progress = () => {
    const range = maximum() - minimum()

    if (range <= 0) return 100

    return ((draftValue() - minimum()) / range) * 100
  }

  const resetDisabled = () => state.saving || (draftValue() >= maximum() && effective() >= maximum())

  let chain: Promise<void> = Promise.resolve()
  let pending = 0

  const refresh = async () => {
    const ref = target()

    data.location.config.invalidate(ref)
    data.location.provider.invalidate(ref)
    data.location.model.invalidate(ref)
    await Promise.all([
      data.location.config.sync(ref),
      data.location.provider.sync(ref),
      data.location.model.sync(ref),
    ]).catch(() => undefined)
  }

  const enqueue = (context: number | undefined) => {
    const next = context === undefined ? undefined : clampContextWindow(context, maximum())
    const configuredContext = configured()[props.modelID]?.limit?.context
    const clearing = next === undefined || next >= maximum()

    const unchanged = clearing
      ? effective() >= maximum() && configuredContext === undefined
      : next === effective() && configuredContext === next

    if (unchanged) {
      setState("draft", String(effective()))

      return
    }

    pending += 1
    setState("saving", true)
    chain = chain
      .then(async () => {
        const models = withContextWindow(
          configuredProviderModels(entries(), props.providerID),
          props.modelID,
          next,
          maximum(),
        )

        await serverSdk.api.config.update({ providers: { [props.providerID]: { models } } })
        await refresh()
      })
      .catch(async (error) => {
        setState("draft", String(effective()))
        showToast({
          title: language.t("common.requestFailed"),
          description: formatServerError(error, language.t),
        })
      })
      .finally(() => {
        pending -= 1

        if (pending === 0) setState("saving", false)
      })
  }

  const commitDraft = () => {
    const parsed = parseContextWindow(state.draft)

    if (parsed === undefined) {
      setState("draft", String(effective()))

      return
    }

    setState("draft", String(clampContextWindow(parsed, maximum())))
    enqueue(parsed)
  }

  createEffect(
    on(
      effective,
      (value) => {
        if (state.open && !state.saving) setState("draft", String(value))
      },
      { defer: true },
    ),
  )

  return (
    <Popover
      open={state.open}
      placement="bottom-end"
      gutter={8}
      overflowPadding={16}
      onOpenChange={(open) => {
        setState("open", open)
        setState("draft", String(effective()))
      }}
    >
      <Popover.Trigger
        as={IconButton}
        type="button"
        variant="ghost-muted"
        size="small"
        icon={<Icon name="pencil-line" size="small" />}
        aria-label={language.t("settings.models.context.edit", { model: props.modelName })}
      />
      <Popover.Portal>
        <Popover.Content
          class="model-context-menu"
          aria-label={language.t("settings.models.context.title")}
          aria-busy={state.saving}
        >
          <header class="model-context-menu-header">
            <div class="model-context-menu-heading">
              <h3 class="model-context-menu-title">{language.t("settings.models.context.title")}</h3>
              <p class="model-context-menu-model">{props.modelName}</p>
            </div>
            <Show when={custom()}>
              <span class="model-context-menu-tag">{language.t("settings.models.context.custom")}</span>
            </Show>
          </header>

          <div class="model-context-menu-value">
            <div class="model-context-menu-value-main">
              <span data-slot="model-context-value">{draftValue().toLocaleString()}</span>
              <span class="model-context-menu-unit">{language.t("settings.models.context.tokens")}</span>
            </div>
            <span class="model-context-menu-default">
              {language.t("settings.models.context.default", { limit: maximum().toLocaleString() })}
            </span>
          </div>

          <div class="model-context-menu-slider">
            <div class="model-context-menu-slider-track">
              <div
                class="model-context-menu-track"
                aria-hidden="true"
                style={{ "--model-context-progress": `${progress()}%` }}
              >
                <span class="model-context-menu-fill" />
              </div>
              <input
                type="range"
                class="model-context-menu-range"
                min={minimum()}
                max={maximum()}
                step={step()}
                value={draftValue()}
                disabled={state.saving || maximum() <= minimum()}
                aria-label={language.t("settings.models.context.sliderLabel")}
                aria-valuetext={language.t("settings.models.context.value", {
                  value: draftValue().toLocaleString(),
                })}
                onInput={(event) => setState("draft", String(event.currentTarget.valueAsNumber))}
                onChange={(event) => commitDraft()}
              />
            </div>
            <div class="model-context-menu-scale" aria-hidden="true">
              <span>{minimum().toLocaleString()}</span>
              <span>{maximum().toLocaleString()}</span>
            </div>
          </div>

          <div class="model-context-menu-field">
            <label class="model-context-menu-label" for={inputId}>
              {language.t("settings.models.context.inputLabel")}
            </label>
            <div class="model-context-menu-input-row">
              <TextInput
                id={inputId}
                class="model-context-menu-input"
                type="text"
                inputMode="numeric"
                appearance="base"
                numeric
                value={state.draft}
                disabled={state.saving}
                spellcheck={false}
                autocomplete="off"
                onInput={(event) => setState("draft", event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing) return
                  event.preventDefault()
                  commitDraft()
                }}
                onBlur={commitDraft}
              />
              <span class="model-context-menu-unit">{language.t("settings.models.context.tokens")}</span>
            </div>
          </div>

          <p class="model-context-menu-hint">{language.t("settings.models.context.hint")}</p>

          <footer class="model-context-menu-footer">
            <Button
              type="button"
              variant="ghost-muted"
              size="small"
              icon="reset"
              disabled={resetDisabled()}
              onClick={() => {
                setState("draft", String(maximum()))
                enqueue(undefined)
              }}
            >
              {language.t("settings.models.context.reset")}
            </Button>
            <Show when={state.saving}>
              <span class="model-context-menu-status" role="status">
                {language.t("common.saving")}
              </span>
            </Show>
          </footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}
