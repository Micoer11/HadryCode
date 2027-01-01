import { describe, expect, test } from "bun:test"
import { createServer, type Server } from "node:http"
import { connect as netConnect, type Socket } from "node:net"
import {
  READY_TIMEOUT_MS,
  REACHABILITY_TIMEOUT_MESSAGE,
  tunnelReachable,
  tunnelRetryAllowed,
  tunnelURL,
  tunnelFailure,
} from "@hadrycode/core/tunnel"
import { isLoopbackOrigin, lanAddresses, openLanLink } from "@hadrycode/core/tunnel-lan"

describe("tunnel readiness budget", () => {
  test("keeps one long overall budget instead of short per-attempt cycles", () => {
    expect(READY_TIMEOUT_MS).toBeGreaterThanOrEqual(4 * 60_000)
  })

  test("retries failures before the URL was announced while time remains", () => {
    const now = 1_000
    expect(tunnelRetryAllowed({ attempt: 1, deadline: now + 20_000, now })).toBe(true)
    expect(tunnelRetryAllowed({ attempt: 1, deadline: now + 2_000, now })).toBe(false)
    expect(tunnelRetryAllowed({ attempt: 3, deadline: now + 200_000, now })).toBe(false)
  })

  test("only restarts cloudflared after a reachability timeout when a fresh hostname can still propagate", () => {
    const now = 1_000
    expect(
      tunnelRetryAllowed({ attempt: 1, deadline: now + 120_000, now, reachabilityTimeout: true }),
    ).toBe(true)
    expect(
      tunnelRetryAllowed({ attempt: 1, deadline: now + 30_000, now, reachabilityTimeout: true }),
    ).toBe(false)
  })

  test("keeps the public failure wording intact", () => {
    expect(REACHABILITY_TIMEOUT_MESSAGE).toBe("The public address did not reach the app in time")
  })
})

describe("tunnel log parsing and reachability", () => {
  test("extracts the announced quick tunnel address", () => {
    expect(tunnelURL("INF |  https://soft-river-123.trycloudflare.com  |")).toBe(
      "https://soft-river-123.trycloudflare.com",
    )
  })

  test("ignores harmless UDP buffer advice but reports real transport errors", () => {
    expect(tunnelFailure("ERR failed to sufficiently increase receive buffer size")).toBeUndefined()
    expect(tunnelFailure("ERR failed to request quick Tunnel: 429")).toBeDefined()
  })

  test("accepts only this app's public responses, not an edge error page", () => {
    expect(tunnelReachable({ status: 200, challenge: false, body: "{}" })).toBe(true)
    expect(tunnelReachable({ status: 401, challenge: true, body: "" })).toBe(true)
    expect(tunnelReachable({ status: 530, challenge: false, body: "origin unreachable" })).toBe(false)
    expect(tunnelReachable({ status: 502, challenge: false, body: "<html>Bad gateway</html>" })).toBe(false)
  })
})

function closeServer(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })
}

