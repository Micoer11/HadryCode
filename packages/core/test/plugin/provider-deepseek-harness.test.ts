import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Agent } from "@hadrycode/core/agent"
import { Credential } from "@hadrycode/core/credential"
import { Integration } from "@hadrycode/core/integration"
import { Model } from "@hadrycode/core/model"
import { Plugin } from "@hadrycode/core/plugin"
import { PluginHooks } from "@hadrycode/core/plugin/hooks"
import { PluginHost } from "@hadrycode/core/plugin/host"
import { Session } from "@hadrycode/core/session"
import {
  DeepSeekHarnessPlugin,
  deepseekHarnessModelsFromApi,
} from "@hadrycode/core/plugin/provider/deepseek-harness"
import { ProviderPlugins } from "@hadrycode/core/plugin/provider"
import { Provider } from "@hadrycode/core/provider"
import { drain } from "../lib/clock"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const providerID = Provider.ID.make("deepseek-harness")
const integrationID = Integration.ID.make("deepseek-harness")
const methodID = Integration.MethodID.make("deepseek-harness-oauth")

const platformHeader =
  ({ darwin: "desktop-mac", win32: "desktop-win", linux: "desktop-linux" } as Record<string, string>)[process.platform] ??
  `desktop-${process.platform}`

const entry = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name: `Model ${id}`,
  context_window: 256_000,
  max_output_tokens: 32_000,
  input_modalities: ["text", "image"],
  output_modalities: ["text"],
  api_capabilities: { anthropic_messages: {} },
  ...overrides,
})

describe("deepseekHarnessModelsFromApi", () => {
  test("maps usable listing entries and ignores version gating", () => {
    const models = deepseekHarnessModelsFromApi({
      data: [
        entry("deepseek-v4.1-flash"),
        entry("future-model", {
          name: "Future Model",
          context_window: 1_000_000,
          max_output_tokens: 384_000,
          input_modalities: ["image", "audio", "text"],
          client_requirements: { "deepseek-harness": { min_version: "99.0.0" } },
        }),
      ],
    })
    expect(models.map((model) => model.id)).toEqual(["deepseek-v4.1-flash", "future-model"])
    expect(models[0]).toMatchObject({
      providerID,
      name: "Model deepseek-v4.1-flash",
      package: "@hadrycode/ai/providers/deepseek-harness",
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      limit: { context: 256_000, output: 32_000 },
      status: "active",
      enabled: true,
    })
    expect(models[1]?.capabilities.input).toEqual(["image", "text"])
    expect(models[1]?.limit).toEqual({ context: 1_000_000, output: 384_000 })
  })

  test("uses defaults for absent optional fields", () => {
    const models = deepseekHarnessModelsFromApi({
      data: [
        {
          id: "bare",
          api_capabilities: { anthropic_messages: {} },
        },
      ],
    })
    expect(models[0]?.name).toBe("bare")
    expect(models[0]?.capabilities.input).toEqual(["text"])
    expect(models[0]?.limit).toEqual({ context: 128_000, output: 8_192 })
  })

  test("skips unusable, duplicate, and malformed entries", () => {
    const models = deepseekHarnessModelsFromApi({
      data: [
        entry("no-declared-messages", { api_capabilities: {} }),
        entry("messages-not-object", { api_capabilities: { anthropic_messages: [] } }),
        entry("no-text-output", { output_modalities: ["image"] }),
        entry("bad-output-list", { output_modalities: null }),
        entry("no-inputs", { input_modalities: [] }),
        entry("bad-input-list", { input_modalities: null }),
        entry("bad-context", { context_window: 0 }),
        entry("fractional-context", { context_window: 1.5 }),
        entry("null-output", { max_output_tokens: null }),
        entry("deepseek-v4.1-flash"),
        entry("deepseek-v4.1-flash", { name: "Duplicate" }),
        "not-an-object",
        { id: "", api_capabilities: { anthropic_messages: {} } },
      ],
    })
    expect(models.map((model) => model.id)).toEqual(["deepseek-v4.1-flash"])
    expect(models[0]?.name).toBe("Model deepseek-v4.1-flash")
  })

  test("rejects payloads without a data array", () => {
    expect(deepseekHarnessModelsFromApi(undefined)).toEqual([])
    expect(deepseekHarnessModelsFromApi({ data: undefined })).toEqual([])
    expect(deepseekHarnessModelsFromApi({ data: {} })).toEqual([])
  })
})

