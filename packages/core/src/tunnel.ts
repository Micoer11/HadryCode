export * as Tunnel from "./tunnel.js"

import { Context, Deferred, Effect, Exit, Fiber, Layer, Ref, Schema, Scope, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import os from "os"
import path from "path"
import { Tunnel } from "@hadrycode/schema/tunnel"
import { FSUtil } from "@hadrycode/util/fs-util"
import { AppProcess } from "@hadrycode/util/process"
import { makeGlobalNode } from "@hadrycode/util/effect/app-node"
import { openLanLink } from "./tunnel-lan.js"

export const Info = Tunnel.Info
export type Info = Tunnel.Info

/** Cloudflare's own release channel; a quick tunnel needs no account. */
const RELEASE = "https://github.com/cloudflare/cloudflared/releases/latest/download"
const URL_MARKER = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
/**
 * Links publish through Cloudflare quick tunnels only. Free SSH remote forwards (lhr.life and similar hosts) are
 * slow and unreliable, so there is no SSH fallback.
 */
/**
 * A quick tunnel's hostname is fresh on every attempt, so its DNS and edge route can take well over a minute to
 * answer. One overall budget covers announcing the address and waiting for it to reach this app; restarting
 * cloudflared on a short timeout only trades a propagating hostname for a new one that has to start over.
 */
export const READY_TIMEOUT_MS = 4 * 60_000
export const READY_INTERVAL_MS = 1_000
export const READY_REQUEST_TIMEOUT_MS = 8_000
const START_TIMEOUT_MS = 30_000
const CLOUDFLARE_ATTEMPTS = 3
/** Retrying after an announced address failed needs enough time left for a fresh hostname to propagate. */
const REACHABILITY_RETRY_BUDGET_MS = 60_000
/** Retrying before an address was announced only needs time to start cloudflared again. */
const START_RETRY_BUDGET_MS = 5_000
export const REACHABILITY_TIMEOUT_MESSAGE = "The public address did not reach the app in time"

/** Decides whether another cloudflared attempt fits inside the overall readiness budget. */
export function tunnelRetryAllowed(input: {
  attempt: number
  maxAttempts?: number
  deadline: number
  now?: number
  reachabilityTimeout?: boolean
}) {
  const maxAttempts = input.maxAttempts ?? CLOUDFLARE_ATTEMPTS
  if (input.attempt >= maxAttempts) return false
  const remaining = input.deadline - (input.now ?? Date.now())
  return remaining > (input.reachabilityTimeout ? REACHABILITY_RETRY_BUDGET_MS : START_RETRY_BUDGET_MS)
}

export class UnsupportedPlatformError extends Schema.TaggedError<UnsupportedPlatformError>()(
  "Tunnel.UnsupportedPlatformError",
  { platform: Schema.String, arch: Schema.String },
) {}

export class DownloadError extends Schema.TaggedError<DownloadError>()("Tunnel.DownloadError", {
  message: Schema.String,
}) {}

export class StartError extends Schema.TaggedError<StartError>()("Tunnel.StartError", {
  message: Schema.String,
}) {}

export type TunnelError = UnsupportedPlatformError | DownloadError | StartError

export interface Interface {
  /** Every link this process is publishing right now, in the order they were created. */
  readonly status: () => Effect.Effect<ReadonlyArray<Info>>
  readonly start: (input: { origin: string; password?: string; mode?: Tunnel.Mode }) => Effect.Effect<Info, TunnelError>
  /** Stops one link by id, or every link when no id is given, and answers with the links still running. */
  readonly stop: (id?: string) => Effect.Effect<ReadonlyArray<Info>>
}

export class Service extends Context.Service<Service, Interface>()("@hadrycode/Tunnel") {}

/** The release asset Cloudflare publishes for a platform, or undefined when it publishes none. */
export function asset(platform: NodeJS.Platform = process.platform, arch: string = process.arch) {
  const name =
    platform === "win32"
      ? arch === "arm64"
        ? "cloudflared-windows-arm64.exe"
        : "cloudflared-windows-amd64.exe"
      : platform === "darwin"
        ? arch === "arm64"
          ? "cloudflared-darwin-arm64.tgz"
          : "cloudflared-darwin-amd64.tgz"
        : platform === "linux"
          ? arch === "arm64"
            ? "cloudflared-linux-arm64"
            : arch === "arm"
              ? "cloudflared-linux-arm"
              : "cloudflared-linux-amd64"
          : undefined

  return name ? { name, url: `${RELEASE}/${name}`, archive: name.endsWith(".tgz") } : undefined
}

/**
 * Where the app's installer puts cloudflared: the desktop build copies it into its resources directory, which also
 * holds the CLI executable. `HADRYCODE_CLOUDFLARED` lets a deployment point at its own binary.
 */
export function bundledCopies(name: string) {
  const resources = (process as { resourcesPath?: string }).resourcesPath
  const candidates = [
    process.env.HADRYCODE_CLOUDFLARED,
    resources ? path.join(resources, "cloudflared", name) : undefined,
    path.join(path.dirname(process.execPath), "cloudflared", name),
  ]
  // A source checkout runs from the repo or one of its packages, while the packaged app reads resourcesPath.
  // Walk up a few directories from both the working directory and this module so `hadrycode dev` finds the
  // bundled binary in packages/desktop/resources/cloudflared instead of downloading or falling back.
  const moduleDir = (import.meta as { dir?: string }).dir
  for (const start of [process.cwd(), moduleDir]) {
    if (!start) continue
    let current = path.resolve(start)
    for (let depth = 0; depth < 7; depth++) {
      candidates.push(
        path.join(current, "resources", "cloudflared", name),
        path.join(current, "packages", "desktop", "resources", "cloudflared", name),
      )
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return [...new Set(candidates.filter((file): file is string => Boolean(file)))]
}

/** The public URL a cloudflared log line announced, if it announced one. */
export function tunnelURL(line: string) {
  return line.match(URL_MARKER)?.[0]
}

/** A cloudflared line that explains why it could not register the tunnel. */
export function tunnelFailure(line: string) {
  // cloudflared logs harmless "ERR" diagnostics (for example the UDP receive-buffer warning) while the quick
  // tunnel is starting. Only lines that actually prevent registration should abort the attempt.
  if (/failed to sufficiently increase receive buffer size/i.test(line)) return undefined
  return /(^|\s)ERR\s|failed to (request|start|connect)|no such host|unable to start tunnel|could not request quick tunnel/i.test(
    line,
  )
    ? line.trim()
    : undefined
}

/**
 * Whether a response from a public address was answered by this app. Before the tunnel edge routes to the local
 * server it can return a gateway error page, so only the app's own preferences route counts: either the stored
 * preferences (200) or the link's authentication challenge (401) that the app itself emits.
 */
export function tunnelReachable(input: { status: number; challenge: boolean; body: string }) {
  if (input.status === 200) return true
  return input.status === 401 && (input.challenge || input.body.includes("UnauthorizedError"))
}

const linkAuthorization = (password: string) =>
  `Basic ${Buffer.from(`hadrycode:${password}`).toString("base64")}`

/** One published link: its public description plus the transport currently serving it. */
type Active = {
  info: Info
  child?: ChildProcessSpawner.ChildProcessHandle
  fibers: ReadonlyArray<Fiber.Fiber<void>>
  job?: Fiber.Fiber<void>
  /** Closes a local network listener; absent for public cloudflared tunnels. */
  close?: () => Promise<void>
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const proc = yield* AppProcess.Service
    // Transports outlive an individual call, so their pipe readers and processes live in a service scope.
    // Closing that scope when the service shuts down kills every cloudflared child so no transport leaks.
    const scope = yield* Scope.make()
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
    const tunnels = yield* Ref.make<ReadonlyMap<string, Active>>(new Map())
    // Local network listeners live outside the fiber scope, so close them when the service shuts down.
    yield* Effect.addFinalizer(() =>
      Ref.get(tunnels).pipe(
        Effect.flatMap((active) =>
          Effect.forEach(
            [...active.values()],
            (entry) => (entry.close ? Effect.promise(() => entry.close!()).pipe(Effect.ignore) : Effect.void),
            { discard: true },
          ),
        ),
      ),
    )

    const list = Effect.fn("Tunnel.list")(function* () {
      const active = yield* Ref.get(tunnels)
      return [...active.values()].map((entry) => entry.info)
    })

    /** Rewrites one link's record; a link that was already stopped is left alone. */
    const update = (id: string, f: (entry: Active) => Active) =>
      Ref.update(tunnels, (active) => {
        const entry = active.get(id)
        if (!entry) return active
        return new Map(active).set(id, f(entry))
      })

    /** Tears down one live transport without touching the connection job that is starting another link. */
    const stopTransport = Effect.fn("Tunnel.stopTransport")(function* (id: string) {
      const entry = (yield* Ref.get(tunnels)).get(id)
      if (!entry) return
      yield* update(id, (current) => ({ ...current, fibers: [] }))
      yield* Effect.forEach(entry.fibers, (fiber) => Fiber.interrupt(fiber).pipe(Effect.ignore)).pipe(Effect.asVoid)
      // A tunnel that already exited answers the kill with an error that carries no user meaning.
      if (entry.child) yield* entry.child.kill({ forceKillAfter: "3 seconds" }).pipe(Effect.ignore)
      if (entry.close) yield* Effect.promise(() => entry.close!()).pipe(Effect.ignore)
    })

    const stop = Effect.fn("Tunnel.stop")(function* (id?: string) {
      const targets = id === undefined ? [...(yield* Ref.get(tunnels)).keys()] : [id]
      yield* Effect.forEach(
        targets,
        (key) =>
          Effect.gen(function* () {
            const entry = (yield* Ref.get(tunnels)).get(key)
            if (!entry) return
            if (entry.job) yield* Fiber.interrupt(entry.job).pipe(Effect.ignore)
            yield* stopTransport(key)
            // A stopped link is gone: its address and password must not linger in a list.
            yield* Ref.update(tunnels, (active) => {
              if (!active.has(key)) return active
              const next = new Map(active)
              next.delete(key)
              return next
            })
          }),
        { discard: true },
      )
      return yield* list()
    })

    /** Downloads cloudflared once into the user cache; later starts reuse the same binary. */
    const ensureBinary = Effect.fn("Tunnel.binary")(function* () {
      const target = asset()
      if (!target) return yield* new UnsupportedPlatformError({ platform: process.platform, arch: process.arch })
      const name = target.name.replace(/\.tgz$/, "")
      // A packaged app ships the binary next to the CLI, so a downloaded copy only covers the source checkout and
      // platforms the installer did not bundle.
      const bundled = yield* Effect.forEach(
        bundledCopies(name),
        (candidate) => fs.existsSafe(candidate).pipe(Effect.map((exists) => (exists ? candidate : undefined))),
        { concurrency: "unbounded" },
      )
      const found = bundled.find((candidate) => candidate !== undefined)
      if (found) return found
      const directory = path.join(os.homedir(), ".cache", "hadrycode", "cloudflared")
      const file = path.join(directory, name)
      if (yield* fs.existsSafe(file)) return file

      yield* fs
        .ensureDir(directory)
        .pipe(Effect.mapError(() => new DownloadError({ message: "Could not prepare the cloudflared cache" })))
      const bytes = yield* Effect.tryPromise({
        try: async () => {
          const response = await fetch(target.url, { redirect: "follow" })
          if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
          return new Uint8Array(await response.arrayBuffer())
        },
        catch: () => new DownloadError({ message: "Could not download cloudflared" }),
      })

      if (!target.archive) {
        yield* fs
          .writeFile(file, bytes)
          .pipe(Effect.mapError(() => new DownloadError({ message: "Could not save cloudflared" })))
        return file
      }

      const archive = `${file}.tgz`
      yield* fs
        .writeFile(archive, bytes)
        .pipe(Effect.mapError(() => new DownloadError({ message: "Could not save cloudflared" })))
      yield* proc
        .run(ChildProcess.make("tar", ["-xzf", archive, "-C", directory], { stdin: "ignore", extendEnv: true }))
        .pipe(Effect.mapError(() => new DownloadError({ message: "Could not extract cloudflared" })))
      yield* fs.remove(archive).pipe(Effect.ignore)
      return file
    })

    /** Drains a child stream line by line: a full pipe would otherwise stall the transport. */
    const pump = (stream: Stream.Stream<Uint8Array, unknown>, onLine: (line: string) => Effect.Effect<void>) =>
      stream.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) => Effect.suspend(() => onLine(line))),
        Effect.ignore,
      )

    /** Resolves with the announced URL, or fails with whatever stopped the transport. */
    const awaitURL = (input: {
      child: ChildProcessSpawner.ChildProcessHandle
      url: Deferred.Deferred<string>
      failure: Deferred.Deferred<string>
      timeout: string
      deadline: number
    }) => {
      // Starting cloudflared shares the link's single overall deadline instead of extending it.
      const budget = Math.min(START_TIMEOUT_MS, Math.max(1, input.deadline - Date.now()))
      return Effect.raceAll([
        Deferred.await(input.url),
        Deferred.await(input.failure).pipe(Effect.flatMap((reason) => Effect.fail(new StartError({ message: reason })))),
        input.child.exitCode.pipe(
          Effect.ignore,
          Effect.andThen(Effect.fail(new StartError({ message: "The tunnel exited before it was ready" }))),
        ),
        Effect.sleep(budget).pipe(Effect.flatMap(() => Effect.fail(new StartError({ message: input.timeout })))),
      ])
    }

    /**
     * Waits until the public address actually reaches this app. A printed URL only means the transport started
     * talking to its edge: the DNS record and edge route can lag behind, and announcing the link earlier makes it
     * fail for the first visitors until they do. Once an address is announced its cloudflared process is kept
     * alive until the link's overall deadline: restarting it would only replace a propagating hostname with a new
     * one. When the deadline passes the link fails and `connect` tears the transport down.
     */
    const awaitReachable = Effect.fn("Tunnel.awaitReachable")(function* (input: {
      url: string
      password?: string
      deadline: number
    }) {
      const headers: Record<string, string> = { accept: "application/json" }
      if (input.password) headers.authorization = linkAuthorization(input.password)
      let lastProbe = "no answer yet"
      // cloudflared keeps running while its fresh hostname propagates (often 1-3 minutes); only one transport is
      // kept alive for the whole budget instead of timing out and provisioning a new hostname every 30 seconds.
      while (Date.now() < input.deadline) {
        const remaining = input.deadline - Date.now()
        const timeout = Math.max(500, Math.min(READY_REQUEST_TIMEOUT_MS, remaining))
        const probe = yield* Effect.tryPromise({
          try: async () => {
            const response = await fetch(`${new URL(input.url).origin}/api/preferences`, {
              headers,
              cache: "no-store",
              redirect: "follow",
              signal: AbortSignal.timeout(timeout),
            })
            const body = await response.text()
            const reachable = tunnelReachable({
              status: response.status,
              challenge: response.headers.has("www-authenticate"),
              body,
            })
            return { reachable, detail: `HTTP ${response.status}` }
          },
          catch: () => new Error("probe failed"),
        }).pipe(Effect.catch(() => Effect.succeed({ reachable: false, detail: "request failed" })))
        if (probe.reachable) return
        lastProbe = probe.detail
        const wait = Math.min(READY_INTERVAL_MS, Math.max(0, input.deadline - Date.now()))
        if (wait > 0) yield* Effect.sleep(wait)
      }
      yield* Effect.logInfo("tunnel address never became reachable", { lastProbe })
      return yield* new StartError({ message: REACHABILITY_TIMEOUT_MESSAGE })
    })

    /** A published tunnel whose transport dies must stop claiming to be live. */
    const watch = (id: string, child: ChildProcessSpawner.ChildProcessHandle) =>
      child.exitCode.pipe(
        Effect.ignore,
        Effect.andThen(
          update(id, (entry) =>
            entry.info.state === "online"
              ? { ...entry, info: { ...entry.info, state: "error", message: "The tunnel connection closed" } }
              : entry,
          ),
        ),
        Effect.forkIn(scope),
      )

    const startCloudflare = Effect.fn("Tunnel.startCloudflare")(function* (
      id: string,
      input: { origin: string; password?: string },
      deadline: number,
    ) {
      const executable = yield* ensureBinary()
      const child = yield* proc
        .spawn(
          ChildProcess.make(
            executable,
            ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", input.origin],
            {
              stdin: "ignore",
              stderr: "pipe",
              env: { ...process.env, NO_COLOR: "1" },
              extendEnv: true,
            },
          ),
        )
        .pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.mapError(() => new StartError({ message: "Could not start cloudflared" })),
        )

      const url = yield* Deferred.make<string>()
      const failure = yield* Deferred.make<string>()
      const announce = (line: string) =>
        Effect.suspend(() => {
          const found = tunnelURL(line)
          if (found) return Deferred.succeed(url, found).pipe(Effect.ignore)
          const reason = tunnelFailure(line)
          if (reason) return Deferred.succeed(failure, reason).pipe(Effect.ignore)
          return Effect.void
        })

      const fiber = yield* Effect.forkIn(pump(child.stderr, announce), scope)
      const watcher = yield* watch(id, child)
      yield* update(id, (entry) => ({ ...entry, child, fibers: [fiber, watcher] }))

      const published = yield* awaitURL({
        child,
        url,
        failure,
        timeout: "Cloudflare did not answer in time",
        deadline,
      })
      yield* awaitReachable({ url: published, password: input.password, deadline })
      return {
        id,
        state: "online",
        mode: "public",
        url: published,
        origin: input.origin,
        binary: executable,
        password: input.password,
      } satisfies Info
    })

    /**
     * Connects one link and records the outcome in its entry. Callers fork this so the
     * request that asked for the link answers at once and the caller polls `status`.
     *
     * Cloudflare is the only transport: a quick tunnel is far faster than the free SSH services and the app reads
     * its event feed over a WebSocket, which the tunnel carries in full. Its edge does hold back chunked response
     * bodies, so the event stream must never travel as server-sent events through it.
     */
    const connect = Effect.fn("Tunnel.connect")(function* (
      id: string,
      input: { origin: string; password?: string },
    ) {
      let lastError: TunnelError | undefined
      // One overall deadline is shared by every attempt: announcing and reachability wait of a single
      // cloudflared process, plus any restart that follows a pre-announcement failure.
      const deadline = Date.now() + READY_TIMEOUT_MS
      for (let attempt = 1; attempt <= CLOUDFLARE_ATTEMPTS; attempt++) {
        const started = yield* startCloudflare(id, input, deadline).pipe(
          Effect.map((info) => ({ ok: true as const, info })),
          Effect.catch((error) =>
            Effect.succeed({ ok: false as const, error: error as TunnelError }),
          ),
        )
        if (started.ok) {
          yield* update(id, (entry) => ({ ...entry, info: started.info }))
          return
        }
        lastError = started.error
        yield* stopTransport(id)
        // A failure before the address was announced can retry cheaply while any budget remains. A
        // reachability timeout already consumed the shared deadline, so it only retries if the remaining
        // budget could still cover propagating a fresh hostname, which normally is never.
        const timedOut = started.error instanceof StartError && started.error.message === REACHABILITY_TIMEOUT_MESSAGE
        if (!tunnelRetryAllowed({ attempt, deadline, reachabilityTimeout: timedOut })) break
        yield* Effect.logInfo("cloudflared attempt failed, retrying", { attempt, message: started.error.message })
        yield* Effect.sleep(600)
      }
      return yield* Effect.fail(lastError ?? new StartError({ message: "Cloudflare did not answer in time" }))
    })

    const start = Effect.fn("Tunnel.start")(function* (input: { origin: string; password?: string; mode?: Tunnel.Mode }) {
      // Every call adds a link: links differ by address and password, so one never replaces another.
      const id = randomUUID()
      if (input.mode === "lan") {
        const password = input.password?.trim() ?? ""
        if (!password) return yield* new StartError({ message: "The local network link needs a password" })
        const opened = yield* Effect.tryPromise({
          try: () => openLanLink({ origin: input.origin, password }),
          catch: (error) => new StartError({ message: error instanceof Error ? error.message : String(error) }),
        })
        const online: Info = {
          id,
          state: "online",
          mode: "lan",
          url: opened.url,
          origin: input.origin,
          password,
        }
        yield* Ref.update(tunnels, (active) => new Map(active).set(id, { info: online, fibers: [], close: opened.close }))
        return online
      }
      const starting: Info = {
        id,
        state: "starting",
        mode: "public",
        origin: input.origin,
        password: input.password,
      }
      yield* Ref.update(tunnels, (active) => new Map(active).set(id, { info: starting, fibers: [] }))

      const job = yield* connect(id, input).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* stopTransport(id)
            yield* update(id, (entry) => ({ ...entry, info: { ...entry.info, state: "error", message: error.message } }))
          }),
        ),
        Effect.forkIn(scope),
      )
      yield* update(id, (entry) => ({ ...entry, job }))
      return starting
    })

    return Service.of({ status: list, start, stop })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [FSUtil.node, AppProcess.node] })
