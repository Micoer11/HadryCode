import { For, Show, createUniqueId } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings, type ChatTheme } from "@/settings/model"
import "./start-theme.css"

const CHAT_THEMES = ["classic", "glass", "clear"] as const satisfies readonly ChatTheme[]

function themeCopy(language: ReturnType<typeof useLanguage>, theme: ChatTheme) {
  if (theme === "glass") {
    return {
      title: language.t("settings.general.chatTheme.glass.title"),
      description: language.t("settings.general.chatTheme.glass.description"),
    }
  }

  if (theme === "clear") {
    return {
      title: language.t("settings.general.chatTheme.clear.title"),
      description: language.t("settings.general.chatTheme.clear.description"),
    }
  }

  return {
    title: language.t("settings.general.chatTheme.classic.title"),
    description: language.t("settings.general.chatTheme.classic.description"),
  }
}

function ChatThemePreview(props: { theme: ChatTheme }) {
  return (
    <span class="start-theme-preview chat-theme-preview" data-theme={props.theme} aria-hidden="true">
      <Show when={props.theme !== "classic"}>
        <span data-slot="chat-theme-preview-backdrop" />
        <span data-slot="chat-theme-preview-dim" />
      </Show>
      <span data-slot="chat-theme-preview-shell">
        <span data-slot="chat-theme-preview-header">
          <span data-slot="chat-theme-preview-title" />
          <span data-slot="chat-theme-preview-actions">
            <span data-slot="chat-theme-preview-action" />
            <span data-slot="chat-theme-preview-action" />
            <span data-slot="chat-theme-preview-action" data-wide="true" />
          </span>
        </span>
        <span data-slot="chat-theme-preview-thread">
          <span data-slot="chat-theme-preview-bubble" />
          <span data-slot="chat-theme-preview-reply">
            <i />
            <i />
            <i />
          </span>
        </span>
        <span data-slot="chat-theme-preview-composer" data-theme={props.theme}>
          <span data-slot="start-theme-preview-attach" />
          <span data-slot="start-theme-preview-line" />
          <span data-slot="start-theme-preview-send" />
        </span>
      </span>
    </span>
  )
}

export function ChatThemeSection() {
  const language = useLanguage()
  const settings = useSettings()
  const headingID = createUniqueId()
  const cards: Partial<Record<ChatTheme, HTMLButtonElement>> = {}

  const select = (theme: ChatTheme) => {
    settings.general.setChatTheme(theme)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return

    event.preventDefault()

    const current = CHAT_THEMES.indexOf(settings.general.chatTheme())

    const next =
      event.key === "Home"
        ? CHAT_THEMES[0]
        : event.key === "End"
          ? CHAT_THEMES[CHAT_THEMES.length - 1]
          : event.key === "ArrowDown" || event.key === "ArrowRight"
            ? CHAT_THEMES[(current + 1) % CHAT_THEMES.length]
            : CHAT_THEMES[(current - 1 + CHAT_THEMES.length) % CHAT_THEMES.length]

    select(next)
    cards[next]?.focus()
  }

  return (
    <section class="settings-section" aria-labelledby={headingID}>
      <h3 id={headingID} class="settings-section-title">
        {language.t("settings.general.chatTheme.title")}
      </h3>
      <div
        class="start-theme-options"
        role="radiogroup"
        aria-labelledby={headingID}
        data-action="settings-chat-theme"
      >
        <For each={CHAT_THEMES}>
          {(theme) => {
            const copy = () => themeCopy(language, theme)
            const titleID = createUniqueId()
            const descriptionID = createUniqueId()
            const checked = () => settings.general.chatTheme() === theme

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
                <ChatThemePreview theme={theme} />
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
