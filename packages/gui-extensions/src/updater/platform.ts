import { app, autoUpdater } from "electron"
import pkg from "electron-updater"
import type { ResolvedUpdateFileInfo, UpdateInfo } from "electron-updater"
import { Effect, Match } from "effect"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { ensureInstaller, type DownloadLogDetails } from "./download"
import type { Platform } from "./machine"

const updateClient = pkg.autoUpdater

const restartTimeout = 10_000

type UpdateClientInternals = {
  readonly updateInfoAndProvider: {
    readonly info: UpdateInfo
    readonly provider: {
      resolveFiles(info: UpdateInfo): ResolvedUpdateFileInfo[]
    }
  } | null
}

function installerExtension() {
  if (process.platform === "win32") return "exe"

  if (process.platform === "darwin") return "zip"

  if (process.platform === "linux") return "AppImage"

  return undefined
}

function pickInstaller(files: ResolvedUpdateFileInfo[], extension: string) {
  const candidates = files.filter((file) =>
    decodeURIComponent(file.url.pathname).toLowerCase().endsWith(`.${extension.toLowerCase()}`),
  )

  const preferred = (predicate: (file: ResolvedUpdateFileInfo) => boolean) => candidates.find(predicate) ?? candidates[0]

  if (process.platform === "win32") {
    return preferred((file) => [file.url.pathname, file.info.url].some((name) => name.includes(process.arch)))
  }

  if (process.platform === "darwin" && process.arch === "arm64") {
    return preferred((file) => file.url.pathname.toLowerCase().includes("arm64"))
  }

  return candidates[0]
}

