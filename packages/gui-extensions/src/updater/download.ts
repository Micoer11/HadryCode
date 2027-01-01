import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"

/** Structured details attached to download lifecycle log messages. */
export type DownloadLogDetails = Record<string, string | number | boolean>

const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024

const DEFAULT_RETRIES = 8

const MAX_BACKOFF_MS = 15_000

export type ResumableDownloadOptions = {
  /** Resolved URL of the installer file. */
  readonly url: string
  /** File name electron-updater expects in the pending update directory. */
  readonly fileName: string
  /** Base64 SHA-512 digest published in the update feed. */
  readonly sha512: string
  /** Published installer size in bytes, when the feed includes it. */
  readonly size?: number
  /** Updater cache directory (the parent of `pending`). */
  readonly cacheDir: string
  /** Extra request headers, such as the updater User-Agent. */
  readonly headers?: Record<string, string>
  /** Whether the installer needs administrator rights. */
  readonly isAdminRightsRequired?: boolean
  /** Bytes requested per ranged request. Defaults to 2 MiB. */
  readonly chunkSize?: number
  /** Consecutive failed attempts without any received bytes before giving up. Defaults to 8. */
  readonly retries?: number
  /** Observer for download lifecycle messages. */
  readonly log?: (message: string, details?: DownloadLogDetails) => void
  /** HTTP client override for tests. Defaults to the global `fetch`. */
  readonly fetch?: (url: string, init?: RequestInit) => Promise<Response>
}

type UpdateInfoFile = {
  readonly fileName: string
  readonly sha512: string
  readonly isAdminRightsRequired: boolean
}

type PartialState = {
  readonly fileName: string
  readonly sha512: string
}

class PermanentDownloadError extends Error {}

export function pendingDirectory(cacheDir: string) {
  return join(cacheDir, "pending")
}

export function updateInfoPath(cacheDir: string) {
  return join(pendingDirectory(cacheDir), "update-info.json")
}

export function partPath(cacheDir: string, fileName: string) {
  return join(pendingDirectory(cacheDir), `${basename(fileName)}.part`)
}

/** Writes the metadata electron-updater checks before adopting an already downloaded installer. */
export async function writeUpdateInfo(cacheDir: string, info: UpdateInfoFile) {
  const dir = pendingDirectory(cacheDir)
  await mkdir(dir, { recursive: true })
  const target = updateInfoPath(cacheDir)
  const temporary = `${target}.tmp`
  await writeFile(temporary, JSON.stringify(info), "utf8")
  await rm(target, { force: true })
  await rename(temporary, target)
}

async function hashFile(file: string) {
  const hash = createHash("sha512")

  for await (const chunk of createReadStream(file)) {
    // SAFETY: createReadStream without an encoding option yields Buffer chunks.
    hash.update(chunk as Buffer)
  }

  return hash.digest("base64")
}

async function sizeOf(file: string) {
  try {
    return (await stat(file)).size
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined
    throw error
  }
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"))

    // SAFETY: callers compare every field they read against the expected release, so malformed fields are a cache miss.
    return value as T
  } catch {
    return undefined
  }
}

async function isStaged(cacheDir: string, fileName: string, sha512: string) {
  const target = join(pendingDirectory(cacheDir), fileName)
  const info = await readJson<UpdateInfoFile>(updateInfoPath(cacheDir))

  if (!info || info.fileName !== fileName || info.sha512 !== sha512) return false

  if ((await sizeOf(target)) === undefined) return false

  return (await hashFile(target)) === sha512
}

/** Drops cached bytes from another release or a corrupt completed file. */
async function resetPending(cacheDir: string, fileName: string) {
  const final = join(pendingDirectory(cacheDir), fileName)
  await Promise.all([
    rm(partPath(cacheDir, fileName), { force: true }),
    rm(`${partPath(cacheDir, fileName)}.json`, { force: true }),
    rm(final, { force: true }),
    rm(updateInfoPath(cacheDir), { force: true }),
  ])
}

