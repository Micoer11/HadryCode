import { expect, test } from "bun:test"
import { MCP_CATALOG } from "@/connections/catalog"
import { applyOverlay, readOverlay } from "@/connections/overlay"

const OVERLAY_KEY = "hadrycode.mcp.overlay.v1"
const DIRECTORY = "C:\\Users\\DELL\\Documents\\HadryCode Project"

type Added = { server: string; config: { type: string; [key: string]: unknown }; location?: { directory?: string } }
type Removed = { server: string; location?: { directory?: string } }

function fakeSdk() {
  const added: Added[] = []
  const removed: Removed[] = []

  return {
    added,
    removed,
    // SAFETY: applyOverlay only calls api.mcp.add and api.mcp.remove.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- see SAFETY above
    sdk: {
      api: {
        mcp: {
          add: async (input: Added) => {
            added.push(input)
          },
          remove: async (input: Removed) => {
            removed.push(input)
          },
        },
      },
    } as unknown as Parameters<typeof applyOverlay>[0],
  }
}

test("restores a saved local connector with the current catalog command and keeps user changes", async () => {
  localStorage.clear()
  const entry = MCP_CATALOG.find((item) => item.id === "firebase")
  expect(entry?.command).toBeDefined()

  localStorage.setItem(
    OVERLAY_KEY,
    JSON.stringify({
      added: {
        firebase: {
          type: "local",
          command: ["C:\\old\\node.exe", "C:\\Users\\DELL\\Downloads\\HadryCode\\packages\\app\\firebase-mcp\\server.mjs"],
          disabled: false,
          timeout: { startup: 1, catalog: 1 },
          environment: { HADRYCODE_MCP_LOGIN: "1" },
        },
        composio: { type: "remote", url: "https://connect.composio.dev/mcp", disabled: false },
      },
      removed: { supabase: true },
    }),
  )

  const fake = fakeSdk()
  await applyOverlay(fake.sdk, DIRECTORY, "windows")

  expect(fake.added.map((item) => item.server)).toEqual(["firebase", "composio"])
  expect(fake.added[0]?.config).toEqual({
    type: "local",
    command: [...entry!.command!],
    disabled: false,
    timeout: { ...entry!.timeout },
    environment: { HADRYCODE_MCP_LOGIN: "1" },
  })
  expect(fake.added[1]?.config).toEqual({
    type: "remote",
    url: "https://connect.composio.dev/mcp",
    disabled: false,
  })
  expect(fake.removed.map((item) => item.server)).toEqual(["supabase"])

  const stored = readOverlay()
  expect(stored.added.firebase?.command).toEqual([...entry!.command!])
  expect(stored.added.firebase?.environment).toEqual({ HADRYCODE_MCP_LOGIN: "1" })
  expect(stored.added.composio).toEqual({ type: "remote", url: "https://connect.composio.dev/mcp", disabled: false })
  expect(stored.removed).toEqual({ supabase: true })
})

test("migrates a saved local connector without an enabled flag as disabled", async () => {
  localStorage.clear()
  const entry = MCP_CATALOG.find((item) => item.id === "firebase")

  localStorage.setItem(
    OVERLAY_KEY,
    JSON.stringify({
      added: {
        firebase: {
          type: "local",
          command: ["C:\\Users\\DELL\\Downloads\\HadryCode\\packages\\app\\firebase-mcp\\server.mjs"],
        },
      },
      removed: {},
    }),
  )

  const fake = fakeSdk()
  await applyOverlay(fake.sdk, DIRECTORY, "windows")

  expect(fake.added[0]?.config).toMatchObject({ disabled: true, command: [...entry!.command!] })
  expect(readOverlay().added.firebase?.disabled).toBe(true)
})
