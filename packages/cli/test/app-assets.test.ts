import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createSourceAssets } from "../src/app-assets"

describe("source web UI assets", () => {
  test("resolve files added, replaced, or removed after startup", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "hadrycode-app-assets-"))
    try {
      await mkdir(path.join(root, "_assets"), { recursive: true })
      await writeFile(path.join(root, "index.html"), '<script src="/_assets/index-1.js"></script>')
      await writeFile(path.join(root, "_assets", "index-1.js"), "console.log('one')")
      await writeFile(path.join(root, "_assets", "index-1.js.map"), "{}")
      await writeFile(path.join(root, "font.woff2"), new Uint8Array([0, 1, 2, 255]))
      const assets = createSourceAssets(root)

      expect(assets["index.html"]).toBe('<script src="/_assets/index-1.js"></script>')
      expect(assets["_assets/index-1.js"]).toBe("console.log('one')")
      expect(Array.from(assets["font.woff2"] as Uint8Array)).toEqual([0, 1, 2, 255])

      // A rebuild replaces hashed names while the server keeps running.
      await unlink(path.join(root, "_assets", "index-1.js"))
      await writeFile(path.join(root, "index.html"), '<script src="/_assets/index-2.js"></script>')
      await writeFile(path.join(root, "_assets", "index-2.js"), "console.log('two')")

      expect(assets["index.html"]).toBe('<script src="/_assets/index-2.js"></script>')
      expect(assets["_assets/index-2.js"]).toBe("console.log('two')")
      expect(assets["_assets/index-1.js"]).toBeUndefined()

      expect(assets["_assets/index-1.js.map"]).toBeUndefined()
      expect(assets["../outside.txt"]).toBeUndefined()
      expect(assets["_assets"]).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
