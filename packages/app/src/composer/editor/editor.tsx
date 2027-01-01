import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  Suspense,
  lazy,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { createMediaQuery } from "@solid-primitives/media"
import { FileIcon } from "@hadrycode/ui/file-icon"
import { Icon } from "@hadrycode/ui/icon"
import { IconButton } from "@hadrycode/ui/icon-button"
import { createAnimatedPresence } from "@/runtime/animated-presence"
import { ProviderModelIcon } from "@/providers/models/provider-group"
import { useI18n } from "@hadrycode/ui/context/i18n"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { showToast } from "@/shell/notifications/toast"
import { createComposerDictation } from "../dictation"
import { Button } from "@hadrycode/ui/button"
import { Keybind } from "@hadrycode/ui/keybind"
import { Menu } from "@hadrycode/ui/menu"
import { Tooltip } from "@hadrycode/ui/tooltip"
import { BotLogo } from "@/bots/logo"
import { ScrollView } from "@hadrycode/ui/scroll-view"
import { AttachmentCard } from "@hadrycode/session-ui/attachment-card"
import { ProgressCircle } from "@hadrycode/ui/progress-circle"
import type { Upload } from "../attachments/uploads"
import { CommentCard } from "@hadrycode/session-ui/comment-card"
import { typeLabel } from "@hadrycode/session-ui/message-file"
import { getFilename } from "@hadrycode/util/path"
import { Skill } from "@hadrycode/schema/skill"
import type {
  ComposerAgentPart,
  ComposerAttachment,
  ComposerComment,
  ComposerConversationPart,
  ComposerFilePart,
  ComposerMcpPart,
  ComposerOption,
  ComposerPrompt,
  ComposerSkillPart,
  ComposerSuggestion,
} from "../types"
import type { ComposerEditorModel, ComposerSelectControl } from "./interaction"
import { appearanceAttrs, type ComposerAppearance } from "../appearance"
import { composerMediaKind } from "../attachments/media-kind"
import { ComposerBlobMedia, ComposerPathMedia, ComposerUploadMedia } from "../attachments/media-preview"
import { isAttachment } from "../prompt-parts"
import "../attachments/attachments.css"
import "./editor.css"

const MobilePanelDrawer = lazy(async () => {
  const { MobilePanelDrawer } = await import("@/shell/mobile-panel-drawer")

  return { default: MobilePanelDrawer }
})

export type {
  ComposerAttachment,
  ComposerComment,
  ComposerOption,
  ComposerPersistedState,
  ComposerSuggestion,
} from "../types"

export type ComposerMode = "normal" | "shell"

const COMPOSER_SUGGESTION_MAX_HEIGHT = 320

const COMPOSER_SUGGESTION_ROW_HEIGHT = 28

const COMPOSER_SUGGESTION_ROW_PEEK = 18

const COMPOSER_SUGGESTION_TOP_PADDING = 8

const COMPOSER_SUGGESTION_SEARCH_HEIGHT = 28

const COMPOSER_SUGGESTION_CONTEXT_RESERVE = 80

export type ComposerEditorProps = {
  controller: ComposerEditorModel
  disabled?: boolean
  readOnly?: boolean
  borderUnderlay?: boolean
  class?: string
  appearance?: ComposerAppearance
  modelControl?: JSX.Element
  modelControlsVisible?: boolean
  attachKeybind?: string[]
  attachShortcut?: string
  alternateKeybind?: string[]
  exitShellKeybind?: string[]
  suggestionBoundary?: () => HTMLElement | undefined
}

