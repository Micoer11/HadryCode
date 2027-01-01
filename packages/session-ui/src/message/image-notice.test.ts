import { describe, expect, test } from "bun:test"
import type { SessionMessageInfo } from "@hadrycode/client/promise"
import { generatedImagePath, savedImagePath } from "./image-notice"

const time = { created: 1 }

describe("generated image notices", () => {
  test("reads the exact saved path from the saved-image line instead of an older stem", () => {
    const message = {
      id: "msg_image",
      type: "synthetic",
      description: "Image generation",
      text: '<image id="image_1" state="completed">\nImage request finished. Saved image: C:\\Users\\me\\out\\cat.png (test/painter).\nUse the read tool on this path to view the image.\n</image>',
      metadata: {
        source: "experimental_image_generate",
        jobID: "image_1",
        state: "completed",
        path: "C:\\Users\\me\\out\\cat",
      },
      time,
    } satisfies SessionMessageInfo

    expect(generatedImagePath(message)).toBe("C:/Users/me/out/cat.png")
  })

  test("falls back to metadata path when the saved-image line is absent", () => {
    const message = {
      id: "msg_image",
      type: "synthetic",
      description: "Image generation",
      text: '<image id="image_1" state="completed">\nImage request finished.\n</image>',
      metadata: { source: "experimental_image_generate", state: "completed", path: "D:\\out\\dog.jpg" },
      time,
    } satisfies SessionMessageInfo

    expect(generatedImagePath(message)).toBe("D:/out/dog.jpg")
  })

  test("ignores unfinished, failed and foreign notices", () => {
    const failed = {
      id: "msg_failed",
      type: "synthetic",
      description: "Image generation",
      text: '<image id="image_1" state="error">\nImage request failed for C:\\out\\cat.\n</image>',
      metadata: { source: "experimental_image_generate", jobID: "image_1", state: "error", path: "C:\\out\\cat" },
      time,
    } satisfies SessionMessageInfo

    const cancelled = {
      id: "msg_cancelled",
      type: "synthetic",
      description: "Image generation",
      text: '<image id="image_1" state="cancelled">\nImage request for C:\\out\\cat was cancelled.\n</image>',
      metadata: { source: "experimental_image_generate", jobID: "image_1", state: "cancelled", path: "C:\\out\\cat" },
      time,
    } satisfies SessionMessageInfo

    const shell = {
      id: "msg_shell",
      type: "synthetic",
      description: "Shell",
      text: "done",
      metadata: { source: "shell", state: "completed", path: "C:\\out\\cat.png" },
      time,
    } satisfies SessionMessageInfo

    expect(generatedImagePath(failed)).toBeUndefined()
    expect(generatedImagePath(cancelled)).toBeUndefined()
    expect(generatedImagePath(shell)).toBeUndefined()
    expect(savedImagePath("Image request failed for C:\\out\\cat.")).toBeUndefined()
  })
})
