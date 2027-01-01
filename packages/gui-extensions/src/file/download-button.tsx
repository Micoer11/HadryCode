import { Icon } from "@hadrycode/ui/icon"
import { useExtension, type SessionScreen } from "../sdk"

/** The per-row download control: downloads a file, or zips a directory. */
export function FileDownloadButton(props: {
  screen: SessionScreen
  path: string
  kind: "file" | "directory"
}) {
  const ctx = useExtension()
  let busy = false

  const label = () =>
    ctx.t(props.kind === "directory" ? "sidebar.downloadFolder" : "sidebar.download")

  const onClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()

    if (busy) return
    busy = true
    void props.screen.file.download(props.path, props.kind).finally(() => {
      busy = false
    })
  }

  return (
    <button
      type="button"
      data-slot="file-tree-v2-download"
      aria-label={label()}
      title={label()}
      onClick={onClick}
      onDblClick={(event) => event.stopPropagation()}
    >
      <Icon name="download" size="small" />
    </button>
  )
}
