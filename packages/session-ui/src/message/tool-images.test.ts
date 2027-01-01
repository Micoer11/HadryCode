import { describe, expect, test } from "bun:test"
import type { SessionMessageAssistantTool } from "@hadrycode/client/promise"
import { currentToolImages } from "./tool-images"

const time = { created: 1 }

describe("current tool images", () => {
  test("extracts inline image files a completed tool returned to the model", () => {
    const tool = {
      type: "tool",
      id: "tool_read_image",
      name: "read",
      state: {
        status: "completed",
        input: { path: "cat.png" },
        content: [
          { type: "text", text: "Image read successfully" },
          { type: "file", mime: "image/png", uri: "data:image/png;base64,AA==", name: "C:\\out\\cat.png" },
          { type: "file", mime: "application/pdf", uri: "data:application/pdf;base64,AA==", name: "doc.pdf" },
          { type: "file", mime: "image/png", uri: "https://example.com/cat.png", name: "remote.png" },
          { type: "file", mime: "text/plain", uri: "file:///src/session.ts", name: "session.ts" },
        ],
        metadata: {},
      },
      time,
    } satisfies SessionMessageAssistantTool

    expect(currentToolImages(tool)).toEqual([
      { uri: "data:image/png;base64,AA==", mime: "image/png", name: "C:\\out\\cat.png" },
    ])
  })

  test("ignores tools that have not completed", () => {
    const tool = {
      type: "tool",
      id: "tool_running_image",
      name: "read",
      state: { status: "running", input: { path: "cat.png" }, metadata: {} },
      time,
    } satisfies SessionMessageAssistantTool

    expect(currentToolImages(tool)).toEqual([])
  })
})
