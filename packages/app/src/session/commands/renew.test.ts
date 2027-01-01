import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import type { SessionInfo, SessionMessageInfo } from "@hadrycode/client/promise"
import { buildRenewedSession } from "./renew"

// SAFETY: fields the transform does not read are present to prove it strips them from the renewed root.
const info = {
  id: "ses_old_session",
  parentID: "ses_parent_session",
  fork: { sessionID: "ses_parent_session", boundary: { type: "before", messageID: "msg_old_1" } },
  projectID: "prj_1",
  agent: "build",
  model: { id: "model-1", providerID: "opencode", variant: "high" },
  cost: 1.25,
  tokens: { input: 10, output: 20, reasoning: 5, cache: { read: 3, write: 2 } },
  outcome: "succeeded",
  time: { created: 1_000, updated: 2_000, busy: 1_500, idle: 1_900, viewed: 1_800, archived: 2_100 },
  title: "Investigate limit",
  subpath: "worktree-a",
  metadata: { topic: "limits", tags: ["a"] },
  permissions: [{ action: "edit", resource: "*", effect: "allow" }],
  revert: { messageID: "msg_old_2" },
  location: { directory: "C:\\work\\project", workspaceID: "wrk_1" },
} as unknown as SessionInfo

// SAFETY: fields the transform does not read are present to prove it preserves or drops them by type.
const messages = [
  { id: "msg_old_1", type: "user", text: "first", time: { created: 1_100 } },
  {
    id: "msg_old_2",
    type: "assistant",
    content: [{ type: "text", text: "ok" }],
    time: { created: 1_200, completed: 1_300 },
  },
  {
    id: "msg_old_3",
    type: "compaction",
    status: "completed",
    summary: "summary",
    metadata: { keepID: "msg_old_1", recent: "[User]: first" },
    time: { created: 1_400 },
  },
  {
    id: "msg_old_4",
    type: "compaction",
    status: "completed",
    summary: "orphan",
    metadata: { keepID: "msg_missing" },
    time: { created: 1_500 },
  },
  {
    id: "msg_old_5",
    type: "compaction",
    status: "completed",
    summary: "legacy",
    metadata: { recent: "legacy" },
    time: { created: 1_600 },
  },
  { id: "msg_old_6", type: "user", text: "second", time: { created: 1_700 } },
] as unknown as SessionMessageInfo[]

afterEach(() => setSystemTime())

describe("buildRenewedSession", () => {
  test("mints a fresh root session and message identities while preserving the transcript", () => {
    setSystemTime(new Date("2026-12-29T12:00:00.000Z"))
    const now = Date.now()
    const originalInfo = structuredClone(info)
    const originalMessages = structuredClone(messages)

    const payload = buildRenewedSession({ info, messages })
    const renewedInfo = payload.info

    expect(renewedInfo.id).toStartWith("ses_")
    expect(renewedInfo.id).not.toBe(info.id)
    expect(payload.location).toEqual({ directory: info.location.directory })
    expect(renewedInfo.location).toEqual({ directory: info.location.directory })
    expect(renewedInfo.time).toEqual({ created: now, updated: now })
    expect(renewedInfo.cost).toBe(0)
    expect(renewedInfo.tokens).toEqual({
      input: 0,
      output: 0,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    })
    expect(renewedInfo.projectID).toBe(info.projectID)
    expect(renewedInfo.agent).toBe(info.agent)
    expect(renewedInfo.model).toEqual(info.model)
    expect(renewedInfo.title).toBe(info.title)
    expect(renewedInfo.metadata).toEqual(info.metadata)
    expect(renewedInfo.permissions).toEqual(info.permissions)
    expect(renewedInfo).not.toHaveProperty("parentID")
    expect(renewedInfo).not.toHaveProperty("fork")
    expect(renewedInfo).not.toHaveProperty("outcome")
    expect(renewedInfo).not.toHaveProperty("subpath")
    expect(renewedInfo).not.toHaveProperty("revert")

    const renewedMessages = payload.messages as unknown as SessionMessageInfo[]

    expect(renewedMessages).toHaveLength(messages.length)
    expect(renewedMessages.map((message) => message.type)).toEqual(messages.map((message) => message.type))

    const oldIDs = new Set(messages.map((message) => message.id))
    const newIDs = renewedMessages.map((message) => message.id)

    expect(new Set(newIDs).size).toBe(newIDs.length)
    for (const id of newIDs) {
      expect(id).toStartWith("msg_")
      expect(oldIDs.has(id)).toBe(false)
    }
    expect([...newIDs].sort()).toEqual(newIDs)

    const byOldID = new Map(messages.map((message, index) => [message.id, renewedMessages[index]!]))
    const renewedOldID = (id: string) => byOldID.get(id)!.id

    expect(renewedMessages[0]).toEqual({ ...messages[0], id: renewedOldID("msg_old_1") })
    expect(renewedMessages[1]).toEqual({ ...messages[1], id: renewedOldID("msg_old_2") })
    expect(renewedMessages[5]).toEqual({ ...messages[5], id: renewedOldID("msg_old_6") })

    const remapped = renewedMessages[2]!
    expect(remapped.id).toBe(renewedOldID("msg_old_3"))
    expect(remapped).toMatchObject({
      type: "compaction",
      summary: "summary",
      time: { created: 1_400 },
      metadata: { keepID: renewedOldID("msg_old_1"), recent: "[User]: first" },
    })

    const orphan = renewedMessages[3]!
    expect(orphan.id).toBe(renewedOldID("msg_old_4"))
    expect(orphan).toMatchObject({ type: "compaction", summary: "orphan", time: { created: 1_500 } })
    expect(orphan).not.toHaveProperty("metadata")

    const legacy = renewedMessages[4]!
    expect(legacy.id).toBe(renewedOldID("msg_old_5"))
    expect(legacy).toMatchObject({
      type: "compaction",
      summary: "legacy",
      metadata: { recent: "legacy" },
    })

    expect(info).toEqual(originalInfo)
    expect(messages).toEqual(originalMessages)
  })
})