export function ComposerEditor(props: ComposerEditorProps) {
  const i18n = useI18n()
  const language = useLanguage()
  const platform = usePlatform()
  const state = props.controller.state
  const view = props.controller.view

  const dictation = createComposerDictation({
    transcribe: platform.transcribeAudio
      ? (audio, lang) => platform.transcribeAudio!(audio, lang)
      : undefined,
    // Auto-detect the spoken language per chunk so Arabic and English dictation both work regardless of the UI locale.
    language: () => "auto",
    onText: (text) => {
      const current = props.controller.value()
      const needsSpace = current.length > 0 && !/\s$/.test(current) && !/^[،.,!?;:؛؟]/.test(text)
      props.controller.addText(needsSpace ? ` ${text}` : text)
    },
    onError: (error) => {
      const key = {
        unsupported: "composer.dictation.unsupported",
        denied: "composer.dictation.denied",
        failed: "composer.dictation.failed",
        noSpeech: "composer.dictation.noSpeech",
      } as const

      showToast({ title: language.t(key[error]) })
    },
  })

  createEffect(() => {
    if (props.disabled || props.readOnly || state.mode === "shell") dictation.stop()
  })
  onCleanup(() => dictation.dispose())
  let editor: HTMLDivElement | undefined
  let viewport: HTMLDivElement | undefined
  let controlsViewport!: HTMLDivElement
  let controlsContent!: HTMLDivElement
  const [overflow, setOverflow] = createStore({ start: false, end: false })

  const updateOverflow = () => {
    const offset = Math.abs(controlsViewport.scrollLeft)
    setOverflow({
      start: offset > 1,
      end: controlsViewport.scrollWidth - controlsViewport.clientWidth - offset > 1,
    })
  }

  onMount(() => {
    const observer = new ResizeObserver(updateOverflow)
    observer.observe(controlsViewport)
    observer.observe(controlsContent)
    updateOverflow()
    onCleanup(() => observer.disconnect())
  })
  let localInput = false

  const updateCursor = () => {
    if (!editor || !window.getSelection()?.isCollapsed) return
    props.controller.onCursor(composerCursor(editor))
  }

  const mode = createMemo(() => state.mode)

  const buttons = createMemo(() => ({
    opacity: mode() === "normal" ? 1 : 0,
    "pointer-events": mode() === "normal" ? ("auto" as const) : ("none" as const),
    transition: "opacity 200ms ease",
  }))

  createEffect(() => {
    const parts = props.controller.parts()

    if (!editor) return

    if (localInput) {
      localInput = false

      return
    }

    renderComposerEditor(editor, parts)
  })

  // Kept out of JSX: an inline ternary prop compiles to a memo created on every read, and the popover reads
  // search from a ResizeObserver callback, where that memo has no owner and is never disposed.
  const search = () =>
    state.popover.type === "command-menu"
      ? {
          value: state.popover.query,
          label: i18n.t("ui.promptInput.commands"),
          placeholder: "/",
          onValueChange: props.controller.setQuery,
          onKeyDown: props.controller.onKeyDown,
        }
      : undefined

  const mentionGroupLabels = createMemo(() => ({
    reference: language.t("composer.mention.group.references"),
    mcp: language.t("composer.mention.group.mcp"),
    skill: language.t("composer.mention.group.skills"),
    agent: language.t("composer.mention.group.agents"),
    resource: language.t("composer.mention.group.resources"),
    recent: language.t("composer.mention.group.recent"),
    file: language.t("composer.mention.group.files"),
  }))

  return (
    <div class={`relative size-full flex flex-col gap-0 ${props.class ?? ""}`}>
      <input
        ref={props.controller.setFileInput}
        type="file"
        multiple
        class="hidden"
        onChange={(event) => {
          const list = event.currentTarget.files

          if (list) props.controller.addAttachments(Array.from(list))
          event.currentTarget.value = ""
        }}
      />
      <div class="relative w-full">
        <Show when={!view.draftOnly && state.popover.type !== "closed"}>
        <ComposerEditorPopover
          emptyLabel={i18n.t("ui.promptInput.noMatchingItems")}
          conversationLabel={i18n.t("ui.promptInput.conversations")}
          groupLabels={mentionGroupLabels()}
          items={props.controller.suggestions()}
          groups={props.controller.suggestionGroups()}
          boundary={props.suggestionBoundary}
          activeID={state.popover.type === "closed" ? undefined : state.popover.activeID}
          search={search()}
          onActiveChange={(item) => props.controller.dispatch({ type: "popover.active", id: item.id })}
          onSelect={(item) => props.controller.dispatch({ type: "popover.select", item })}
        />
      </Show>
      <form
        data-component="composer"
        data-dock-border-underlay={props.borderUnderlay ? "true" : undefined}
        class="group/composer relative min-h-[104px] w-full overflow-clip rounded-[28px] bg-v2-background-bg-layer-02"
        classList={{
          "shadow-[var(--v2-elevation-raised)]": !props.borderUnderlay,
        }}
        onSubmit={(event) => {
          event.preventDefault()

          if (!props.disabled) props.controller.submit()
        }}
        onDragEnter={props.controller.onDragEnter}
        onDragOver={props.controller.onDragOver}
        onDragLeave={props.controller.onDragLeave}
        onDrop={props.controller.onDrop}
      >
        <Show when={state.mode === "normal"}>
          <ComposerAttachments
            attachments={props.controller.attachments()}
            uploads={props.controller.uploads()}
            comments={props.controller.comments()}
            files={props.controller.files()}
            activeCommentID={state.activeContextID}
            removeLabel={i18n.t("ui.promptInput.removeAttachment")}
            onAttachmentClick={props.controller.openAttachment}
            onAttachmentRemove={(attachment) => props.controller.removeAttachment(attachment.id)}
            onUploadCancel={(upload) => props.controller.cancelUpload(upload.id)}
            onCommentClick={(comment) => props.controller.toggleContext(comment.key)}
            onCommentRemove={(comment) => props.controller.removeContext(comment.key)}
            onFileRemove={(file) => props.controller.removeContext(file.key)}
          />
        </Show>

        <Show when={dictation.state.phase !== "idle"}>
          <div
            data-component="composer-dictation-status"
            role="status"
            aria-live="polite"
            class="flex items-center gap-2 px-4 pt-3 text-[12px] font-[440] leading-4 text-v2-text-text-muted"
          >
            <span class="dictation-dot size-2 shrink-0 rounded-full bg-[#ff5d5d]" />
            <span class="min-w-0 truncate">{language.t("composer.dictation.listening")}</span>
            <span class="dictation-bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          </div>
        </Show>

        <ScrollView
          data-component="composer-scroll"
          class="min-h-[52px] max-h-[180px]"
          viewportRef={(element) => {
            viewport = element
            element.tabIndex = -1
          }}
        >
          <div
            ref={(element) => {
              editor = element
              props.controller.setEditor(element)
            }}
            data-component="composer-editor"
            role="textbox"
            aria-multiline="true"
            aria-label={i18n.t("ui.promptInput.label")}
            dir={state.mode === "normal" ? "auto" : "ltr"}
            contenteditable={!props.disabled && !props.readOnly}
            autocapitalize={state.mode === "normal" ? "sentences" : "off"}
            autocorrect={state.mode === "normal" ? "on" : "off"}
            spellcheck={state.mode === "normal"}
            // @ts-expect-error
            autocomplete="off"
            class="relative z-10 block min-h-[52px] w-full whitespace-pre-wrap bg-transparent px-4 pt-4 pb-2 text-[13px] font-[440] leading-5 text-v2-text-text-base focus:outline-none [&_[data-mention=file]]:text-syntax-property [&_[data-mention=agent]]:text-syntax-type [&_[data-mention=mcp]]:text-syntax-type [&_[data-mention=reference]]:text-syntax-keyword"
            classList={{ "font-mono!": state.mode === "shell", "opacity-50": props.disabled }}
            style={{
              "unicode-bidi": state.mode === "normal" ? "plaintext" : undefined,
              "text-align": "start",
            }}
            onInput={(event) => {
              const cursor = composerCursor(event.currentTarget)
              const prompt = parseComposerEditor(event.currentTarget)
              const attachments = props.controller.parts().filter(isAttachment)
              localInput = true
              props.controller.onInput(prompt.map((part) => part.content).join(""), [...prompt, ...attachments], cursor)
            }}
            onKeyDown={(event) => {
              if (!view.draftOnly && props.controller.onKeyDown(event)) return
              const mod = event.metaKey || event.ctrlKey

              if (mod && event.key === "ArrowUp" && !event.shiftKey && !event.altKey) {
                if (view.submit.queue?.editFirst()) event.preventDefault()

                return
              }

              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault()

                if (event.repeat) return
                props.controller.submit(mod ? { alternate: true } : undefined)
              }
            }}
            onKeyUp={updateCursor}
            onPointerUp={updateCursor}
            onPaste={(event) => {
              props.controller.onPaste(event)
              // Programmatic multiline insertion does not reliably reveal the caret.
              requestAnimationFrame(() => {
                const selection = window.getSelection()

                if (!editor || !viewport || !selection?.isCollapsed || !selection.rangeCount) return

                if (!editor.contains(selection.anchorNode)) return
                const caret = selection.getRangeAt(0).getBoundingClientRect()

                if (!caret.height) return
                const bounds = viewport.getBoundingClientRect()

                if (caret.bottom > bounds.bottom - 8) viewport.scrollTop += caret.bottom - bounds.bottom + 8

                if (caret.top < bounds.top + 8) viewport.scrollTop += caret.top - bounds.top - 8
              })
            }}
            onFocus={() => props.controller.dispatch({ type: "focus.editor" })}
          />
          <Show when={!props.controller.value()}>
            <div
              class="pointer-events-none absolute inset-x-0 top-0 px-4 pt-4 text-[13px] font-[440] leading-5 text-v2-text-text-faint"
              classList={{ "font-mono!": state.mode === "shell" }}
              style={{ "unicode-bidi": state.mode === "normal" ? "plaintext" : undefined, "text-align": "start" }}
            >
              {view.placeholder?.() ??
                (state.mode === "shell"
                  ? i18n.t("ui.promptInput.placeholder.shell")
                  : i18n.t("ui.promptInput.placeholder.normal", { slash: "/", at: "@" }))}
            </div>
          </Show>
        </ScrollView>

        {/* Auto with Arabic keeps the English toolbar order (add button at the physical left, send at the right)
            while the editor and its placeholder stay RTL; a forced RTL mirrors the toolbar as well. */}
        <div
          class="flex h-11 items-center px-2"
          dir={language.direction() === "rtl" && !language.sidebarsMirrored() ? "ltr" : undefined}
        >
          <div
            class="flex shrink-0 items-center"
            aria-hidden={state.mode === "shell"}
            inert={state.mode === "shell" ? true : undefined}
            style={buttons()}
          >
            <ComposerEditorAddMenu
              appearance={props.appearance}
              disabled={view.draftOnly || state.mode === "shell"}
              showAttach={props.controller.canAttach()}
              showShell={props.controller.shellEnabled()}
              title={i18n.t("ui.promptInput.add")}
              keybind={props.controller.canAttach() ? (props.attachKeybind ?? ["Mod", "U"]) : []}
              attachLabel={i18n.t("ui.promptInput.attachments")}
              attachShortcut={props.attachShortcut ?? "Mod+U"}
              commandsLabel={i18n.t("ui.promptInput.commands")}
              contextLabel={i18n.t("ui.promptInput.context")}
              shellLabel={i18n.t("ui.promptInput.shell")}
              onAttach={props.controller.attach}
              onCommands={props.controller.openCommands}
              onContext={props.controller.openContext}
              onShell={props.controller.openShell}
            />
            <Show when={view.agent} keyed>
              {(control) => (
                <ComposerEditorConfiguredSelect
                  appearance={props.appearance}
                  title={i18n.t("ui.promptInput.chooseAgent")}
                  keybind={["Mod", "."]}
                  control={control}
                />
              )}
            </Show>
          </div>
          <div
            ref={controlsViewport}
            data-slot="composer-controls"
            data-overflow-start={overflow.start}
            data-overflow-end={overflow.end}
            class="ms-1 me-3 h-full min-w-0 flex-1 overflow-x-auto overscroll-x-contain no-scrollbar"
            onScroll={updateOverflow}
            aria-hidden={state.mode === "shell"}
            inert={state.mode === "shell" ? true : undefined}
            style={buttons()}
          >
            <div ref={controlsContent} class="flex h-full w-max min-w-full items-center justify-end gap-1">
              <Show when={props.modelControlsVisible ?? true}>
                {props.modelControl}
              </Show>
            </div>
          </div>
          <div data-slot="composer-actions" class="flex shrink-0 items-center">
            <Show when={state.mode === "normal"}>
              <Tooltip
                placement="top"
                value={language.t(
                  dictation.state.phase === "idle" ? "composer.dictation.start" : "composer.dictation.stop",
                )}
              >
                <IconButton
                  class="composer-dictation"
                  data-listening={dictation.state.phase === "listening" ? "true" : undefined}
                  type="button"
                  icon={<DictationIcon />}
                  variant="ghost-muted"
                  size="normal"
                  disabled={props.disabled || props.readOnly || view.draftOnly || dictation.state.phase === "starting"}
                  aria-label={language.t(
                    dictation.state.phase === "idle" ? "composer.dictation.start" : "composer.dictation.stop",
                  )}
                  aria-pressed={dictation.state.phase === "listening"}
                  onClick={() => dictation.toggle()}
                />
              </Tooltip>
              <ComposerEditorAlternateDelivery
                controller={props.controller}
                keybind={props.alternateKeybind ?? ["Mod", "Enter"]}
              />
            </Show>
            <Show when={state.mode === "shell"}>
              <Button
                data-action="composer-exit-shell"
                type="button"
                variant="ghost-faint"
                size="small"
                class="me-3 gap-1.5 px-1.5"
                onClick={() => {
                  props.controller.dispatch({ type: "mode.normal" })
                  props.controller.restoreFocus()
                }}
              >
                {i18n.t("ui.promptInput.exitShell")}
                <span class="hidden sm:block">
                  <Keybind keys={props.exitShellKeybind ?? ["ESC"]} variant="neutral" />
                </span>
              </Button>
            </Show>
            <ComposerEditorSubmitButton
              mode={state.mode}
              stopping={view.submit.stopping()}
              disabled={!props.controller.canSubmit()}
              sendLabel={i18n.t("ui.promptInput.send")}
              stopLabel={i18n.t("ui.promptInput.stop")}
              onSubmit={() => props.controller.submit()}
              onStop={props.controller.stop}
            />
          </div>
        </div>
      </form>
      </div>
    </div>
  )
}

function DictationIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.8" y="1.7" width="4.4" height="7.6" rx="2.2" stroke="currentColor" stroke-width="1.4" />
      <path
        d="M3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2.4M5.4 14.4h5.2"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </svg>
  )
}

const mentionParts = new WeakMap<HTMLElement, Exclude<ComposerPrompt[number], ComposerAttachment | { type: "text" }>>()

function renderComposerEditor(editor: HTMLDivElement, prompt: ComposerPrompt) {
  const active = document.activeElement === editor
  editor.replaceChildren(
    ...prompt.flatMap<Node>((part) => {
      if (isAttachment(part)) return []

      if (part.type === "text") return [document.createTextNode(part.content)]
      const mention = document.createElement("span")
      mentionParts.set(mention, part)
      mention.textContent = part.content
      mention.contentEditable = "false"
      mention.dir = "auto"
      mention.style.unicodeBidi = "isolate"
      mention.dataset.mention =
        part.type === "file" && part.mime === "application/x-directory" ? "reference" : part.type

      if (part.type === "agent") mention.dataset.name = part.name

      if (part.type === "skill") {
        mention.dataset.id = part.id
        mention.dataset.name = part.name
      }

      if (part.type === "conversation") {
        mention.dataset.sessionId = part.sessionID

        if (part.name) mention.dataset.name = part.name

        if (part.projectID) mention.dataset.projectId = part.projectID

        if (part.projectLabel) mention.dataset.projectLabel = part.projectLabel
      }

      if (part.type === "mcp") {
        mention.dataset.server = part.server
        mention.dataset.name = part.name
      }

      if (part.type === "file") {
        mention.dataset.path = part.path

        if (part.mime) mention.dataset.mime = part.mime

        if (part.filename) mention.dataset.filename = part.filename
      }

      return [mention]
    }),
  )

  if (!active) return
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.collapse(false)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function parseComposerEditor(editor: HTMLDivElement) {
  const parts: Exclude<ComposerPrompt[number], ComposerAttachment>[] = []
  let buffer = ""
  let position = 0

  const flush = () => {
    if (!buffer) return
    parts.push({ type: "text", content: buffer, start: position, end: position + buffer.length })
    position += buffer.length
    buffer = ""
  }

  const mention = (element: HTMLElement) => {
    flush()
    const content = element.textContent ?? ""
    const original = mentionParts.get(element)

    if (element.dataset.mention === "agent") {
      const agent: ComposerAgentPart = {
        type: "agent",
        name: element.dataset.name ?? content.slice(1),
        content,
        start: position,
        end: position + content.length,
      }

      parts.push(original?.type === "agent" ? { ...original, ...agent } : agent)
      position += content.length

      return
    }

    if (element.dataset.mention === "skill") {
      const skill: ComposerSkillPart = {
        type: "skill",
        id: Skill.ID.make(element.dataset.id ?? content.slice(1)),
        name: Skill.Name.make(element.dataset.name ?? content.slice(1)),
        content,
        start: position,
        end: position + content.length,
      }

      parts.push(original?.type === "skill" ? { ...original, ...skill } : skill)
      position += content.length

      return
    }

    if (element.dataset.mention === "conversation") {
      const conversation: ComposerConversationPart = {
        type: "conversation",
        sessionID: element.dataset.sessionId ?? (original?.type === "conversation" ? original.sessionID : ""),
        content,
        start: position,
        end: position + content.length,
      }

      if (element.dataset.name) conversation.name = element.dataset.name

      if (element.dataset.projectId) conversation.projectID = element.dataset.projectId

      if (element.dataset.projectLabel) conversation.projectLabel = element.dataset.projectLabel

      parts.push(original?.type === "conversation" ? { ...original, ...conversation } : conversation)
      position += content.length

      return
    }

    if (element.dataset.mention === "mcp") {
      const mcp: ComposerMcpPart = {
        type: "mcp",
        server: element.dataset.server ?? (original?.type === "mcp" ? original.server : ""),
        name: element.dataset.name ?? (original?.type === "mcp" ? original.name : content.replace(/^@/, "")),
        content,
        start: position,
        end: position + content.length,
      }

      parts.push(original?.type === "mcp" ? { ...original, ...mcp } : mcp)
      position += content.length

      return
    }

    const parsed: ComposerFilePart = {
      type: "file",
      path: element.dataset.path ?? content.slice(1),
      content,
      start: position,
      end: position + content.length,
    }

    const file: ComposerFilePart = original?.type === "file" ? { ...original, ...parsed } : parsed

    if (element.dataset.mime) file.mime = element.dataset.mime

    if (element.dataset.filename) file.filename = element.dataset.filename
    parts.push(file)
    position += content.length
  }

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      buffer += node.textContent ?? ""

      return
    }

    if (!(node instanceof HTMLElement)) return

    if (node.dataset.mention) {
      mention(node)

      return
    }

    if (node.tagName === "BR") {
      buffer += "\n"

      return
    }

    Array.from(node.childNodes).forEach(visit)
  }

  Array.from(editor.childNodes).forEach((node, index, nodes) => {
    visit(node)

    if (node instanceof HTMLElement && ["DIV", "P"].includes(node.tagName) && index < nodes.length - 1) buffer += "\n"
  })
  flush()

  if (
    parts.every((part) => part.type === "text") &&
    parts.every((part) => part.content.replace(/[\n\u200B]/g, "") === "")
  ) {
    return [{ type: "text" as const, content: "", start: 0, end: 0 }]
  }

  if (parts.length > 0) return parts

  return [{ type: "text" as const, content: "", start: 0, end: 0 }]
}

