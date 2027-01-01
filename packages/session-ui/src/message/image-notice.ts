import type { SessionMessageInfo } from "@hadrycode/client/promise"
import { Option, Schema } from "effect"

const decodeString = Schema.decodeUnknownOption(Schema.String)

const savedImage = /Saved image: (.+) \([^()\r\n]+\)\.\r?$/m

/** Forward-slash form used by file reads and when comparing image paths across tools. */
export function normalizeImagePath(path: string) {
  return path.replaceAll("\\", "/")
}

/** The saved file path on the completion text of a finished image-generation job. */
export function savedImagePath(text: string) {
  const path = savedImage.exec(text)?.[1]

  return path ? normalizeImagePath(path) : undefined
}

/**
 * The image written by a completed image-generation notice. Older persisted notices stored only the
 * generated stem in metadata, so the saved-image line in the notice text is the preferred source.
 */
export function generatedImagePath(message: SessionMessageInfo) {
  if (message.type !== "synthetic") return undefined
  const metadata = message.metadata

  if (metadata?.source !== "experimental_image_generate" || metadata.state !== "completed") return undefined
  const saved = savedImagePath(message.text)

  if (saved) return saved
  const path = Option.getOrUndefined(decodeString(metadata.path))

  return path ? normalizeImagePath(path) : undefined
}
