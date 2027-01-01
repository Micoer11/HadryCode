import { For, createUniqueId } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings, type SettingsTheme } from "@/settings/model"
import "./start-theme.css"

const SETTINGS_THEMES = ["classic", "glass", "follow"] as const satisfies readonly SettingsTheme[]

function themeCopy(language: ReturnType<typeof useLanguage>, theme: SettingsTheme) {
  if (theme === "glass") {
    return {
      title: language.t("settings.general.settingsTheme.glass.title"),
      description: language.t("settings.general.settingsTheme.glass.description"),
    }
  }

  if (theme === "follow") {
    return {
      title: language.t("settings.general.settingsTheme.follow.title"),
      description: language.t("settings.general.settingsTheme.follow.description"),
    }
  }

  return {
    title: language.t("settings.general.settingsTheme.classic.title"),
    description: language.t("settings.general.settingsTheme.classic.description"),
  }
}

function SettingsThemePreview(props: { theme: SettingsTheme }) {
  return (
    <span class="start-theme-preview settings-theme-preview" data-theme={props.theme} aria-hidden="true">
      <span data-slot="settings-theme-preview-window">
        <span data-slot="settings-theme-preview-sidebar">
          <span data-slot="settings-theme-preview-title" />
          <span data-slot="settings-theme-preview-nav" data-active="true">
            <span data-slot="settings-theme-preview-nav-icon" />
            <span data-slot="settings-theme-preview-nav-line" />
          </span>
          <span data-slot="settings-theme-preview-nav">
            <span data-slot="settings-theme-preview-nav-icon" />
            <span data-slot="settings-theme-preview-nav-line" />
          </span>
          <span data-slot="settings-theme-preview-nav">
            <span data-slot="settings-theme-preview-nav-icon" />
            <span data-slot="settings-theme-preview-nav-line" />
          </span>
          <span data-slot="settings-theme-preview-nav" data-muted="true">
            <span data-slot="settings-theme-preview-nav-icon" />
            <span data-slot="settings-theme-preview-nav-line" />
          </span>
        </span>
        <span data-slot="settings-theme-preview-content">
          <span data-slot="settings-theme-preview-heading">
            <span data-slot="settings-theme-preview-heading-bar" />
            <span data-slot="settings-theme-preview-heading-line" />
          </span>
          <span data-slot="settings-theme-preview-card">
            <span data-slot="settings-theme-preview-row">
              <span data-slot="settings-theme-preview-row-line" />
              <span data-slot="settings-theme-preview-control" />
            </span>
            <span data-slot="settings-theme-preview-row">
              <span data-slot="settings-theme-preview-row-line" data-short="true" />
              <span data-slot="settings-theme-preview-control" data-on="true" />
            </span>
          </span>
          <span data-slot="settings-theme-preview-card">
            <span data-slot="settings-theme-preview-row">
              <span data-slot="settings-theme-preview-row-line" />
              <span data-slot="settings-theme-preview-pill" />
            </span>
          </span>
        </span>
      </span>
    </span>
  )
}

export function SettingsThemeSection() {
  const language = useLanguage()
  const settings = useSettings()
  const headingID = createUniqueId()
  const cards: Partial<Record<SettingsTheme, HTMLButtonElement>> = {}

  const select = (theme: SettingsTheme) => {
    settings.general.setSettingsTheme(theme)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return

    event.preventDefault()

    const current = SETTINGS_THEMES.indexOf(settings.general.settingsTheme())

    const next =
      event.key === "Home"
        ? SETTINGS_THEMES[0]
        : event.key === "End"
          ? SETTINGS_THEMES[SETTINGS_THEMES.length - 1]
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? SETTINGS_THEMES[(current + 1) % SETTINGS_THEMES.length]
            : SETTINGS_THEMES[(current - 1 + SETTINGS_THEMES.length) % SETTINGS_THEMES.length]

    select(next)
    cards[next]?.focus()
  }

  return (
    <section class="settings-section" aria-labelledby={headingID}>
      <h3 id={headingID} class="settings-section-title">
        {language.t("settings.general.settingsTheme.title")}
      </h3>
      <div
        class="start-theme-options"
        role="radiogroup"
        aria-labelledby={headingID}
        data-action="settings-settings-theme"
      >
        <For each={SETTINGS_THEMES}>
          {(theme) => {
            const copy = () => themeCopy(language, theme)
            const titleID = createUniqueId()
            const descriptionID = createUniqueId()
            const checked = () => settings.general.settingsTheme() === theme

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
                <SettingsThemePreview theme={theme} />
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