type RangeResult = {
  readonly bytes: number
  readonly total?: number
  readonly complete: boolean
}

type ParsedRange = {
  readonly start: number
  readonly end: number
  readonly total?: number
}

function parseContentRange(header: string | null): ParsedRange | undefined {
  if (!header) return undefined
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim())

  if (!match) return undefined
  const total = match[3] === "*" ? undefined : Number(match[3])

  return { start: Number(match[1]), end: Number(match[2]), total }
}

function parseUnsatisfiedRange(header: string | null) {
  if (!header) return undefined
  const match = /^bytes\s+\*\/(\d+)$/i.exec(header.trim())

  return match ? Number(match[1]) : undefined
}

function retryDelay(failures: number) {
  return Math.min(MAX_BACKOFF_MS, 250 * 2 ** (failures - 1))
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

async function downloadChunk(options: {
  readonly url: string
  readonly headers: Record<string, string>
  readonly part: string
  readonly offset: number
  readonly chunkSize: number
  readonly knownTotal?: number
  readonly log?: ResumableDownloadOptions["log"]
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
}): Promise<RangeResult> {
  const { url, headers, part, offset, chunkSize, knownTotal, log, fetch: request } = options
  const end = knownTotal === undefined ? offset + chunkSize - 1 : Math.min(offset + chunkSize - 1, knownTotal - 1)

  const response = await request(url, {
    headers: {
      ...headers,
      "Accept-Encoding": "identity",
      Range: `bytes=${offset}-${end}`,
    },
    redirect: "follow",
  })

  if (response.status === 416) {
    const total = parseUnsatisfiedRange(response.headers.get("content-range"))

    await response.body?.cancel()

    if (total !== undefined && offset === total) return { bytes: 0, total, complete: true }
    throw new Error(`The update server rejected byte range ${offset}-${end}`)
  }

  if (!response.ok) {
    const message = `The update server answered ${response.status} for byte range ${offset}-${end}`

    await response.body?.cancel()

    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
      throw new PermanentDownloadError(message)
    }

    throw new Error(message)
  }

  if (response.status !== 200 && response.status !== 206) {
    await response.body?.cancel()
    throw new Error(`Unexpected update server response ${response.status}`)
  }

  let writeOffset = offset
  let total: number | undefined
  let ignoreRange = false

  if (response.status === 206) {
    const range = parseContentRange(response.headers.get("content-range"))

    if (!range || range.start !== offset) {
      await response.body?.cancel()
      throw new Error(`The update server returned an unexpected byte range for offset ${offset}`)
    }

    total = range.total ?? knownTotal
  } else {
    // The server ignored Range. Start over if we already had bytes on disk.
    ignoreRange = true
    const length = Number(response.headers.get("content-length"))

    total = Number.isFinite(length) && length >= 0 ? length : knownTotal
    log?.("update server ignored byte range; restarting download", { offset })
  }

  if (ignoreRange && offset > 0) writeOffset = 0

  const handle = await open(part, writeOffset > 0 ? "r+" : "w")
  let written = 0
  let lastSync = 0

  try {
    if (!response.body) {
      if (total === undefined) return { bytes: 0, complete: true }

      if (writeOffset >= total) return { bytes: 0, total, complete: true }
      throw new Error("The update response had no body")
    }

    for await (const value of response.body) {
      // SAFETY: Fetch body streams yield Uint8Array chunks.
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array)

      if (chunk.byteLength === 0) continue
      const { bytesWritten } = await handle.write(chunk, 0, chunk.byteLength, writeOffset)

      if (bytesWritten !== chunk.byteLength) {
        throw new Error(`Only wrote ${bytesWritten} of ${chunk.byteLength} update bytes`)
      }

      writeOffset += bytesWritten
      written += bytesWritten

      // Keep persisted progress in coarse steps so a power loss loses at most a few megabytes.
      if (writeOffset - lastSync >= 1024 * 1024) {
        await handle.sync()
        lastSync = writeOffset
      }
    }

    await handle.sync()
  } finally {
    await handle.close()
  }

  if (total !== undefined && writeOffset > total) {
    throw new Error("The update server sent more bytes than its declared size")
  }

  return { bytes: written, total, complete: total !== undefined && writeOffset >= total }
}

