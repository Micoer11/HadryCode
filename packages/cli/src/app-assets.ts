import { Effect, Option } from "effect"
import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { AppArchive } from "./app-archive"
import { HADRYCODE_LOCAL } from "./version"

export type AssetMap = Readonly<Record<string, string | Uint8Array>>
/** Each asset's brotli-compressed bytes, when the build embedded them. */
export type BrotliMap = Readonly<Record<string, Uint8Array>>

export const load = Effect.fn("cli.app-assets.load")(function* () {
  const embedded = yield* Effect.tryPromise(() => import("virtual:hadrycode-app-assets")).pipe(
    Effect.map((module) => AppArchive.decode(module.default())),
    Effect.option,
  )
  if (Option.isSome(embedded) && (Object.keys(embedded.value).length > 0 || !HADRYCODE_LOCAL))
    return {
      files: lazy(embedded.value, (key) => brotliDecompressSync(embedded.value[key]!)),
      brotli: embedded.value,
    }
  if (!HADRYCODE_LOCAL) return yield* Effect.fail(new Error("Web UI assets are missing from the CLI build"))
  return { files: yield* sourceAssets(), brotli: undefined }
})

const sourceAssets = Effect.fnUntraced(function* () {
  return createSourceAssets(path.resolve(import.meta.dirname, "../../app/dist"))
})

/**
 * Resolves source-mode assets against the dist directory on every lookup.
 *
 * A directory listing taken at startup goes stale as soon as the web UI is rebuilt while the server
 * is running: the build replaces every hashed file, so `index.html` (read on demand) points at
 * asset names that are absent from the startup snapshot and the app opens to a blank screen.
 */
export function createSourceAssets(root: string): AssetMap {
  const base = path.resolve(root)
  return new Proxy(
    {},
    {
      get: (_, key) => {
        if (typeof key !== "string" || key.length === 0 || key.endsWith(".map")) return
        const target = path.resolve(base, key)
        if (target !== base && !target.startsWith(base + path.sep)) return
        try {
          if (!statSync(target).isFile()) return
          const body = readFileSync(target)
          return isText(key) ? body.toString() : body
        } catch {
          return
        }
      },
    },
  )
}

function lazy(assets: Readonly<Record<string, unknown>>, load: (key: string) => Uint8Array): AssetMap {
  // Immutable browser caching makes retaining decompressed copies in the server unnecessary.
  return new Proxy(
    {},
    {
      get: (_, key) => {
        if (typeof key !== "string" || assets[key] === undefined) return
        const body = load(key)
        return isText(key) ? Buffer.from(body).toString() : body
      },
    },
  )
}

function isText(file: string) {
  return file === "_headers" || /\.(?:css|html|js|json|svg|txt|webmanifest|xml)$/.test(file)
}
