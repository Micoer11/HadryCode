import type { ProviderPackage } from "../provider-package.js"
import { AnthropicMessages } from "../protocols/anthropic-messages.js"
import { Auth } from "../route/auth.js"
import type { ProviderAuthOption } from "../route/auth-options.js"
import type { RouteDefaultsInput } from "../route/client.js"
import { ProviderID, type ModelID } from "../schema/index.js"

export type DeepSeekHarnessOptionsInput = AnthropicMessages.OptionsInput
export type DeepSeekHarnessProviderOptionsInput = AnthropicMessages.ProviderOptionsInput
export type DeepSeekHarnessThinkingInput = AnthropicMessages.ThinkingInput

export const id = ProviderID.make("deepseek-harness")

const baseURL = "https://api.deepseek.com/anthropic/v1"
const CLIENT_VERSION = "0.2.1-rc.2"
const USER_AGENT = `deepseek-harness/${CLIENT_VERSION} (+https://github.com/deepseek-ai/deepseek-harness)`

export const harnessClientHeaders = (): Record<string, string> => ({
  "x-client-platform":
    ({ darwin: "desktop-mac", win32: "desktop-win", linux: "desktop-linux" })[process.platform as string] ??
    `desktop-${process.platform}`,
  "x-client-version": CLIENT_VERSION,
  "x-client-locale": "en_US",
  "x-client-timezone-offset": String(-new Date().getTimezoneOffset() * 60),
  "x-client-bundle-id": "",
  "user-agent": USER_AGENT,
})

export type Config = RouteDefaultsInput &
  ProviderAuthOption<"optional"> & {
    readonly baseURL?: string
    readonly providerOptions?: AnthropicMessages.ProviderOptionsInput
  }

export type Settings = ProviderPackage.Settings &
  AnthropicMessages.ProviderOptionsInput & {
    readonly apiKey?: string
    readonly baseURL?: string
  }

const harnessRoute = AnthropicMessages.route.with({
  id: "deepseek-harness-messages",
  provider: id,
})

export const routes = [harnessRoute]

const auth = (input: ProviderAuthOption<"optional">) => {
  if ("auth" in input && input.auth) return input.auth
  return Auth.optional("apiKey" in input ? input.apiKey : undefined, "apiKey").pipe(
    Auth.header("x-dsh-auth-token"),
  )
}

export const configure = (input: Config = {}) => {
  const { apiKey: _apiKey, auth: _auth, baseURL: endpoint, headers, ...defaults } = input
  const configured = harnessRoute.with({
    ...defaults,
    endpoint: { baseURL: endpoint ?? baseURL },
    auth: auth(input),
    headers: { ...harnessClientHeaders(), ...headers },
  })
  return {
    id,
    model: (modelID: string | ModelID) =>
      configured.model<AnthropicMessages.ProviderOptionsInput>({ id: modelID }),
    configure,
  }
}

export const provider = configure()

export const model: ProviderPackage.Model<Settings, AnthropicMessages.ProviderOptionsInput> = (
  modelID,
  { apiKey, baseURL, body, headers, ...providerOptions }: Settings = {},
) =>
  configure({
    apiKey,
    baseURL,
    headers,
    http: body === undefined ? undefined : { body },
    providerOptions,
  }).model(modelID)
