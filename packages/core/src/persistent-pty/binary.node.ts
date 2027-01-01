export const available = true

export async function resolveBinary() {
  return process.env.HADRYCODE_PTY_BIN || "opencode-pty"
}
