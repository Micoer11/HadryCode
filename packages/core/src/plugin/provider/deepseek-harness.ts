import type { IntegrationOAuthMethodRegistration } from "@hadrycode/plugin/effect/integration"
import { define } from "@hadrycode/plugin/effect/plugin"
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { arch, platform, release } from "node:os"
import { Deferred, Effect, Schedule, Semaphore, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import type { ConnectionInfo } from "@hadrycode/client"
import { Bus } from "../../bus.js"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { IntegrationConnection } from "../../integration/connection.js"
import { Model } from "../../model.js"
import { OauthCallbackPage } from "../../oauth/page.js"
import { Provider } from "../../provider.js"

const providerID = Provider.ID.make("deepseek-harness")
const integrationID = Integration.ID.make("deepseek-harness")
const methodID = Integration.MethodID.make("deepseek-harness-oauth")
const packageName = "@hadrycode/ai/providers/deepseek-harness"

const PLATFORM_ORIGIN = "https://platform.deepseek.com"
const MODELS_URL = "https://api.deepseek.com/models"
const CALLBACK_PORT = 51123
const REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}/oauth/callback`
const CLIENT_VERSION = "0.2.1-rc.2"
const USER_AGENT = `deepseek-harness/${CLIENT_VERSION} (+https://github.com/deepseek-ai/deepseek-harness)`
const DEFAULT_CONTEXT = 128_000
const DEFAULT_OUTPUT = 8_192
const FAR_FUTURE = 4_102_444_800_000

const clientPlatform = () => {
  const key = platform()

  if (key === "darwin") return "desktop-mac"
  if (key === "win32") return "desktop-win"
  if (key === "linux") return "desktop-linux"

  return `desktop-${key}`
}

const clientHeaders = (): Record<string, string> => ({
  "x-client-platform": clientPlatform(),
  "x-client-version": CLIENT_VERSION,
  "x-client-locale": "en_US",
  "x-client-timezone-offset": String(-new Date().getTimezoneOffset() * 60),
  "x-client-bundle-id": "",
  "user-agent": USER_AGENT,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const asString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined

const positiveInt = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined

const parseJsonRecord = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

// =============================================================================
// Model listing
// =============================================================================

const declaredCapacity = (value: unknown): number | undefined | false => {
  if (value === undefined) return undefined
  return positiveInt(value) ?? false
}

const listedModalities = (value: unknown): Array<"text" | "image"> | undefined => {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is "text" | "image" => item === "text" || item === "image")
}

/** Builds chat models from the account `GET /models` listing without client-version gating. */
export function deepseekHarnessModelsFromApi(payload: unknown): Model.Info[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return []
  const models: Model.Info[] = []
  const seen = new Set<string>()
  for (const row of payload.data) {
    if (!isRecord(row)) continue
    const id = asString(row.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const capabilities = isRecord(row.api_capabilities) ? row.api_capabilities : undefined
    if (!isRecord(capabilities?.anthropic_messages)) continue
    const outputs =
      row.output_modalities === undefined ? (["text"] as const) : listedModalities(row.output_modalities)
    if (!outputs?.includes("text")) continue
    const inputs =
      row.input_modalities === undefined ? (["text"] as const) : listedModalities(row.input_modalities)
    if (!inputs || inputs.length === 0) continue
    const context = declaredCapacity(row.context_window)
    const output = declaredCapacity(row.max_output_tokens)
    if (context === false || output === false) continue
    const modelID = Model.ID.make(id)
    const base = Model.Info.default(providerID, modelID)
    models.push({
      ...base,
      id: modelID,
      modelID,
      providerID,
      name: asString(row.name) ?? id,
      package: packageName,
      capabilities: { tools: true, input: inputs, output: ["text"] },
      variants: [],
      limit: { context: context ?? DEFAULT_CONTEXT, output: output ?? DEFAULT_OUTPUT },
      cost: [],
      status: "active",
      enabled: true,
    })
  }
  return models
}

/** Last-resort catalog shown before the first successful listing. */
const fallbackModels = (): Model.Info[] => {
  const modelID = Model.ID.make("deepseek-v4.1-flash")
  return [
    {
      ...Model.Info.default(providerID, modelID),
      id: modelID,
      modelID,
      providerID,
      name: "DeepSeek V4.1 Flash",
      package: packageName,
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      variants: [],
      limit: { context: 1_000_000, output: 384_000 },
      cost: [],
      status: "active",
      enabled: true,
    },
  ]
}

const fetchHarnessModels = (
  http: HttpClient.HttpClient,
  token: string,
): Effect.Effect<Model.Info[] | undefined> =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(
        HttpClientRequest.get(MODELS_URL).pipe(
          HttpClientRequest.setHeaders({
            ...clientHeaders(),
            accept: "application/json",
            "x-dsh-auth-token": token,
          }),
        ),
      )
      .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }))
    if (response.status < 200 || response.status >= 300) return undefined
    const models = deepseekHarnessModelsFromApi(parseJsonRecord(yield* response.text))
    return models.length > 0 ? models : undefined
  }).pipe(Effect.timeout("15 seconds"), Effect.catch(() => Effect.succeed(undefined)))

