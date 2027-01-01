import { describe, expect, test } from "bun:test"
import { providerDisplayName } from "../../src/util/provider"

describe("providerDisplayName", () => {
  test("uses the product names for the product's own providers", () => {
    expect(providerDisplayName({ id: "hadrycode-free", name: "HadryCode" })).toBe("HadryCode Free")
    expect(providerDisplayName({ id: "opencode", name: "OpenCode Console", settings: { apiKey: "public" } })).toBe(
      "OpenCode Free",
    )
    expect(providerDisplayName({ id: "opencode", name: "OpenCode Console" })).toBe("OpenCode Console")
    expect(providerDisplayName({ id: "opencode-go", name: "HadryCode Go" })).toBe("OpenCode Go")
    expect(providerDisplayName({ id: "openai", name: "OpenAI" })).toBe("OpenAI")
    expect(providerDisplayName({ id: "openai" })).toBe("openai")
  })
})