// Mirrors electron-updater's cache layout so the resumable download is adopted without transferring again.
async function updaterCacheDirectory() {
  let dirName = app.getName()

  try {
    const config = await readFile(join(process.resourcesPath, "app-update.yml"), "utf8")
    const match = /^updaterCacheDirName:\s*(.+?)\s*$/m.exec(config)

    if (match) dirName = match[1].replace(/^["']|["']$/g, "")
  } catch {
    // electron-builder always writes app-update.yml; keep the app-name fallback electron-updater uses.
  }

  const home = homedir()

  const base = Match.value(process.platform).pipe(
    Match.when("win32", () => process.env.LOCALAPPDATA ?? join(home, "AppData", "Local")),
    Match.when("darwin", () => join(home, "Library", "Caches")),
    Match.orElse(() => process.env.XDG_CACHE_HOME ?? join(home, ".cache")),
  )

  return join(base, dirName)
}

export const make = Effect.fn("Updater.platform")(function* (channel: string) {
  const userAgent = `hadrycode/${channel === "prod" ? "latest" : channel}/${app.getVersion()}/desktop`
  const runFork = Effect.runForkWith(yield* Effect.context())
  updateClient.logger = {
    info: (...args) => runFork(Effect.logInfo(...args)),
    warn: (...args) => runFork(Effect.logWarning(...args)),
    error: (...args) => runFork(Effect.logError(...args)),
    debug: (...args) => runFork(Effect.logDebug(...args)),
  }
  updateClient.channel = "latest"
  updateClient.requestHeaders = { "User-Agent": userAgent }
  updateClient.allowPrerelease = false
  // The feed only moves forward: an older release must never be downloaded over the installed app.
  updateClient.allowDowngrade = false
  updateClient.autoDownload = false
  // The app installs only when the user presses Update, never as a side effect of a normal quit.
  updateClient.autoInstallOnAppQuit = false
  yield* Effect.logInfo("auto updater configured", {
    channel: updateClient.channel,
    allowPrerelease: updateClient.allowPrerelease,
    allowDowngrade: updateClient.allowDowngrade,
    currentVersion: app.getVersion(),
  })

  const logDownload = (message: string, details?: DownloadLogDetails) => {
    runFork(Effect.logInfo(message, { ...details }))
  }

  const prefetchInstaller = async () => {
    const extension = installerExtension()

    if (!extension) return
    const internals: unknown = updateClient
    // SAFETY: electron-updater keeps the checked feed and provider on the client in `updateInfoAndProvider`.
    const source = (internals as UpdateClientInternals).updateInfoAndProvider

    if (!source) return

    let files: ResolvedUpdateFileInfo[]

    try {
      files = source.provider.resolveFiles(source.info)
    } catch (error) {
      runFork(Effect.logWarning("updater could not resolve installer files for resumable download", { error: String(error) }))

      return
    }

    const target = pickInstaller(files, extension)

    if (!target?.info.sha512) return
    const decodedPath = decodeURIComponent(target.url.pathname)

    const fileName = decodedPath.toLowerCase().endsWith(`.${extension.toLowerCase()}`)
      ? basename(decodedPath)
      : basename(target.info.url)

    const headers: Record<string, string> = {}

    for (const [key, value] of Object.entries(updateClient.requestHeaders ?? {})) {
      if (value === undefined) continue
      headers[key] = Array.isArray(value) ? value.join(", ") : String(value)
    }

    await ensureInstaller({
      url: target.url.href,
      fileName,
      sha512: target.info.sha512,
      size: target.info.size,
      cacheDir: await updaterCacheDirectory(),
      headers,
      isAdminRightsRequired: target.info.isAdminRightsRequired === true,
      log: logDownload,
    })
  }

  // The complete installer downloads in the background without publishing progress. A differential download patches
  // the installer cached from an earlier release; a missing or stale base either fails its checksum after transferring
  // or stalls the count, so the full installer is always used.
  const stageUpdate = Effect.gen(function* () {
    updateClient.disableDifferentialDownload = true

    // The resumable prefetch saves ranged chunks under electron-updater's pending cache and verifies SHA-512, so
    // `downloadUpdate()` then adopts the finished installer without transferring it again.
    yield* Effect.tryPromise({
      try: () => prefetchInstaller(),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })

    // The returned promise settles after electron-updater dispatches update-downloaded. Waiting for the event on
    // Electron's autoUpdater stopped the flow at 100%: electron-updater emits it on its own client.
    const files = yield* Effect.tryPromise({
      try: () => updateClient.downloadUpdate(),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })

    if (files.length === 0) {
      return yield* Effect.fail(new Error("The update download finished without an installer"))
    }

    // electron-updater verifies each file against the feed checksum; confirm it left a real installer before the app
    // offers to install it.
    yield* Effect.forEach(
      files,
      (file) =>
        Effect.tryPromise({
          try: () => stat(file),
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }).pipe(
          Effect.flatMap((info) =>
            info.isFile() && info.size > 0
              ? Effect.void
              : Effect.fail(new Error(`The downloaded installer is missing or empty: ${file}`)),
          ),
        ),
      { discard: true },
    )
  })

  // electron-updater keeps a downloaded installer in its on-disk cache but forgets it in memory between launches.
  // Running the download again adopts that cache entry (validating its SHA-512), and is instant when this run already
  // downloaded it, so quitAndInstall always has an installer to run.
  const adoptDownloaded = Effect.tryPromise({
    try: () => updateClient.downloadUpdate(),
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

  // BaseUpdater.quitAndInstall emits before-quit-for-update on Electron's autoUpdater, then quits the app.
  const quitAndInstall = Effect.callback<void, Error>((resume) => {
    const cleanup = () => {
      autoUpdater.removeListener("before-quit-for-update", started)
      updateClient.removeListener("error", fail)
    }

    const started = () => {
      cleanup()
      resume(Effect.void)
    }

    const fail = (error: Error) => {
      cleanup()
      resume(Effect.fail(error))
    }

    autoUpdater.once("before-quit-for-update", started)
    updateClient.once("error", fail)

    try {
      // Silent install, then relaunch the new version: the user sees the app close and reopen on the update.
      updateClient.quitAndInstall(true, true)
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)))
    }

    return Effect.sync(cleanup)
  }).pipe(
    Effect.timeoutOrElse({
      duration: restartTimeout,
      orElse: () =>
        Effect.logError("update restart did not start").pipe(
          Effect.andThen(Effect.fail(new Error("Update restart did not start"))),
        ),
    }),
  )

  const installAndRestart = adoptDownloaded.pipe(Effect.andThen(quitAndInstall))

  return {
    checkForUpdate: Effect.tryPromise({
      try: async () => {
        const result = await updateClient.checkForUpdates()

        if (!result?.isUpdateAvailable) return undefined
        const files = result.updateInfo.files
        // electron-updater picks the installer whose name contains process.arch, which emulation on Windows ARM64
        // reports as x64. downloadUpdate() reads this same list, so keeping only the ARM64 installer moves the install
        // to the native build. macOS needs nothing here: electron-updater already prefers arm64 under Rosetta.
        const native = files.filter((file) => file.url.includes("arm64"))

        if (process.platform === "win32" && app.runningUnderARM64Translation && native.length > 0) {
          files.splice(0, files.length, ...native)
          runFork(
            Effect.logInfo("updating emulated x64 install to native ARM64", { urls: native.map((file) => file.url) }),
          )
        }

        return { mode: "restart", version: result.updateInfo.version } as const
      },
      catch: (error) => error,
    }),
    stageUpdate,
    installAndRestart,
  } satisfies Platform
})
