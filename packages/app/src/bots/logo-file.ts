import { isCustomBotLogo } from "./model"

export const BOT_LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/gif"
export const BOT_LOGO_MAX_BYTES = 2 * 1024 * 1024
const BOT_LOGO_OUTPUT_SIZE = 256

const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"])

export type BotLogoReadResult =
  | { ok: true; dataUrl: string }
  | { ok: false; reason: "type" | "size" | "read" }

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("not a data URL")))
    reader.onerror = () => reject(reader.error ?? new Error("read failed"))
    reader.readAsDataURL(file)
  })
}

/**
 * Validates an uploaded bot logo, resizing static images to a compact square-bounded data URL so bots.json stays
 * small. GIFs keep their animation when they are already small enough. Errors are returned as codes so the caller
 * owns localization.
 */
export async function readBotLogoFile(file: File): Promise<BotLogoReadResult> {
  if (!allowedTypes.has(file.type)) return { ok: false, reason: "type" }
  if (file.size > BOT_LOGO_MAX_BYTES) return { ok: false, reason: "size" }

  try {
    if (file.type === "image/gif") {
      const dataUrl = await readAsDataUrl(file)
      return isCustomBotLogo(dataUrl) ? { ok: true, dataUrl } : { ok: false, reason: "size" }
    }

    const bitmap = await createImageBitmap(file)
    try {
      const scale = Math.min(1, BOT_LOGO_OUTPUT_SIZE / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext("2d")
      if (!context) return { ok: false, reason: "read" }
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = "high"
      context.drawImage(bitmap, 0, 0, width, height)

      const encoded = canvas.toDataURL("image/webp", 0.9)
      const dataUrl = isCustomBotLogo(encoded) ? encoded : canvas.toDataURL("image/png")
      return isCustomBotLogo(dataUrl) ? { ok: true, dataUrl } : { ok: false, reason: "read" }
    } finally {
      bitmap.close()
    }
  } catch {
    return { ok: false, reason: "read" }
  }
}
