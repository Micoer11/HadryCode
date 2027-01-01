import { expect, test } from "bun:test"
import { SessionMessage } from "@hadrycode/core/session/message"
import { SessionRecentText } from "@hadrycode/core/session/recent-text"
import { Base64, ConversationAttachment, FileAttachment, McpAttachment } from "@hadrycode/schema/prompt"
import { SessionID } from "@hadrycode/schema/session-id"
import { DateTime } from "effect"

const created = DateTime.makeUnsafe(0)

test("recent text keeps conversation references beside the user prompt", () => {
  const message = SessionMessage.User.make({
    id: SessionMessage.ID.make("msg_conv"),
    type: "user",
    text: "Compare with @Fix login flow",
    conversations: [
      ConversationAttachment.make({ sessionID: SessionID.make("ses_fix"), name: "Fix login flow" }),
      ConversationAttachment.make({ sessionID: SessionID.make("ses_bare") }),
    ],
    mcp: [McpAttachment.make({ server: "gmail", name: "Gmail" })],
    files: [
      FileAttachment.make({
        data: Base64.make("aGk="),
        mime: "text/plain",
        source: { type: "inline" },
        name: "notes.txt",
      }),
    ],
    time: { created },
  })

  expect(SessionRecentText.messageToText(message)).toBe(
    [
      "[User]: Compare with @Fix login flow",
      "[Referenced MCP service: Gmail (server: gmail)]",
      "[Referenced conversation: Fix login flow (ses_fix)]",
      "[Referenced conversation: ses_bare (ses_bare)]",
      "[Attached text/plain: notes.txt]",
    ].join("\n"),
  )
})
