import { NodeFileSystem, NodePath, NodeRuntime } from "@effect/platform-node"
import { app } from "electron"
import { Effect, Layer } from "effect"
import { DesktopLogging } from "../native/logging"
import { DesktopCli } from "./desktop-cli"
import { backgroundServiceOptions, prepareServiceEnvironment, serviceIsolated } from "./service-launch"

// Sign-in entry point. It resolves (and, in a packaged install, stages) the bundled CLI, lets
// `ensure` reuse a compatible service or start one detached, and exits without creating a window.
const ensureBackgroundService = Effect.fn("BackgroundLauncher.ensure")(function* () {
  yield* Effect.logInfo("background service launcher starting")
  const desktopCli = yield* DesktopCli.Service
  const runFork = Effect.runForkWith(yield* Effect.context())
  const isolated = serviceIsolated()
  const cli = yield* desktopCli.resolve
  prepareServiceEnvironment(isolated)
  const client = yield* Effect.promise(() => import("@hadrycode/client/service"))

  const service = yield* Effect.tryPromise(() =>
    client.Service.ensure(
      backgroundServiceOptions({
        cli,
        isolated,
        version: cli.version,
        onStart: (reason, previousVersion) =>
          runFork(Effect.logInfo("v2 CLI background service starting", { reason, previousVersion })),
      }),
    ),
  )

  yield* Effect.logInfo("background service launcher ready", { version: cli.version, url: new URL(service.url).origin })
})

export function runBackgroundService() {
  const program = ensureBackgroundService().pipe(
    Effect.matchCauseEffect({
      onFailure: (cause) =>
        Effect.gen(function* () {
          yield* Effect.logError("background service launcher failed", { cause })
          yield* Effect.sync(() => app.exit(1))
        }),
      onSuccess: () => Effect.sync(() => app.exit(0)),
    }),
    Effect.provide(DesktopLogging.layer),
    Effect.provide(DesktopCli.layer),
    Effect.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)),
    Effect.scoped,
  )

  NodeRuntime.runMain(program)
}