function composerCursor(editor: HTMLDivElement) {
  const selection = window.getSelection()

  if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return editor.textContent?.length ?? 0
  const range = selection.getRangeAt(0).cloneRange()
  range.selectNodeContents(editor)
  range.setEnd(selection.anchorNode!, selection.anchorOffset)

  return range.toString().length
}

function ComposerAttachmentBody(props: {
  attachment: ComposerAttachment
  fallback: () => JSX.Element
  onOpen?: () => void
}) {
  const mediaPath = () => (props.attachment.type === "path" ? props.attachment.path : "")

  const pathKind = () =>
    props.attachment.type === "path" ? composerMediaKind(props.attachment.mime, props.attachment.path) : undefined

  const blobMedia = () => {
    const attachment = props.attachment

    if (attachment.type !== "image") return undefined
    const kind = composerMediaKind(attachment.mime, attachment.filename)

    return kind ? { blob: attachment.blob, name: attachment.filename, kind } : undefined
  }

  return (
    <Show
      when={blobMedia()}
      fallback={
        <Show when={pathKind()} fallback={props.fallback()}>
          {(kind) => (
            <ComposerPathMedia
              path={mediaPath()}
              name={props.attachment.filename}
              kind={kind()}
              fallback={props.fallback()}
            />
          )}
        </Show>
      }
    >
      {(media) => (
        <ComposerBlobMedia
          blob={media().blob}
          name={media().name}
          kind={media().kind}
          fallback={props.fallback()}
          onOpen={props.onOpen}
        />
      )}
    </Show>
  )
}

