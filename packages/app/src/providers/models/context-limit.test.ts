import { describe, expect, test } from "bun:test"
import type { ConfigEntry } from "@hadrycode/client/promise"
import {
  configuredProviderModels,
  contextWindowMaximum,
  contextWindowStep,
  parseContextWindow,
  withContextWindow,
} from "./context-limit"

type DocumentEntry = Extract<ConfigEntry, { type: "document" }>

const document = (providers: NonNullable<DocumentEntry["info"]["providers"]>, path = "/config/hadrycode.json"): ConfigEntry => ({
  type: "document",
  path,
  info: { providers },
})

describe("configuredProviderModels", () => {
  test("merges provider model entries across config documents, latest last", () => {
    const models = configuredProviderModels(
      [
        document({ openai: { models: { "gpt-5": { name: "GPT-5", limit: { context: 100_000 } } } } }),
        { type: "directory", path: "/project/.hadrycode" },
        document({ openai: { models: { "gpt-5": { limit: { context: 64_000, output: 4_000 } } } } }, "/p.json"),
        document({ anthropic: { models: { claude: {} } } }),
      ],
      "openai",
    )

    expect(models).toEqual({
      "gpt-5": { name: "GPT-5", limit: { context: 64_000, output: 4_000 } },
    })
  })
})

describe("withContextWindow", () => {
  test("lowers the selected model and keeps other models' writable fields", () => {
    const models = withContextWindow(
      {
        "gpt-5": { name: "GPT-5", limit: { output: 8_000 } },
        "gpt-4": { name: "GPT-4", capabilities: { tools: false } },
      },
      "gpt-5",
      64_000,
      128_000,
    )

    expect(models).toEqual({
      "gpt-5": { name: "GPT-5", limit: { output: 8_000, context: 64_000 } },
      "gpt-4": { name: "GPT-4", capabilities: { tools: false } },
    })
  })

  test("adds an entry for a model without config and clamps values to the allowed range", () => {
    expect(withContextWindow({}, "m", 500, 128_000)).toEqual({ m: { limit: { context: 1024 } } })
    expect(withContextWindow({}, "m", 500, 512)).toEqual({})
    expect(withContextWindow({}, "m", 200_000, 128_000)).toEqual({})
  })

  test("treating the default as no override clears context and drops empty entries", () => {
    expect(
      withContextWindow({ m: { name: "M", limit: { context: 64_000, output: 4_000 } } }, "m", 128_000, 128_000),
    ).toEqual({ m: { name: "M", limit: { output: 4_000 } } })
    expect(withContextWindow({ m: { limit: { context: 64_000 } } }, "m", undefined, 128_000)).toEqual({})
    expect(
      withContextWindow({ m: { name: "M", limit: { context: 64_000 } } }, "m", undefined, 128_000),
    ).toEqual({ m: { name: "M" } })
  })
})

describe("context window bounds and parsing", () => {
  test("reads the catalog default, not the override, when config changed the limit", () => {
    expect(contextWindowMaximum({ context: 32_000, output: 4_000 })).toBe(32_000)
    expect(
      contextWindowMaximum({ context: 32_000 }, { context: 128_000, output: 8_000 }),
    ).toBe(128_000)
  })

  test("accepts grouped and Arabic-Indic digits and rejects unusable input", () => {
    expect(parseContextWindow("64,000")).toBe(64_000)
    expect(parseContextWindow(" ٦٤٬٠٠٠ ")).toBe(64_000)
    expect(parseContextWindow("")).toBeUndefined()
    expect(parseContextWindow("0")).toBeUndefined()
    expect(parseContextWindow("12k")).toBeUndefined()
    expect(parseContextWindow("-5")).toBeUndefined()
  })

  test("slider step is a positive power of two", () => {
    expect(contextWindowStep(128_000)).toBe(1024)
    expect(contextWindowStep(8_192)).toBe(64)
    expect(contextWindowStep(512)).toBe(1)
  })
})
