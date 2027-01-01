// Shared preferences live on the server so a web link opened next to the desktop app follows the
// same language, settings, and enabled models. These calls stay CORS-simple: GET/POST with no
// custom headers or body. When the client holds a server password (a web connection outside the
// local machine), it authenticates the same way the API client does.
import { Option, Schema } from "effect"
import type { Settings } from "@/settings/model"
import type { ModelState } from "@/runtime/server/persistence"

function authorization(password: string | undefined): { authorization: string } | undefined {
  if (!password) return

  try {
    return { authorization: `Basic ${btoa(`hadrycode:${password}`)}` }
  } catch {
    return
  }
}

let loaded = false

/** Whether shared preferences were read successfully, so a client can publish without clobbering them. */
export function hasLoadedServerLocale() {
  return loaded
}

export type ServerPreferencesSnapshot = {
  locale?: string
  settings?: Settings
  models?: ModelState
}

const decodeStoredList = Schema.decodeUnknownOption(
  Schema.Struct({
    list: Schema.Array(Schema.Unknown),
  }),
)

const decodeStoredCredentials = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({
      http: Schema.Struct({
        url: Schema.String,
        password: Schema.optional(Schema.String),
      }),
    }),
    Schema.Struct({
      url: Schema.String,
      password: Schema.optional(Schema.String),
    }),
  ]),
)

/**
 * The password saved for the browser's own server connection, so shared preferences can be read before the app
 * hydrates its server list. The connect screen persists the same connection the app later uses for its API calls.
 */
export function storedConnectionPassword(serverUrl: string): string | undefined {
  try {
    if (typeof localStorage === "undefined") return

    const raw = localStorage.getItem("hadrycode.global.dat:server")

    if (!raw) return

    const parsed = decodeStoredList(JSON.parse(raw))

    if (Option.isNone(parsed)) return

    for (const item of parsed.value.list) {
      const entry = decodeStoredCredentials(item)

      if (Option.isNone(entry)) continue

      const credentials = "http" in entry.value ? entry.value.http : entry.value

      if (credentials.url === serverUrl && credentials.password) return credentials.password
    }
  } catch {
    return
  }
}

const decodePreferences = Schema.decodeUnknownOption(
  Schema.Struct({
    locale: Schema.optional(Schema.String),
    settings: Schema.optional(Schema.Unknown),
    models: Schema.optional(Schema.Unknown),
  }),
)

/** Attempts for a transient network or server failure; a stable rejection such as 401 is not repeated. */
const ATTEMPTS = 3

const RETRY_MS = 400

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function loadServerPreferences(base: string, password?: string): Promise<ServerPreferencesSnapshot | undefined> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${base.replace(/\/+$/, "")}/api/preferences`, {
        headers: { accept: "application/json", ...authorization(password) },
        cache: "no-store",
        credentials: "same-origin",
      })

      if (response.ok) {
        const data = decodePreferences(await response.json())
        loaded = true

        if (Option.isNone(data)) return {}

        const value = data.value
        const snapshot: ServerPreferencesSnapshot = {}

        if (value.locale) snapshot.locale = value.locale

        if (value.settings !== undefined && value.settings !== null) {
          // SAFETY: the desktop publishes this field from its persisted Settings store, and the app
          // re-validates the stored JSON through settingsSchema when hydrating.
          snapshot.settings = value.settings as Settings
        }

        if (value.models !== undefined && value.models !== null) {
          // SAFETY: the desktop publishes this field from its persisted ModelState store, and the app
          // re-validates the stored JSON through ModelState when hydrating.
          snapshot.models = value.models as ModelState
        }

        return snapshot
      }

      if (response.status === 401 || response.status === 403) return undefined
    } catch {
      // Retry a dropped request, for example while a fresh public link is still becoming reachable.
    }

    if (attempt < ATTEMPTS) await delay(RETRY_MS * attempt)
  }

  return undefined
}

export async function loadServerLocale(base: string, password?: string): Promise<string | undefined> {
  const remote = await loadServerPreferences(base, password)

  return remote?.locale
}

export async function saveServerPreferences(
  base: string,
  patch: ServerPreferencesSnapshot,
  password?: string,
): Promise<boolean> {
  const auth = authorization(password)
  const query = new URLSearchParams()

  if (patch.locale !== undefined) query.set("locale", patch.locale)

  if (patch.settings !== undefined) query.set("settings", JSON.stringify(patch.settings))

  if (patch.models !== undefined) query.set("models", JSON.stringify(patch.models))

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${base.replace(/\/+$/, "")}/api/preferences/update?${query.toString()}`, {
        method: "POST",
        headers: auth,
      })

      if (response.ok) return true

      if (response.status === 401 || response.status === 403) return false
    } catch {
      // Retry a dropped request; the saved preference is idempotent.
    }

    if (attempt < ATTEMPTS) await delay(RETRY_MS * attempt)
  }

  return false
}

export async function saveServerLocale(base: string, locale: string, password?: string): Promise<boolean> {
  return saveServerPreferences(base, { locale }, password)
}