export function ComposerAttachments(props: {
  attachments: ComposerAttachment[]
  uploads?: Upload[]
  comments?: ComposerComment[]
  // Files attached without a mention, such as one restored from a prompt another client sent.
  files?: Extract<ComposerComment, { type: "file" }>[]
  activeCommentID?: string
  removeLabel: string
  onAttachmentClick?: (attachment: ComposerAttachment) => void
  onAttachmentRemove: (attachment: ComposerAttachment) => void
  onUploadCancel?: (upload: Upload) => void
  onCommentClick?: (comment: ComposerComment) => void
  onCommentRemove?: (comment: ComposerComment) => void
  onFileRemove?: (file: Extract<ComposerComment, { type: "file" }>) => void
}) {
  const i18n = useI18n()
  const percent = (upload: Upload) => (upload.size === 0 ? 100 : Math.floor((upload.loaded / upload.size) * 100))

  return (
    <Show
      when={
        props.attachments.length > 0 ||
        (props.uploads?.length ?? 0) > 0 ||
        (props.comments?.length ?? 0) > 0 ||
        (props.files?.length ?? 0) > 0
      }
    >
      <div data-component="composer-attachments" data-slot="composer-attachments" class="relative">
        <div
          data-slot="composer-attachments-scroll"
          class="flex flex-nowrap gap-2 overflow-x-auto no-scrollbar px-2 pt-2 pb-1"
        >
          <For each={props.comments ?? []}>
            {(comment) => (
              <div class="relative group shrink-0">
                <Tooltip
                  value={comment.comment}
                  placement="top"
                  openDelay={800}
                  contentClass="max-w-[300px] break-words"
                >
                  <CommentCard
                    comment={comment.comment ?? ""}
                    target={
                      comment.type === "note"
                        ? { type: "note", label: comment.label, icon: comment.icon }
                        : { type: "file", path: comment.path, selection: comment.selection }
                    }
                    active={comment.key === props.activeCommentID}
                    onClick={() => props.onCommentClick?.(comment)}
                  />
                </Tooltip>
                <button
                  type="button"
                  onClick={() => props.onCommentRemove?.(comment)}
                  class="absolute -top-1.5 -end-1.5 size-5 rounded-full bg-v2-icon-icon-muted outline-solid outline-1 outline-v2-icon-icon-contrast flex items-center justify-center"
                  aria-label={props.removeLabel}
                >
                  <Icon name="outline-xmark" class="text-v2-icon-icon-contrast" />
                </button>
              </div>
            )}
          </For>
          <For each={props.files ?? []}>
            {(file) => {
              const name = () => file.name ?? getFilename(file.path)
              const kind = () => composerMediaKind(undefined, file.path) ?? composerMediaKind(undefined, name())

              const card = () => (
                <AttachmentCard title={name()} surface="base">
                  <FileIcon node={{ path: file.path, type: "file" }} />
                  <span>
                    {typeLabel(name(), "text/plain", i18n.t("ui.common.file"))}
                    <Show when={file.selection}>
                      {(selection) =>
                        selection().startLine === selection().endLine
                          ? `:${selection().startLine}`
                          : `:${selection().startLine}-${selection().endLine}`
                      }
                    </Show>
                  </span>
                </AttachmentCard>
              )

              return (
                <div class="relative group shrink-0" data-slot="composer-context-file">
                  <Tooltip value={file.path} placement="top" contentClass="break-all">
                    <Show when={kind()} fallback={card()}>
                      {(media) => (
                        <ComposerPathMedia path={file.path} name={name()} kind={media()} fallback={card()} />
                      )}
                    </Show>
                  </Tooltip>
                  <button
                    type="button"
                    onClick={() => props.onFileRemove?.(file)}
                    class="absolute -top-1.5 -end-1.5 size-5 rounded-full bg-v2-icon-icon-muted outline-solid outline-1 outline-v2-icon-icon-contrast flex items-center justify-center"
                    aria-label={props.removeLabel}
                  >
                    <Icon name="outline-xmark" class="text-v2-icon-icon-contrast" />
                  </button>
                </div>
              )
            }}
          </For>
          <For each={props.attachments}>
            {(attachment) => (
              <div class="relative group shrink-0">
                <Tooltip
                  value={attachment.type === "path" ? attachment.path : attachment.filename}
                  placement="top"
                  contentClass="break-all"
                >
                  <ComposerAttachmentBody
                    attachment={attachment}
                    fallback={() => (
                      <AttachmentCard title={attachment.filename}>
                        <span class="inline-flex min-w-0 items-center gap-1">
                          <FileIcon node={{ path: attachment.filename, type: "file" }} class="size-4 shrink-0" />
                          <span class="truncate">
                            {typeLabel(attachment.filename, attachment.mime, i18n.t("ui.common.file"))}
                          </span>
                        </span>
                      </AttachmentCard>
                    )}
                    onOpen={() => props.onAttachmentClick?.(attachment)}
                  />
                </Tooltip>
                <button
                  type="button"
                  onClick={() => props.onAttachmentRemove(attachment)}
                  class="absolute -top-1.5 -end-1.5 size-5 rounded-full bg-v2-icon-icon-muted outline-solid outline-1 outline-v2-icon-icon-contrast flex items-center justify-center"
                  aria-label={props.removeLabel}
                >
                  <Icon name="outline-xmark" class="text-v2-icon-icon-contrast" />
                </button>
              </div>
            )}
          </For>
          <For each={props.uploads ?? []}>
            {(upload) => {
              const preview = () => {
                const url = upload.previewUrl
                const kind = upload.previewKind

                return url && kind ? { url, kind } : undefined
              }

              return (
                <div class="relative group shrink-0" data-slot="composer-upload">
                  <Tooltip value={upload.filename} placement="top" contentClass="break-all">
                    <Show
                      when={preview()}
                      fallback={
                        <AttachmentCard title={upload.filename}>
                          <span class="inline-flex items-center gap-1">
                            <ProgressCircle percentage={percent(upload)} />
                            {i18n.t("ui.promptInput.uploading", { percent: percent(upload) })}
                          </span>
                        </AttachmentCard>
                      }
                    >
                      {(media) => (
                        <ComposerUploadMedia url={media().url} name={upload.filename} kind={media().kind}>
                          <span
                            data-slot="composer-upload-badge"
                            role="progressbar"
                            aria-label={upload.filename}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percent(upload)}
                          >
                            {i18n.t("ui.promptInput.uploading", { percent: percent(upload) })}
                          </span>
                          <span data-slot="composer-upload-track" aria-hidden="true">
                            <span data-slot="composer-upload-bar" style={{ width: `${percent(upload)}%` }} />
                          </span>
                        </ComposerUploadMedia>
                      )}
                    </Show>
                  </Tooltip>
                  <button
                    type="button"
                    onClick={() => props.onUploadCancel?.(upload)}
                    class="absolute -top-1.5 -end-1.5 size-5 rounded-full bg-v2-icon-icon-muted outline-solid outline-1 outline-v2-icon-icon-contrast flex items-center justify-center"
                    aria-label={i18n.t("ui.promptInput.cancelUpload")}
                  >
                    <Icon name="outline-xmark" class="text-v2-icon-icon-contrast" />
                  </button>
                </div>
              )
            }}
          </For>
        </div>
        <div
          data-slot="composer-attachments-fade-left"
          class="pointer-events-none absolute inset-y-0 start-0 z-10 w-6 bg-[linear-gradient(to_right,var(--v2-background-bg-base),transparent)] rtl:bg-[linear-gradient(to_left,var(--v2-background-bg-base),transparent)]"
        />
        <div
          data-slot="composer-attachments-fade-right"
          class="pointer-events-none absolute inset-y-0 end-0 z-10 w-6 bg-[linear-gradient(to_left,var(--v2-background-bg-base),transparent)] rtl:bg-[linear-gradient(to_right,var(--v2-background-bg-base),transparent)]"
        />
      </div>
    </Show>
  )
}

