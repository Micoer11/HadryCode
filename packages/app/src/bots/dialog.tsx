import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { ModelInfo, HadryCodeClient, ProviderInfo } from "@hadrycode/client/promise"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@hadrycode/ui/dialog"
import { Icon } from "@hadrycode/ui/icon"
import { Select } from "@hadrycode/ui/select"
import { Switch } from "@hadrycode/ui/switch"
import { TextField } from "@hadrycode/ui/text-field"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { providerDisplayName } from "@/providers/models/provider-name"
import { botAgentPath, botsFilePath, readBotsFile, writeConfigFile } from "./fs"
import { BotLogo } from "./logo"
import { BOT_LOGO_ACCEPT, readBotLogoFile } from "./logo-file"
import {
  BOT_LOGOS,
  BOT_TOOLS,
  botAgentMarkdown,
  botPermissionRules,
  composeBotSystem,
  disabledBotMarkdown,
  isCustomBotLogo,
  nextBotId,
  normalizeBotLogo,
  parseBotsFile,
  serializeBotsFile,
  type BotLogoId,
  type BotMeta,
  type BotModelRef,
  type BotPermissionMode,
} from "./model"
import "@/connections/connections.css"
import "./bots.css"

const encodeModel = (model: BotModelRef) => `${model.providerID}/${model.modelID}`

const decodeModel = (value: string): BotModelRef | undefined => {
  const at = value.indexOf("/")
  if (at <= 0 || at === value.length - 1) return undefined

  return { providerID: value.slice(0, at), modelID: value.slice(at + 1) }
}

const colorPattern = /^#[0-9a-fA-F]{6}$/

type ModelOption = { value: string; label: string }

type FormState = {
  logo: string
  logoError: string
  readingLogo: boolean
  name: string
  description: string
  system: string
  model: string
  permissionMode: BotPermissionMode
  tools: string[]
  skills: string[]
  hidden: boolean
  steps: string
  color: string
  error: string
  saving: boolean
}

async function loadModelOptions(
  api: HadryCodeClient,
  language: ReturnType<typeof useLanguage>,
  directory: string,
): Promise<ModelOption[]> {
  const [list, providers] = await Promise.all([
    api.model.list({ location: { directory }, types: ["chat"] }),
    api.provider
      .list({ location: { directory } })
      .then((result) => result.data as ProviderInfo[])
      .catch(() => [] as ProviderInfo[]),
  ])
  const names = new Map(providers.map((provider) => [provider.id, providerDisplayName(provider, language)] as const))

  return (list.data as ModelInfo[])
    .filter((model) => model.enabled)
    .map((model) => {
      const provider = names.get(model.providerID)

      return {
        value: encodeModel({ providerID: model.providerID, modelID: model.id }),
        label: provider ? `${model.name} · ${provider}` : model.name,
      }
    })
}

/** Merges one bot entry into bots.json, keeping entries that are already stored. */
async function saveBotsList(input: {
  api: HadryCodeClient
  conn: Parameters<typeof writeConfigFile>[0]
  directory: string
  bots: readonly BotMeta[]
  target: BotMeta
}) {
  const stored = parseBotsFile(await readBotsFile(input.api, input.directory))
  const merged = new Map(stored.map((bot) => [bot.id, bot] as const))

  for (const bot of input.bots) {
    if (!merged.has(bot.id)) merged.set(bot.id, bot)
  }

  merged.set(input.target.id, input.target)
  await writeConfigFile(input.conn, botsFilePath(input.directory), serializeBotsFile([...merged.values()]))
}