const platformInit = (body: Record<string, unknown>) => {
  const authorize = new URL("https://platform.deepseek.com/dsh/authorize")
  authorize.searchParams.set("state", String(body.state))
  authorize.searchParams.set("redirect_uri", String(body.redirect_uri))
  authorize.searchParams.set("code_challenge", String(body.code_challenge))
  return Response.json({
    code: 0,
    data: {
      biz_code: 0,
      biz_data: { authorize_url: authorize.href, authorize_id: "authorize-1", expires_in: 600 },
    },
  })
}

const platformExchange = () =>
  Response.json({
    code: 0,
    data: {
      biz_code: 0,
      biz_data: {
        token: "harness-account-token",
        authorized_url: "https://platform.deepseek.com/dsh/authorized",
        user: { id: "user-1", name: "DeepSeek Tester", email: "tester@example.com" },
      },
    },
  })

const fixture = Effect.fn(function* () {
  const requests: Array<{ url: string; method: string; headers: Headers; body: string }> = []
  const state: { modelsPayload: unknown; failModels: boolean; modelsRequests: number } = {
    modelsPayload: { data: [entry("model-a"), entry("model-b")] },
    failModels: false,
    modelsRequests: 0,
  }
  const http = HttpClient.make((request) =>
    Effect.gen(function* () {
      const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
      const body = yield* Effect.promise(() => web.text())
      requests.push({ url: web.url, method: web.method, headers: web.headers, body })
      const respond = (response: Response) => HttpClientResponse.fromWeb(request, response)
      if (web.url === "https://platform.deepseek.com/auth-api/v0/dsh/auth_init") {
        return respond(platformInit(JSON.parse(body) as Record<string, unknown>))
      }
      if (web.url === "https://platform.deepseek.com/auth-api/v0/dsh/auth_exchange") {
        return respond(platformExchange())
      }
      if (web.url === "https://api.deepseek.com/models") {
        state.modelsRequests++
        if (state.failModels) return respond(new Response("Service unavailable", { status: 503 }))
        return respond(Response.json(state.modelsPayload))
      }
      throw new Error(`Unexpected request: ${web.method} ${web.url}`)
    }),
  )
  const plugin = yield* Plugin.Service
  const host = yield* PluginHost.make(plugin)
  const boot = DeepSeekHarnessPlugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  const providers = yield* Provider.Service
  const models = yield* Model.Service
  const waitStatus = (attemptID: Integration.AttemptID) =>
    Effect.gen(function* () {
      const deadline = Date.now() + 5_000
      while (Date.now() < deadline) {
        const value = yield* integrations.oauth.status({ integrationID, attemptID })
        if (value.status !== "pending") return value
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))
      }
      return yield* integrations.oauth.status({ integrationID, attemptID })
    })
  const connect = Effect.fn(function* (input: { code?: string; state?: string } = {}) {
    const attempt = yield* integrations.oauth.connect({ integrationID, methodID })
    const url = new URL(attempt.url)
    const callback = new URL(url.searchParams.get("redirect_uri") ?? "")
    callback.searchParams.set("state", input.state ?? url.searchParams.get("state") ?? "")
    callback.searchParams.set("code", input.code ?? "auth-code")
    return { attempt, url, callback }
  })
  const providerModels = Effect.gen(function* () {
    const available = yield* models.available()
    return available.filter((model) => model.providerID === providerID)
  })
  return {
    state,
    requests,
    integrations,
    credentials,
    providers,
    models,
    boot,
    connect,
    waitStatus,
    providerModels,
  }
})