// =============================================================================
// OAuth
// =============================================================================

const platformCall = (
  http: HttpClient.HttpClient,
  method: "auth_init" | "auth_exchange" | "auth_cancel",
  body: Record<string, unknown>,
): Effect.Effect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const response = yield* http
      .execute(
        HttpClientRequest.post(`${PLATFORM_ORIGIN}/auth-api/v0/dsh/${method}`).pipe(
          HttpClientRequest.setHeaders({
            ...clientHeaders(),
            "content-type": "application/json",
            accept: "application/json",
          }),
          HttpClientRequest.bodyText(JSON.stringify(body), "application/json"),
        ),
      )
      .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }))
    if (response.status < 200 || response.status >= 300) return undefined
    const payload = parseJsonRecord(yield* response.text)
    if (!payload || payload.code !== 0) return undefined
    const data = isRecord(payload.data) ? payload.data : undefined
    if (!data || data.biz_code !== 0 || !isRecord(data.biz_data)) return undefined
    return data.biz_data
  }).pipe(Effect.timeout("30 seconds"), Effect.catch(() => Effect.succeed(undefined)))

const validAuthorizeUrl = (value: string): string | undefined => {
  try {
    const url = new URL(value)
    if (url.origin !== PLATFORM_ORIGIN) return undefined
    if (url.pathname !== "/dsh/authorize") return undefined
    if (url.username || url.password || url.hash) return undefined
    return url.href
  } catch {
    return undefined
  }
}

const deviceModel = () => `${platform()}-${arch()}`
const osVersion = () => `${platform()} ${release()}`

const exchangeHarnessCode = (
  http: HttpClient.HttpClient,
  input: { code: string; verifier: string; deviceId: string; existing: Credential.OAuth | undefined },
) =>
  Effect.gen(function* () {
    const payload = yield* platformCall(http, "auth_exchange", {
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: REDIRECT_URI,
      device_id: input.deviceId,
      device_model: deviceModel(),
      os_version: osVersion(),
    })
    if (!payload) return yield* Effect.fail(new Error("DeepSeek Harness sign-in exchange failed. Please try again."))
    const token = asString(payload.token)
    if (!token || !/^[\x21-\x7e]+$/.test(token))
      return yield* Effect.fail(new Error("DeepSeek Harness sign-in returned no usable account token."))
    const user = isRecord(payload.user) ? payload.user : undefined
    const email = asString(user?.email)
    const name = asString(user?.name) ?? asString(user?.display_name)
    const userId = asString(user?.id) ?? asString(input.existing?.metadata?.userId) ?? randomUUID()
    return Credential.OAuth.make({
      type: "oauth",
      methodID,
      access: token,
      refresh: token,
      expires: FAR_FUTURE,
      metadata: {
        deviceId: input.deviceId,
        userId,
        ...(email ? { email } : {}),
        ...(name ? { name } : {}),
      },
    })
  })

