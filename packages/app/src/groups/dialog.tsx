import { createMemo, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate } from "@solidjs/router"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@hadrycode/ui/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { Select } from "@hadrycode/ui/select"
import { TextField } from "@hadrycode/ui/text-field"
import { useLanguage } from "@/runtime/i18n/language"
import { formatServerError } from "@/runtime/server/errors"
import { BotLogo } from "@/bots/logo"
import type { BotMeta } from "@/bots/model"
import { useGroups } from "./store"
import type { Group } from "./model"
import "./groups.css"

type ProjectOption = { worktree: string; name?: string }

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) || path

export function DialogGroup(props: {
  serverKey: string
  group?: Group
  bots: () => BotMeta[]
  projects: () => readonly ProjectOption[]
  defaultDirectory: string
  onSaved: (group: Group, created: boolean) => void | Promise<void>
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const navigate = useNavigate()
  const groups = useGroups()
  const editing = () => props.group !== undefined

  const [store, setStore] = createStore<{
    name: string
    description: string
    directory: string
    selected: string[]
    error: string
    saving: boolean
  }>({
    name: props.group?.name ?? "",
    description: props.group?.description ?? "",
    directory: props.group?.directory ?? props.defaultDirectory,
    selected: props.group ? props.group.bots.map((bot) => bot.botId) : [],
    error: "",
    saving: false,
  })

  const projectOptions = createMemo(() => {
    const seen = new Set<string>()
    const options: { value: string; label: string }[] = []

    for (const project of props.projects()) {
      if (!project.worktree || seen.has(project.worktree)) continue
      seen.add(project.worktree)
      options.push({ value: project.worktree, label: project.name?.trim() || baseName(project.worktree) })
    }

    if (store.directory && !seen.has(store.directory)) {
      options.push({ value: store.directory, label: baseName(store.directory) })
    }

    return options
  })

  const currentProject = createMemo(() => projectOptions().find((item) => item.value === store.directory))

  const toggleBot = (botId: string) => {
    setStore("error", "")
    setStore("selected", (selected) =>
      selected.includes(botId) ? selected.filter((id) => id !== botId) : [...selected, botId],
    )
  }

  const submit = async () => {
    if (store.saving) return

    const name = store.name.trim()
    const description = store.description.trim()
    const directory = store.directory.trim()

    if (!name) return setStore("error", language.t("groups.dialog.error.nameRequired"))
    if (!directory) return setStore("error", language.t("groups.dialog.error.directoryRequired"))
    if (store.selected.length === 0) return setStore("error", language.t("groups.dialog.error.botsRequired"))

    const bots = store.selected.map((botId) => ({ botId }))

    setStore({ saving: true, error: "" })

    try {
      const saved = props.group
        ? groups.updateGroup(props.group.id, { name, description, directory, bots })
        : groups.createGroup({ serverKey: props.serverKey, name, description, directory, bots })

      if (!saved) throw new Error(language.t("groups.dialog.error.saveFailed"))

      dialog.close()
      await props.onSaved(saved, !editing())
    } catch (error) {
      setStore({
        saving: false,
        error: formatServerError(error, language.t, language.t("groups.dialog.error.saveFailed")),
      })
    }
  }

  const goToBots = () => {
    dialog.close()
    navigate("/bots")
  }

  return (
    <Dialog
      size="normal"
      fit
      class="hadrycode-surface-dialog [font-family:var(--v2-font-family-sans)]"
      containerClass="!w-[min(calc(100vw-32px),640px)]"
    >
      <DialogHeader>
        <DialogTitleGroup title={language.t(editing() ? "groups.dialog.editTitle" : "groups.dialog.createTitle")} />
      </DialogHeader>
      <DialogBody class="flex max-h-[min(74vh,720px)] flex-col gap-4 overflow-y-auto px-5 pb-2 pt-1">
        <TextField
          label={language.t("groups.dialog.name")}
          placeholder={language.t("groups.dialog.name.placeholder")}
          value={store.name}
          onChange={(value) => setStore({ name: value, error: "" })}
        />

        <TextField
          multiline
          label={language.t("groups.dialog.description")}
          placeholder={language.t("groups.dialog.description.placeholder")}
          value={store.description}
          onChange={(value) => setStore({ description: value, error: "" })}
          class="min-h-16"
        />

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("groups.dialog.project")}</span>
          <Select
            options={projectOptions()}
            current={currentProject()}
            value={(item) => item.value}
            label={(item) => item.label}
            placeholder={language.t("groups.dialog.project.placeholder")}
            onSelect={(item) => item && setStore({ directory: item.value, error: "" })}
          />
          <span class="connections-form-hint" dir="auto">
            {language.t("groups.dialog.project.hint", { directory: store.directory || props.defaultDirectory })}
          </span>
        </div>

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("groups.dialog.bots")}</span>
          <span class="connections-form-hint">{language.t("groups.dialog.bots.hint")}</span>
          <Show
            when={props.bots().length > 0}
            fallback={
              <div class="groups-dialog-empty">
                <p class="connections-form-note">{language.t("groups.dialog.noBots")}</p>
                <Button type="button" variant="neutral" size="small" onClick={goToBots}>
                  {language.t("groups.dialog.goToBots")}
                </Button>
              </div>
            }
          >
            <div class="groups-bot-picker">
              <For each={props.bots()}>
                {(bot) => {
                  const selected = () => store.selected.includes(bot.id)

                  return (
                    <div class="groups-bot-pick" data-selected={selected()}>
                      <button
                        type="button"
                        role="checkbox"
                        class="groups-bot-toggle"
                        aria-checked={selected()}
                        onClick={() => toggleBot(bot.id)}
                      >
                        <span class="groups-bot-check">
                          <Show when={selected()}>
                            <Icon name="check" size="small" />
                          </Show>
                        </span>
                        <BotLogo logo={bot.logo} size="small" />
                        <span class="groups-bot-pick-text">
                          <span class="groups-bot-pick-name" dir="auto">
                            {bot.name}
                          </span>
                          <span class="groups-bot-pick-id" dir="ltr">
                            {bot.id}
                          </span>
                        </span>
                      </button>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

        <Show when={store.error}>
          <p class="connections-form-error" role="alert">
            {store.error}
          </p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="contrast" disabled={store.saving} onClick={() => void submit()}>
          {store.saving
            ? language.t("groups.dialog.saving")
            : editing()
              ? language.t("groups.dialog.save")
              : language.t("groups.conversation.create")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export function DialogDeleteGroup(props: { group: Group; onDeleted?: () => void | Promise<void> }) {
  const language = useLanguage()
  const dialog = useDialog()
  const groups = useGroups()
  const [state, setState] = createStore<{ deleting: boolean; error: string }>({ deleting: false, error: "" })

  const submit = async () => {
    if (state.deleting) return
    setState({ deleting: true, error: "" })

    try {
      await groups.removeGroup(props.group.id)
      dialog.close()
      await props.onDeleted?.()
    } catch (error) {
      setState({
        deleting: false,
        error: formatServerError(error, language.t, language.t("groups.delete.failed")),
      })
    }
  }

  return (
    <Dialog
      size="normal"
      fit
      class="hadrycode-surface-dialog [font-family:var(--v2-font-family-sans)]"
      containerClass="!w-[min(calc(100vw-32px),460px)]"
    >
      <DialogHeader>
        <DialogTitleGroup title={language.t("groups.delete.title", { name: props.group.name })} />
      </DialogHeader>
      <DialogBody class="flex flex-col gap-3 px-5 pb-2 pt-1">
        <p class="connections-form-note">{language.t("groups.delete.description")}</p>
        <Show when={state.error}>
          <p class="connections-form-error" role="alert">
            {state.error}
          </p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="danger" disabled={state.deleting} onClick={() => void submit()}>
          {state.deleting ? language.t("groups.delete.deleting") : language.t("groups.delete.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export function DialogDeleteConversation(props: {
  group: Group
  conversationId: string
  title: string
  onDeleted?: () => void | Promise<void>
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const groups = useGroups()
  const [state, setState] = createStore<{ deleting: boolean; error: string }>({ deleting: false, error: "" })

  const submit = async () => {
    if (state.deleting) return
    setState({ deleting: true, error: "" })

    try {
      await groups.removeConversation(props.group.id, props.conversationId)
      dialog.close()
      await props.onDeleted?.()
    } catch (error) {
      setState({
        deleting: false,
        error: formatServerError(error, language.t, language.t("groups.conversation.delete.failed")),
      })
    }
  }

  return (
    <Dialog
      size="normal"
      fit
      class="hadrycode-surface-dialog [font-family:var(--v2-font-family-sans)]"
      containerClass="!w-[min(calc(100vw-32px),460px)]"
    >
      <DialogHeader>
        <DialogTitleGroup title={language.t("groups.conversation.delete.title", { name: props.title })} />
      </DialogHeader>
      <DialogBody class="flex flex-col gap-3 px-5 pb-2 pt-1">
        <p class="connections-form-note">{language.t("groups.conversation.delete.description")}</p>
        <Show when={state.error}>
          <p class="connections-form-error" role="alert">
            {state.error}
          </p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="danger" disabled={state.deleting} onClick={() => void submit()}>
          {state.deleting
            ? language.t("groups.conversation.delete.deleting")
            : language.t("groups.conversation.delete.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
