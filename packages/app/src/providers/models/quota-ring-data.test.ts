import { expect, test } from "bun:test"
import type { ProviderUsageInfo } from "@hadrycode/client/promise"
import {
  quotaCircumference,
  quotaOffset,
  quotaRounded,
  quotaSummary,
  quotaWindowLabel,
  type QuotaKey,
  type QuotaTranslate,
} from "./quota-ring-data"

const messages: Partial<Record<QuotaKey, string>> = {
  "usage.quota.remaining": "{{percent}}% remaining",
  "usage.quota.plan": "Plan: {{plan}}",
  "usage.quota.resets": "Resets {{time}}",
  "usage.quota.updated": "Updated {{time}}",
  "usage.quota.window.fiveHour": "5-hour limit",
  "usage.quota.window.weekly": "Weekly limit",
  "usage.quota.window.premium": "Premium requests",
  "usage.quota.window.budget": "Spending budget",
}

const t: QuotaTranslate = (key, params) => {
  let text = messages[key] ?? key

  for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{{${name}}}`, String(value))

  return text
}

const usage: ProviderUsageInfo = {
  providerID: "openai",
  plan: "Pro",
  remaining: 85.4,
  updatedAt: 1_800_000_000_000,
  windows: [
    {
      id: "primary",
      windowSeconds: 18_000,
      remaining: 85.4,
      resetsAt: Date.parse("2027-01-15T15:00:00.000Z"),
    },
    { id: "premium_interactions", remaining: 100 },
  ],
}

test("rounds remaining percentages and empties the used share of the ring", () => {
  expect(quotaRounded(usage)).toBe(85)
  expect(quotaOffset(usage)).toBeCloseTo(quotaCircumference * (1 - 0.854), 6)
  expect(quotaRounded({ ...usage, remaining: 140 })).toBe(100)
  expect(quotaRounded({ ...usage, remaining: -5 })).toBe(0)
  expect(quotaRounded(undefined)).toBe(0)
  expect(quotaOffset({ ...usage, remaining: 0 })).toBeCloseTo(quotaCircumference, 6)
  expect(quotaOffset({ ...usage, remaining: 100 })).toBe(0)
})

test("labels windows from provider names, reported lengths, and known ids", () => {
  expect(quotaWindowLabel({ id: "custom", name: "Claude · Weekly", remaining: 50 }, t)).toBe("Claude · Weekly")
  expect(quotaWindowLabel({ id: "primary", windowSeconds: 18_000, remaining: 50 }, t)).toBe("5-hour limit")
  expect(quotaWindowLabel({ id: "secondary", windowSeconds: 604_800, remaining: 50 }, t)).toBe("Weekly limit")
  expect(quotaWindowLabel({ id: "premium_interactions", remaining: 50 }, t)).toBe("Premium requests")
  expect(quotaWindowLabel({ id: "budget:b1", remaining: 50 }, t)).toBe("Spending budget")
  expect(quotaWindowLabel({ id: "custom-window", remaining: 50 }, t)).toBe("custom-window")
})

test("summarizes the ring with plan, last read time, windows, and localized reset times", () => {
  const lines = quotaSummary(usage, t, "en-US").split("\n")
  expect(lines[0]).toBe("85% remaining")
  expect(lines[1]).toBe("Plan: Pro")
  expect(lines[2]).toMatch(/^Updated \d{1,2}:00:00\s[AP]M$/)
  expect(lines[3]).toBe("5-hour limit · 85% remaining · Resets Jan 15, 3:00 PM")
  expect(lines[4]).toBe("Premium requests · 100% remaining")
})

test("omits the plan line when the provider does not report one", () => {
  const lines = quotaSummary({ ...usage, plan: undefined }, t, "en-US").split("\n")
  expect(lines[0]).toBe("85% remaining")
  expect(lines[1]).toMatch(/^Updated \d{1,2}:00:00\s[AP]M$/)
  expect(lines.slice(2)).toEqual([
    "5-hour limit · 85% remaining · Resets Jan 15, 3:00 PM",
    "Premium requests · 100% remaining",
  ])
})
