import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const require = createRequire(import.meta.url)
const supported = process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"
const arch = process.arch === "arm64" || process.arch === "x64" ? process.arch : undefined
const libc = process.platform === "linux" ? (process.report.getReport().header.glibcVersionRuntime ? "gnu" : "musl") : ""
const suffix = [process.platform, arch, libc].filter(Boolean).join("-")

const resolveBinary = () => {
  if (!supported || !arch) return undefined
  const directory = path.dirname(require.resolve(`@opencode/pty-${suffix}/package.json`))
  const names = process.platform === "win32" ? ["hadrycode-pty.exe", "opencode-pty.exe"] : ["hadrycode-pty", "opencode-pty"]
  return names.map((name) => path.join(directory, "bin", name)).find((file) => existsSync(file))
}

export const binaryPath = resolveBinary()
