import { ImagePreview, VideoPreview } from "@hadrycode/ui/image-preview"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { useQuery } from "@tanstack/solid-query"
import type { ReferenceInfo } from "@hadrycode/client/promise"
import type { Links, MountedSession } from "@hadrycode/gui-extensions/sdk"
import { createComponent, createEffect, createMemo, on } from "solid-js"
import { Predicate } from "effect"
import type { ComposerSuggestion } from "./types"
import { createComposerEditor, createComposerEditorState, type ComposerEditorModel } from "./editor/interaction"
import { selectionFromLines, type SelectedLineRange, useFile } from "@/workspaces/files/model"
import { useComments } from "@/composer/comments"
import { botById, botDisplayName } from "@/bots/store"
import { useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import en from "@/runtime/i18n/en"
import { useExtensionHost } from "@/runtime/extension/host"
import { useExtensionAttachment } from "@/runtime/extension/host-apis"
import { usePlatform } from "@/runtime/platform/platform"
import { useWorkspaceLocation } from "@/workspaces/location"
import { resolveBlobUrl } from "@/runtime/persistence/drafts"
import { useData, useServer } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"
import { formatServerError } from "@/runtime/server/errors"
import { Skill } from "@hadrycode/schema/skill"
import type { ComposerAdapter, ComposerControls, ComposerQueue } from "./adapter"
import { isAttachment } from "./prompt-parts"
import type { PromptHistoryComment } from "./history/entry"
import { createComposerHistory } from "./history/store"
import { createComposerSubmit } from "./submit"
import { useAttachmentDestination } from "./attachments/destination"
import { composerMediaKind } from "./attachments/media-kind"
import { parseClientSlashCommand } from "./client-slash-command"
import { effortLabel } from "./effort"
import { conversationSuggestions } from "./conversation-suggestions"
import { mcpCatalog } from "@/connections/catalog"

export type ComposerModel = ComposerEditorModel & {
  readonly model: ComposerControls["model"]
}

const sendFailedTitle = {
  shell: "prompt.toast.shellSendFailed.title",
  command: "prompt.toast.commandSendFailed.title",
  prompt: "prompt.toast.promptSendFailed.title",
} as const

export function createComposerModel(adapter: ComposerAdapter, options?: { queue?: ComposerQueue }): ComposerModel {
  const sdk = useWorkspaceLocation()
  const data = useData()
  const server = useServer()

  const available = () =>
    server.conn.type !== "extension" || !server.conn.managed || server.ctx.sdk.connection.status() === "connected"

  const files = useFile()
  const links = useExtensionHost().links
  const extensions = useExtensionAttachment()
  const comments = useComments()
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const platform = usePlatform()
  const prompt = adapter.state
  let editor: HTMLDivElement | undefined

  const interaction = createComposerEditorState(prompt.mode.current())
  createEffect(
    on(
      () => (adapter.ready() ? prompt.mode.current() : undefined),
      (mode) => {
        if (!mode) return
        // Project external draft changes without another mode write clearing restored retry metadata.
        interaction[1](mode === "shell" ? { mode, popover: { type: "closed" } } : { mode })
      },
    ),
  )
  const mode = () => interaction[0].mode
  const history = createComposerHistory()

  const recent = createMemo(() => {
    const all = extensions.files.opened()
    const active = extensions.files.active()

    return active ? [active, ...all.filter((path) => path !== active)] : all
  })

  const attachments = createMemo(() => prompt.current().filter(isAttachment))

  const commentCount = createMemo(() => {
    if (mode() === "shell") return 0

    return prompt.context.items().filter((item) => !!item.comment?.trim()).length
  })

  const blank = createMemo(() => {
    const text = prompt
      .current()
      .map((part) => ("content" in part ? part.content : ""))
      .join("")

    return text.trim().length === 0 && attachments().length === 0 && commentCount() === 0
  })

  const stopping = createMemo(() => adapter.working() && blank())

  const placeholder = () => {
    if (mode() === "shell") return language.t("prompt.placeholder.shell", { example: "git status" })

    if (adapter.working() || (options?.queue?.count() ?? 0) > 0)
      return language.t("ui.promptInput.placeholder.followUp", { slash: "/", at: "@" })

    return language.t("ui.promptInput.placeholder.normal", { slash: "/", at: "@" })
  }

  const historyComments = () => {
    const byID = new Map(comments.all().map((item) => [`${item.file}\n${item.id}`, item] as const))

    return prompt.context.items().flatMap((item) => {
      const comment = item.comment?.trim()

      if (!comment || item.type !== "file") return []
      const selection = item.commentID ? byID.get(`${item.path}\n${item.commentID}`)?.selection : undefined

      const nextSelection =
        selection ??
        (item.selection
          ? ({ start: item.selection.startLine, end: item.selection.endLine } satisfies SelectedLineRange)
          : undefined)

      if (!nextSelection) return []

      return [
        {
          id: item.commentID ?? item.key,
          path: item.path,
          selection: { ...nextSelection },
          comment,
          time: item.commentID ? (byID.get(`${item.path}\n${item.commentID}`)?.time ?? Date.now()) : Date.now(),
          origin: item.commentOrigin,
          preview: item.preview,
        } satisfies PromptHistoryComment,
      ]
    })
  }

  const restoreHistoryComments = (items: PromptHistoryComment[]) => {
    comments.replace(
      items.map((item) => ({
        id: item.id,
        file: item.path,
        selection: { ...item.selection },
        comment: item.comment,
        time: item.time,
      })),
    )
    // History records file comments only; notes stay with the draft while it is browsed.
    prompt.context.replaceComments([
      ...prompt.context.items().filter((item) => item.type === "note"),
      ...items.map((item) => ({
        type: "file" as const,
        path: item.path,
        selection: selectionFromLines(item.selection),
        comment: item.comment,
        commentID: item.id,
        commentOrigin: item.origin,
        preview: item.preview,
      })),
    ])
  }

  const referenceDescription = (reference: ReferenceInfo) =>
    reference.source.type === "git" ? reference.source.repository : reference.source.path

  const references = createMemo(() =>
    (data.location.reference.list({ directory: sdk().directory }) ?? [])
      .filter((reference) => !reference.hidden)
      .map((reference) => ({
        id: `reference:${reference.name}`,
        kind: "reference" as const,
        label: `@${reference.name}`,
        path: reference.path,
        description: reference.description ?? referenceDescription(reference),
        mention: {
          type: "file" as const,
          path: reference.path,
          content: `@${reference.name}`,
          start: 0,
          end: 0,
          mime: "application/x-directory",
          filename: reference.name,
        },
      })),
  )

  const skills = createMemo(() => data.location.skill.list({ directory: sdk().directory }) ?? [])

  // Connected MCP services keep the same display name the Connections list gives them, so typing `@` plus
  // that name picks the service whose tools are already namespaced under its server name.
  const mcpServices = createMemo<ComposerSuggestion[]>(() => {
    const servers = data.location.mcp.server.list({ directory: sdk().directory }) ?? []
    const catalog = mcpCatalog(platform.platform === "desktop" ? platform.os : undefined)
    const entries = new Map(catalog.map((entry) => [entry.id, entry] as const))
    const order = new Map(catalog.map((entry, index) => [entry.id, index] as const))

    return servers
      .filter((server) => server.status.status === "connected")
      .map((server) => {
        const name = entries.get(server.name)?.name ?? server.title ?? server.name

        return {
          server: server.name,
          name,
          suggestion: {
            id: `mcp:${server.name}`,
            kind: "mcp" as const,
            label: `@${name}`,
            description: language.t("composer.mention.mcp.description", { server: server.name }),
            mention: {
              type: "mcp" as const,
              server: server.name,
              name,
              content: `@${name}`,
              start: 0,
              end: 0,
            },
          },
        }
      })
      .sort(
        (a, b) =>
          (order.get(a.server) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.server) ?? Number.MAX_SAFE_INTEGER) ||
          a.name.localeCompare(b.name),
      )
      .map((entry) => entry.suggestion)
  })

  // The session list is only needed while the @-mention popover is open. Loading it there keeps the
  // start screen free of session history work while still offering conversations the client has not opened.
  // Collapse the editor popover state to a boolean so unrelated popover/typing updates do not rebuild the
  // query options (which would refetch and briefly suspend the route Suspense boundary).
  const conversationPopoverOpen = createMemo(() => interaction[0].popover.type === "context")

  const conversationIndex = useQuery(() => ({
    queryKey: ["composer-conversations", server.key] as const,
    enabled: available() && conversationPopoverOpen(),
    queryFn: ({ signal }) =>
      server.ctx.sdk.api.session.list({ parentID: null, limit: 200, order: "desc" }, { signal }),
    staleTime: 0,
  }))

  const conversationRows = createMemo(() =>
    conversationPopoverOpen() && conversationIndex.isSuccess ? (conversationIndex.data?.data ?? []) : [],
  )

  const conversations = createMemo(() => {
    const current = adapter.kind === "active-session" ? adapter.session().id : undefined

    const known = new Map(conversationRows().map((session) => [session.id, session] as const))

    for (const session of data.session.list()) known.set(session.id, session)

    return conversationSuggestions([...known.values()], current, (projectID) => data.project.get(projectID))
  })

  const context = createMemo<ComposerSuggestion[]>(() => [
    ...references(),
    ...mcpServices(),
    ...skills().map((skill) => ({
      id: `skill:${skill.id}`,
      kind: "skill" as const,
      label: `@${skill.id}`,
      description: mentionDescription(language, descriptionKey(skillDescriptionKeys, skill.id), skill.description),
      mention: {
        type: "skill" as const,
        id: Skill.ID.make(skill.id),
        name: Skill.Name.make(skill.name),
        content: `@${skill.id}`,
        start: 0,
        end: 0,
      },
    })),
    ...adapter
      .controls()
      .agents.available.filter((agent) => !agent.hidden && agent.mode !== "primary")
      .map((agent) => ({
        id: `agent:${agent.name}`,
        kind: "agent" as const,
        label: `@${botDisplayName(server.key, agent.name) ?? agent.name}`,
        description: mentionDescription(
          language,
          descriptionKey(agentDescriptionKeys, agent.name.toLowerCase()),
          agent.description,
        ),
        mention: { type: "agent" as const, name: agent.name, content: `@${agent.name}`, start: 0, end: 0 },
      })),
    ...conversations(),
    ...recent().map((path) => ({
      id: `file:${path}`,
      kind: "file" as const,
      label: path,
      path,
      recent: true,
      mention: { type: "file" as const, path, content: `@${path}`, start: 0, end: 0 },
    })),
  ])

  const slashCommands = createMemo(() => [
    ...(data.location.command.list({ directory: sdk().directory }) ?? []).map((item) => ({
      id: `custom.${item.name}`,
      trigger: item.name,
      title: item.name,
      description: item.description,
      type: "custom" as const,
    })),
    ...command.options
      .filter((item) => !item.disabled && !item.id.startsWith("suggested.") && item.slash)
      .map((item) => ({
        id: item.id,
        trigger: item.slash!,
        title: item.title,
        description: item.description,
        arguments: item.slashArguments,
        type: "builtin" as const,
      })),
  ])

  const commands = createMemo<ComposerSuggestion[]>(() => [
    ...slashCommands().map((item) => ({
      id: item.id,
      kind: "command" as const,
      label: `/${item.trigger}`,
      trigger: item.trigger,
      title: item.title,
      description: item.description,
      keybind: command.keybindParts(item.id),
    })),
  ])

  const variants = createMemo(() => ["default", ...adapter.controls().model.selection.variant.list()])

  const submission = createComposerSubmit({
    adapter,
    mode,
    commands: () => data.location.command.list({ directory: sdk().directory }),
    editor: () => editor,
    queueScroll: () => requestAnimationFrame(() => editor?.scrollIntoView({ block: "nearest" })),
    addToHistory: (value, mode) => controller.addHistory(value, mode),
    removeFromHistory: (value, mode, comments) => history.remove(value, mode, mode === "shell" ? [] : comments),
    resetHistory: () => controller.resetHistory(),
    setMode: (next) => controller.dispatch({ type: next === "shell" ? "mode.shell" : "mode.normal" }),
    closePopover: () => controller.dispatch({ type: "popover.close" }),
    delivery: (alternate) => {
      const queue = options?.queue

      if (!queue) return "steer"

      return (alternate ? queue.alternate() : queue.delivery()) ?? "steer"
    },
    notify: {
      missingSelection: () =>
        showToast({
          title: language.t("prompt.toast.modelAgentRequired.title"),
          description: language.t("prompt.toast.modelAgentRequired.description"),
        }),
      unqueueable: () => showToast({ title: language.t("prompt.toast.unqueueable.title") }),
      failed: (kind, error) =>
        showToast({
          title: language.t(sendFailedTitle[kind]),
          description:
            kind === "command"
              ? formatServerError(error, language.t, language.t("common.requestFailed"))
              : composerErrorMessage(language, error),
        }),
    },
    comments: {
      capture: historyComments,
      clear: comments.clear,
      restore: restoreHistoryComments,
    },
    clientCommand: (text) => {
      const selected = parseClientSlashCommand(slashCommands(), text)

      if (!selected) return

      return () => command.trigger(selected.id, "slash", selected.input)
    },
  })

  const controller = createComposerEditor({
    store: prompt.store,
    state: interaction,
    history: {
      entries: (mode) => history.entries(mode).map((entry) => ({ prompt: entry.prompt, metadata: entry.comments })),
      add: (value, mode) => history.add(value, mode, mode === "shell" ? [] : historyComments()),
      capture: historyComments,
      restore: (metadata) => restoreHistoryComments(metadata ?? []),
    },
    commands,
    context,
    searchContextFiles: async (query) =>
      (await files.searchFilesAndDirectories(query)).map((path) => ({
        id: `file:${path}`,
        kind: "file",
        label: path,
        path,
        mention: { type: "file", path, content: `@${path}`, start: 0, end: 0 },
      })),
    onContextRemove(item) {
      if (item.type === "file" && item.commentID) comments.remove(item.path, item.commentID)
    },
    openAttachment: (attachment) => {
      if (attachment.type !== "image") return
      const kind = composerMediaKind(attachment.mime, attachment.filename)

      if (!kind) return
      void resolveBlobUrl(attachment.blob).then((src) => {
        if (!src) return
        dialog.show(() =>
          createComponent(kind === "video" ? VideoPreview : ImagePreview, { src, alt: attachment.filename }),
        )
      })
    },
    openContext(key) {
      const item = controller.contextItem(key)

      if (item?.type === "note") {
        // The extension that attached the note reveals its subject.
        const href = item.live?.href ?? item.href

        if (href) links.open({ href, origin: item.origin, session: extensions.current() })

        return
      }

      if (item) openComment(item, links, extensions.current(), files, comments)
    },
    onEditor(element) {
      // SAFETY: the editor's only `setEditor` call passes its editable root, a `<div>` (`editor/editor.tsx`).
      editor = element as HTMLDivElement

      if (adapter.kind === "active-session") adapter.setEditor(editor)
    },
    onSuggestionSelect(item) {
      if (item.kind !== "command") return
      const selected = slashCommands().find((entry) => entry.id === item.id)

      if (!selected || selected.type === "custom") return

      if (selected.arguments) return

      return () => command.trigger(selected.id, "slash")
    },
    attachments: {
      picker: platform.openAttachmentPickerDialog,
      directory: () => sdk().directory,
      destination: useAttachmentDestination(adapter.controls),
      isDialogActive: () => !!dialog.active,
      duplicate: () => showToast({ title: language.t("prompt.toast.attachmentDuplicate.title") }),
      onUploadError: (error) =>
        showToast({
          variant: "error",
          title: language.t("prompt.toast.uploadFailed.title"),
          description: composerErrorMessage(language, error),
        }),
      onError: (error) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        }),
      readClipboardImage: platform.readClipboardImage,
      getPathForFile: platform.getPathForFile,
      onDragCancel: platform.onDragCancel,
      store: platform.draftStore?.putBlob,
    },
    view: {
      placeholder,
      get agent() {
        const agents = adapter.controls().agents

        return agents.visible && agents.options.length > 0
          ? {
              options: () =>
                adapter.controls().agents.options.map((name) => {
                  const bot = botById(server.key, name)

                  return {
                    id: name,
                    label: agentLabel(language, server.key, name),
                    ...(bot?.logo ? { logo: bot.logo } : {}),
                  }
                }),
              current: () => adapter.controls().agents.current,
              onSelect: (value: string) => adapter.controls().agents.select(value),
              keybind: () => command.keybindParts("agent.cycle"),
            }
          : undefined
      },
      variant: {
        options: () =>
          variants().map((value) => ({
            id: value,
            label: value === "default" ? language.t("composer.model.effort.default") : effortLabel(language, value),
          })),
        current: () => adapter.controls().model.selection.variant.current() ?? "default",
        onSelect: (value) => adapter.controls().model.selection.variant.set(value === "default" ? undefined : value),
        keybind: () => command.keybindParts("model.variant.cycle"),
      },
      submit: {
        available,
        stopping,
        working: adapter.working,
        queue: options?.queue,
        onSubmit: (submitOptions) => {
          if (!available()) return
          const queue = options?.queue

          if (queue?.undoing()) return

          // Confirming an edit re-admits the queued prompt instead of sending
          // the composer value as a new prompt. Enter keeps it queued in
          // place; the alternate action sends it as a steer.
          if (queue?.editing()) {
            queue.confirmEdit(submitOptions?.alternate ? "steer" : "queue")

            return
          }

          void submission.submit(new Event("submit"), submitOptions)
        },
        onStop: () => void submission.stop(),
      },
    },
  })

  Object.defineProperty(controller, "model", { get: () => adapter.controls().model })

  command.register("composer-editor", () => [
    {
      id: "file.attach",
      title: language.t("prompt.action.attachFile"),
      category: language.t("command.category.file"),
      keybind: "mod+u",
      editable: true,
      disabled: controller.state.mode !== "normal",
      onSelect: () => controller.attach(),
    },
    {
      id: "prompt.mode.shell",
      title: language.t("command.prompt.mode.shell"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+x",
      disabled: controller.state.mode === "shell",
      onSelect: () => void controller.dispatch({ type: "mode.shell" }),
    },
    {
      id: "prompt.mode.normal",
      title: language.t("command.prompt.mode.normal"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+e",
      disabled: controller.state.mode === "normal",
      onSelect: () => void controller.dispatch({ type: "mode.normal" }),
    },
  ])

  // SAFETY: the `model` getter defined on the controller above completes `ComposerModel`.
  return controller as ComposerModel
}

type MentionCopyKey = Parameters<ReturnType<typeof useLanguage>["tDynamic"]>[0]

const englishCopy = new Map(Object.entries(en))

// Built-in skills, subagents, and commonly installed skills keep their technical @id triggers while their
// descriptions follow the active language. Entries whose source text differs (custom or updated skills) and
// unknown custom entries fall back to the description they ship.
const skillDescriptionKeys = {
  base: "composer.mention.skill.base.description",
  hadrycode: "composer.mention.skill.hadrycode.description",
  docs: "composer.mention.skill.docs.description",
  capabilities: "composer.mention.skill.capabilities.description",
  "add-skill": "composer.mention.skill.add-skill.description",
  mcp: "composer.mention.skill.mcp.description",
  schedules: "composer.mention.skill.schedules.description",
  report: "composer.mention.skill.report.description",
  browser: "composer.mention.skill.browser.description",
  "agents-sdk": "composer.mention.skill.agents-sdk.description",
  basin: "composer.mention.skill.basin.description",
  "cf-cli": "composer.mention.skill.cf-cli.description",
  "cloudflare-email-service": "composer.mention.skill.cloudflare-email-service.description",
  "cloudflare-one-migrations": "composer.mention.skill.cloudflare-one-migrations.description",
  "cloudflare-one": "composer.mention.skill.cloudflare-one.description",
  cloudflare: "composer.mention.skill.cloudflare.description",
  "durable-objects": "composer.mention.skill.durable-objects.description",
  "gateway-workers": "composer.mention.skill.gateway-workers.description",
  k2: "composer.mention.skill.k2.description",
  llm: "composer.mention.skill.llm.description",
  "nextjs-on-cloudflare": "composer.mention.skill.nextjs-on-cloudflare.description",
  "sandbox-migrate-to-next": "composer.mention.skill.sandbox-migrate-to-next.description",
  "sandbox-next": "composer.mention.skill.sandbox-next.description",
  "sandbox-stable": "composer.mention.skill.sandbox-stable.description",
  "turnstile-spin": "composer.mention.skill.turnstile-spin.description",
  "web-perf": "composer.mention.skill.web-perf.description",
  "workers-best-practices": "composer.mention.skill.workers-best-practices.description",
  "workers-profiling": "composer.mention.skill.workers-profiling.description",
  wrangler: "composer.mention.skill.wrangler.description",
} satisfies Record<string, MentionCopyKey>

const agentDescriptionKeys = {
  general: "composer.mention.agent.general.description",
  explore: "composer.mention.agent.explore.description",
} satisfies Record<string, MentionCopyKey>

function descriptionKey(table: Readonly<Record<string, MentionCopyKey>>, key: string) {
  return Object.hasOwn(table, key) ? table[key] : undefined
}

function mentionDescription(
  language: ReturnType<typeof useLanguage>,
  key: MentionCopyKey | undefined,
  source: string | undefined,
) {
  if (!key || !source || englishCopy.get(key) !== source) return source || undefined

  return language.tDynamic(key, source) || source
}

function agentLabel(language: ReturnType<typeof useLanguage>, serverKey: string, name: string) {
  const bot = botDisplayName(serverKey, name)

  if (bot) return bot
  if (name === "build") return language.tDynamic("composer.agent.build", name)

  if (name === "plan") return language.tDynamic("composer.agent.plan", name)

  if (name === "ask") return language.tDynamic("composer.agent.ask", name)

  if (name === "blueprint") return language.tDynamic("composer.agent.blueprint", name)

  return name
}

function composerErrorMessage(language: ReturnType<typeof useLanguage>, cause: unknown) {
  if (Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message)) return cause.message

  if (
    Predicate.hasProperty(cause, "data") &&
    Predicate.hasProperty(cause.data, "message") &&
    Predicate.isString(cause.data.message) &&
    cause.data.message
  )
    return cause.data.message

  return language.t("common.requestFailed")
}

function openComment(
  item: { path: string; commentID?: string; commentOrigin?: "review" | "file" },
  links: Links,
  session: MountedSession | undefined,
  files: ReturnType<typeof useFile>,
  comments: ReturnType<typeof useComments>,
) {
  if (!item.commentID) return
  const focus = { file: item.path, id: item.commentID }
  comments.setActive(focus)

  const queueFocus = (attempts = 6) => {
    requestAnimationFrame(() => {
      comments.setFocus({ ...focus })

      if (attempts <= 0) return
      requestAnimationFrame(() => {
        const current = comments.focus()

        if (current?.file === focus.file && current.id === focus.id) queueFocus(attempts - 1)
      })
    })
  }

  // The extension that owns the comment's origin reveals it (the review diff or a file tab), keeping the conversation.
  links.open({ href: item.path, origin: item.commentOrigin, exact: true, background: true, session })

  if (item.commentOrigin === "review") return queueFocus()
  void Promise.resolve(files.load(item.path)).finally(() => queueFocus())
}
