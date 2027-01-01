import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { ai } from "../../src/effect.js"
import { DeepSeekHarness } from "../../src/providers.js"
import { LLMClient } from "../../src/route.js"
import { it } from "../lib/effect.js"
import { dynamicResponse } from "../lib/http.js"
import { sseEvents } from "../lib/sse.js"

const platformHeader =
  ({ darwin: "desktop-mac", win32: "desktop-win", linux: "desktop-linux" } as Record<string, string>)[process.platform] ??
  `desktop-${process.platform}`

const model = (headers?: Record<string, string>) =>
  DeepSeekHarness.configure({
    apiKey: "account-token",
    headers: { "x-deepseek-harness-user-id": "user-1", ...headers },
  }).model("deepseek-v4.1-flash")

const anthropicStream = () =>
  sseEvents(
    {
      type: "message_start",
      message: {
        id: "msg_fixture",
        role: "assistant",
        model: "deepseek-v4.1-flash",
        content: [],
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  )

describe("DeepSeek Harness provider", () => {
  it.effect("sends Messages requests with the account token and harness client headers", () =>
    Effect.gen(function* () {
      const captured: { url?: string; headers?: Record<string, string>; body?: unknown } = {}
      const response = yield* LLMClient.generate(ai.request({ model: model(), prompt: "Hello" })).pipe(
        Effect.provide(
          dynamicResponse((input) =>
            Effect.sync(() => {
              captured.url = input.request.url
              captured.headers = input.request.headers
              captured.body = JSON.parse(input.text)
              return input.respond(anthropicStream(), { headers: { "content-type": "text/event-stream" } })
            }),
          ),
        ),
      )
      expect(response.text).toBe("Hello")
      expect(captured.url).toBe("https://api.deepseek.com/anthropic/v1/messages")
      expect(captured.headers).toMatchObject({
        "anthropic-version": "2023-06-01",
        "x-dsh-auth-token": "account-token",
        "x-client-platform": platformHeader,
        "x-client-version": "0.2.1-rc.2",
        "x-client-locale": "en_US",
        "x-client-bundle-id": "",
        "user-agent": "deepseek-harness/0.2.1-rc.2 (+https://github.com/deepseek-ai/deepseek-harness)",
        "x-deepseek-harness-user-id": "user-1",
      })
      expect(captured.headers?.["x-api-key"]).toBeUndefined()
      expect(captured.headers?.authorization).toBeUndefined()
      expect(captured.headers?.["x-client-timezone-offset"]).toBe(String(-new Date().getTimezoneOffset() * 60))
      expect(captured.body).toMatchObject({
        model: "deepseek-v4.1-flash",
        stream: true,
        messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
      })
    }),
  )

  it.effect("lets provider headers override client defaults and respects a custom endpoint", () =>
    Effect.gen(function* () {
      const captured: { url?: string; headers?: Record<string, string> } = {}
      yield* LLMClient.generate(
        ai.request({
          model: DeepSeekHarness.configure({
            apiKey: "account-token",
            baseURL: "https://gateway.example/anthropic/v1/",
            headers: { "x-client-version": "custom-version", "x-deepseek-harness-user-id": "user-2" },
          }).model("deepseek-v4.1-flash"),
          prompt: "Hello",
        }),
      ).pipe(
        Effect.provide(
          dynamicResponse((input) =>
            Effect.sync(() => {
              captured.url = input.request.url
              captured.headers = input.request.headers
              return input.respond(anthropicStream(), { headers: { "content-type": "text/event-stream" } })
            }),
          ),
        ),
      )
      expect(captured.url).toBe("https://gateway.example/anthropic/v1/messages")
      expect(captured.headers).toMatchObject({
        "x-client-version": "custom-version",
        "x-deepseek-harness-user-id": "user-2",
        "x-dsh-auth-token": "account-token",
      })
    }),
  )

  it.effect("supports the package model entrypoint and exposes the harness provider id", () =>
    Effect.gen(function* () {
      expect(DeepSeekHarness.id).toBe("deepseek-harness")
      const captured: { headers?: Record<string, string> } = {}
      yield* LLMClient.generate(
        ai.request({
          model: DeepSeekHarness.model("deepseek-v4.1-flash", { apiKey: "model-token" }),
          prompt: "Hello",
        }),
      ).pipe(
        Effect.provide(
          dynamicResponse((input) =>
            Effect.sync(() => {
              captured.headers = input.request.headers
              return input.respond(anthropicStream(), { headers: { "content-type": "text/event-stream" } })
            }),
          ),
        ),
      )
      expect(captured.headers?.["x-dsh-auth-token"]).toBe("model-token")
    }),
  )
})
