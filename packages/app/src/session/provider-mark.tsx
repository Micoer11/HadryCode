import { Match, Switch } from "solid-js"
import { Glyph } from "@hadrycode/ui/logo"
import { ProviderIcon } from "@hadrycode/ui/provider-icon"
import { resolveProviderIconID } from "@/providers/models/provider-icon-id"
import { useLanguage } from "@/runtime/i18n/language"

/**
 * Small mark beside a session showing the provider its model belongs to. HadryCode Free models use
 * the shared app mark; other providers (and those without a logo of their own) fall back to the mark.
 */
export function SessionProviderMark(props: { providerID?: string; class?: string }) {
  const language = useLanguage()
  const icon = () => resolveProviderIconID(props.providerID)
  const free = () => props.providerID === "hadrycode-free"
  const brand = () => free() || !icon()

  const label = () => {
    if (free()) return language.t("provider.connect.hadrycode.freeName")
    if (props.providerID === "opencode") return language.t("provider.connect.hadrycode.name")
    if (props.providerID === "opencode-go") return language.t("provider.connect.hadrycodeGo.name")

    if (props.providerID === "deepseek-harness") return language.t("session.provider.deepseekHarness")

    return language.t("session.provider.mark")
  }

  return (
    <span
      role="img"
      aria-label={label()}
      title={label()}
      data-component="session-provider-mark"
      data-provider={props.providerID}
      class={`inline-flex h-3.5 shrink-0 items-center justify-center text-v2-icon-icon-base ${brand() ? "w-[22px]" : "w-3.5"} ${props.class ?? ""}`}
    >
      <Switch>
        <Match when={free()}>
          <Glyph class="h-3.5 w-auto" />
        </Match>
        <Match when={icon()} keyed>
          {(id) => <ProviderIcon id={id} width={14} height={14} class="size-full" aria-hidden="true" />}
        </Match>
        <Match when={true}>
          <Glyph class="h-3.5 w-auto" />
        </Match>
      </Switch>
    </span>
  )
}
