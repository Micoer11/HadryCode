import { app } from "electron"
import { Effect } from "effect"
import { APP_ID, BACKGROUND_SERVICE_ARG } from "../constants"

// Starts the shared server hidden when the user signs in to Windows. Only a packaged build may
// register itself: an unpackaged dev process or a stale installed executable must never be added
// to the user's startup entries.
export const registerBackgroundServiceLogin = Effect.gen(function* () {
  if (!app.isPackaged || process.platform !== "win32") return

  yield* Effect.try({
    try: () => {
      app.setLoginItemSettings({
        openAtLogin: true,
        enabled: true,
        name: APP_ID,
        path: process.execPath,
        args: [BACKGROUND_SERVICE_ARG],
      })

      return app.getLoginItemSettings({
        path: process.execPath,
        args: [BACKGROUND_SERVICE_ARG],
      })
    },
    catch: (error) => error,
  }).pipe(
    Effect.tap((settings) =>
      Effect.logInfo("background service login item registered", {
        openAtLogin: settings.openAtLogin,
        executableWillLaunchAtLogin: settings.executableWillLaunchAtLogin,
      }),
    ),
    Effect.catch((error) => Effect.logWarning("failed to register background service login item", { error })),
    Effect.asVoid,
  )
})