export function ComposerEditorAddMenu(props: {
  appearance?: ComposerAppearance
  disabled?: boolean
  showAttach?: boolean
  showShell?: boolean
  title: string
  keybind?: string[]
  attachLabel: string
  attachShortcut?: string
  commandsLabel: string
  contextLabel: string
  shellLabel: string
  onAttach: () => void
  onCommands: () => void
  onContext: () => void
  onShell: () => void
}) {
  return (
    <Tooltip
      placement="top"
      contentAttrs={appearanceAttrs(props.appearance)}
      value={
        <>
          {props.title}
          <Keybind keys={props.keybind ?? []} variant="neutral" />
        </>
      }
    >
      <Menu gutter={6} modal={false} placement="top-start">
        <Menu.Trigger
          as={IconButton}
          data-action="composer-attach"
          type="button"
          icon={<Icon name="plus" />}
          variant="ghost-muted"
          size="large"
          disabled={props.disabled}
          aria-label={props.title}
          class="size-8 rounded-full border border-[var(--menu-border)] bg-[var(--menu-surface)] text-v2-text-text-contrast shadow-[0_6px_16px_rgba(0,0,0,0.32)] hover:bg-[var(--menu-hover)]"
        />
        <Menu.Portal>
          <Menu.Content
            data-menu-glass
            {...appearanceAttrs(props.appearance)}
            class="rounded-[22px] border-0 bg-[var(--menu-surface)] p-1 shadow-[0_20px_44px_rgba(0,0,0,0.42)] [&_[data-slot=menu-v2-item-shortcut]]:w-5 [&_[data-slot=menu-v2-item-shortcut]]:justify-center"
            style={{ "min-width": "168px" }}
          >
            <Show when={props.showAttach !== false}>
              <Menu.Item onSelect={props.onAttach} shortcut={props.attachShortcut}>
                {props.attachLabel}
              </Menu.Item>
              <Menu.Separator />
            </Show>
            <Menu.Item onSelect={props.onCommands} shortcut="/">
              {props.commandsLabel}
            </Menu.Item>
            <Menu.Item onSelect={props.onContext} shortcut="@">
              {props.contextLabel}
            </Menu.Item>
            <Show when={props.showShell !== false}>
              <Menu.Item onSelect={props.onShell} shortcut="!">
                {props.shellLabel}
              </Menu.Item>
            </Show>
          </Menu.Content>
        </Menu.Portal>
      </Menu>
    </Tooltip>
  )
}

function ComposerEditorConfiguredSelect(props: {
  mobileDrawer?: boolean
  appearance?: ComposerAppearance
  title: string
  keybind?: string[]
  control: ComposerSelectControl
  model?: boolean
  class?: string
}) {
  const current = () => props.control.current()
  const providerID = () => props.control.options().find((option) => option.id === current())?.providerID

  const tone = () => {
    if (props.model) return undefined

    return current() === "build" || current() === "plan" || current() === "ask" || current() === "blueprint"
      ? current()
      : undefined
  }

  return (
    <ComposerEditorSelect
      mobileDrawer={props.mobileDrawer}
      appearance={props.appearance}
      title={props.title}
      class={props.class}
      keybind={props.control.keybind?.() ?? props.keybind}
      options={props.control.options()}
      current={current()}
      tone={tone()}
      currentIcon={
        <Show when={props.model}>
          <Show when={providerID()}>
            {(id) => <ProviderModelIcon provider={{ id: id(), name: id() }} class="shrink-0 opacity-60" />}
          </Show>
        </Show>
      }
      onSelect={props.control.onSelect}
    />
  )
}

