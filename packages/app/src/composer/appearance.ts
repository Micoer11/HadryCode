import type { ChatTheme } from "@/settings/model"

/** Visual treatment shared by the start screen and the active chat surface. */
export type ComposerAppearance = "glass"

export function chatAppearance(theme: ChatTheme): ComposerAppearance | undefined {
  if (theme === "glass" || theme === "clear") return "glass"

  return undefined
}

/**
 * Portaled menus, popovers and tooltips render outside the chat panel, so they carry the surface palette
 * themselves. Glass keeps its cool night palette.
 */
export function appearanceAttrs(appearance: ComposerAppearance | undefined) {
  return {
    "data-new-session-glass": appearance === "glass" ? "" : undefined,
  }
}

export function chatThemeAttrs(theme: ChatTheme) {
  return appearanceAttrs(chatAppearance(theme))
}
