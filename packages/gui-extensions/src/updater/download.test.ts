import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "bun:test"
import { ensureInstaller, partPath, pendingDirectory, updateInfoPath } from "./download"

type Server = {
  readonly url: string
  readonly ranges: Array<{ start: number; end: number }>
  stop(): Promise<void>
}

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function sha512(data: Uint8Array) {
  return createHash("sha512").update(data).digest("base64")
}

function payload(size: number) {
  const bytes = Buffer.allocUnsafe(size)

  for (let index = 0; index < size; index++) bytes[index] = (index * 31 + (index >> 8)) & 0xff

  return bytes
}

function parseRange(header: string | null, size: number) {
  if (!header) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim())

  if (!match) return undefined
  const start = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1

  if (start > end || start >= size) return undefined

  return { start, end }
}

function nativeFetch(url: string, init?: RequestInit) {
  return Bun.fetch(url, init)
}

async function serve(data: Buffer, mode: () => "ok" | "drop" | "unavailable"): Promise<Server> {
  const ranges: Array<{ start: number; end: number }> = []
  let dropped = false

  const server = createServer((request, response) => {
    const current = mode()

    if (current === "unavailable") {
      response.writeHead(503).end("unavailable")

      return
    }

    const range = parseRange(request.headers.range ?? null, data.byteLength)

    if (!range) {
      response.writeHead(416, { "content-range": `bytes */${data.byteLength}` }).end()

      return
    }

    ranges.push(range)
    const slice = data.subarray(range.start, range.end + 1)

    response.writeHead(206, {
      "content-range": `bytes ${range.start}-${range.end}/${data.byteLength}`,
      "content-length": String(slice.byteLength),
      "accept-ranges": "bytes",
    })

    if (current === "drop" && !dropped) {
      dropped = true
      response.write(slice.subarray(0, Math.min(300_000, slice.byteLength)))
      setTimeout(() => response.destroy(new Error("connection dropped")), 10)

      return
    }

    response.end(slice)
  })

  const listening = new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  await listening
  const address = server.address()

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Node's server.address() returns AddressInfo, a pipe string, or null.
  if (!address || typeof address === "string") throw new Error("The test server did not bind a TCP port")

  return {
    url: `http://127.0.0.1:${address.port}/installer.exe`,
    ranges,
    async stop() {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

describe("ensureInstaller", () => {
  test("resumes a dropped transfer from persisted bytes and writes electron-updater metadata", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hadrycode-updater-"))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const data = payload(2_500_000)
    let drops = 0
    const server = await serve(data, () => (drops++ === 0 ? "drop" : "ok"))
    cleanups.push(() => server.stop())
    const messages: string[] = []

    const file = await ensureInstaller({
      url: server.url,
      fileName: "HadryCode-Setup-2.2.0.exe",
      sha512: sha512(data),
      size: data.byteLength,
      cacheDir: dir,
      chunkSize: 1_000_000,
      fetch: nativeFetch,
      log: (message) => messages.push(message),
    })

    expect(await readFile(file)).toEqual(data)
    expect(file).toBe(join(pendingDirectory(dir), "HadryCode-Setup-2.2.0.exe"))
    expect(JSON.parse(await readFile(updateInfoPath(dir), "utf8"))).toEqual({
      fileName: "HadryCode-Setup-2.2.0.exe",
      sha512: sha512(data),
      isAdminRightsRequired: false,
    })
    expect(server.ranges.length).toBeGreaterThan(2)
    expect(server.ranges[1]?.start).toBeGreaterThan(0)
    expect(server.ranges.some((range) => range.start === 0 && server.ranges.indexOf(range) > 0)).toBe(false)
    expect(messages.some((message) => message.includes("resuming from saved bytes"))).toBe(true)
    await expect(stat(partPath(dir, "HadryCode-Setup-2.2.0.exe"))).rejects.toThrow()
  })

  test("keeps downloaded bytes when the network fails and resumes them on the next run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hadrycode-updater-"))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const data = payload(1_600_000)
    let phase: "failing" | "ok" = "failing"
    let first = true

    const server = await serve(data, () => {
      if (phase === "ok") return "ok"

      if (first) {
        first = false

        return "drop"
      }

      return "unavailable"
    })

    cleanups.push(() => server.stop())

    const options = {
      url: server.url,
      fileName: "HadryCode-Setup-2.2.0.exe",
      sha512: sha512(data),
      size: data.byteLength,
      cacheDir: dir,
      chunkSize: 1_000_000,
      retries: 1,
      fetch: nativeFetch,
    }

    // First attempt saves partial bytes, then the next one sees the server unavailable and gives up.
    let error: Error | undefined

    try {
      await ensureInstaller(options)
    } catch (failure) {
      error = failure instanceof Error ? failure : new Error(String(failure))
    }

    expect(error).toBeInstanceOf(Error)
    const part = partPath(dir, options.fileName)
    const saved = (await stat(part)).size

    expect(saved).toBeGreaterThan(0)
    await expect(stat(updateInfoPath(dir))).rejects.toThrow()
    phase = "ok"
    const before = server.ranges.length
    const file = await ensureInstaller(options)

    expect(await readFile(file)).toEqual(data)
    expect(server.ranges[before]?.start).toBe(saved)
    expect(server.ranges.slice(before).every((range) => range.start >= saved)).toBe(true)
  })

  test("restarts from scratch when persisted partial bytes do not match the checksum", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hadrycode-updater-"))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const data = payload(600_000)
    const server = await serve(data, () => "ok")
    cleanups.push(() => server.stop())
    const fileName = "HadryCode-Setup-2.2.0.exe"
    // Leave a corrupt part file for the same release; the checksum mismatch must trigger a clean retry.
    await mkdir(pendingDirectory(dir), { recursive: true })
    await writeFile(partPath(dir, fileName), Buffer.alloc(200_000, 7))

    const file = await ensureInstaller({
      url: server.url,
      fileName,
      sha512: sha512(data),
      size: data.byteLength,
      cacheDir: dir,
      chunkSize: 400_000,
      fetch: nativeFetch,
    })

    expect(await readFile(file)).toEqual(data)
    expect(server.ranges.some((range) => range.start === 0)).toBe(true)
  })
})