export function DialogBot(props: {
  directory: string
  workspace?: string
  bot?: BotMeta
  bots: readonly BotMeta[]
  onSaved: () => Promise<void> | void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const data = useData()
  const editing = () => props.bot !== undefined
  const workspace = () => props.workspace ?? data.location.default().directory

  let fileInput: HTMLInputElement | undefined
  let logoRequest = 0
  let lastPreset: BotLogoId = normalizeBotLogo(props.bot?.logo) ?? BOT_LOGOS[0]

  const [store, setStore] = createStore<FormState>({
    logo: props.bot?.logo ?? BOT_LOGOS[0],
    logoError: "",
    readingLogo: false,
    name: props.bot?.name ?? "",
    description: props.bot?.description ?? "",
    system: props.bot?.system ?? "",
    model: props.bot?.model ? encodeModel(props.bot.model) : "",
    permissionMode: props.bot?.permissionMode ?? "ask",
    tools: props.bot ? [...props.bot.tools] : BOT_TOOLS.map((tool) => tool.id),
    skills: props.bot ? [...props.bot.skills] : [],
    hidden: props.bot?.hidden ?? false,
    steps: props.bot?.steps === undefined ? "" : String(props.bot.steps),
    color: props.bot?.color ?? "",
    error: "",
    saving: false,
  })

  onCleanup(() => {
    logoRequest++
  })

  const customLogo = () => isCustomBotLogo(store.logo)

  const pickPreset = (logo: BotLogoId) => {
    logoRequest++
    lastPreset = logo
    setStore({ logo, logoError: "", readingLogo: false, error: "" })
  }

  const removeCustomLogo = () => {
    logoRequest++
    setStore({ logo: lastPreset, logoError: "", readingLogo: false, error: "" })
  }

  const logoErrorMessage = (reason: "type" | "size" | "read") =>
    language.t(`bots.form.error.logo.${reason}` as const)

  const pickLogoFile = async (file: File | undefined) => {
    if (!file) return
    const request = ++logoRequest
    setStore({ readingLogo: true, logoError: "", error: "" })

    const result = await readBotLogoFile(file)
    if (request !== logoRequest) return

    if (result.ok) {
      setStore({ logo: result.dataUrl, readingLogo: false, logoError: "" })
      return
    }

    setStore({ readingLogo: false, logoError: logoErrorMessage(result.reason) })
  }

  const [modelState, setModelState] = createStore<{ loading: boolean; items: ModelOption[] }>({
    loading: false,
    items: [],
  })

  createEffect(() => {
    const directory = workspace()

    if (!directory) {
      setModelState({ loading: false, items: [] })
      return
    }

    let cancelled = false
    setModelState("loading", true)
    void loadModelOptions(serverSDK.api, language, directory)
      .then((items) => {
        if (cancelled) return
        setModelState({ loading: false, items })
      })
      .catch(() => {
        if (cancelled) return
        setModelState({ loading: false, items: [] })
      })

    if (data.location.skill.list({ directory }) === undefined) {
      void data.location.skill.sync({ directory }).catch(() => undefined)
    }

    return () => {
      cancelled = true
    }
  })

  const skills = createMemo(() => {
    const directory = workspace()
    const list = directory ? (data.location.skill.list({ directory }) ?? []) : []

    return list.slice().sort((left, right) => left.name.localeCompare(right.name))
  })

  const modelOptions = createMemo<ModelOption[]>(() => {
    const items: ModelOption[] = [{ value: "", label: language.t("bots.form.model.default") }, ...modelState.items]

    if (store.model && !items.some((item) => item.value === store.model)) {
      items.push({ value: store.model, label: store.model })
    }

    return items
  })

  const currentModel = createMemo(() => modelOptions().find((item) => item.value === store.model))

  const permissionOptions = createMemo(() => [
    { value: "ask" as const, label: language.t("bots.permission.ask") },
    { value: "auto" as const, label: language.t("bots.permission.auto") },
    { value: "full" as const, label: language.t("bots.permission.full") },
  ])

  const currentPermission = createMemo(() => permissionOptions().find((item) => item.value === store.permissionMode))

  const toggleTool = (id: string, enabled: boolean) => {
    setStore("tools", (tools) => (enabled ? [...new Set([...tools, id])] : tools.filter((tool) => tool !== id)))
  }

  const toggleSkill = (id: string) => {
    setStore("skills", (selected) =>
      selected.includes(id) ? selected.filter((skill) => skill !== id) : [...selected, id],
    )
  }

  const submit = async () => {
    if (store.saving || store.readingLogo) return

    const name = store.name.trim()
    const description = store.description.trim()
    const system = store.system.trim()
    const id = props.bot?.id ?? nextBotId(name, props.bots.map((bot) => bot.id))

    if (!name) return setStore("error", language.t("bots.form.error.nameRequired"))
    if (!description) return setStore("error", language.t("bots.form.error.descriptionRequired"))

    const steps = store.steps.trim() ? Number(store.steps.trim()) : undefined

    if (steps !== undefined && (!Number.isInteger(steps) || steps < 1)) {
      return setStore("error", language.t("bots.form.error.stepsInvalid"))
    }

    const color = store.color.trim()

    if (color && !colorPattern.test(color)) return setStore("error", language.t("bots.form.error.colorInvalid"))

    const model = store.model ? decodeModel(store.model) : undefined
    const pickedSkills = store.skills.filter((skill) => skills().some((entry) => entry.id === skill))
    const now = Date.now()
    const meta: BotMeta = {
      id,
      name,
      description,
      logo: isCustomBotLogo(store.logo) ? store.logo : (normalizeBotLogo(store.logo) ?? BOT_LOGOS[0]),
      tools: [...store.tools],
      skills: pickedSkills,
      permissionMode: store.permissionMode,
      ...(system ? { system } : {}),
      ...(model ? { model } : {}),
      ...(store.hidden ? { hidden: true } : {}),
      ...(steps === undefined ? {} : { steps }),
      ...(color ? { color } : {}),
      createdAt: props.bot?.createdAt || now,
      updatedAt: now,
    }
    const markdown = botAgentMarkdown({
      description,
      system: composeBotSystem(system, pickedSkills),
      model,
      mode: "primary",
      hidden: store.hidden,
      ...(steps === undefined ? {} : { steps }),
      ...(color ? { color } : {}),
      permissions: botPermissionRules({ tools: store.tools, permissionMode: store.permissionMode }),
    })

    setStore({ saving: true, error: "" })

    try {
      await writeConfigFile(serverSDK.server, botAgentPath(props.directory, id), markdown)
      await saveBotsList({
        api: serverSDK.api,
        conn: serverSDK.server,
        directory: props.directory,
        bots: props.bots,
        target: meta,
      })
      dialog.close()
      await props.onSaved()
    } catch (error) {
      setStore({
        saving: false,
        error: formatServerError(error, language.t, language.t("bots.form.error.saveFailed")),
      })
    }
  }

  return (
    <Dialog
      size="normal"
      fit
      class="hadrycode-surface-dialog [font-family:var(--v2-font-family-sans)]"
      containerClass="!w-[min(calc(100vw-32px),640px)]"
    >
      <DialogHeader>
        <DialogTitleGroup title={language.t(editing() ? "bots.form.editTitle" : "bots.form.createTitle")} />
      </DialogHeader>
      <DialogBody class="flex max-h-[min(74vh,720px)] flex-col gap-4 overflow-y-auto px-5 pb-2 pt-1">
        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("bots.form.logo")}</span>
          <div class="bots-logo-picker" role="radiogroup" aria-label={language.t("bots.form.logo")}>
            <For each={BOT_LOGOS}>
              {(logo) => (
                <button
                  type="button"
                  role="radio"
                  class="bots-logo-option"
                  data-selected={!customLogo() && store.logo === logo}
                  aria-checked={!customLogo() && store.logo === logo}
                  aria-label={language.t(`bots.logo.${logo}`)}
                  title={language.t(`bots.logo.${logo}`)}
                  onClick={() => pickPreset(logo)}
                >
                  <BotLogo logo={logo} size="medium" />
                </button>
              )}
            </For>
          </div>
          <div class="bots-logo-upload-row">
            <Show when={customLogo()}>
              <div class="bots-logo-custom">
                <BotLogo logo={store.logo} size="medium" />
                <button
                  type="button"
                  class="bots-logo-remove"
                  aria-label={language.t("bots.form.logo.remove")}
                  title={language.t("bots.form.logo.remove")}
                  onClick={removeCustomLogo}
                >
                  <Icon name="close" size="small" />
                </button>
              </div>
            </Show>
            <button
              type="button"
              class="bots-logo-upload"
              disabled={store.readingLogo}
              aria-label={language.t(customLogo() ? "bots.form.logo.change" : "bots.form.logo.upload")}
              onClick={() => fileInput?.click()}
            >
              <span class="bots-logo-upload-icon">
                <Icon name="cloud-upload" size="small" />
              </span>
              <span class="bots-logo-upload-text">
                <span class="bots-logo-upload-title">
                  {store.readingLogo
                    ? language.t("bots.form.logo.reading")
                    : language.t(customLogo() ? "bots.form.logo.change" : "bots.form.logo.upload")}
                </span>
                <span class="bots-logo-upload-hint">{language.t("bots.form.logo.uploadHint")}</span>
              </span>
            </button>
            <input
              ref={(element) => {
                fileInput = element
              }}
              type="file"
              accept={BOT_LOGO_ACCEPT}
              class="hidden"
              aria-hidden="true"
              tabIndex={-1}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ""
                void pickLogoFile(file)
              }}
            />
          </div>
          <Show when={store.logoError}>
            <p class="connections-form-error bots-logo-error" role="alert">
              {store.logoError}
            </p>
          </Show>
        </div>

        <TextField
          label={language.t("bots.form.name")}
          placeholder={language.t("bots.form.name.placeholder")}
          value={store.name}
          onChange={(value) => setStore({ name: value, error: "" })}
        />

        <TextField
          multiline
          label={language.t("bots.form.description")}
          placeholder={language.t("bots.form.description.placeholder")}
          value={store.description}
          onChange={(value) => setStore({ description: value, error: "" })}
          class="min-h-16"
        />

        <TextField
          multiline
          label={language.t("bots.form.system")}
          description={language.t("bots.form.system.hint")}
          placeholder={language.t("bots.form.system.placeholder")}
          value={store.system}
          onChange={(value) => setStore({ system: value, error: "" })}
          class="min-h-28"
          spellcheck={false}
        />

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("bots.form.model")}</span>
          <Select
            options={modelOptions()}
            current={currentModel()}
            value={(item) => item.value}
            label={(item) => item.label}
            placeholder={modelState.loading ? language.t("bots.form.model.loading") : language.t("bots.form.model.placeholder")}
            onSelect={(item) => {
              if (item) setStore({ model: item.value, error: "" })
            }}
          />
          <span class="connections-form-hint">{language.t("bots.form.model.hint")}</span>
        </div>

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("bots.form.permissionMode")}</span>
          <Select
            options={permissionOptions()}
            current={currentPermission()}
            value={(item) => item.value}
            label={(item) => item.label}
            onSelect={(item) => item && setStore({ permissionMode: item.value, error: "" })}
          />
          <span class="connections-form-hint">{language.t(`bots.permission.${store.permissionMode}.hint`)}</span>
        </div>

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("bots.form.tools")}</span>
          <span class="connections-form-hint">{language.t("bots.form.tools.hint")}</span>
          <div class="bots-tool-list">
            <For each={BOT_TOOLS}>
              {(tool) => (
                <div class="bots-tool" data-enabled={store.tools.includes(tool.id)}>
                  <span class="bots-tool-icon">
                    <Icon name={tool.icon} size="small" />
                  </span>
                  <span class="bots-tool-text">
                    <span class="bots-tool-label">{language.t(tool.labelKey)}</span>
                    <span class="bots-tool-description">{language.t(tool.descriptionKey)}</span>
                  </span>
                  <Switch
                    checked={store.tools.includes(tool.id)}
                    onChange={(checked) => toggleTool(tool.id, checked)}
                    hideLabel
                  >
                    {language.t(tool.labelKey)}
                  </Switch>
                </div>
              )}
            </For>
          </div>
        </div>

        <div class="connections-form-field">
          <span class="connections-form-label">{language.t("bots.form.skills")}</span>
          <span class="connections-form-hint">{language.t("bots.form.skills.hint")}</span>
          <Show
            when={skills().length > 0}
            fallback={<span class="connections-form-hint">{language.t("bots.form.skills.empty")}</span>}
          >
            <div class="bots-skill-list">
              <For each={skills()}>
                {(skill) => {
                  const selected = () => store.skills.includes(skill.id)

                  return (
                    <button
                      type="button"
                      class="bots-skill"
                      data-selected={selected()}
                      aria-pressed={selected()}
                      title={skill.description}
                      onClick={() => toggleSkill(skill.id)}
                    >
                      <Show when={selected()}>
                        <Icon name="check" size="small" />
                      </Show>
                      <span dir="auto">{skill.name}</span>
                    </button>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

        <div class="connections-form-advanced">
          <span class="bots-section-title">{language.t("bots.form.advanced")}</span>
          <div class="bots-advanced">
            <TextField
              type="number"
              min={1}
              label={language.t("bots.form.steps")}
              description={language.t("bots.form.steps.hint")}
              value={store.steps}
              onChange={(value) => setStore({ steps: value, error: "" })}
            />
            <TextField
              label={language.t("bots.form.color")}
              description={language.t("bots.form.color.hint")}
              placeholder="#6366f1"
              value={store.color}
              onChange={(value) => setStore({ color: value, error: "" })}
              spellcheck={false}
            />
            <label class="connections-form-toggle bots-advanced-wide">
              <span>{language.t("bots.form.hidden")}</span>
              <Switch checked={store.hidden} onChange={(checked) => setStore("hidden", checked)} hideLabel>
                {language.t("bots.form.hidden")}
              </Switch>
            </label>
          </div>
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
        <Button
          type="button"
          variant="contrast"
          disabled={store.saving || store.readingLogo}
          onClick={() => void submit()}
        >
          {store.saving ? language.t("bots.form.saving") : language.t("bots.form.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export function DialogDeleteBot(props: {
  directory: string
  bot: BotMeta
  onDeleted: () => Promise<void> | void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const [state, setState] = createSignal<{ deleting: boolean; error: string }>({ deleting: false, error: "" })

  const submit = async () => {
    if (state().deleting) return
    setState({ deleting: true, error: "" })

    try {
      const stored = parseBotsFile(await readBotsFile(serverSDK.api, props.directory))
      const remaining = stored.filter((bot) => bot.id !== props.bot.id)
      await writeConfigFile(serverSDK.server, botAgentPath(props.directory, props.bot.id), disabledBotMarkdown(props.bot.id))
      await writeConfigFile(serverSDK.server, botsFilePath(props.directory), serializeBotsFile(remaining))
      dialog.close()
      await props.onDeleted()
    } catch (error) {
      setState({
        deleting: false,
        error: formatServerError(error, language.t, language.t("bots.delete.failed")),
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
        <DialogTitleGroup title={language.t("bots.delete.title", { name: props.bot.name })} />
      </DialogHeader>
      <DialogBody class="flex flex-col gap-3 px-5 pb-2 pt-1">
        <p class="connections-form-note">{language.t("bots.delete.description")}</p>
        <Show when={state().error}>
          <p class="connections-form-error" role="alert">
            {state().error}
          </p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="danger" disabled={state().deleting} onClick={() => void submit()}>
          {state().deleting ? language.t("bots.delete.deleting") : language.t("bots.delete.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
