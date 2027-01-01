import { app } from "electron"

type Channel = "local" | "dev" | "beta" | "prod"

const raw = import.meta.env.HADRYCODE_CHANNEL

export const CHANNEL: Channel = raw === "local" || raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

export const VERSION = app.isPackaged ? app.getVersion() : (process.env.HADRYCODE_VERSION ?? app.getVersion())

// The installed identity keeps the existing profile, single-instance lock and update feed. Only the visible
// product name is English; the stored app name stays HadryCode.
const appNames = {
  local: "HadryCode Dev",
  dev: "HadryCode Dev",
  beta: "HadryCode Beta",
  prod: "HadryCode",
} satisfies Record<Channel, string>

const appIDs = {
  local: "ai.hadrycode.desktop.dev",
  dev: "ai.hadrycode.desktop.dev",
  beta: "ai.hadrycode.desktop.beta",
  prod: "ai.hadrycode.desktop",
} satisfies Record<Channel, string>

// Visible name used by the window title, native app identity and in-app copy.
export const APP_DISPLAY_NAME = "HadryCode"

// Local renderer/server mode keeps the dev application identity.
export const APP_NAME = app.isPackaged ? appNames[CHANNEL] : "HadryCode Dev"

export const APP_ID = app.isPackaged ? appIDs[CHANNEL] : "ai.hadrycode.desktop.dev"

// Starts the local server at Windows sign-in without opening a window. The installer and the
// packaged app both register the running executable with this flag.
export const BACKGROUND_SERVICE_ARG = "--background-service"
