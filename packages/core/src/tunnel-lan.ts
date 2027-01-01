export * as TunnelLan from "./tunnel-lan.js"

import { createHmac, timingSafeEqual } from "node:crypto"
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from "node:http"
import { request as httpsRequest } from "node:https"
import { connect as netConnect } from "node:net"
import os from "node:os"
import type { Duplex } from "node:stream"

const USERNAME = "hadrycode"
const REALM = 'Basic realm="Secure Area"'
const COOKIE = "hadrycode_lan"
const COOKIE_MAX_AGE = 60 * 60 * 12
const UNAUTHORIZED_MESSAGE = "Authentication required"

export type LanLink = {
  /** The address other devices on the same network open. */
  url: string
  /** Stops the listener and drops every open connection. */
  close: () => Promise<void>
}

/**
 * The machine's non-internal IPv4 addresses, most likely LAN addresses first. Link-local (169.254.x.x)
 * adapters are skipped because they cannot be reached from another device.
 */
export function lanAddresses() {
  const addresses = Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter((entry) => !entry.internal && String(entry.family) === "IPv4")
    .map((entry) => entry.address)
    .filter((address) => !address.startsWith("169.254."))
  const rank = (address: string) =>
    address.startsWith("192.168.") ? 0 : address.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 2 : 3
  return [...new Set(addresses)].sort((a, b) => rank(a) - rank(b))
}

export function lanAddress() {
  return lanAddresses()[0]
}

/** A LAN link only forwards to the server on this machine, never to another host. */
export function isLoopbackOrigin(origin: string) {
  if (!URL.canParse(origin)) return false
  const url = new URL(origin)
  if (url.protocol !== "http:" && url.protocol !== "https:") return false
  return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname)
}

function expectedCredential(password: string) {
  return Buffer.from(`${USERNAME}:${password}`)
}

function decodeBase64(value: string) {
  return Buffer.from(value, "base64").toString("utf8")
}

function sameSecret(actual: string, expected: Buffer) {
  const left = Buffer.from(actual)
  return left.length === expected.length && timingSafeEqual(left, expected)
}

function cookieToken(address: string, port: number, password: string) {
  return createHmac("sha256", password).update(`lan:${address}:${port}`).digest("base64url")
}

function cookieValue(header: string | undefined) {
  if (!header) return undefined
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=")
    if (name === COOKIE) return rest.join("=")
  }
  return undefined
}

function withoutLanCookie(header: string | undefined) {
  if (!header) return undefined
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${COOKIE}=`))
  return kept.length > 0 ? kept.join("; ") : undefined
}

function authToken(search: string) {
  const token = new URLSearchParams(search).get("auth_token")
  return token ? decodeBase64(token) : undefined
}

function navigation(request: IncomingMessage) {
  const mode = request.headers["sec-fetch-mode"]
  return mode === undefined || mode === "navigate"
}

/** Mirrors the server's own unauthorized response so the web app shows its sign-in flow like it does on a tunnel. */
function rejectRequest(response: ServerResponse, request: IncomingMessage) {
  const headers: OutgoingHttpHeaders = { "content-type": "application/json" }
  if (navigation(request)) headers["www-authenticate"] = REALM
  response.writeHead(401, headers)
  response.end(JSON.stringify({ _tag: "UnauthorizedError", message: UNAUTHORIZED_MESSAGE }))
}

function rejectUpgrade(socket: Duplex) {
  if (socket.destroyed) return
  socket.end(
    `HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: ${REALM}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
  )
}

const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]

function forwardedHeaders(input: IncomingHttpHeaders, cookie?: string) {
  const headers: OutgoingHttpHeaders = { ...input }
  for (const name of HOP_BY_HOP) delete headers[name]
  // The link password belongs to the proxy and is never passed on to the app server.
  delete headers.authorization
  if (cookie === undefined) delete headers.cookie
  else headers.cookie = cookie
  return headers
}

/**
 * Serves a password-protected link to `origin` on this machine's local network address. The listener
 * accepts the link password through Basic auth, an `auth_token` query credential, or the session
 * cookie set after the first accepted request, then forwards HTTP and WebSocket traffic inward.
 */
