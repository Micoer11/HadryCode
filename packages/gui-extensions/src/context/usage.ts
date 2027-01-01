export type UsageTokens = {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: {
    readonly read: number
    readonly write: number
  }
}

export type UsageTotals = UsageTokens & { readonly total: number }

export type UsageSession = {
  readonly parentID?: string
  readonly tokens: UsageTokens
}

export type UsageSessionSource = {
  get(id: string): UsageSession | undefined
  family(id: string): readonly string[]
}

export function emptyUsageTotals(): UsageTotals {
  return {
    input: 0,
    output: 0,
    reasoning: 0,
    cache: { read: 0, write: 0 },
    total: 0,
  }
}

export function addUsage(totals: UsageTotals, tokens: UsageTokens | undefined): UsageTotals {
  if (!tokens) return totals

  return {
    input: totals.input + tokens.input,
    output: totals.output + tokens.output,
    reasoning: totals.reasoning + tokens.reasoning,
    cache: {
      read: totals.cache.read + tokens.cache.read,
      write: totals.cache.write + tokens.cache.write,
    },
    total:
      totals.total +
      tokens.input +
      tokens.output +
      tokens.reasoning +
      tokens.cache.read +
      tokens.cache.write,
  }
}

/**
 * Tokens consumed by every request of the session so far. A root session sums its family, mirroring the session
 * cost, so subagent work counts toward the chat that started it. The server keeps these totals across compaction
 * and revert, so the figure only grows.
 */
export function consumedUsage(source: UsageSessionSource, sessionID: string | undefined): UsageTotals {
  if (!sessionID) return emptyUsageTotals()
  const info = source.get(sessionID)

  if (!info) return emptyUsageTotals()
  const family = source.family(sessionID)
  const ids = info.parentID ? [sessionID] : family.length > 0 ? family : [sessionID]

  return ids.reduce((totals, id) => addUsage(totals, source.get(id)?.tokens), emptyUsageTotals())
}