async function targetServer() {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ url: request.url, host: request.headers.host, authorization: request.headers.authorization }))
  })
  server.on("upgrade", (_request, socket) => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.on("data", (chunk) => socket.write(chunk))
    socket.on("end", () => socket.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("target did not bind")
  return { server, url: `http://127.0.0.1:${address.port}`, port: address.port }
}

describe("local network link", () => {
  test("only forwards to the server on this machine", async () => {
    expect(isLoopbackOrigin("http://127.0.0.1:4096")).toBe(true)
    expect(isLoopbackOrigin("http://localhost:4096")).toBe(true)
    expect(isLoopbackOrigin("http://192.168.1.5:4096")).toBe(false)
    expect(isLoopbackOrigin("https://example.com")).toBe(false)
    await expect(openLanLink({ origin: "http://example.com", password: "secret" })).rejects.toThrow()
    await expect(openLanLink({ origin: "http://127.0.0.1:4096", password: "  " })).rejects.toThrow()
    expect(lanAddresses().some((address) => address.startsWith("169.254."))).toBe(false)
  })

  test("requires its own password and forwards http to the local server", async () => {
    const target = await targetServer()
    const link = await openLanLink({ origin: target.url, password: "lan-pass" })
    try {
      const parsed = new URL(link.url)
      expect(parsed.hostname).toBe(lanAddresses()[0])
      const local = `http://127.0.0.1:${parsed.port}`

      // A navigation without credentials is challenged like the server's own sign-in.
      const challenge = await fetch(`${local}/api/preferences`)
      expect(challenge.status).toBe(401)
      expect(challenge.headers.get("www-authenticate")).toContain("Basic")
      await challenge.text()

      // Background fetches get a plain 401 so the browser does not stall on a native prompt.
      const bare = await fetch(`${local}/api/preferences`, { headers: { "sec-fetch-mode": "cors" } })
      expect(bare.status).toBe(401)
      expect(bare.headers.get("www-authenticate")).toBeNull()
      await bare.text()

      // Another password, including the server's own pattern, does not open this link.
      const wrong = await fetch(`${local}/api/preferences`, {
        headers: { authorization: `Basic ${btoa("hadrycode:wrong")}` },
      })
      expect(wrong.status).toBe(401)
      await wrong.text()

      // The link password opens the app, sets a host session cookie, and never travels further inward.
      const opened = await fetch(`${local}/api/preferences`, {
        headers: { authorization: `Basic ${btoa("hadrycode:lan-pass")}` },
      })
      expect(opened.status).toBe(200)
      const openedBody = (await opened.json()) as { url?: string; host?: string; authorization?: string }
      expect(openedBody).toMatchObject({ url: "/api/preferences", host: `127.0.0.1:${target.port}` })
      expect(openedBody.authorization).toBeUndefined()
      const cookie = opened.headers.get("set-cookie")
      expect(cookie).toContain("hadrycode_lan=")
      const session = cookie!.split(";")[0]!

      const later = await fetch(`${local}/api/session`, { headers: { cookie: session } })
      expect(later.status).toBe(200)
      const laterBody = (await later.json()) as { url?: string; authorization?: string }
      expect(laterBody).toMatchObject({ url: "/api/session" })
      expect(laterBody.authorization).toBeUndefined()

      // The query credential works for clients that cannot send headers.
      const token = encodeURIComponent(btoa("hadrycode:lan-pass"))
      const queried = await fetch(`${local}/api/info?auth_token=${token}`)
      expect(queried.status).toBe(200)
      expect(((await queried.json()) as { authorization?: string }).authorization).toBeUndefined()
    } finally {
      await link.close()
      await closeServer(target.server)
    }
  })

  test("carries websocket upgrades with the session cookie", async () => {
    const target = await targetServer()
    const link = await openLanLink({ origin: target.url, password: "lan-pass" })
    try {
      const port = Number(new URL(link.url).port)
      const opened = await fetch(`http://127.0.0.1:${port}/`, {
        headers: { authorization: `Basic ${btoa("hadrycode:lan-pass")}` },
      })
      const cookie = opened.headers.get("set-cookie")!.split(";")[0]!
      await opened.text()

      const denied = await new Promise<string>((resolve, reject) => {
        const socket = netConnect(port, "127.0.0.1", () => {
          socket.write(
            `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
          )
        })
        let text = ""
        socket.on("data", (chunk) => (text += chunk.toString("utf8")))
        socket.on("end", () => resolve(text))
        socket.on("error", reject)
      })
      expect(denied).toContain("401 Unauthorized")

      const upgraded = await new Promise<{ socket: Socket; head: string }>((resolve, reject) => {
        const socket = netConnect(port, "127.0.0.1", () => {
          socket.write(
            `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: ${cookie}\r\n\r\n`,
          )
        })
        let buffer = ""
        const onData = (chunk: Buffer) => {
          buffer += chunk.toString("utf8")
          if (!buffer.includes("\r\n\r\n")) return
          socket.off("data", onData)
          if (buffer.startsWith("HTTP/1.1 401")) {
            socket.destroy()
            reject(new Error("upgrade was rejected"))
            return
          }
          resolve({ socket, head: buffer.slice(0, buffer.indexOf("\r\n\r\n") + 4) })
        }
        socket.on("data", onData)
        socket.on("error", reject)
      })
      expect(upgraded.head).toContain("101 Switching Protocols")

      const echoed = new Promise<string>((resolve) => upgraded.socket.once("data", (chunk) => resolve(chunk.toString("utf8"))))
      upgraded.socket.write("ping")
      expect(await echoed).toBe("ping")
      upgraded.socket.destroy()
    } finally {
      await link.close()
      await closeServer(target.server)
    }
  })
})
