import { expect, test } from "bun:test"
import { addUsage, consumedUsage, emptyUsageTotals, type UsageSession } from "./usage"

const tokens = (input: number, output = 0, reasoning = 0, read = 0, write = 0) => ({
  input,
  output,
  reasoning,
  cache: { read, write },
})

test("consumed usage sums every request field, including cache and compaction calls", () => {
  let totals = emptyUsageTotals()
  totals = addUsage(totals, tokens(120, 30, 5, 400, 60))
  totals = addUsage(totals, tokens(80, 20))
  totals = addUsage(totals, undefined)

  expect(totals).toEqual({
    input: 200,
    output: 50,
    reasoning: 5,
    cache: { read: 400, write: 60 },
    total: 715,
  })
})

test("a root session counts its whole family while a subagent counts only itself", () => {
  const sessions = new Map<string, UsageSession>([
    ["root", { tokens: tokens(100, 10) }],
    ["child", { parentID: "root", tokens: tokens(200, 20) }],
    ["grandchild", { parentID: "child", tokens: tokens(50, 5) }],
  ])

  const source = {
    get: (id: string) => sessions.get(id),
    family: () => ["root", "child", "grandchild"],
  }

  expect(consumedUsage(source, "root").total).toBe(385)
  expect(consumedUsage(source, "child").total).toBe(220)
  expect(consumedUsage(source, "missing").total).toBe(0)
  expect(consumedUsage(source, undefined).total).toBe(0)
})