const authorizeHarness = (
  http: HttpClient.HttpClient,
  deviceIdFor: () => Effect.Effect<{ existing: Credential.OAuth | undefined; deviceId: string }>,
) =>
  Effect.gen(function* () {
    const verifier = randomBytes(32).toString("base64url")
    const state = randomBytes(32).toString("base64url")
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    const code = yield* Deferred.make<string, Error>()
    const { createServer } = yield* Effect.promise(() => import("node:http"))
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", `http://127.0.0.1:${CALLBACK_PORT}`)
      if (url.pathname !== "/oauth/callback") {
        response.writeHead(404).end()
        return
      }
      const returnedStates = url.searchParams.getAll("state")
      const returnedCodes = url.searchParams.getAll("code")
      const stateBytes = returnedStates[0] ?? ""
      const validState =
        request.method === "GET" &&
        returnedStates.length === 1 &&
        Buffer.byteLength(stateBytes) === Buffer.byteLength(state) &&
        timingSafeEqual(Buffer.from(stateBytes), Buffer.from(state))
      const value = returnedCodes[0]
      const error =
        (validState ? undefined : "Invalid OAuth state") ??
        url.searchParams.get("error_description") ??
        url.searchParams.get("error") ??
        (validState && returnedCodes.length === 1 && value ? undefined : "Missing authorization code")
      if (error) {
        Effect.runFork(Deferred.fail(code, new Error(error)))
        response
          .writeHead(400, { "Content-Type": "text/html; charset=utf-8", "cache-control": "no-store" })
          .end(OauthCallbackPage.error(error, { provider: "DeepSeek Harness" }))
        return
      }
      Effect.runFork(Deferred.succeed(code, value ?? ""))
      response
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8", "cache-control": "no-store" })
        .end(OauthCallbackPage.success({ provider: "DeepSeek Harness" }))
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => server.close()))
    yield* Effect.tryPromise({
      try: () =>
        new Promise<void>((resolve, reject) => {
          const onError = (cause: Error) => reject(cause)
          server.once("error", onError)
          server.listen(CALLBACK_PORT, "127.0.0.1", () => {
            server.off("error", onError)
            resolve()
          })
        }),
      catch: () => new Error("DeepSeek Harness sign-in needs local port 51123; close the app using it and try again."),
    })
    const init = yield* platformCall(http, "auth_init", {
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      redirect_uri: REDIRECT_URI,
      locale: "en_US",
      login_source: "desktop",
    })
    const authorizeUrl = init ? validAuthorizeUrl(asString(init.authorize_url) ?? "") : undefined
    const expiresIn = positiveInt(init?.expires_in)
    if (!init || !authorizeUrl)
      return yield* Effect.fail(new Error("DeepSeek Harness sign-in could not be started. Please try again."))
    return {
      mode: "auto" as const,
      url: authorizeUrl,
      instructions: "Complete DeepSeek sign-in in your browser. The connection finishes automatically.",
      callback: Effect.gen(function* () {
        const authCode = yield* Deferred.await(code).pipe(
          Effect.timeout(expiresIn ? `${Math.min(expiresIn, 900)} seconds` : "10 minutes"),
        )
        const identity = yield* deviceIdFor()
        return yield* exchangeHarnessCode(http, {
          code: authCode,
          verifier,
          deviceId: identity.deviceId,
          existing: identity.existing,
        })
      }),
    }
  })

// =============================================================================
// Plugin
// =============================================================================