describe("DeepSeekHarnessPlugin", () => {
  it.effect("is registered alongside the other provider plugins", () =>
    Effect.gen(function* () {
      expect(ProviderPlugins).toContain(DeepSeekHarnessPlugin)
    }),
  )

  it.effect("signs in through the loopback flow and exposes the account model listing", () =>
    Effect.gen(function* () {
      const test = yield* fixture()
      yield* test.boot
      const login = yield* test.connect()
      expect(login.url.origin + login.url.pathname).toBe("https://platform.deepseek.com/dsh/authorize")

      const page = yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
      expect(page.status).toBe(200)
      expect(yield* Effect.promise(() => page.text())).toContain("Authorization successful")
      expect((yield* test.waitStatus(login.attempt.attemptID)).status).toBe("complete")

      const initRequest = test.requests.find((request) => request.url.endsWith("/auth_init"))
      expect(initRequest?.headers.get("x-client-platform")).toBe(platformHeader)
      expect(initRequest?.headers.get("x-client-version")).toBe("0.2.1-rc.2")
      expect(initRequest?.headers.get("x-client-locale")).toBe("en_US")
      expect(initRequest?.headers.get("x-client-bundle-id")).toBe("")
      expect(initRequest?.headers.get("user-agent")).toContain("deepseek-harness/0.2.1-rc.2")
      const initBody = JSON.parse(initRequest?.body ?? "{}") as Record<string, string>
      expect(initBody).toMatchObject({
        code_challenge_method: "S256",
        redirect_uri: "http://127.0.0.1:51123/oauth/callback",
        locale: "en_US",
        login_source: "desktop",
      })
      expect(initBody.code_challenge).toHaveLength(43)
      expect(initBody.state.length).toBeGreaterThanOrEqual(32)

      const exchangeRequest = test.requests.find((request) => request.url.endsWith("/auth_exchange"))
      const exchangeBody = JSON.parse(exchangeRequest?.body ?? "{}") as Record<string, string>
      expect(exchangeBody).toMatchObject({
        code: "auth-code",
        redirect_uri: "http://127.0.0.1:51123/oauth/callback",
        device_model: `${process.platform}-${process.arch}`,
      })
      expect(exchangeBody.os_version.startsWith(`${process.platform} `)).toBe(true)
      expect(exchangeBody.device_id).toMatch(/^[0-9a-f-]{36}$/)
      const challenge = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(exchangeBody.code_verifier)),
      )
      expect(Buffer.from(challenge).toString("base64url")).toBe(initBody.code_challenge)

      const saved = (yield* test.credentials.list(integrationID))[0]
      if (saved?.value.type !== "oauth") throw new Error("Expected an OAuth credential")
      expect(saved.label).toBe("tester@example.com")
      expect(saved.value.access).toBe("harness-account-token")
      expect(saved.value.refresh).toBe("harness-account-token")
      expect(saved.value.methodID).toBe(methodID)
      expect(saved.value.expires).toBeGreaterThan(Date.now())
      expect(saved.value.metadata).toEqual({
        deviceId: exchangeBody.device_id,
        userId: "user-1",
        email: "tester@example.com",
        name: "DeepSeek Tester",
      })

      yield* drain
      const provider = yield* test.providers.get(providerID)
      expect(provider).toMatchObject({
        id: providerID,
        integrationID,
        name: "DeepSeek Harness",
        activation: "auto",
        package: "@hadrycode/ai/providers/deepseek-harness",
        headers: { "x-deepseek-harness-user-id": "user-1" },
      })
      expect((yield* test.integrations.get(integrationID))?.name).toBe("DeepSeek Harness")
      expect((yield* test.integrations.get(integrationID))?.methods).toContainEqual({
        id: methodID,
        type: "oauth",
        label: "Sign in with DeepSeek Harness",
      })
      expect((yield* test.providerModels).map((model) => model.id)).toEqual(["model-a", "model-b"])

      const listingRequest = test.requests.find((request) => request.url === "https://api.deepseek.com/models")
      expect(listingRequest?.headers.get("x-dsh-auth-token")).toBe("harness-account-token")
      expect(listingRequest?.headers.get("accept")).toBe("application/json")
      expect(listingRequest?.headers.get("x-client-platform")).toBe(platformHeader)
    }),
  )

  it.effect("rejects a callback with an unexpected state without issuing a credential", () =>
    Effect.gen(function* () {
      const test = yield* fixture()
      yield* test.boot
      const login = yield* test.connect({ state: "attacker-state" })
      const page = yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
      expect(page.status).toBe(400)
      expect(yield* Effect.promise(() => page.text())).toContain("Invalid OAuth state")
      expect((yield* test.waitStatus(login.attempt.attemptID)).status).toBe("failed")
      expect(yield* test.credentials.list(integrationID)).toEqual([])
      expect(test.requests.some((request) => request.url.endsWith("/auth_exchange"))).toBe(false)
    }),
  )

  it.effect("refreshes the model listing in the background, adding and removing models", () =>
    Effect.gen(function* () {
      const test = yield* fixture()
      yield* test.boot
      const login = yield* test.connect()
      const page = yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
      expect(page.status).toBe(200)
      expect((yield* test.waitStatus(login.attempt.attemptID)).status).toBe("complete")
      yield* drain
      expect((yield* test.providerModels).map((model) => model.id)).toEqual(["model-a", "model-b"])

      const before = test.state.modelsRequests
      test.state.modelsPayload = { data: [entry("model-b", { name: "Model B renamed" }), entry("model-c")] }
      yield* TestClock.adjust("60 seconds")
      yield* drain
      expect(test.state.modelsRequests).toBeGreaterThan(before)
      const refreshed = yield* test.providerModels
      expect(refreshed.map((model) => model.id)).toEqual(["model-b", "model-c"])
      expect(refreshed[0]?.name).toBe("Model B renamed")

      const failingStart = test.state.modelsRequests
      test.state.failModels = true
      test.state.modelsPayload = { data: [entry("model-d")] }
      yield* TestClock.adjust("60 seconds")
      yield* drain
      expect(test.state.modelsRequests).toBeGreaterThan(failingStart)
      expect((yield* test.providerModels).map((model) => model.id)).toEqual(["model-b", "model-c"])

      const emptyStart = test.state.modelsRequests
      test.state.failModels = false
      test.state.modelsPayload = { data: [] }
      yield* TestClock.adjust("60 seconds")
      yield* drain
      expect(test.state.modelsRequests).toBeGreaterThan(emptyStart)
      expect((yield* test.providerModels).map((model) => model.id)).toEqual(["model-b", "model-c"])

      test.state.modelsPayload = { data: [entry("model-e")] }
      yield* TestClock.adjust("60 seconds")
      yield* drain
      expect((yield* test.providerModels).map((model) => model.id)).toEqual(["model-e"])
    }),
  )

  it.effect("keeps the harness User-Agent and removes app session headers from inference requests", () =>
    Effect.gen(function* () {
      const test = yield* fixture()
      yield* test.boot
      const hooks = yield* PluginHooks.Service
      const event = yield* hooks.trigger("session", "http.request", {
        sessionID: Session.ID.make("ses_test"),
        agent: Agent.ID.make("build"),
        model: Model.Ref.make({ providerID, id: Model.ID.make("deepseek-v4.1-flash") }),
        kind: "primary",
        request: new Request("https://api.deepseek.com/chat/completions", {
          method: "POST",
          headers: {
            "user-agent": "hadrycode/local/2.0.0/desktop",
            "x-opencode-session-id": "ses_test",
            "x-opencode-parent-session-id": "ses_parent",
            "x-opencode-project": "prj_test",
            "x-opencode-session": "ses_test",
            "x-opencode-client": "hadrycode",
            "x-session-affinity": "ses_test",
            "x-session-id": "ses_test",
            "x-parent-session-id": "ses_parent",
            "x-deepseek-harness-user-id": "user-1",
            authorization: "Bearer harness-account-token",
          },
          body: JSON.stringify({ messages: [] }),
        }),
      })
      expect(event.request.headers.get("user-agent")).toBe(
        "deepseek-harness/0.2.1-rc.2 (+https://github.com/deepseek-ai/deepseek-harness)",
      )
      for (const name of event.request.headers.keys()) {
        expect(name.startsWith("x-opencode-")).toBe(false)
        expect(name.startsWith("x-session-")).toBe(false)
      }
      expect(event.request.headers.has("x-parent-session-id")).toBe(false)
      expect(event.request.headers.get("x-deepseek-harness-user-id")).toBe("user-1")
      expect(event.request.headers.get("authorization")).toBe("Bearer harness-account-token")
    }),
  )
})
