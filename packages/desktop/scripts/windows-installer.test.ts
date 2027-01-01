import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

test.skipIf(process.platform !== "win32")(
  "installer grants sandbox access and registers hidden background startup",
  async () => {
    const { getMakeNsisPath } = await import("app-builder-lib/out/toolsets/windows")
    const config = (await import("../electron-builder.config")).default
    const compiler = await getMakeNsisPath(config.toolsets?.nsis, config.nsis?.customNsisBinary)
    const dir = await mkdtemp(path.join(os.tmpdir(), "hadrycode-installer-"))
    const appId = "ai.hadrycode.desktop.installer-test"
    const runKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"

    const run = async (cmd: string[]) => {
      const result = Bun.spawn(cmd, {
        env: { ...process.env, ...compiler.env, HADRYCODE_INSTALLER_TEST_ROOT: dir },
        stdout: "pipe",
        stderr: "pipe",
      })

      const [stdout, stderr, code] = await Promise.all([
        new Response(result.stdout).text(),
        new Response(result.stderr).text(),
        result.exited,
      ])

      expect(code, `${stdout}\n${stderr}`).toBe(0)

      return stdout.trim()
    }

    const acl = (file: string) =>
      run([
        Bun.which("pwsh") ? "pwsh" : "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-Acl -LiteralPath (Join-Path $env:HADRYCODE_INSTALLER_TEST_ROOT '${file}')).Sddl`,
      ])

    const startup = () =>
      run(["reg.exe", "query", runKey, "/v", appId]).catch(() => "")

    try {
      await Bun.write(path.join(dir, "app/runtime/icudtl.dat"), "runtime fixture")
      await Bun.write(path.join(dir, "app/HadryCode.exe"), "executable fixture")
      await Bun.write(path.join(dir, "unrelated.txt"), "outside the installation")
      await run(["icacls.exe", path.join(dir, "app"), "/grant", "*S-1-15-2-999-999-999:(OI)(CI)(F)"])
      const parent = await acl(".")
      const unrelated = await acl("unrelated.txt")
      await Bun.write(
        path.join(dir, "installer.nsi"),
        `Unicode true
RequestExecutionLevel user
SilentInstall silent
!define APP_ID "${appId}"
!define APP_EXECUTABLE_FILENAME "HadryCode.exe"
OutFile "${path.join(dir, "installer.exe")}"
!include "${config.nsis?.include}"
Section
  StrCpy $INSTDIR "$EXEDIR\\app"
  !insertmacro customInstall
SectionEnd
`,
      )
      await run([compiler.path, path.join(dir, "installer.nsi")])
      await run([path.join(dir, "installer.exe")])
      const installed = await acl("app/runtime/icudtl.dat")
      expect(installed).toContain("(A;ID;0x1200a9;;;S-1-15-2-2)")
      expect(installed).toContain("S-1-15-2-999-999-999")
      const entry = await startup()
      expect(entry).toContain(appId)
      expect(entry).toContain(`"${path.join(dir, "app", "HadryCode.exe")}" --background-service`)
      await run([path.join(dir, "installer.exe")])
      expect(await acl("app/runtime/icudtl.dat")).toBe(installed)
      expect(await acl(".")).toBe(parent)
      expect(await acl("unrelated.txt")).toBe(unrelated)
      expect(await startup()).toBe(entry)
    } finally {
      await run(["reg.exe", "delete", runKey, "/v", appId, "/f"]).catch(() => "")
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)
