import type { SessionMessageAssistantTool } from "@hadrycode/client/promise"

export type ToolImage = {
  readonly uri: string
  readonly mime: string
  readonly name?: string
}

/** Inline image files a completed tool returned to the model, ready to render without refetching. */
export function currentToolImages(tool: SessionMessageAssistantTool): ToolImage[] {
  if (tool.state.status !== "completed") return []

  return tool.state.content.flatMap((item) => {
    if (item.type !== "file" || !item.mime.startsWith("image/") || !item.uri.startsWith("data:image/")) return []

    return item.name === undefined
      ? [{ uri: item.uri, mime: item.mime }]
      : [{ uri: item.uri, mime: item.mime, name: item.name }]
  })
}
