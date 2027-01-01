import type { useLanguage } from "@/runtime/i18n/language"

type Language = ReturnType<typeof useLanguage>

/**
 * The product's own providers show their OpenCode plan names in the UI, even when an older server
 * still reports a different label. Other providers show the catalog name as-is.
 */
export function providerDisplayName(
  provider: { id: string; name: string; options?: Record<string, unknown> },
  language: Language,
) {
  if (provider.id === "hadrycode-free") return language.t("provider.connect.hadrycode.freeName")
  if (provider.id === "opencode")
    return provider.options?.apiKey === "public"
      ? language.t("provider.connect.hadrycode.opencodeFreeName")
      : language.t("provider.connect.hadrycode.name")
  if (provider.id === "opencode-go") return language.t("provider.connect.hadrycodeGo.name")

  return provider.name
}
