// Product providers lead the model lists: HadryCode Free first, then the popular catalog, then
// OpenCode Free/Console and OpenCode Go before the alphabetical fallback. Mirrors the app picker.
const popularProviders = [
  "anthropic",
  "github-copilot",
  "openai",
  "google",
  "openrouter",
  "nous",
  "deepseek-harness",
  "vercel",
]

const productProviders = ["opencode", "opencode-go"]

export function providerGroupOrder(providerID: string): number | undefined {
  if (providerID === "hadrycode-free") return 0

  const popular = popularProviders.indexOf(providerID)
  if (popular >= 0) return 1 + popular

  const product = productProviders.indexOf(providerID)
  if (product >= 0) return 1 + popularProviders.length + product

  return undefined
}

type ProviderIdentity = {
  readonly id: string
  readonly name?: string
  readonly settings?: Readonly<Record<string, unknown>>
}

/**
 * The product's own providers show their product names even when the server reports another label.
 * OpenCode serves its free tier with the public key, so that provider is OpenCode Free.
 */
export function providerDisplayName(provider: ProviderIdentity): string {
  if (provider.id === "hadrycode-free") return "HadryCode Free"
  if (provider.id === "opencode")
    return provider.settings?.apiKey === "public" ? "OpenCode Free" : "OpenCode Console"
  if (provider.id === "opencode-go") return "OpenCode Go"
  return provider.name ?? provider.id
}

/** Ordering for provider groups: ranked product/popular providers first, then provider name. */
export function compareProviderGroups(
  a: { providerID?: string; providerName?: string },
  b: { providerID?: string; providerName?: string },
) {
  const aRank = a.providerID === undefined ? undefined : providerGroupOrder(a.providerID)
  const bRank = b.providerID === undefined ? undefined : providerGroupOrder(b.providerID)
  if (aRank !== undefined && bRank !== undefined && aRank !== bRank) return aRank - bRank
  if (aRank !== undefined && bRank === undefined) return -1
  if (aRank === undefined && bRank !== undefined) return 1
  return (a.providerName ?? "").localeCompare(b.providerName ?? "")
}
