import type { ProviderUsageInfo } from "@hadrycode/client/promise"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  quotaCircumference,
  quotaOffset,
  quotaPercent,
  quotaRadius,
  quotaResetTime,
  quotaRounded,
  quotaSummary,
  quotaUpdatedTime,
  quotaWindowLabel,
} from "./quota-ring-data"
import "./quota-ring.css"

/** Plan usage reported by a connected provider: a green ring with the remaining percentage centered. */
export function QuotaRing(props: {
  usage?: ProviderUsageInfo
  size?: "compact"
  tooltip?: boolean
  class?: string
}) {
  const language = useLanguage()

  const summary = createMemo(() => {
    const info = props.usage

    return info ? quotaSummary(info, language.t, language.intl()) : ""
  })

  const ring = () => (
    <span
      data-component="quota-ring"
      data-size={props.size}
      class={props.class}
      role="img"
      aria-label={summary()}
      title={props.tooltip ? undefined : summary()}
    >
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle data-slot="quota-ring-track" cx="16" cy="16" r={quotaRadius} />
        <circle
          data-slot="quota-ring-progress"
          cx="16"
          cy="16"
          r={quotaRadius}
          stroke-dasharray={`${quotaCircumference} ${quotaCircumference}`}
          stroke-dashoffset={quotaOffset(props.usage)}
          transform="rotate(-90 16 16)"
        />
      </svg>
      <span data-slot="quota-ring-value" aria-hidden="true">
        {quotaRounded(props.usage)}
        {props.size === "compact" || quotaPercent(props.usage) === 100 ? "" : "%"}
      </span>
    </span>
  )

  return (
    <Show when={props.usage}>
      {(usage) => (
        <Show when={props.tooltip} fallback={ring()}>
          <Tooltip
            class="quota-ring-trigger"
            placement="top"
            openDelay={150}
            value={
              <span data-component="quota-ring-details">
                <span data-slot="quota-ring-details-title">
                  {language.t("usage.quota.remaining", { percent: quotaRounded(usage()) })}
                </span>
                <Show when={usage().plan}>
                  {(plan) => (
                    <span data-slot="quota-ring-details-plan">
                      {language.t("usage.quota.plan", { plan: plan() })}
                    </span>
                  )}
                </Show>
                <span data-slot="quota-ring-details-updated">
                  {language.t("usage.quota.updated", {
                    time: quotaUpdatedTime(usage().updatedAt, language.intl()),
                  })}
                </span>
                <For each={usage().windows}>
                  {(bucket) => (
                    <span data-slot="quota-ring-details-row">
                      <span data-slot="quota-ring-details-name">{quotaWindowLabel(bucket, language.t)}</span>
                      <span data-slot="quota-ring-details-value">
                        {language.t("usage.quota.remaining", { percent: Math.round(bucket.remaining) })}
                      </span>
                      <Show when={bucket.resetsAt !== undefined}>
                        <span data-slot="quota-ring-details-reset">
                          {language.t("usage.quota.resets", {
                            time: quotaResetTime(bucket.resetsAt!, language.intl()),
                          })}
                        </span>
                      </Show>
                    </span>
                  )}
                </For>
              </span>
            }
          >
            {ring()}
          </Tooltip>
        </Show>
      )}
    </Show>
  )
}
