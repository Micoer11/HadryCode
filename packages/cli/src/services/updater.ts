import { Global } from "@hadrycode/util/global"
import { AppProcess } from "@hadrycode/util/process"
import { EffectFlock } from "@hadrycode/util/effect-flock"
import { HADRYCODE_ARTIFACT, HADRYCODE_CHANNEL, HADRYCODE_LIBC, HADRYCODE_LOCAL, HADRYCODE_VERSION } from "../version"
import { Context, Duration, Effect, FileSystem, Layer, Option, Ref, Schema } from "effect"
import { ChildProcess } from "effect/process"
import { parse, type ParseError } from "jsonc-parser"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import path from "node:path"
import { stripVTControlCharacters } from "node:util"
import { RetainedImage } from "./retained-image"
import { action, parseReleaseVersion, type Policy } from "./updater-action"
import { errorMessage } from "../util/error"

export const methods = ["curl", "npm", "pnpm", "bun", "yarn", "vp", "brew", "winget"] as const

// The public repository serves both the manual download links and the update feed from one latest release.
const releasesRepository = "Micoer11/HadryCode"
const releases = `https://github.com/${releasesRepository}/releases`
// Standalone CLI images published with each release. Windows ARM64 runs the x64 build under emulation.
const cliTarget = (() => {
  if (process.platform === "win32") return { platform: "windows-x64", asset: "hadrycode-cli-windows-x64.exe" }
  if (process.platform === "linux") {
    const arch = process.arch === "arm64" ? "arm64" : "x64"
    return {
      platform: `linux-${arch}`,
      asset: `hadrycode-cli-linux-${arch}${HADRYCODE_LIBC === "musl" ? "-musl" : ""}`,
    }
  }
  return undefined
})()

const ReleaseManifest = Schema.Struct({
  version: Schema.String,
  tag: Schema.String,
  platforms: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Struct({ sha256: Schema.String, size: Schema.Number })),
  ),
})

type ReleaseManifest = typeof ReleaseManifest.Type

const decodeReleaseManifest = Schema.decodeUnknownOption(Schema.fromJsonString(ReleaseManifest))

export type Method = (typeof methods)[number]
export type RunResult = { readonly type: "available" | "installed"; readonly version: string }
export type CheckResult = RunResult | { readonly type: "unavailable"; readonly message: string }

export class UpgradeError extends Error {
  readonly title: string
  readonly detail: string
  readonly command?: string
  readonly retry: string

  constructor(
    input: {
      readonly title: string
      readonly detail: string
      readonly command?: string
      readonly retry: string
    },
    options?: ErrorOptions,
  ) {
    super(input.detail, options)
    this.name = "UpgradeError"
    this.title = input.title
    this.detail = input.detail
    this.command = input.command
    this.retry = input.retry
  }
}

const decodeVpPackages = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.String }))),
)

const installNames: Record<Method, string> = {
  curl: "The HadryCode installer",
  npm: "npm",
  pnpm: "pnpm",
  bun: "Bun",
  yarn: "Yarn",
  vp: "Vite+",
  brew: "Homebrew",
  winget: "WinGet",
}

const wingetPackage = "HadryCode.Agent"
// A tap install upgrades through its fully qualified formula; this fork publishes its own tap when it has one.
const homebrewTap = "Micoer11/tap"
const wingetArgs = [
  "--id",
  wingetPackage,
  "--exact",
  "--source",
  "winget",
  "--accept-source-agreements",
  "--disable-interactivity",
]

