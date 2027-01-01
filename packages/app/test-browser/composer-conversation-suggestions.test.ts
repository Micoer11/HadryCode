import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createComposerEditor } from "@/composer/editor/interaction"
import { createMemoryComposerState } from "@/composer/state"
import type { ComposerSuggestion } from "@/composer/types"

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test("composer @ suggestions order project-grouped conversations with the other mention groups and insert the selected conversation", async () => {
  const items: ComposerSuggestion[] = [
    {
      id: "conversation:ses_alpha",
      kind: "conversation",
      label: "@Alpha Chat",
      description: "Alpha App",
      projectLabel: "Alpha App",
      mention: {
        type: "conversation",
        sessionID: "ses_alpha",
        name: "Alpha Chat",
        projectID: "prj_alpha",
        projectLabel: "Alpha App",
        content: "@Alpha Chat",
        start: 0,
        end: 0,
      },
    },
    { id: "agent:plan", kind: "agent", label: "@plan" },
    { id: "reference:docs", kind: "reference", label: "@docs" },
    { id: "file:src/recent.ts", kind: "file", label: "src/recent.ts", recent: true },
    { id: "skill:review", kind: "skill", label: "@review" },
    {
      id: "conversation:ses_beta",
      kind: "conversation",
      label: "@Beta Chat",
      description: "Beta App",
      projectLabel: "Beta App",
      mention: {
        type: "conversation",
        sessionID: "ses_beta",
        name: "Beta Chat",
        projectID: "prj_beta",
        projectLabel: "Beta App",
        content: "@Beta Chat",
        start: 0,
        end: 0,
      },
    },
    { id: "resource:guide", kind: "resource", label: "@guide" },
  ]

  await createRoot(async (dispose) => {
    const state = createMemoryComposerState()

    const editor = createComposerEditor({
      store: state.store,
      commands: () => [],
      context: () => items,
      searchContextFiles: () => [],
      view: { submit: { stopping: () => false, onSubmit() {}, onStop() {} } },
    })

    editor.openContext()
    await tick()
    await tick()

    expect(editor.suggestionGroups().map((group) => [group.category, group.items.map((item) => item.id)])).toEqual([
      ["reference", ["reference:docs"]],
      ["skill", ["skill:review"]],
      ["agent", ["agent:plan"]],
      ["resource", ["resource:guide"]],
      ["conversation:Alpha App", ["conversation:ses_alpha"]],
      ["conversation:Beta App", ["conversation:ses_beta"]],
      ["recent", ["file:src/recent.ts"]],
    ])
    // Keyboard navigation follows the rendered group order.
    expect(editor.suggestions().map((item) => item.id)).toEqual([
      "reference:docs",
      "skill:review",
      "agent:plan",
      "resource:guide",
      "conversation:ses_alpha",
      "conversation:ses_beta",
      "file:src/recent.ts",
    ])

    editor.dispatch({ type: "popover.query", value: "Alpha" })
    await tick()
    await tick()
    expect(editor.suggestionGroups().map((group) => group.category)).toEqual(["conversation:Alpha App"])
    expect(editor.suggestions().map((item) => item.id)).toEqual(["conversation:ses_alpha"])

    editor.dispatch({ type: "popover.select", item: editor.suggestions()[0]! })
    expect(editor.parts()).toEqual([
      {
        type: "conversation",
        sessionID: "ses_alpha",
        name: "Alpha Chat",
        projectID: "prj_alpha",
        projectLabel: "Alpha App",
        content: "@Alpha Chat",
        start: 0,
        end: 11,
      },
      { type: "text", content: " ", start: 11, end: 12 },
    ])
    dispose()
  })
})
