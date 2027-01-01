import type {
  AgentPart,
  ComposerStore,
  ConversationPart,
  FileAttachmentPart,
  ImageAttachmentPart,
  McpPart,
  PathAttachmentPart,
  Prompt,
  SkillPart,
} from "./state"
import type { PromptHistoryComment } from "./schema"

export type ComposerFilePart = FileAttachmentPart

export type ComposerAgentPart = AgentPart

export type ComposerSkillPart = SkillPart

export type ComposerConversationPart = ConversationPart

export type ComposerMcpPart = McpPart

export type ComposerAttachment = ImageAttachmentPart | PathAttachmentPart

export type ComposerPrompt = Prompt

export type ComposerComment = ComposerStore["context"]["items"][number]

export type ComposerPersistedState = ComposerStore

export type ComposerHistoryMetadata = PromptHistoryComment[]

export type ComposerHistoryEntry = {
  prompt: ComposerPrompt
  metadata?: ComposerHistoryMetadata
}

export type ComposerHistory = {
  entries: (mode: "normal" | "shell") => ComposerHistoryEntry[]
  add: (prompt: ComposerPrompt, mode: "normal" | "shell") => void
  capture?: () => ComposerHistoryMetadata
  restore?: (metadata: ComposerHistoryMetadata | undefined) => void
}

export type ComposerOption = {
  id: string
  label: string
  providerID?: string
  /** Bot logo for agent options: a preset id or an uploaded data URL. */
  logo?: string
}

export type ComposerSuggestion = {
  id: string
  kind: "agent" | "command" | "conversation" | "file" | "mcp" | "reference" | "resource" | "skill"
  label: string
  title?: string
  trigger?: string
  description?: string
  path?: string
  projectLabel?: string
  keybind?: string[]
  recent?: boolean
  mention?: ComposerFilePart | ComposerAgentPart | ComposerSkillPart | ComposerConversationPart | ComposerMcpPart
}
