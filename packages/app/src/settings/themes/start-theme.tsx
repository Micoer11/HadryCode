import { For, Show, createUniqueId } from "solid-js"
import { Glyph, Logo } from "@hadrycode/ui/logo"
import { Switch } from "@hadrycode/ui/switch"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings, type NewSessionTheme } from "@/settings/model"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"
import "./start-theme.css"

type Label = Parameters<ReturnType<typeof useLanguage>["t"]>[0]

const START_THEMES = ["glass", "classic"] as const satisfies readonly NewSessionTheme[]

const START_EFFECTS = [
  {
    id: "snow",
    title: "settings.general.effects.snow.title",
    description: "settings.general.effects.snow.description",
  },
] as const satisfies readonly { id: string; title: Label; description: Label }[]

function themeCopy(language: ReturnType<typeof useLanguage>, theme: NewSessionTheme) {
  if (theme === "glass") {
    return {
      title: language.t("settings.general.startTheme.glass.title"),
      description: language.t("settings.general.startTheme.glass.description"),
    }
  }

  return {
    title: language.t("settings.general.startTheme.classic.title"),
    description: language.t("settings.general.startTheme.classic.description"),
  }
}

function StartThemePreview(props: { theme: NewSessionTheme }) {
  return (
    <span class="start-theme-preview" data-theme={props.theme} aria-hidden="true">
      <Show when={props.theme !== "classic"}>
        <span data-slot="start-theme-preview-backdrop" />
        <span data-slot="start-theme-preview-veil" />
      </Show>
      <span data-slot="start-theme-preview-glow" />
      <span data-slot="start-theme-preview-stage">
        <span data-slot="start-theme-preview-wordmark" dir="ltr">
          <Glyph />
          <Logo />
        </span>
        <span data-slot="start-theme-preview-composer" data-theme={props.theme}>
          <span data-slot="start-theme-preview-attach" />
          <span data-slot="start-theme-preview-line" />
          <span data-slot="start-theme-preview-send" />
        </span>
      </span>
    </span>
  )
}

export function StartThemeSection() {
  const language = useLanguage()
  const settings = useSettings()
  const headingID = createUniqueId()
  const cards: Partial<Record<NewSessionTheme, HTMLButtonElement>> = {}

  const select = (theme: NewSessionTheme) => {
    settings.general.setNewSessionTheme(theme)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return

    event.preventDefault()

    const current = START_THEMES.indexOf(settings.general.newSessionTheme())

    const next =
      event.key === "Home"
        ? START_THEMES[0]
        : event.key === "End"
          ? START_THEMES[START_THEMES.length - 1]
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? START_THEMES[(current + 1) % START_THEMES.length]
            : START_THEMES[(current - 1 + START_THEMES.length) % START_THEMES.length]

    select(next)
    cards[next]?.focus()
  }

  return (
    <section class="settings-section" aria-labelledby={headingID}>
      <h3 id={headingID} class="settings-section-title">
        {language.t("settings.general.startTheme.title")}
      </h3>
      <div
        class="start-theme-options"
        role="radiogroup"
        aria-labelledby={headingID}
        data-action="settings-start-theme"
      >
        <For each={START_THEMES}>
          {(theme) => {
            const copy = () => themeCopy(language, theme)
            const titleID = createUniqueId()
            const descriptionID = createUniqueId()
            const checked = () => settings.general.newSessionTheme() === theme

            return (
              <button
                ref={(element) => {
                  cards[theme] = element
                }}
                type="button"
                role="radio"
                aria-checked={checked()}
                aria-labelledby={titleID}
                aria-describedby={descriptionID}
                tabIndex={checked() ? 0 : -1}
                class="start-theme-card"
                data-theme={theme}
                onClick={() => select(theme)}
                onKeyDown={onKeyDown}
              >
                <StartThemePreview theme={theme} />
                <span class="start-theme-card-copy">
                  <span class="start-theme-card-heading">
                    <span id={titleID} data-slot="start-theme-card-title">
                      {copy().title}
                    </span>
                    <span data-slot="start-theme-card-indicator" aria-hidden="true" />
                  </span>
                  <span id={descriptionID} data-slot="start-theme-card-description">
                    {copy().description}
                  </span>
                </span>
              </button>
            )
          }}
        </For>
      </div>
    </section>
  )
}

export function EffectsSection() {
  const language = useLanguage()
  const settings = useSettings()

  return (
    <section class="settings-section" aria-label={language.t("settings.general.section.effects")}>
      <h3 class="settings-section-title">{language.t("settings.general.section.effects")}</h3>
      <SettingsList>
        <For each={START_EFFECTS}>
          {(effect) => (
            <SettingsRow title={language.t(effect.title)} description={language.t(effect.description)}>
              <div data-action={`settings-new-session-${effect.id}`}>
                <Switch
                  aria-label={language.t(effect.title)}
                  checked={settings.general.newSessionEffects()[effect.id] === true}
                  onChange={(checked) => settings.general.setNewSessionEffect(effect.id, checked)}
                />
              </div>
            </SettingsRow>
          )}
        </For>
      </SettingsList>
    </section>
  )
}
