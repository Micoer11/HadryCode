import { expect, test } from "bun:test"
import { providerDisplayName } from "./provider-name"

const language = { t: (key: string) => key } as unknown as Parameters<typeof providerDisplayName>[1]

test("names the product providers from their plan names", () => {
  expect(providerDisplayName({ id: "hadrycode-free", name: "HadryCode" }, language)).toBe(
    "provider.connect.hadrycode.freeName",
  )
  expect(providerDisplayName({ id: "opencode", name: "HadryCode", options: { apiKey: "public" } }, language)).toBe(
    "provider.connect.hadrycode.opencodeFreeName",
  )
  expect(providerDisplayName({ id: "opencode", name: "HadryCode", options: { apiKey: "key" } }, language)).toBe(
    "provider.connect.hadrycode.name",
  )
  expect(providerDisplayName({ id: "opencode-go", name: "HadryCode Go" }, language)).toBe(
    "provider.connect.hadrycodeGo.name",
  )
  expect(providerDisplayName({ id: "openai", name: "OpenAI" }, language)).toBe("OpenAI")
})
