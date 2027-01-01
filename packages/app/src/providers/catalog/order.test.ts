import { expect, test } from "bun:test"
import { popularProviders, providerGroupOrder } from "./order"

test("ranks HadryCode Free first, popular providers next, then the OpenCode plans", () => {
  const ordered = ["hadrycode-free", ...popularProviders, "opencode", "opencode-go"]

  expect(ordered.map(providerGroupOrder)).toEqual(ordered.map((_, index) => index))
  expect(providerGroupOrder("custom-provider")).toBeUndefined()
})
