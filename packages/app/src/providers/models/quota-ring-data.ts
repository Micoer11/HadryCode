import type { ProviderUsageInfo, ProviderUsageWindow } from "@hadrycode/client/promise"

export const quotaRadius = 13

export const quotaCircumference = 2 * Math.PI * quotaRadius

export type QuotaKey =
  | "usage.quota.remaining"
  | "usage.quota.plan"
  | "usage.quota.resets"
  | "usage.quota.updated"
  | "usage.quota.window.fiveHour"
  | "usage.quota.window.daily"
  | "usage.quota.window.weekly"
  | "usage.quota.window.monthly"
  | "usage.quota.window.rolling"
  | "usage.quota.window.primary"
  | "usage.quota.window.secondary"
  | "usage.quota.window.premium"
  | "usage.quota.window.budget"

export type QuotaTranslate = (key: QuotaKey, params?: Record<string, string | number | boolean>) => string

function timedWindowKey(seconds: number): QuotaKey | undefined {
  switch (seconds) {
    case 18_000:
      return "usage.quota.window.fiveHour"
    case 86_400:
      return "usage.quota.window.daily"
    case 604_800:
      return "usage.quota.window.weekly"
    case 2_592_000:
      return "usage.quota.window.monthly"
    default:
      return undefined
  }
}

function knownWindowKey(id: string): QuotaKey | undefined {
  switch (id) {
    case "premium_interactions":
      return "usage.quota.window.premium"
    case "primary":
      return "usage.quota.window.primary"
    case "secondary":
      return "usage.quota.window.secondary"
    case "rolling":
      return "usage.quota.window.rolling"
    default:
      return undefined
  }
}

export function quotaPercent(usage: ProviderUsageInfo | undefined) {
  return Math.max(0, Math.min(100, usage?.remaining ?? 0))
}

export function quotaRounded(usage: ProviderUsageInfo | undefined) {
  return Math.round(quotaPercent(usage))
}

/** Length of the ring that stays empty for the used share of the plan. */
export function quotaOffset(usage: ProviderUsageInfo | undefined) {
  return quotaCircumference * (1 - quotaPercent(usage) / 100)
}

export function quotaWindowLabel(bucket: ProviderUsageWindow, t: QuotaTranslate) {
  if (bucket.name) return bucket.name
  const timed = bucket.windowSeconds !== undefined ? timedWindowKey(bucket.windowSeconds) : undefined

  if (timed) return t(timed)
  const known = knownWindowKey(bucket.id)

  if (known) return t(known)

  if (bucket.id.startsWith("budget:")) return t("usage.quota.window.budget")

  return bucket.id
}

export function quotaResetTime(at: number, intl: string) {
  return new Intl.DateTimeFormat(intl, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(at))
}

export function quotaUpdatedTime(at: number, intl: string) {
  return new Intl.DateTimeFormat(intl, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(at))
}

/** Announced text and native title: overall remaining, plan, last read time, and each reported window with its reset time. */
export function quotaSummary(usage: ProviderUsageInfo, t: QuotaTranslate, intl: string) {
  const lines = [t("usage.quota.remaining", { percent: quotaRounded(usage) })]

  if (usage.plan) lines.push(t("usage.quota.plan", { plan: usage.plan }))
  lines.push(t("usage.quota.updated", { time: quotaUpdatedTime(usage.updatedAt, intl) }))

  for (const bucket of usage.windows) {
    const parts = [quotaWindowLabel(bucket, t), t("usage.quota.remaining", { percent: Math.round(bucket.remaining) })]

    if (bucket.resetsAt !== undefined) {
      parts.push(t("usage.quota.resets", { time: quotaResetTime(bucket.resetsAt, intl) }))
    }

    lines.push(parts.join(" · "))
  }

  return lines.join("\n")
}
