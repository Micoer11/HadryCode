import type { ComposerSuggestion } from "./types"

type SessionSummary = {
  id: string
  projectID: string
  parentID?: string
  title?: string
  time?: { archived?: number }
}

type ProjectSummary = {
  name?: string
  canonical?: string
}

/**
 * Conversations the `@` popover offers for reference: every visible conversation except the
 * active one and child sessions. Entries are grouped by their project label.
 */
export function conversationSuggestions(
  sessions: readonly SessionSummary[],
  currentSessionID: string | undefined,
  project: (projectID: string) => ProjectSummary | undefined,
): ComposerSuggestion[] {
  return sessions.flatMap((session) => {
    if (session.id === currentSessionID || session.parentID || session.time?.archived !== undefined) return []

    const info = project(session.projectID)
    const projectLabel = info?.name ?? info?.canonical ?? session.projectID
    const name = session.title?.trim() || session.id

    return [
      {
        id: `conversation:${session.id}`,
        kind: "conversation" as const,
        label: `@${name}`,
        description: projectLabel,
        projectLabel,
        mention: {
          type: "conversation" as const,
          sessionID: session.id,
          name,
          projectID: session.projectID,
          projectLabel,
          content: `@${name}`,
          start: 0,
          end: 0,
        },
      },
    ]
  })
}
