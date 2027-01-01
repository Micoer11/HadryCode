import { expect, test } from "bun:test"
import { conversationSuggestions } from "./conversation-suggestions"

test("offers visible conversations grouped under their project and skips active, archived, and child sessions", () => {
  const projects = new Map([
    ["prj_named", { name: "Alpha App", canonical: "/repo/alpha" }],
    ["prj_path", { canonical: "/repo/path" }],
  ])

  const suggestions = conversationSuggestions(
    [
      { id: "ses_active", projectID: "prj_named", title: "Active conversation", time: { archived: undefined } },
      { id: "ses_archived", projectID: "prj_named", title: "Archived", time: { archived: 5 } },
      { id: "ses_child", projectID: "prj_named", parentID: "ses_active", title: "Child" },
      { id: "ses_named", projectID: "prj_named", title: "   " },
      { id: "ses_path", projectID: "prj_path", title: " Investigate bug " },
      { id: "ses_unknown", projectID: "prj_missing" },
    ],
    "ses_active",
    (projectID) => projects.get(projectID),
  )

  expect(suggestions).toEqual([
    {
      id: "conversation:ses_named",
      kind: "conversation",
      label: "@ses_named",
      description: "Alpha App",
      projectLabel: "Alpha App",
      mention: {
        type: "conversation",
        sessionID: "ses_named",
        name: "ses_named",
        projectID: "prj_named",
        projectLabel: "Alpha App",
        content: "@ses_named",
        start: 0,
        end: 0,
      },
    },
    {
      id: "conversation:ses_path",
      kind: "conversation",
      label: "@Investigate bug",
      description: "/repo/path",
      projectLabel: "/repo/path",
      mention: {
        type: "conversation",
        sessionID: "ses_path",
        name: "Investigate bug",
        projectID: "prj_path",
        projectLabel: "/repo/path",
        content: "@Investigate bug",
        start: 0,
        end: 0,
      },
    },
    {
      id: "conversation:ses_unknown",
      kind: "conversation",
      label: "@ses_unknown",
      description: "prj_missing",
      projectLabel: "prj_missing",
      mention: {
        type: "conversation",
        sessionID: "ses_unknown",
        name: "ses_unknown",
        projectID: "prj_missing",
        projectLabel: "prj_missing",
        content: "@ses_unknown",
        start: 0,
        end: 0,
      },
    },
  ])
  // A new conversation has no active session to exclude.
  expect(conversationSuggestions([{ id: "ses_other", projectID: "prj" }], undefined, () => undefined)).toHaveLength(1)
})
