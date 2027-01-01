import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import {
  antigravityModels,
  antigravityModelsFromApi,
  resolveAntigravityModel,
  transformAntigravityRequest,
  transformAntigravityResponse,
} from "@hadrycode/core/plugin/provider/google-antigravity"

const gemini = (key: string, displayName: string | undefined, thinkingLevel: number, extra: Record<string, unknown> = {}) => ({
  key,
  value: {
    model: `MODEL_PLACEHOLDER_${key.length}`,
    ...(displayName === undefined ? {} : { displayName }),
    recommended: true,
    supportsThinking: true,
    supportsImages: true,
    supportsVideo: true,
    thinkingLevel,
    maxTokens: 1_048_576,
    maxOutputTokens: thinkingLevel === 3 || thinkingLevel === 100 ? 262_144 : 65_535,
    ...extra,
  },
})

// Shape mirrors `v1internal:fetchAvailableModels` for a free account with the newest catalog.
const payload = (): Record<string, unknown> => {
  const entries = [
    gemini("gemini-helium-low", "Gemini Helium (Low)", 1, { tagTitle: "New" }),
    gemini("gemini-helium-medium", "Gemini Helium (Medium)", 2),
    gemini("gemini-helium-high", "Gemini Helium (High)", 3),
    gemini("gemini-helium-xhigh", "Gemini Helium (XHigh)", 100),
    gemini("gemini-helium-tiered-high", "Gemini Helium (High)", 3),
    gemini("gemini-helium-tiered-xhigh", "Gemini Helium (XHigh)", 100),
    gemini("gemini-4-hydrogen-low", "Gemini Hydrogen (Low)", 1),
    gemini("gemini-4-hydrogen-medium", "Gemini Hydrogen (Medium)", 2),
    gemini("gemini-4-hydrogen-high", "Gemini Hydrogen (High)", 3),
    gemini("gemini-4-hydrogen-xhigh", "Gemini Hydrogen (XHigh)", 100),
    gemini("gemini-4-hydrogen-tiered-high", "Gemini Hydrogen (High)", 3),
    gemini("gemini-4-hydrogen-tiered-xhigh", "Gemini Hydrogen (XHigh)", 100),
    gemini("gemini-4-hydrogen-sonar", undefined, 1),
    gemini("gemini-3.8-flash-tiered", undefined, 3),
    gemini("gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", 1),
    gemini("gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite", 1),
    gemini("gemini-3-flash", "Gemini 3 Flash", 3),
    gemini("gemini-2.5-flash", "Gemini 3.5 Flash Lite", 1),
    gemini("gemini-2.5-flash-lite", "Gemini 3.5 Flash Lite", 1),
    gemini("gemini-2.5-flash-thinking", "Gemini 3.5 Flash Lite", 1),
    gemini("gemini-4-carbon-disabled", "Gemini Carbon", 2, { disabled: true, tagTitle: "Paid plan" }),
    gemini("gemini-4-neon-disabled", "Gemini Neon", 2, { disabled: true, tagTitle: "Paid plan" }),
    gemini("claude-opus-5-5-disabled", "Claude Opus 5.5", 2, { disabled: true, tagTitle: "Paid plan" }),
    gemini("claude-sonnet-5-5-disabled", "Claude Sonnet 5.5", 2, { disabled: true, tagTitle: "Paid plan" }),
  ]
  const models = Object.fromEntries(entries.map((entry) => [entry.key, entry.value]))
  Object.assign(models, {
    "gemini-3.1-flash-image": { displayName: "Gemini 3.1 Flash Image", supportsImages: true, maxTokens: 65_536, maxOutputTokens: 65_536 },
    "gemini-nano-banana-3": { displayName: "Nano Banana 3", supportsImages: true, maxTokens: 131_072, maxOutputTokens: 65_536 },
    tab_flash_lite_preview: { maxTokens: 16_384, maxOutputTokens: 4_096 },
    tab_jump_flash_lite_preview: { maxTokens: 16_384, maxOutputTokens: 4_096 },
  })
  return {
    models,
    defaultAgentModelId: "gemini-helium-high",
    agentModelSorts: [
      {
        displayName: "Recommended",
        groups: [
          {
            modelIds: [
              "gemini-helium-high",
              "gemini-helium-xhigh",
              "gemini-helium-medium",
              "gemini-helium-low",
              "gemini-4-hydrogen-high",
              "gemini-4-hydrogen-xhigh",
              "gemini-4-hydrogen-medium",
              "gemini-4-hydrogen-low",
            ],
          },
        ],
      },
    ],
    imageGenerationModelIds: ["gemini-nano-banana-3", "gemini-3.1-flash-image"],
    groupedModels: {
      "gemini-helium": {
        displayName: "Gemini Helium",
        supportedThinkingLevels: [
          { thinkingSuffix: "low", thinkingDisplayName: "Low" },
          { thinkingSuffix: "medium", thinkingDisplayName: "Medium" },
          { thinkingSuffix: "high", thinkingDisplayName: "High" },
          { thinkingSuffix: "xhigh", thinkingDisplayName: "Extra High" },
        ],
      },
      "gemini-4-hydrogen": {
        displayName: "Gemini Hydrogen",
        supportedThinkingLevels: [
          { thinkingSuffix: "low", thinkingDisplayName: "Low" },
          { thinkingSuffix: "medium", thinkingDisplayName: "Medium" },
          { thinkingSuffix: "high", thinkingDisplayName: "High" },
          { thinkingSuffix: "xhigh", thinkingDisplayName: "Extra High" },
        ],
      },
    },
  }
}

