import { createEffect, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { useI18n } from "@hadrycode/ui/context/i18n"
import { ImagePreview } from "@hadrycode/ui/image-preview"
import { getFilename } from "@hadrycode/util/path"
import { useMarkdown } from "../context/markdown"

export type InlineImageSource = { readonly kind: "uri"; readonly uri: string } | { readonly kind: "path"; readonly path: string }

export function InlineImage(props: {
  source: InlineImageSource
  /** Path or file name used as the image's alternative text. */
  name?: string
  onContentRendered?: () => void
}) {
  const markdown = useMarkdown()
  const dialog = useDialog()
  const i18n = useI18n()

  const [state, setState] = createStore<{
    loaded: "loading" | "ready" | "unavailable"
    url: string
    failed: boolean
  }>({ loaded: "loading", url: "", failed: false })

  const directUrl = () => (props.source.kind === "uri" ? props.source.uri : undefined)

  createEffect(() => {
    const source = props.source
    setState("failed", false)

    if (source.kind !== "path") return
    const read = markdown?.readImage

    if (!read) {
      setState({ loaded: "unavailable", url: "" })

      return
    }

    const controller = new AbortController()
    let objectUrl: string | undefined
    setState({ loaded: "loading", url: "" })
    void read(source.path, controller.signal).then(
      async (blob) => {
        if (controller.signal.aborted) return

        if (!blob) {
          setState("loaded", "unavailable")

          return
        }

        let url: string

        if (blob.type === "image/svg+xml") {
          url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await blob.text())}`
        } else {
          objectUrl = URL.createObjectURL(blob)
          url = objectUrl
        }

        if (controller.signal.aborted) return
        setState({ loaded: "ready", url })
      },
      () => {
        if (!controller.signal.aborted) setState("loaded", "unavailable")
      },
    )
    onCleanup(() => {
      controller.abort()

      if (objectUrl) URL.revokeObjectURL(objectUrl)
    })
  })

  const status = () => {
    if (state.failed) return "unavailable"

    return directUrl() ? "ready" : state.loaded
  }

  const url = () => {
    if (state.failed) return ""

    return directUrl() ?? (state.loaded === "ready" ? state.url : "")
  }

  const filename = () => getFilename(props.name)
  const alt = () => filename() || i18n.t("ui.imagePreview.alt")

  const open = () => {
    const src = url()

    if (!src) return
    dialog.show(() => <ImagePreview src={src} alt={alt()} />)
  }

  return (
    <div data-component="inline-image">
      <Show
        when={url()}
        fallback={
          <div data-slot="inline-image-state" role={status() === "loading" ? "status" : undefined}>
            {status() === "loading"
              ? i18n.t("ui.sessionTimeline.image.loading")
              : i18n.t("ui.sessionTimeline.image.unavailable")}
          </div>
        }
      >
        {(src) => (
          <button type="button" data-slot="inline-image-frame" onClick={open}>
            <img
              data-slot="inline-image-img"
              src={src()}
              alt={alt()}
              onLoad={() => props.onContentRendered?.()}
              onError={() => {
                setState("failed", true)
                props.onContentRendered?.()
              }}
            />
          </button>
        )}
      </Show>
    </div>
  )
}