async function downloadToPart(options: ResumableDownloadOptions) {
  const { url, fileName, cacheDir, headers = {}, chunkSize = DEFAULT_CHUNK_SIZE, log } = options
  const pending = pendingDirectory(cacheDir)
  const part = partPath(cacheDir, fileName)
  const stateFile = `${part}.json`
  await mkdir(pending, { recursive: true })

  const previous = await readJson<PartialState>(stateFile)

  if (previous && (previous.fileName !== fileName || previous.sha512 !== options.sha512)) {
    log?.("discarding partial update for another release", { fileName: previous.fileName })
    await rm(part, { force: true })
  }

  await writeFile(stateFile, JSON.stringify({ fileName, sha512: options.sha512 } satisfies PartialState), "utf8")

  const retries = options.retries ?? DEFAULT_RETRIES
  let total = options.size
  let failures = 0

  for (;;) {
    const current = (await sizeOf(part)) ?? 0

    if (total !== undefined && current > total) {
      log?.("partial update was larger than the published installer; starting over", { current, total })
      await rm(part, { force: true })
      failures = 0
      continue
    }

    if (total !== undefined && current === total) return

    try {
      const result = await downloadChunk({
        url,
        headers,
        part,
        offset: current,
        chunkSize,
        knownTotal: total,
        log,
        fetch: options.fetch ?? globalThis.fetch,
      })

      if (result.total !== undefined) total = result.total
      failures = 0

      if (result.complete || (total !== undefined && ((await sizeOf(part)) ?? 0) >= total)) return
    } catch (error) {
      if (error instanceof PermanentDownloadError) throw error
      const after = (await sizeOf(part)) ?? 0

      if (after > current) {
        // Bytes reached the disk before the connection dropped; resume right away.
        failures = 0
        log?.("update download interrupted; resuming from saved bytes", { offset: after, error: String(error) })
        continue
      }

      failures++

      if (failures > retries) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`The update download failed after ${failures} attempts without progress: ${message}`)
      }

      const delay = retryDelay(failures)
      log?.("update download failed; retrying", { failures, delay, error: String(error) })
      await sleep(delay)
    }
  }
}

/**
 * Downloads an installer into electron-updater's pending cache, resuming from bytes already persisted to disk.
 * The installer is verified against the feed SHA-512 before `update-info.json` lets electron-updater adopt it.
 */
export async function ensureInstaller(options: ResumableDownloadOptions) {
  const { fileName, sha512, cacheDir, log } = options
  const pending = pendingDirectory(cacheDir)
  const final = join(pending, basename(fileName))
  await mkdir(pending, { recursive: true })

  if (await isStaged(cacheDir, fileName, sha512)) {
    log?.("update installer already staged", { fileName })

    return final
  }

  if ((await sizeOf(final)) !== undefined) await rm(final, { force: true })

  if ((await readJson<UpdateInfoFile>(updateInfoPath(cacheDir)))?.sha512 !== sha512) {
    await rm(updateInfoPath(cacheDir), { force: true })
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    await downloadToPart(options)
    const part = partPath(cacheDir, fileName)

    if ((await hashFile(part)) === sha512) {
      if ((await sizeOf(final)) !== undefined) await rm(final, { force: true })
      await rename(part, final)
      await rm(`${part}.json`, { force: true })
      await writeUpdateInfo(cacheDir, {
        fileName: basename(fileName),
        sha512,
        isAdminRightsRequired: options.isAdminRightsRequired === true,
      })
      log?.("update installer downloaded and verified", { fileName })

      return final
    }

    log?.("update installer checksum did not match; downloading it again", { fileName })
    await resetPending(cacheDir, fileName)
  }

  throw new Error("The downloaded update failed its SHA-512 checksum")
}