export const DeepSeekHarnessPlugin = define({
  id: "hadrycode.provider.deepseek-harness",
  effect: Effect.fn(function* (ctx) {
    const http = yield* HttpClient.HttpClient
    const bus = yield* Bus.Service
    const loading = yield* Semaphore.make(1)
    const anonymousUserId = randomUUID()
    const current: {
      source?: ConnectionInfo
      models?: Model.Info[]
      headers?: Record<string, string>
    } = {}

    const activeOAuth = Effect.fn("DeepSeekHarnessPlugin.activeOAuth")(function* () {
      const connection = yield* ctx.integration.connection.active(integrationID)
      const resolved =
        connection?.type === "credential"
          ? yield* ctx.integration.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
          : undefined
      const value = resolved?.type === "oauth" && resolved.methodID === methodID ? resolved : undefined
      return { connection, value }
    })

    const load = Effect.fn("DeepSeekHarnessPlugin.load")(function* () {
      const { connection, value } = yield* activeOAuth()
      current.source = connection
      if (!value) {
        current.models = undefined
        current.headers = undefined
        return
      }
      current.headers = {
        "x-deepseek-harness-user-id":
          asString(value.metadata?.userId) ?? asString(value.metadata?.deviceId) ?? anonymousUserId,
      }
      const models = yield* fetchHarnessModels(http, value.access)
      if (models) current.models = models
    })

    const deviceIdFor = Effect.fn("DeepSeekHarnessPlugin.deviceId")(function* () {
      const { value } = yield* activeOAuth()
      return {
        existing: value,
        deviceId: asString(value?.metadata?.deviceId) ?? randomUUID(),
      }
    })

    const oauth = (): IntegrationOAuthMethodRegistration => ({
      integrationID,
      method: { id: methodID, type: "oauth", label: "Sign in with DeepSeek Harness" },
      authorize: () => authorizeHarness(http, deviceIdFor),
      label: (credential) => asString(credential.metadata?.email) || asString(credential.metadata?.name) || undefined,
    })

    yield* ctx.integration.transform((editor) => {
      editor.update(integrationID, (integration) => {
        integration.name = "DeepSeek Harness"
      })
      editor.method.update(oauth())
    })

    yield* load()

    yield* ctx.provider.transform((evt) => {
      evt.add({
        info: {
          id: providerID,
          integrationID,
          name: "DeepSeek Harness",
          activation: "auto",
          package: packageName,
          ...(current.headers ? { headers: current.headers } : {}),
        },
        models: current.models ?? fallbackModels(),
        ...(current.source ? { sourceConnection: current.source } : {}),
      })
    })

    const refresh = Effect.fn("DeepSeekHarnessPlugin.refresh")(function* () {
      yield* loading.withPermit(
        Effect.gen(function* () {
          const previousSource = IntegrationConnection.key(current.source)
          const previousModels = current.models
          const previousHeaders = current.headers
          yield* load()
          if (
            previousSource !== IntegrationConnection.key(current.source) ||
            JSON.stringify(previousModels) !== JSON.stringify(current.models) ||
            JSON.stringify(previousHeaders) !== JSON.stringify(current.headers)
          ) {
            yield* ctx.provider.reload()
          }
        }),
      )
    })

    yield* bus.subscribe([Credential.Event.Updated, Credential.Event.Switched]).pipe(
      Stream.runForEach(() => refresh()),
      Effect.forkScoped({ startImmediately: true }),
    )

    // The account catalog can gain or lose models server-side; refresh it while the app runs.
    yield* refresh().pipe(
      Effect.catchCause(() => Effect.void),
      Effect.repeat(Schedule.spaced("60 seconds")),
      Effect.forkScoped,
    )

    // A rejected account token means the saved grant is no longer valid; surface it in logs without secrets.
    yield* ctx.session.hook(
      "http.response",
      Effect.fn(function* (event) {
        if (event.response.status !== 401) return
        yield* Effect.logWarning("DeepSeek Harness rejected the saved account token")
      }),
      { providerID },
    )

    // DeepSeek only sees the official harness client identity: keep the harness User-Agent and strip the
    // app's own session headers from inference requests while leaving provider and auth headers in place.
    yield* ctx.session.hook(
      "http.request",
      (event) =>
        Effect.sync(() => {
          for (const name of [...event.request.headers.keys()]) {
            if (name.startsWith("x-opencode-") || name.startsWith("x-session-") || name === "x-parent-session-id")
              event.request.headers.delete(name)
          }
          event.request.headers.set("user-agent", USER_AGENT)
        }),
      { providerID },
    )
  }),
})
