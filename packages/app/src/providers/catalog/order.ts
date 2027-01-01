export const popularProviders = [
  "anthropic",
  "github-copilot",
  "openai",
  "google",
  "openrouter",
  "nous",
  "deepseek-harness",
  "vercel",
]

// Product providers lead the model lists: HadryCode Free first, then the popular catalog, then
// OpenCode Free/Console and OpenCode Go before the alphabetical fallback.
const productProviders = ["opencode", "opencode-go"]

export function providerGroupOrder(providerID: string): number | undefined {
  if (providerID === "hadrycode-free") return 0

  const popular = popularProviders.indexOf(providerID)
  if (popular >= 0) return 1 + popular

  const product = productProviders.indexOf(providerID)
  if (product >= 0) return 1 + popularProviders.length + product

  return undefined
}