export async function openLanLink(input: { origin: string; password: string }): Promise<LanLink> {
  const password = input.password.trim()
  if (!password) throw new Error("The local network link needs a password")
  if (!isLoopbackOrigin(input.origin)) throw new Error("A local network link can only forward to this machine's server")
  const address = lanAddress()
  if (!address) throw new Error("No local network address was found for this machine")

  const target = new URL(input.origin)
  const secure = target.protocol === "https:"
  const targetHost = target.hostname.replace(/^\[|\]$/g, "")
  const targetPort = target.port ? Number(target.port) : secure ? 443 : 80
  const targetHostHeader = target.host
  const credential = expectedCredential(password)
  const clients = new Set<Duplex>()
  let token = ""
  let closed = false

  const authorized = (headers: IncomingHttpHeaders, search: string) => {
    const basic = /^Basic\s+(.+)$/i.exec(headers.authorization ?? "")
    if (basic?.[1] && sameSecret(decodeBase64(basic[1]), credential)) return "credential" as const
    const query = authToken(search)
    if (query !== undefined && sameSecret(query, credential)) return "credential" as const
    if (token && sameSecret(cookieValue(headers.cookie) ?? "", Buffer.from(token))) return "cookie" as const
    return undefined
  }

  const track = (socket: Duplex) => {
    clients.add(socket)
    socket.once("close", () => clients.delete(socket))
  }

  const queryOf = (url: string | undefined) => {
    const index = (url ?? "").indexOf("?")
    return index === -1 ? "" : (url ?? "").slice(index + 1)
  }

  const server = createServer((incoming, response) => {
    const access = authorized(incoming.headers, queryOf(incoming.url))
    if (!access) return rejectRequest(response, incoming)

    // Existing cookies are carried through; the proxy's own cookie never leaves this listener.
    const headers = forwardedHeaders(incoming.headers, withoutLanCookie(incoming.headers.cookie))
    headers.host = targetHostHeader
    const abort = new AbortController()
    incoming.once("aborted", () => abort.abort())
    response.once("close", () => {
      if (!response.writableEnded) abort.abort()
    })
    const send = secure ? httpsRequest : httpRequest
    const upstream = send(
      {
        host: targetHost,
        port: targetPort,
        method: incoming.method,
        path: incoming.url ?? "/",
        headers,
        signal: abort.signal,
      },
      (result) => {
        const responseHeaders = forwardedHeaders(result.headers)
        const cookies = result.headers["set-cookie"]
        if (cookies) responseHeaders["set-cookie"] = cookies
        if (access === "credential") {
          const session = `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`
          const existing = responseHeaders["set-cookie"]
          responseHeaders["set-cookie"] = existing
            ? Array.isArray(existing)
              ? [...existing, session]
              : [existing, session]
            : [session]
        }
        response.writeHead(result.statusCode ?? 502, result.statusMessage, responseHeaders)
        result.once("error", (error) => response.destroy(error))
        result.pipe(response)
      },
    )
    upstream.once("error", (error) => {
      if (abort.signal.aborted) return
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "application/json" })
        response.end(JSON.stringify({ _tag: "BadGateway", message: "The app did not answer" }))
      } else response.destroy(error)
    })
    response.once("close", () => upstream.destroy())
    incoming.pipe(upstream)
  })
  server.on("connection", (socket) => {
    track(socket)
    socket.on("error", () => socket.destroy())
  })
  server.on("upgrade", (incoming, socket: Duplex, head: Buffer) => {
    track(socket)
    socket.on("error", () => socket.destroy())
    if (closed || !authorized(incoming.headers, queryOf(incoming.url))) return rejectUpgrade(socket)

    const upstream = netConnect({ host: targetHost, port: targetPort })
    track(upstream)
    upstream.once("connect", () => {
      const headers = forwardedHeaders(incoming.headers, withoutLanCookie(incoming.headers.cookie))
      headers.host = targetHostHeader
      headers.connection = "Upgrade"
      headers.upgrade = incoming.headers.upgrade ?? "websocket"
      upstream.write(
        `${incoming.method ?? "GET"} ${incoming.url ?? "/"} HTTP/1.1\r\n${Object.entries(headers)
          .flatMap(([key, value]) =>
            value === undefined
              ? []
              : (Array.isArray(value) ? value : [value]).map((item) => `${key}: ${item}\r\n`),
          )
          .join("")}\r\n`,
      )
      if (head.byteLength > 0) upstream.write(head)
      socket.pipe(upstream)
      upstream.pipe(socket)
    })
    upstream.once("error", () => {
      if (!socket.destroyed)
        socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    })
    socket.once("close", () => upstream.destroy())
    upstream.once("close", () => {
      if (!socket.destroyed) socket.destroy()
    })
  })
  server.on("clientError", (_error, socket) => {
    if (!socket.destroyed) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
  })

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => reject(error)
      server.once("error", fail)
      server.listen(0, "0.0.0.0", () => {
        server.off("error", fail)
        resolve()
      })
    })
  } catch {
    throw new Error("Could not open the local network link on this machine")
  }
  const bound = server.address()
  if (!bound || typeof bound === "string") {
    server.close()
    throw new Error("Could not open the local network link on this machine")
  }
  token = cookieToken(address, bound.port, password)

  let closing: Promise<void> | undefined
  return {
    url: `http://${address}:${bound.port}`,
    close() {
      closed = true
      closing ??= new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
        for (const socket of clients) socket.destroy()
      })
      return closing
    },
  }
}
