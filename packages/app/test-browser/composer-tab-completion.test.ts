import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import type { ComposerPersistedState } from "@/composer/types"
import { createComposerEditor } from "@/composer/editor/interaction"

test("Tab completes a slash command into the prompt so arguments can follow while Enter runs it", async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot((dispose) => {
      const [store, setStore] = createStore<ComposerPersistedState>({
        prompt: [{ type: "text", content: "/mod", start: 0, end: 4 }],
        cursor: 4,
        context: { items: [] },
      })

      const selected: string[] = []

      const editor = createComposerEditor({
        store: [store, setStore],
        commands: () => [
          { id: "model.choose", kind: "command", label: "/model", trigger: "model", title: "Choose model" },
        ],
        context: () => [],
        searchContextFiles: () => [],
        onSuggestionSelect: (item) => {
          selected.push(item.id)
        },
        view: { submit: { stopping: () => false, onSubmit: () => {}, onStop: () => {} } },
      })

      const settle = () => new Promise((next) => setTimeout(next, 20))

      void (async () => {
        try {
          editor.onInput("/mod")
          await settle()
          expect(editor.suggestions().map((item) => item.id)).toEqual(["model.choose"])

          expect(editor.onKeyDown(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }))).toBe(true)
          expect(editor.value()).toBe("/model ")
          expect(store.cursor).toBe(7)
          expect(selected).toEqual([])

          editor.onInput("/mod")
          await settle()
          expect(editor.onKeyDown(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }))).toBe(true)
          expect(selected).toEqual(["model.choose"])
          dispose()
          resolve()
        } catch (error) {
          dispose()
          reject(error)
        }
      })()
    })
  })
})