export function ComposerEditorSelect(props: {
  mobileDrawer?: boolean
  appearance?: ComposerAppearance
  title: string
  keybind?: string[]
  options: ComposerOption[]
  current: string
  tone?: string
  currentIcon?: JSX.Element
  class?: string
  onOpenChange?: (open: boolean) => void
  onSelect: (id: string) => void
}) {
  const mobile = createMediaQuery("(max-width: 767px)")
  const [store, setStore] = createStore({ open: false, loaded: false })
  let trigger: HTMLButtonElement | undefined

  const setOpen = (open: boolean) => {
    setStore("open", open)

    if (open) setStore("loaded", true)
    props.onOpenChange?.(open)
  }

  createEffect(() => {
    if (!mobile() && store.open) setOpen(false)
  })

  const currentOption = () => props.options.find((option) => option.id === props.current)

  const content = () => (
    <>
      {props.currentIcon}
      <Show when={currentOption()?.logo}>{(logo) => <BotLogo logo={logo()} size="tiny" animated />}</Show>
      <span class="truncate capitalize leading-5">{currentOption()?.label ?? props.current}</span>
      <span class="-ms-0.5 -me-1 flex shrink-0">
        <Icon name="chevron-down" />
      </span>
    </>
  )

  return (
    <Tooltip
      inactive={props.mobileDrawer && mobile()}
      placement="top"
      contentAttrs={appearanceAttrs(props.appearance)}
      value={
        <>
          {props.title}
          <Keybind keys={props.keybind ?? []} variant="neutral" />
        </>
      }
    >
      <Show
        when={props.mobileDrawer && mobile()}
        fallback={
          <Menu gutter={6} modal={false} placement="top-start" onOpenChange={props.onOpenChange}>
            <Menu.Trigger
              as={Button}
              variant="ghost-muted"
              size="normal"
              data-agent-tone={props.tone}
              class={`max-w-[min(340px,42vw)] justify-start ![font-weight:440] ${props.class ?? ""}`}
              aria-label={props.title}
            >
              {content()}
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content
                data-menu-glass
                {...appearanceAttrs(props.appearance)}
                class="w-[196px] rounded-[18px]"
              >
                <Menu.RadioGroup value={props.current} onChange={props.onSelect}>
                  <For each={props.options}>
                    {(option) => (
                      <Menu.RadioItem value={option.id} class="capitalize" closeOnSelect>
                        <Show when={option.logo}>{(logo) => <BotLogo logo={logo()} size="tiny" animated />}</Show>
                        <span class="truncate">{option.label}</span>
                      </Menu.RadioItem>
                    )}
                  </For>
                </Menu.RadioGroup>
              </Menu.Content>
            </Menu.Portal>
          </Menu>
        }
      >
        <Button
          ref={(element: HTMLButtonElement) => {
            trigger = element
          }}
          variant="ghost-muted"
          size="normal"
          data-agent-tone={props.tone}
          class={`max-w-[min(340px,42vw)] justify-start ![font-weight:440] ${props.class ?? ""}`}
          aria-label={props.title}
          aria-haspopup="dialog"
          aria-expanded={store.open}
          onClick={() => setOpen(true)}
        >
          {content()}
        </Button>
        <Show when={store.loaded}>
          <Suspense>
            <MobilePanelDrawer
              hideHeader
              title={props.title}
              open={store.open}
              onOpenChange={setOpen}
              returnFocus={() => trigger}
            >
              <div
                data-menu-glass
                {...appearanceAttrs(props.appearance)}
                class="flex flex-col overflow-hidden rounded-lg divide-y divide-v2-border-border-base"
              >
                <For each={props.options}>
                  {(option) => (
                    <Button
                      variant="ghost"
                      class="w-full !h-10 !justify-start gap-2 !rounded-none !px-3 !font-[440] capitalize focus-visible:!outline-offset-[-2px]"
                      aria-pressed={props.current === option.id}
                      data-state={props.current === option.id ? "pressed" : undefined}
                      onClick={() => {
                        props.onSelect(option.id)
                        setOpen(false)
                      }}
                    >
                      <Show when={option.logo}>{(logo) => <BotLogo logo={logo()} size="tiny" animated />}</Show>
                      <span class="truncate">{option.label}</span>
                      <Show when={props.current === option.id}>
                        <Icon name="check" class="ms-auto" />
                      </Show>
                    </Button>
                  )}
                </For>
              </div>
            </MobilePanelDrawer>
          </Suspense>
        </Show>
      </Show>
    </Tooltip>
  )
}