function conciseDetail(input: string) {
  const lines = stripVTControlCharacters(input)
    .trim()
    .replaceAll("\r", "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
  const tail = lines.slice(-12).join("\n")
  const clipped = tail.length > 2_000
  const detail = clipped ? `…${tail.slice(-1_999)}` : tail
  if (!detail) return
  if (lines.length <= 12 && !clipped) return detail
  return `${detail}\n\nOutput shortened to the last 12 lines.`
}

function errorDetail(cause: unknown): string {
  if (cause instanceof AppProcess.AppProcessError) {
    const stderr = conciseDetail(cause.stderr ?? "")
    if (stderr) return stderr
    if (cause.cause !== undefined) return errorDetail(cause.cause)
    return cause.message
  }
  if (cause instanceof Error) {
    const detail = cause.cause === undefined ? undefined : errorDetail(cause.cause)
    if (!detail || detail === cause.message) return cause.message
    return `${cause.message}: ${detail}`
  }
  return errorMessage(cause)
}

function resultDetail(result: { code: number; stdout: string; stderr: string }) {
  return (
    conciseDetail(result.stderr) ??
    conciseDetail(result.stdout) ??
    `The command exited with code ${result.code} without any error output.`
  )
}

export interface Interface {
  readonly run: (onInstall?: (version: string) => void) => Effect.Effect<RunResult | undefined>
  readonly check: () => Effect.Effect<CheckResult | undefined, Error>
  readonly apply: (version: string) => Effect.Effect<void, Error>
  readonly method: () => Effect.Effect<Method | undefined>
  readonly latest: (method?: Method) => Effect.Effect<string, Error>
  readonly upgrade: (method: Method, version: string) => Effect.Effect<void, Error>
  readonly removal: (
    method: Method,
  ) => { readonly command: ReadonlyArray<string>; readonly run: Effect.Effect<void, Error> } | undefined
}

export class Service extends Context.Service<Service, Interface>()("@hadrycode/cli/Updater") {}

export function decodePolicy(text: string): Policy | undefined {
  // The CLI only projects this host-level preference instead of initializing
  // the location-scoped server configuration graph.
  const errors: ParseError[] = []
  const input: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length || typeof input !== "object" || input === null) return
  if ("update" in input) {
    const value = input.update
    if (value === "disable" || value === "notify" || value === "auto") return value
    return
  }
  if (!("autoupdate" in input)) return
  if (input.autoupdate === false) return "disable"
  if (input.autoupdate === "notify") return "notify"
  if (input.autoupdate === true) return "auto"
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const global = yield* Global.Service
  const appProcess = yield* AppProcess.Service
  const flock = yield* EffectFlock.Service
  const installedVersion = yield* Ref.make(HADRYCODE_VERSION)
  const executable = yield* fs.realPath(process.execPath).pipe(Effect.orElseSucceed(() => process.execPath))
  const installedPackage = yield* Effect.gen(function* () {
    const directory = path.dirname(path.dirname(executable))
    const manifest: { name: string; bin?: Record<string, string> } = yield* fs
      .readFileString(path.join(directory, "package.json"))
      .pipe(Effect.flatMap((text) => Effect.try(() => JSON.parse(text))))
    // Source invocations run inside Bun or Node, which may themselves be npm packages.
    if (!/^@(?:hadrycode(?:-ai)?|elhadry)\/cli(?:-node)?$/.test(manifest.name)) return
    if (Object.values(manifest.bin ?? {}).some((bin) => path.resolve(directory, bin) === executable))
      return manifest.name
  }).pipe(Effect.orElseSucceed(() => undefined))
  // "hadrycode" is Homebrew Core's formula; the others are published to the fork's tap.
  const installedFormula = ["hadrycode", "hadrycode-beta", "hadrycode-v2"].find((name) =>
    executable.includes(`${path.sep}Cellar${path.sep}${name}${path.sep}`),
  )
  // WinGet extracts portable packages into a directory named after the package identifier.
  const installedWinget = /[\\/]winget[\\/]packages[\\/]hadrycode\.agent_/i.test(executable)
  // A release image can live anywhere the user put it, not only the installer's default directory.
  // Package-managed installs are excluded here because they are upgraded through their package manager.
  const installedStandalone =
    !installedPackage &&
    !installedFormula &&
    !installedWinget &&
    /^hadrycode(?:[-\w.]*)?(?:\.exe)?$/i.test(path.basename(executable))

  const readPolicy = Effect.fnUntraced(function* () {
    const values = yield* Effect.forEach(["config.json", "hadrycode.json", "hadrycode.jsonc"], (name) =>
      fs.readFileString(path.join(global.config, name)).pipe(
        Effect.map(decodePolicy),
        Effect.orElseSucceed(() => undefined),
      ),
    )
    return values.findLast((value) => value !== undefined) ?? "notify"
  })

  const exec = Effect.fnUntraced(function* (command: string[], timeout: Duration.Input = "30 seconds") {
    return yield* appProcess
      .run(ChildProcess.make(command[0], command.slice(1)), {
        timeout,
        maxOutputBytes: 100_000,
        maxErrorBytes: 100_000,
      })
      .pipe(
        Effect.map((result) => ({
          code: result.exitCode,
          stdout: result.stdout.toString("utf8"),
          stderr: result.stderr.toString("utf8"),
        })),
      )
  })

  const curlPath = path.resolve(
    global.home,
    ".hadrycode",
    "bin",
    process.platform === "win32" ? "hadrycode.exe" : "hadrycode",
  )
  const curlBinary = yield* fs.realPath(curlPath).pipe(Effect.orElseSucceed(() => curlPath))

  const method = Effect.fnUntraced(function* () {
    if (executable === curlBinary || installedStandalone) return "curl"
    if (installedFormula) return "brew"
    if (installedWinget) return "winget"
    if (!installedPackage) return

    const parts = executable.toLowerCase().split(path.sep).map((part) => part.replace(/^\./, ""))
    const checks: Array<{ method: Method; command: string[] }> = [
      { method: "npm", command: ["npm", "list", "-g", "--depth=0", installedPackage] },
      { method: "pnpm", command: ["pnpm", "list", "-g", "--depth=0", installedPackage] },
      { method: "bun", command: ["bun", "pm", "ls", "-g"] },
      { method: "yarn", command: ["yarn", "global", "list"] },
      { method: "vp", command: ["vp", "list", "-g", "--json", installedPackage] },
    ]
    checks.sort((a, b) => Number(parts.includes(b.method)) - Number(parts.includes(a.method)))
    const results = yield* Effect.forEach(
      checks,
      (check) =>
        exec(check.command).pipe(
          Effect.orElseSucceed(() => ({ code: 1, stdout: "", stderr: "" })),
          Effect.map((result) => ({ check, result })),
        ),
      { concurrency: "unbounded" },
    )
    return results.find((result) => {
      if (result.check.method !== "vp") return result.result.stdout.includes(installedPackage)
      // Vite+ repeats the filter in its successful no-match message, so substring detection would be a false positive.
      return Option.exists(decodeVpPackages(result.result.stdout), (packages) =>
        packages.some((item) => item.name === installedPackage),
      )
    })?.check.method
  })

  const removalCommand = (method: Method) => {
    if (method === "winget") return ["winget", "uninstall", ...wingetArgs]
    if (method === "curl" || method === "brew" || !installedPackage) return undefined
    const commands = {
      npm: ["npm", "uninstall", "--global", installedPackage],
      pnpm: ["pnpm", "remove", "--global", installedPackage],
      bun: ["bun", "remove", "--global", installedPackage],
      yarn: ["yarn", "global", "remove", installedPackage],
      vp: ["vp", "uninstall", "-g", installedPackage],
    }
    return commands[method]
  }

  const removal = (method: Method) => {
    const command = removalCommand(method)
    if (!command) return undefined
    return {
      command,
      run: retaining(
        method,
        exec(command, "5 minutes").pipe(
          Effect.flatMap((result) => (result.code === 0 ? Effect.void : Effect.fail(new Error(resultDetail(result))))),
        ),
        global.tmp,
      ),
    }
  }

  // The update server this fork inherited does not exist, so releases come from the repository's manifest. It is
  // the same file the desktop updater and the download links use, which keeps every edition on one version.
  const manifest = Effect.fnUntraced(function* (version?: string) {
    const title = "Could not check for HadryCode updates"
    const url = version
      ? `${releases}/download/v${encodeURIComponent(version)}/version.json`
      : `${releases}/latest/download/version.json`
    const response = yield* Effect.tryPromise({
      try: (signal) => fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }),
      catch: (cause) =>
        new UpgradeError(
          { title, detail: errorDetail(cause), retry: "Check your network, then run hadrycode upgrade again." },
          { cause },
        ),
    })
    if (!response.ok)
      return yield* Effect.fail(
        new UpgradeError({
          title,
          detail:
            response.status === 404
              ? `HadryCode ${version ?? "latest"} is not published yet.`
              : `The release feed returned HTTP ${response.status}.`,
          retry: "Try again in a few minutes.",
        }),
      )
    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (cause) =>
        new UpgradeError(
          { title: "Could not read the HadryCode release information", detail: errorDetail(cause), retry: "Try again in a few minutes." },
          { cause },
        ),
    })
    const decoded = decodeReleaseManifest(text)
    if (Option.isNone(decoded))
      return yield* Effect.fail(
        new UpgradeError({
          title: "Could not read the HadryCode release information",
          detail: "The release feed returned an unexpected document.",
          retry: "Try again in a few minutes.",
        }),
      )
    return decoded.value
  })

  const release = Effect.fnUntraced(function* (method?: Method) {
    // Homebrew Core builds its formula on its own schedule, so the tap release does not describe it.
    if (method === "brew" && installedFormula === "hadrycode") {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetch("https://formulae.brew.sh/api/formula/hadrycode.json", {
            signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
          }),
        catch: (cause) =>
          new UpgradeError(
            {
              title: "Could not check for HadryCode updates",
              detail: errorDetail(cause),
              retry: "Check your network, then run hadrycode upgrade again.",
            },
            { cause },
          ),
      })
      if (!response.ok)
        return yield* Effect.fail(
          new UpgradeError({
            title: "Could not check for HadryCode updates",
            detail: `The update service returned HTTP ${response.status}.`,
            retry: "Try again in a few minutes.",
          }),
        )
      const data: { versions?: { stable?: string } } = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (cause) =>
          new UpgradeError(
            {
              title: "Could not read the HadryCode update information",
              detail: errorDetail(cause),
              retry: "Try again in a few minutes.",
            },
            { cause },
          ),
      })
      if (!data.versions?.stable)
        return yield* Effect.fail(
          new UpgradeError({
            title: "Could not read the HadryCode update information",
            detail: "The update service returned incomplete release information.",
            retry: "Try again in a few minutes.",
          }),
        )
      return { package: "hadrycode", version: data.versions.stable }
    }

    const feed = yield* manifest()
    return {
      package: installedFormula
        ? `${homebrewTap}/${installedFormula}`
        : (installedPackage ?? (HADRYCODE_ARTIFACT === "cli-node" ? "@hadrycode/cli-node" : "@hadrycode/cli")),
      version: feed.version,
    }
  })

  // The CLI installer this fork inherited pointed at the retired update host. Replace the running image with the
  // published binary instead, which needs no shell and no installer script.
  const cliDownload = Effect.fnUntraced(function* (version: string) {
    if (!cliTarget)
      return yield* Effect.fail(
        new UpgradeError({
          title: "HadryCode has no standalone CLI build for this platform yet",
          detail: "Only Windows and Linux builds are published, so this installation cannot update itself.",
          retry: "Download the latest release for Windows or Linux, or check back when this platform is published.",
        }),
      )
    const feed: ReleaseManifest = yield* manifest(version)
    const asset = feed.platforms[cliTarget.platform]?.[cliTarget.asset]
    if (!asset)
      return yield* Effect.fail(
        new UpgradeError({
          title: "Could not find the HadryCode CLI download",
          detail: `Version ${version} does not publish ${cliTarget.asset}.`,
          retry: "Download the latest release from the releases page.",
        }),
      )
    return { url: `${releases}/download/${encodeURIComponent(feed.tag)}/${cliTarget.asset}`, sha256: asset.sha256 }
  })

  // WinGet moderates every submission, so only its own index knows which release it can install.
  const wingetVersion = Effect.fnUntraced(function* () {
    const failure = (detail: string, cause?: unknown) =>
      new UpgradeError(
        {
          title: "Could not check for HadryCode updates",
          detail,
          command: ["winget", "search", ...wingetArgs].join(" "),
          retry: "Fix the issue above, then run hadrycode upgrade again.",
        },
        cause === undefined ? undefined : { cause },
      )
    const result = yield* exec(["winget", "search", ...wingetArgs], "1 minute").pipe(
      Effect.mapError((cause) => failure(errorDetail(cause), cause)),
    )
    // Column headers are localized, but the result row always lists the identifier followed by the version.
    const version = result.stdout
      .split(/\r?\n|\r/)
      .map((line) => line.trim().split(/\s+/))
      .flatMap((tokens) => {
        const index = tokens.findIndex((token) => token.toLowerCase() === wingetPackage.toLowerCase())
        return index === -1 ? [] : tokens.slice(index + 1, index + 2)
      })
      .find((token) => parseReleaseVersion(token))
    if (result.code !== 0 || !version) return yield* Effect.fail(failure(resultDetail(result)))
    return version
  })

  const latest = (selected?: Method) =>
    (selected ? Effect.succeed(selected) : method()).pipe(
      Effect.flatMap((method) =>
        method === "winget" ? wingetVersion() : release(method).pipe(Effect.map((data) => data.version)),
      ),
    )

  const temporaryDirectory = (prefix: string) =>
    Effect.acquireRelease(fs.makeTempDirectory({ directory: global.cache, prefix }), (directory) =>
      fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore),
    )

  // A corrupt or truncated download must never replace a working binary, so the release manifest's digest is checked
  // before the swap. Stream it: the CLI image is a few hundred megabytes.
  const sha256 = Effect.fnUntraced(function* (file: string) {
    const hash = createHash("sha256")
    yield* Effect.tryPromise({
      try: async () => {
        for await (const chunk of createReadStream(file)) hash.update(chunk)
      },
      catch: (cause) =>
        new UpgradeError(
          {
            title: "Could not read the downloaded HadryCode update",
            detail: errorDetail(cause),
            retry: "Run hadrycode upgrade again.",
          },
          { cause },
        ),
    })
    return hash.digest("hex")
  })

  // On Windows the installer must delete or replace the running binary, which only works
  // while another link to it exists (see RetainedImage). Upgrades keep that link in the
  // cache; uninstall has already removed the cache, so it uses the temporary directory.
  const retaining = <A, E, R>(method: Method, effect: Effect.Effect<A, E, R>, directory = global.cache) => {
    if (process.platform !== "win32" || method === "brew") return effect
    // Only the installed binary is at stake; source checkouts run inside bun or node.
    const owned =
      method === "curl"
        ? installedStandalone || executable === curlBinary
        : method === "winget"
          ? installedWinget
          : installedPackage !== undefined
    if (!owned) return effect
    return Effect.scoped(RetainedImage.retain(directory, "upgrade").pipe(Effect.andThen(effect))).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
    )
  }

  const runUpgrade = (input: {
    readonly method: Method
    readonly command: string[]
    readonly displayCommand?: string[]
    readonly title?: string
    readonly retry?: string
    readonly timeout?: Duration.Input
  }) => {
    const failure = (detail: string, cause?: unknown) =>
      new UpgradeError(
        {
          title: input.title ?? `${installNames[input.method]} could not install HadryCode`,
          detail,
          command: (input.displayCommand ?? input.command).join(" "),
          retry: input.retry ?? "Fix the issue above, then run hadrycode upgrade again.",
        },
        cause === undefined ? undefined : { cause },
      )
    return exec(input.command, input.timeout ?? "5 minutes").pipe(
      Effect.flatMap((result) =>
        result.code === 0 ? Effect.succeed(result) : Effect.fail(failure(resultDetail(result))),
      ),
      Effect.mapError((cause) =>
        cause instanceof UpgradeError
          ? cause
          : failure(
              cause instanceof AppProcess.AppProcessError && cause.stderr === undefined && cause.cause === undefined
                ? `Failed to update with ${input.method}`
                : errorDetail(cause),
              cause,
            ),
      ),
    )
  }

  const upgrade = Effect.fnUntraced(function* (method: Method, input: string) {
    if (!parseReleaseVersion(input)) return yield* Effect.fail(new Error(`Invalid version: ${input}`))
    const version = input.trim().replace(/^v/, "")
    const packageName =
      method === "winget"
        ? wingetPackage
        : method === "brew" && installedFormula === "hadrycode"
          ? "hadrycode"
          : (yield* release(method)).package
    const target = `${packageName}@${version}`
    if (installedPackage && packageName !== installedPackage && (method === "pnpm" || method === "yarn")) {
      return yield* Effect.fail(new Error(`Reinstall ${target} with ${method} to migrate from ${installedPackage}.`))
    }
    const commands: Record<Exclude<Method, "bun" | "curl" | "brew" | "winget">, string[]> = {
      // Keep the old package: uninstalling it can unlink the replacement command.
      npm: [
        "npm",
        "install",
        "--global",
        ...((HADRYCODE_ARTIFACT === "cli" && !installedPackage?.endsWith("/cli-node")) ||
        (installedPackage && packageName !== installedPackage)
          ? ["--force"]
          : []),
        target,
      ],
      pnpm: ["pnpm", "add", "--global", `--allow-build=${packageName}`, target],
      yarn: ["yarn", "global", "add", target],
      vp:
        installedPackage && packageName !== installedPackage
          ? ["vp", "install", "-g", "--force", target]
          : ["vp", "update", "-g", target],
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        // Other HadryCode processes may be installing at the same time. Wait longer than the
        // slowest install (curl runs two 5-minute commands).
        yield* flock.acquire("cli-upgrade", undefined, { timeoutMs: Duration.toMillis("15 minutes") })
        if (method === "bun") {
          // Bun does not prune old versions from its shared package cache.
          yield* fs.makeDirectory(global.cache, { recursive: true })
          const cache = yield* temporaryDirectory("update-")
          return yield* retaining(
            method,
            runUpgrade({
              method,
              command: ["bun", "install", "--global", "--trust", "--cache-dir", cache, target],
              displayCommand: ["bun", "install", "--global", "--trust", target],
            }),
          )
        }
        if (method === "curl") {
          yield* fs.makeDirectory(global.cache, { recursive: true })
          const directory = yield* temporaryDirectory("update-")
          const image = path.join(directory, process.platform === "win32" ? "hadrycode.exe" : "hadrycode")
          const download = yield* cliDownload(version)
          yield* runUpgrade({
            method,
            command: ["curl", "-fsSL", "-o", image, download.url],
            displayCommand: ["curl", "-fsSL", download.url],
            title: "Could not download the HadryCode update",
            retry: "Check your network, then run hadrycode upgrade again.",
            timeout: "15 minutes",
          })
          const digest = yield* sha256(image)
          if (digest !== download.sha256)
            return yield* Effect.fail(
              new UpgradeError({
                title: "The HadryCode download was corrupt",
                detail: `The download hashed to ${digest} instead of ${download.sha256}.`,
                retry: "Run hadrycode upgrade again.",
              }),
            )
          // A retained second link lets Windows drop the running image. Without one, rename it first: renaming a
          // running executable is allowed even when deleting it is not.
          return yield* retaining(
            method,
            Effect.gen(function* () {
              // Replace the binary the user actually ran. An explicit `--method curl` from a source checkout
              // targets the installer's default location instead of the Bun/Node image running this code.
              const binary = installedStandalone ? executable : curlBinary
              const replaced = yield* fs.remove(binary).pipe(Effect.as(true), Effect.orElseSucceed(() => false))
              if (!replaced) yield* fs.rename(binary, `${binary}.old`)
              yield* fs.copy(image, binary)
              if (!replaced) yield* fs.remove(`${binary}.old`).pipe(Effect.ignore)
            }),
          )
        }
        if (method === "brew") return yield* runUpgrade({ method, command: ["brew", "upgrade", packageName] })
        if (method === "winget")
          return yield* retaining(
            method,
            runUpgrade({
              method,
              command: [
                "winget",
                "upgrade",
                ...wingetArgs,
                "--version",
                version,
                "--silent",
                "--accept-package-agreements",
              ],
            }),
          )
        return yield* retaining(method, runUpgrade({ method, command: commands[method] }))
      }),
    ).pipe(
      Effect.mapError((cause) =>
        cause instanceof UpgradeError
          ? cause
          : new UpgradeError(
              {
                title: "Could not prepare the HadryCode upgrade",
                detail: errorDetail(cause),
                retry: "Fix the issue above, then run hadrycode upgrade again.",
              },
              { cause },
            ),
      ),
      Effect.asVoid,
    )
  })

  const inspect = Effect.fnUntraced(function* () {
    if (HADRYCODE_LOCAL || ["1", "true"].includes(process.env.HADRYCODE_DISABLE_AUTOUPDATE?.toLowerCase() ?? "")) {
      yield* Effect.logInfo("update check skipped", {
        reason: HADRYCODE_LOCAL ? "local-install" : "disabled",
        version: HADRYCODE_VERSION,
        channel: HADRYCODE_CHANNEL,
      })
      return undefined
    }
    const policy = yield* readPolicy()
    if (policy === "disable") {
      yield* Effect.logInfo("update check skipped", { reason: "policy-disabled" })
      return undefined
    }

    const current = yield* Ref.get(installedVersion)
    const version = yield* latest()
    yield* Effect.logInfo("update check", {
      current,
      latest: version,
    })
    const next = action(current, version, policy)
    if (next === "none") {
      yield* Effect.logInfo("update check done", { action: "up-to-date" })
      return undefined
    }
    yield* Effect.logInfo("HadryCode update available", { current, latest: version, action: next })
    return { policy, version }
  })

  const install = Effect.fnUntraced(function* (version: string) {
    const detected = yield* method()
    if (!detected) {
      yield* Effect.logWarning("update skipped: installation method not found")
      return false
    }
    const current = yield* Ref.get(installedVersion)
    yield* upgrade(detected, version)
    yield* Ref.set(installedVersion, version)
    yield* Effect.logInfo("updated HadryCode", { from: current, to: version, method: detected })
    return true
  })

  const apply = Effect.fn("cli.updater.apply")(function* (version: string) {
    if (!(yield* install(version)))
      return yield* Effect.fail(
        new Error(
          "Could not detect the installation method. Update with your package manager or download the latest release.",
        ),
      )
  })

  const check = Effect.fn("cli.updater.check")(function* () {
    if (HADRYCODE_LOCAL)
      return {
        type: "unavailable" as const,
        message: "This build runs from a source checkout. Use an installed HadryCode release to check for updates.",
      }
    const detected = yield* method()
    if (!detected)
      return {
        type: "unavailable" as const,
        message:
          "Could not detect the installation method. Update with your package manager or download the latest release.",
      }
    const version = yield* latest(detected)
    if (!parseReleaseVersion(version)) return yield* Effect.fail(new Error(`Invalid version: ${version}`))
    const current = yield* Ref.get(installedVersion)
    if (action(current, version, "auto") === "none") {
      // An earlier check may have installed the update while this client is still running.
      return action(HADRYCODE_VERSION, current, "auto") === "none"
        ? undefined
        : { type: "installed" as const, version: current }
    }
    return { type: "available" as const, version }
  })

  const run = Effect.fn("cli.updater.run")(
    function* (onInstall: (version: string) => void = () => {}) {
      const result = yield* inspect()
      if (!result) return undefined
      if (result.policy === "notify") return { type: "available" as const, version: result.version }
      onInstall(result.version)
      if (!(yield* install(result.version))) return yield* Effect.fail(new Error("Installation method not found"))
      return { type: "installed" as const, version: result.version }
    },
    Effect.catch((error) => Effect.logWarning("update check failed", { error }).pipe(Effect.as(undefined))),
  )

  return Service.of({ run, check, apply, method, latest, upgrade, removal })
})

export const layer = Layer.effect(Service, make)

export * as Updater from "./updater"
export { action, type Action, type Policy } from "./updater-action"
