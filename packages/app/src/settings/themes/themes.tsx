import type { Component } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ChatThemeSection } from "./chat-theme"
import { ComposerGlowSection } from "./glow-theme"
import { SettingsThemeSection } from "./settings-theme"
import { SidebarThemeSection } from "./sidebar-theme"
import { EffectsSection, StartThemeSection } from "./start-theme"

export const SettingsThemes: Component = () => {
  const language = useLanguage()

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.themes")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              {language.t("settings.themes.description")}
            </span>
          </div>
        </div>
      </div>
      <div class="settings-tab-body settings-tab-body--sectioned" data-themes-page>
        <StartThemeSection />
        <EffectsSection />
        <ChatThemeSection />
        <ComposerGlowSection />
        <SidebarThemeSection />
        <SettingsThemeSection />
      </div>
    </>
  )
}