const generationUrl = (model: string, streaming = false) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:${streaming ? "streamGenerateContent?alt=sse" : "generateContent"}`

describe("antigravityModelsFromApi", () => {
  test("keeps the newest chat models, groups effort levels, and hides unsupported entries", () => {
    const models = antigravityModelsFromApi(payload())
    const chat = models.filter((model) => model.type !== "image")
    expect(chat.map((model) => model.id)).toEqual([
      "antigravity-gemini-helium",
      "antigravity-gemini-4-hydrogen",
      "antigravity-gemini-3-flash",
      "antigravity-gemini-3.1-flash-lite",
      "antigravity-gemini-3.5-flash-lite",
      "antigravity-gemini-3.8-flash-tiered",
      "antigravity-gemini-4-hydrogen-sonar",
    ])
    expect(chat.some((model) => /gemini-3-pro|gemini-3\.1-pro|claude|carbon|neon|nano-banana|flash-image|tab_/i.test(model.id))).toBe(false)

    const helium = chat[0]!
    expect(helium.name).toBe("Gemini Helium (Antigravity)")
    expect(helium.modelID).toBe("antigravity-gemini-helium")
    expect(helium.package).toBe("@hadrycode/ai/providers/google")
    expect(helium.limit).toEqual({ context: 1_048_576, output: 262_144 })
    expect(helium.settings).toEqual({ thinkingConfig: { includeThoughts: true, thinkingLevel: "high" } })
    expect(helium.variants.map((variant) => variant.id)).toEqual(["low", "medium", "high", "xhigh"])
    expect(helium.variants.map((variant) => variant.settings)).toEqual(
      ["low", "medium", "high", "xhigh"].map((level) => ({
        thinkingConfig: { includeThoughts: true, thinkingLevel: level },
      })),
    )

    const hydrogen = chat[1]!
    expect(hydrogen.name).toBe("Gemini Hydrogen (Antigravity)")
    expect(hydrogen.variants.map((variant) => variant.id)).toEqual(["low", "medium", "high", "xhigh"])

    const flash = chat.find((model) => model.id === "antigravity-gemini-3.5-flash-lite")!
    expect(flash.name).toBe("Gemini 3.5 Flash Lite (Antigravity)")
    expect(flash.variants).toEqual([])
    expect(flash.limit.output).toBe(65_535)

    const sonar = chat.find((model) => model.id === "antigravity-gemini-4-hydrogen-sonar")!
    expect(sonar.name).toBe("Gemini Hydrogen Sonar (Antigravity)")
    expect(sonar.modelID).toBe("antigravity-gemini-4-hydrogen-sonar")

    const flash38 = chat.find((model) => model.id === "antigravity-gemini-3.8-flash-tiered")!
    expect(flash38.name).toBe("Gemini 3.8 Flash (Antigravity)")
  })

  test("exposes the account's image-generation models as image-only tool models", () => {
    const payloadWithDisabledImage = payload() as { imageGenerationModelIds: string[]; models: Record<string, unknown> }
    payloadWithDisabledImage.models["gemini-nano-banana-old"] = { displayName: "Nano Banana Old", disabled: true }
    payloadWithDisabledImage.imageGenerationModelIds.push("gemini-nano-banana-old", "missing-image-model")

    const images = antigravityModelsFromApi(payloadWithDisabledImage).filter((model) => model.type === "image")
    expect(images.map((model) => model.id)).toEqual([
      "antigravity-gemini-nano-banana-3",
      "antigravity-gemini-3.1-flash-image",
    ])
    expect(images[0]).toMatchObject({
      type: "image",
      name: "Nano Banana 3 (Antigravity)",
      package: "@hadrycode/ai/providers/google/images",
      capabilities: { tools: false, input: ["text", "image"], output: ["image"] },
      variants: [],
      limit: { context: 131_072, output: 65_536 },
      enabled: true,
    })
    expect(images[1]).toMatchObject({
      type: "image",
      name: "Gemini 3.1 Flash Image (Antigravity)",
      package: "@hadrycode/ai/providers/google/images",
      limit: { context: 65_536, output: 65_536 },
    })
  })

  test("discovers new grouped families and non-thinking chat models without code changes", () => {
    const live = payload() as {
      models: Record<string, unknown>
      groupedModels: Record<string, unknown>
    }
    live.models["gemini-5-nebula-low"] = {
      displayName: "Gemini 5 Nebula (Low)",
      supportsThinking: true,
      thinkingLevel: 1,
      maxTokens: 2_000_000,
      maxOutputTokens: 131_072,
    }
    live.models["gemini-5-nebula-high"] = {
      displayName: "Gemini 5 Nebula (High)",
      supportsThinking: true,
      thinkingLevel: 3,
      maxTokens: 2_000_000,
      maxOutputTokens: 131_072,
    }
    live.models["gemini-5-fast"] = {
      displayName: "Gemini 5 Fast",
      maxTokens: 500_000,
      maxOutputTokens: 32_000,
    }
    live.groupedModels["gemini-5-nebula"] = {
      displayName: "Gemini 5 Nebula",
      supportedThinkingLevels: [{ thinkingSuffix: "low" }, { thinkingSuffix: "high" }, { thinkingSuffix: "ultra" }],
    }

    const models = antigravityModelsFromApi(live)
    const chat = models.filter((model) => model.type !== "image")
    const nebula = chat.find((model) => model.id === "antigravity-gemini-5-nebula")
    expect(nebula).toMatchObject({
      name: "Gemini 5 Nebula (Antigravity)",
      limit: { context: 2_000_000, output: 131_072 },
    })
    expect(nebula?.variants.map((variant) => variant.id)).toEqual(["low", "high"])
    expect(chat.some((model) => model.id === "antigravity-gemini-5-nebula-low")).toBe(false)
    expect(chat.find((model) => model.id === "antigravity-gemini-5-fast")).toMatchObject({
      name: "Gemini 5 Fast (Antigravity)",
      variants: [],
      limit: { context: 500_000, output: 32_000 },
    })

    // A later payload without the new family drops it from the catalog instead of retaining stale models.
    const removed = antigravityModelsFromApi(payload())
    expect(removed.some((model) => model.id === "antigravity-gemini-5-nebula")).toBe(false)
    expect(removed.some((model) => model.id === "antigravity-gemini-5-fast")).toBe(false)
  })

  test("returns no models for an empty payload", () => {
    expect(antigravityModelsFromApi({})).toEqual([])
  })
})

describe("antigravityModels", () => {
  test("fallback catalog matches the live families and never resurrects removed models", () => {
    const ids = antigravityModels().map((model) => model.id)
    expect(ids).toContain("antigravity-gemini-helium")
    expect(ids).toContain("antigravity-gemini-4-hydrogen")
    expect(ids).toContain("antigravity-gemini-3.8-flash-tiered")
    expect(ids).toContain("antigravity-gemini-nano-banana-3")
    expect(ids).toContain("antigravity-gemini-3.1-flash-image")
    expect(ids.some((id) => /gemini-3-pro|gemini-3\.1-pro|claude|carbon|neon/.test(id))).toBe(false)
  })
})

describe("resolveAntigravityModel", () => {
  test("defaults grouped families to their high effort key and keeps explicit level keys intact", () => {
    expect(resolveAntigravityModel("antigravity-gemini-helium")).toEqual({
      actualModel: "gemini-helium",
      thinkingLevel: "high",
      isThinkingModel: true,
    })
    expect(resolveAntigravityModel("antigravity-gemini-4-hydrogen-low")).toEqual({
      actualModel: "gemini-4-hydrogen-low",
      thinkingLevel: "low",
      isThinkingModel: true,
    })
    expect(resolveAntigravityModel("antigravity-gemini-4-hydrogen-sonar")).toEqual({
      actualModel: "gemini-4-hydrogen-sonar",
      thinkingLevel: "low",
      isThinkingModel: true,
    })
  })

  test("unwraps catalog ids for flash families", () => {
    expect(resolveAntigravityModel("antigravity-gemini-3.8-flash-tiered")).toEqual({
      actualModel: "gemini-3.8-flash-tiered",
      thinkingLevel: "low",
      isThinkingModel: true,
    })
  })

  test("routes a newly discovered grouped family through its suffix keys", () => {
    const live = payload() as { models: Record<string, unknown>; groupedModels: Record<string, unknown> }
    for (const level of ["low", "high"]) {
      live.models[`gemini-5-nebula-${level}`] = {
        displayName: `Gemini 5 Nebula (${level})`,
        supportsThinking: true,
        maxTokens: 1_000_000,
        maxOutputTokens: 65_536,
      }
    }
    live.groupedModels["gemini-5-nebula"] = {
      displayName: "Gemini 5 Nebula",
      supportedThinkingLevels: [{ thinkingSuffix: "low" }, { thinkingSuffix: "high" }],
    }
    antigravityModelsFromApi(live)

    expect(resolveAntigravityModel("antigravity-gemini-5-nebula")).toEqual({
      actualModel: "gemini-5-nebula",
      thinkingLevel: "high",
      isThinkingModel: true,
    })
    const result = transformAntigravityRequest({
      url: generationUrl("antigravity-gemini-5-nebula", true),
      headers: new Headers({ "content-type": "application/json" }),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "hello" }] }],
        generationConfig: { thinkingConfig: { includeThoughts: true, thinkingLevel: "low" } },
      }),
      token: "test-token",
      projectId: "project-1",
    })
    const parsed = JSON.parse(result.body) as { model: string; request: Record<string, unknown> }
    expect(parsed.model).toBe("gemini-5-nebula-low")
    expect((parsed.request.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
      includeThoughts: true,
      thinkingLevel: "low",
    })
  })

  test("keeps image models as plain non-thinking upstream keys", () => {
    expect(resolveAntigravityModel("antigravity-gemini-nano-banana-3")).toEqual({
      actualModel: "gemini-nano-banana-3",
      isThinkingModel: false,
    })
    expect(resolveAntigravityModel("antigravity-gemini-3.1-flash-image")).toEqual({
      actualModel: "gemini-3.1-flash-image",
      isThinkingModel: false,
    })
  })
})

describe("transformAntigravityRequest", () => {
  const transform = (model: string, body: Record<string, unknown>, streaming = false) =>
    transformAntigravityRequest({
      url: generationUrl(model, streaming),
      headers: new Headers({ "content-type": "application/json", "x-goog-api-key": "test-key" }),
      body: JSON.stringify(body),
      token: "test-token",
      projectId: "project-1",
    })

  const message = (extra: Record<string, unknown> = {}) => ({
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
    ...extra,
  })

  test("uses the selected effort suffix and thinking level for grouped families", () => {
    const selected = transform(
      "antigravity-gemini-helium",
      message({ generationConfig: { thinkingConfig: { includeThoughts: true, thinkingLevel: "xhigh" } } }),
      true,
    )
    expect(selected.url).toBe("https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse")
    expect(selected.headers.get("authorization")).toBe("Bearer test-token")
    expect(selected.headers.get("x-goog-api-key")).toBeNull()
    const parsed = JSON.parse(selected.body) as { project: string; model: string; request: Record<string, unknown> }
    expect(parsed.project).toBe("project-1")
    expect(parsed.model).toBe("gemini-helium-xhigh")
    expect(parsed.request.generationConfig).toEqual({
      thinkingConfig: { includeThoughts: true, thinkingLevel: "xhigh" },
    })
  })

  test("defaults grouped families without a thinking config to the high upstream key", () => {
    const result = transform("antigravity-gemini-4-hydrogen", message())
    const parsed = JSON.parse(result.body) as { model: string; request: Record<string, unknown> }
    expect(parsed.model).toBe("gemini-4-hydrogen-high")
    expect(parsed.request.generationConfig).toEqual({
      thinkingConfig: { includeThoughts: true, thinkingLevel: "high" },
    })
  })

  test("forwards flat 3.8 Flash and Sonar keys with the Gemini thinking level", () => {
    const flash = JSON.parse(transform("antigravity-gemini-3.8-flash-tiered", message()).body) as {
      model: string
      request: { generationConfig: { thinkingConfig: Record<string, unknown> } }
    }
    expect(flash.model).toBe("gemini-3.8-flash-tiered")
    expect(flash.request.generationConfig.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: "low" })

    const sonar = JSON.parse(transform("antigravity-gemini-4-hydrogen-sonar", message()).body) as {
      model: string
      request: { generationConfig: { thinkingConfig: Record<string, unknown> } }
    }
    expect(sonar.model).toBe("gemini-4-hydrogen-sonar")
    expect(sonar.request.generationConfig.thinkingConfig).toEqual({ includeThoughts: true, thinkingLevel: "low" })
  })

  test("wraps image generation requests without adding chat thinking or system instructions", () => {
    const imageBody = {
      contents: [{ role: "user", parts: [{ text: "Draw a red circle" }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
    }
    for (const [ref, upstream] of [
      ["antigravity-gemini-nano-banana-3", "gemini-nano-banana-3"],
      ["antigravity-gemini-3.1-flash-image", "gemini-3.1-flash-image"],
    ] as const) {
      const result = transform(ref, imageBody)
      expect(result.url).toBe("https://daily-cloudcode-pa.googleapis.com/v1internal:generateContent")
      expect(result.headers.get("authorization")).toBe("Bearer test-token")
      expect(result.headers.get("x-goog-api-key")).toBeNull()
      const parsed = JSON.parse(result.body) as {
        project: string
        model: string
        request: Record<string, unknown>
        userAgent: string
      }
      expect(parsed.project).toBe("project-1")
      expect(parsed.model).toBe(upstream)
      expect(parsed.userAgent).toBe("antigravity")
      expect(parsed.request).toEqual(imageBody)
    }
  })
})

describe("transformAntigravityResponse", () => {
  test("unwraps image responses and keeps inline image parts", async () => {
    const envelope = {
      response: {
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ inlineData: { mimeType: "image/png", data: "aW1hZ2U=" } }],
            },
            finishReason: "STOP",
          },
        ],
      },
      traceId: "trace-1",
    }
    const transformed = await Effect.runPromise(
      transformAntigravityResponse(
        new Response(JSON.stringify(envelope), { headers: { "content-type": "application/json" } }),
      ),
    )
    expect(await transformed.json()).toEqual({
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ inlineData: { mimeType: "image/png", data: "aW1hZ2U=" } }],
          },
          finishReason: "STOP",
        },
      ],
    })
  })
})
