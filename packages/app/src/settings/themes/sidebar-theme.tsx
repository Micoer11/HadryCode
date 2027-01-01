import { For, createUniqueId } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings, type SidebarTheme } from "@/settings/model"
import "./start-theme.css"

const SIDEBAR_THEMES = ["classic", "glass"] as const satisfies readonly SidebarTheme[]

function themeCopy(language: ReturnType<typeof useLanguage>, theme: SidebarTheme) {
  if (theme === "glass") {
    return {
      title: language.t("settings.general.sidebarTheme.glass.title"),
      description: language.t("settings.general.sidebarTheme.glass.description"),
    }
  }

  return {
    title: language.t("settings.general.sidebarTheme.classic.title"),
    description: language.t("settings.general.sidebarTheme.classic.description"),
  }
}

function SidebarThemePreview(props: { theme: SidebarTheme }) {
  return (
    <span class="start-theme-preview sidebar-theme-preview" data-theme={props.theme} aria-hidden="true">
      <span data-slot="sidebar-theme-preview-window">
        <span data-slot="sidebar-theme-preview-sidebar">
          <span data-slot="sidebar-theme-preview-brand">
            <span data-slot="sidebar-theme-preview-mark" />
            <span data-slot="sidebar-theme-preview-brandline" />
          </span>
          <span data-slot="sidebar-theme-preview-new" />
          <span data-slot="sidebar-theme-preview-nav" />
          <span data-slot="sidebar-theme-preview-nav" />
          <span data-slot="sidebar-theme-preview-search" />
          <span data-slot="sidebar-theme-preview-label" />
          <span data-slot="sidebar-theme-preview-project" data-active="true">
            <span data-slot="sidebar-theme-preview-project-icon" />
            <span data-slot="sidebar-theme-preview-project-line" />
          </span>
          <span data-slot="sidebar-theme-preview-session" />
          <span data-slot="sidebar-theme-preview-session" data-active="true" />
          <span data-slot="sidebar-theme-preview-project">
            <span data-slot="sidebar-theme-preview-project-icon" />
            <span data-slot="sidebar-theme-preview-project-line" />
          </span>
          <span data-slot="sidebar-theme-preview-footer">
            <span data-slot="sidebar-theme-preview-footer-icon" />
            <span data-slot="sidebar-theme-preview-footer-line" />
          </span>
        </span>
        <span data-slot="sidebar-theme-preview-main">
          <span data-slot="sidebar-theme-preview-main-bar" />
          <span data-slot="sidebar-theme-preview-main-glow" />
          <span data-slot="sidebar-theme-preview-main-card" />
          <span data-slot="sidebar-theme-preview-main-composer" />
        </span>
      </span>
    </span>
  )
}

export function SidebarThemeSection() {
  const language = useLanguage()
  const settings = useSettings()
  const headingID = createUniqueId()
  const cards: Partial<Record<SidebarTheme, HTMLButtonElement>> = {}

  const select = (theme: SidebarTheme) => {
    settings.general.setSidebarTheme(theme)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return

    event.preventDefault()

    const current = SIDEBAR_THEMES.indexOf(settings.general.sidebarTheme())

    const next =
      event.key === "Home"
        ? SIDEBAR_THEMES[0]
        : event.key === "End"
          ? SIDEBAR_THEMES[SIDEBAR_THEMES.length - 1]
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? SIDEBAR_THEMES[(current + 1) % SIDEBAR_THEMES.length]
            : SIDEBAR_THEMES[(current - 1 + SIDEBAR_THEMES.length) % SIDEBAR_THEMES.length]

    select(next)
    cards[next]?.focus()
  }

  return (
    <section class="settings-section" aria-labelledby={headingID}>
      <h3 id={headingID} class="settings-section-title">
        {language.t("settings.general.sidebarTheme.title")}
      </h3>
      <div
        class="start-theme-options"
        role="radiogroup"
        aria-labelledby={headingID}
        data-action="settings-sidebar-theme"
      >
        <For each={SIDEBAR_THEMES}>
          {(theme) => {
            const copy = () => themeCopy(language, theme)
            const titleID = createUniqueId()
            const descriptionID = createUniqueId()
            const checked = () => settings.general.sidebarTheme() === theme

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
                <SidebarThemePreview theme={theme} />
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
