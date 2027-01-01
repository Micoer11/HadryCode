import { InlineInput } from "@hadrycode/ui/inline-input"
import { createEffect, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"

export function AccountNameInput(props: {
  value: string
  class?: string
  onSave: (label: string) => Promise<boolean>
  onClose: () => void
}) {
  const language = useLanguage()
  const [store, setStore] = createStore({ draft: props.value, saving: false, cancelled: false, saved: false })
  let input: HTMLInputElement | undefined
  // Only a field the user actually edited may save on blur. Rows can be re-created by a background
  // catalog refresh, and a fresh instance must never submit the previous label it was initialized with.
  let dirty = false
  let disposed = false

  // Waits a frame so a closing menu's focus restore cannot pull focus back out of the field.
  onMount(() => {
    const frame = requestAnimationFrame(() => {
      input?.focus()
      input?.select()
    })

    onCleanup(() => {
      disposed = true
      cancelAnimationFrame(frame)
    })
  })

  // Follow the stored label while the user has not typed, so a refresh that lands mid-edit keeps the new name.
  createEffect(() => {
    const value = props.value

    if (!dirty && value !== store.draft) setStore("draft", value)
  })

  const save = async (raw: string = store.draft) => {
    if (disposed || store.saving || store.saved) return
    const label = raw.trim()

    if (!label || label === props.value) return props.onClose()
    setStore({ draft: label, saving: true })

    let ok = false

    try {
      ok = await props.onSave(label)
    } catch {
      ok = false
    }

    if (ok) {
      setStore({ saved: true, saving: false })
      // Close the editor the save belongs to even if the row was re-created while the request was in flight.
      props.onClose()

      return
    }

    if (disposed) return
    setStore("saving", false)
    requestAnimationFrame(() => input?.focus())
  }

  return (
    <InlineInput
      ref={input}
      aria-label={language.t("settings.providers.account.name")}
      dir="auto"
      value={store.draft}
      disabled={store.saving}
      class={`field-sizing-content rounded-[6px] px-1 py-1 ${props.class ?? ""}`}
      style={{ "--inline-input-shadow": "none", "text-align": "start" }}
      onInput={(event) => {
        dirty = true
        setStore("draft", event.currentTarget.value)
      }}
      data-owns-escape
      onKeyDown={(event) => {
        event.stopPropagation()

        if (event.isComposing || event.keyCode === 229) return

        if (event.key === "Enter") {
          event.preventDefault()
          // Read the field itself so an edit that has not reached the store yet is still saved.
          void save(event.currentTarget.value)

          return
        }

        if (event.key !== "Escape") return
        event.preventDefault()
        setStore("cancelled", true)
        props.onClose()
      }}
      // Like session title editing, clicking away keeps a typed name; leaving it untouched just closes.
      onBlur={(event) => {
        if (disposed || store.saving || store.saved || store.cancelled) return

        if (!dirty) return props.onClose()
        void save(event.currentTarget.value)
      }}
    />
  )
}
