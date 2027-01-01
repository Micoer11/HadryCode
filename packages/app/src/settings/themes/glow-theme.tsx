import { For, createEffect, createSignal } from "solid-js"
import { Button } from "@hadrycode/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { normalizeHexColor, useSettings } from "@/settings/model"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "./start-theme.css"

const GLOW_PRESETS = [
  { color: "#3b82f6", label: "settings.general.composerGlow.preset.blue" },
  { color: "#8b5cf6", label: "settings.general.composerGlow.preset.violet" },
  { color: "#10b981", label: "settings.general.composerGlow.preset.emerald" },
  { color: "#f59e0b", label: "settings.general.composerGlow.preset.amber" },
  { color: "#f43f5e", label: "settings.general.composerGlow.preset.rose" },
] as const

/** Lets people pick the color of the focused-composer glow; any hex value is accepted. */
export function ComposerGlowSection() {
  const language = useLanguage()
  const settings = useSettings()
  const [draft, setDraft] = createSignal(settings.general.composerGlowColor())

  // Keep the text field in sync when the value changes elsewhere (presets, reset, reset-to-default).
  createEffect(() => {
    setDraft(settings.general.composerGlowColor())
  })

  const commit = (value: string) => {
    const normalized = normalizeHexColor(value)

    if (!normalized) {
      setDraft(settings.general.composerGlowColor())

      return
    }

    settings.general.setComposerGlowColor(normalized)
    setDraft(normalized)
  }

  return (
    <section class="settings-section" aria-label={language.t("settings.general.composerGlow.title")}>
      <h3 class="settings-section-title">{language.t("settings.general.composerGlow.title")}</h3>
      <SettingsList>
        <SettingsRow
          title={language.t("settings.general.composerGlow.color.label")}
          description={language.t("settings.general.composerGlow.description")}
        >
          <div class="composer-glow-control" data-action="settings-composer-glow">
            <div class="composer-glow-presets" role="group" aria-label={language.t("settings.general.composerGlow.color.label")}>
              <For each={GLOW_PRESETS}>
                {(preset) => (
                  <button
                    type="button"
                    class="composer-glow-swatch"
                    style={{ "--swatch-color": preset.color }}
                    aria-label={language.t(preset.label)}
                    aria-pressed={settings.general.composerGlowColor() === preset.color}
                    title={language.t(preset.label)}
                    onClick={() => commit(preset.color)}
                  />
                )}
              </For>
            </div>
            <input
              type="color"
              class="composer-glow-picker"
              aria-label={language.t("settings.general.composerGlow.color.label")}
              value={settings.general.composerGlowColor()}
              onInput={(event) => commit(event.currentTarget.value)}
            />
            <input
              type="text"
              class="composer-glow-hex"
              dir="ltr"
              spellcheck={false}
              autocomplete="off"
              aria-label={language.t("settings.general.composerGlow.hex.label")}
              maxlength={7}
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onChange={(event) => commit(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur()
              }}
            />
            <Button size="small" variant="neutral" onClick={() => settings.general.resetComposerGlowColor()}>
              {language.t("settings.general.composerGlow.reset")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsList>
    </section>
  )
}
