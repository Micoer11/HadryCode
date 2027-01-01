import { Schema } from "effect"
import type { ExperimentalSessionImportInput, SessionInfo, SessionMessageInfo } from "@hadrycode/client/promise"
import { Session } from "@hadrycode/schema/session"
import { SessionMessage } from "@hadrycode/schema/session-message"

type ImportInfo = ExperimentalSessionImportInput["info"]

type MutableImportInfo = { -readonly [K in keyof ImportInfo]: ImportInfo[K] }

/**
 * Builds an import payload for a fresh root session that keeps the source transcript.
 * Server import expects settled messages only, regenerates message rows, and derives
 * `subpath` from the top-level location, so every identity-bearing value is replaced.
 */
export function buildRenewedSession(input: {
  info: SessionInfo
  messages: SessionMessageInfo[]
}): ExperimentalSessionImportInput {
  const { info, messages } = input
  const now = Date.now()
  const messageIDs = new Map<string, string>()

  for (const message of messages) {
    if (messageIDs.has(message.id)) continue

    messageIDs.set(message.id, SessionMessage.ID.create())
  }

  const renewedMessages = messages.map((message) => {
    const id = messageIDs.get(message.id)!
    const metadata = message.type === "compaction" ? message.metadata : undefined

    if (!metadata || !("keepID" in metadata)) return { ...message, id }

    const nextMetadata = { ...metadata }
    const keepID = metadata.keepID
    const remapped = Schema.is(SessionMessage.ID)(keepID) ? messageIDs.get(keepID) : undefined

    if (remapped) nextMetadata.keepID = remapped
    else delete nextMetadata.keepID

    if (Object.keys(nextMetadata).length > 0) return { ...message, id, metadata: nextMetadata }

    const { metadata: dropped, ...rest } = message
    void dropped

    return { ...rest, id }
  })

  const location = { directory: info.location.directory }

  const renewedInfo: MutableImportInfo = {
    id: Session.ID.create(),
    projectID: info.projectID,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: now, updated: now },
    location,
  }

  if (info.agent !== undefined) renewedInfo.agent = info.agent

  if (info.model !== undefined) renewedInfo.model = info.model

  if (info.title !== undefined) renewedInfo.title = info.title

  if (info.metadata !== undefined) renewedInfo.metadata = info.metadata

  if (info.permissions !== undefined) renewedInfo.permissions = info.permissions

  // SAFETY: export returns wire-shaped session messages; this only clones message rows with fresh
  // plain-JSON ids and compaction metadata, so every entry remains a JSON-serializable message.
  const importMessages = renewedMessages as ExperimentalSessionImportInput["messages"]

  return {
    info: renewedInfo,
    messages: importMessages,
    location,
  }
}