export function ComposerEditorPopover(props: {
  emptyLabel: string
  conversationLabel: string
  groupLabels?: Record<string, string>
  items: ComposerSuggestion[]
  groups?: { category: string; items: ComposerSuggestion[] }[]
  activeID?: string
  search?: {
    value: string
    label: string
    placeholder: string
    onValueChange: (value: string) => void
    onKeyDown: (event: KeyboardEvent) => void
  }
  boundary?: () => HTMLElement | undefined
  onActiveChange: (item: ComposerSuggestion) => void
  onSelect: (item: ComposerSuggestion) => void
}) {
  const [store, setStore] = createStore({ maxHeight: COMPOSER_SUGGESTION_MAX_HEIGHT })

  const resize = (height: number) =>
    setStore("maxHeight", composerSuggestionMaxHeight(height, props.search !== undefined))

  // A detached boundary (e.g. the previous session's timeline while the next one loads) measures 0px.
  const boundary = () => {
    const element = props.boundary?.()

    return element?.isConnected ? element : undefined
  }

  createEffect(() => resize(boundary()?.clientHeight ?? COMPOSER_SUGGESTION_MAX_HEIGHT * 2))
  createResizeObserver(boundary, (rect) => resize(rect.height))

  return (
    <div
      data-component="composer-suggestions"
      class="absolute inset-x-0 bottom-[calc(100%_+_8px)] z-40 flex flex-col overflow-hidden rounded-[16px] p-1"
      style={{ "max-height": `${store.maxHeight}px` }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <Show when={props.search}>
        {(search) => (
          <div class="shrink-0 px-2 py-1">
            <input
              ref={(element) => requestAnimationFrame(() => element.focus())}
              value={search().value}
              aria-label={search().label}
              placeholder={search().placeholder}
              class="w-full bg-transparent text-[13px] leading-5 text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint"
              onInput={(event) => search().onValueChange(event.currentTarget.value)}
              onKeyDown={(event) => search().onKeyDown(event)}
              onMouseDown={(event) => event.stopPropagation()}
            />
          </div>
        )}
      </Show>
      <div class="flex min-h-0 flex-1 flex-col overflow-auto scroll-pb-[18px] no-scrollbar">
        <Show
          when={props.items.length > 0}
          fallback={<div class="px-2 py-1 text-v2-text-text-muted">{props.emptyLabel}</div>}
        >
          <For each={props.groups?.length ? props.groups : [{ category: "", items: props.items }]}>
            {(group) => (
              <>
                <Show when={suggestionGroupHeader(group.category, props)}>
                  {(header) => (
                    <div
                      data-component="composer-suggestion-group"
                      class="shrink-0 truncate px-2 pb-1 pt-1.5 text-[12px] leading-4 font-medium text-v2-text-text-muted"
                      dir="auto"
                    >
                      {header()}
                    </div>
                  )}
                </Show>
                <For each={group.items}>
                  {(item) => (
                    <button
                      type="button"
                      data-suggestion-id={item.id}
                      data-active={props.activeID === item.id ? "" : undefined}
                      class="flex h-8 w-full shrink-0 items-center gap-2 rounded-[8px] px-2 py-1 text-start transition-colors hover:bg-v2-overlay-simple-overlay-hover"
                      classList={{ "bg-v2-overlay-simple-overlay-hover": props.activeID === item.id }}
                      onPointerMove={() => props.onActiveChange(item)}
                      onClick={() => props.onSelect(item)}
                    >
                      <div class="flex min-w-0 flex-1 items-center gap-2">
                        <ComposerSuggestionIcon item={item} />
                        <bdi dir="auto" class="shrink-0 text-v2-text-text-contrast">
                          {item.label}
                        </bdi>
                        <Show when={item.description}>
                          <span dir="auto" class="min-w-0 truncate text-v2-text-text-muted">
                            {item.description}
                          </span>
                        </Show>
                      </div>
                      <Show when={item.keybind?.length}>
                        <span class="shrink-0 text-v2-text-text-muted">{item.keybind?.join("+")}</span>
                      </Show>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </Show>
      </div>
    </div>
  )
}

function composerSuggestionMaxHeight(boundaryHeight: number, search: boolean) {
  const reserve = Math.min(COMPOSER_SUGGESTION_CONTEXT_RESERVE, boundaryHeight / 4)
  const limit = Math.min(COMPOSER_SUGGESTION_MAX_HEIGHT, boundaryHeight - reserve)
  const chrome = COMPOSER_SUGGESTION_TOP_PADDING + (search ? COMPOSER_SUGGESTION_SEARCH_HEIGHT : 0)

  if (limit < chrome + COMPOSER_SUGGESTION_ROW_HEIGHT + COMPOSER_SUGGESTION_ROW_PEEK) return limit

  return (
    chrome +
    Math.floor((limit - chrome - COMPOSER_SUGGESTION_ROW_PEEK) / COMPOSER_SUGGESTION_ROW_HEIGHT) *
      COMPOSER_SUGGESTION_ROW_HEIGHT +
    COMPOSER_SUGGESTION_ROW_PEEK
  )
}

// "Steer âŒکâڈژ" / "Queue âŒکâڈژ" hint next to the submit button: submits with the
// delivery opposite to what plain Enter does. Visible only while the queue
// exposes an alternate (turn running and composer holding a value), so it
// disappears on its own when the current turn ends.
function ComposerEditorAlternateDelivery(props: { controller: ComposerEditorModel; keybind: string[] }) {
  const i18n = useI18n()
  const view = props.controller.view

  const action = createMemo(() => {
    const queue = view.submit.queue

    if (!queue || !props.controller.canSubmit()) return undefined

    if (queue.editing()) return "steer" as const

    return queue.alternate()
  })

  const [button, setButton] = createSignal<HTMLButtonElement>()
  const presence = createAnimatedPresence(action, () => button() ?? null)

  return (
    <Show when={presence.present() && presence.value()} keyed>
      {(delivery) => (
        <Tooltip placement="top" inactive={delivery !== "steer"} value={i18n.t("ui.promptInput.steerHint")}>
          <Button
            ref={setButton}
            data-action="composer-alternate-delivery"
            type="button"
            variant="ghost-faint"
            size="small"
            class="me-3 gap-1.5 px-1.5 ![font-weight:530] duration-150 motion-reduce:animate-none"
            classList={{
              "animate-in fade-in": presence.animate() && presence.show(),
              "animate-out fade-out fill-mode-forwards": presence.animate() && !presence.show(),
            }}
            onClick={() => props.controller.submit({ alternate: true })}
          >
            {delivery === "steer" ? i18n.t("ui.promptInput.steer") : i18n.t("ui.promptInput.queue")}
            <span class="hidden sm:block">
              <Keybind keys={props.keybind} variant="neutral" />
            </span>
          </Button>
        </Tooltip>
      )}
    </Show>
  )
}

export function ComposerEditorSubmitButton(props: {
  mode: ComposerMode
  stopping: boolean
  disabled: boolean
  sendLabel: string
  stopLabel: string
  onSubmit: () => void
  onStop: () => void
}) {
  return (
    <Tooltip
      placement="top"
      inactive={!props.stopping && props.disabled}
      value={props.stopping ? props.stopLabel : props.sendLabel}
    >
      <IconButton
        data-action="composer-submit"
        type="button"
        disabled={!props.stopping && props.disabled}
        tabIndex={props.mode === "normal" ? undefined : -1}
        icon={
          <Icon
            name={props.stopping ? "stop" : props.mode === "shell" ? "arrow-undo-down" : "arrow-up-line"}
            size="normal"
          />
        }
        variant="submit"
        class="size-8 rounded-full p-0"
        aria-label={props.stopping ? props.stopLabel : props.sendLabel}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()

          if (props.stopping) {
            props.onStop()

            return
          }

          props.onSubmit()
        }}
      />
    </Tooltip>
  )
}

function suggestionGroupHeader(
  category: string,
  props: { conversationLabel: string; groupLabels?: Record<string, string> },
) {
  if (category.startsWith("conversation:")) return category.slice("conversation:".length) || props.conversationLabel

  return props.groupLabels?.[category]
}

function ComposerSuggestionIcon(props: { item: ComposerSuggestion }) {
  if (props.item.kind === "agent") return <Icon name="brain" size="small" class="shrink-0 text-icon-info-active" />

  if (props.item.kind === "skill") return <Icon name="post-skill" size="small" class="shrink-0" />

  if (props.item.kind === "conversation")
    return <Icon name="speech-bubble" size="small" class="shrink-0 text-icon-info-active" />

  if (props.item.kind === "mcp") return <Icon name="globe" size="small" class="shrink-0 text-icon-info-active" />

  if (props.item.kind === "command") return null

  return (
    <FileIcon
      node={{ path: props.item.path ?? props.item.label, type: props.item.kind === "reference" ? "directory" : "file" }}
      class="size-4 shrink-0"
    />
  )
}




