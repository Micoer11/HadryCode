import { createEffect, createMemo, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Option } from "effect"
import type { ScheduleInfo } from "@hadrycode/client/promise"
import { durationMillis } from "@hadrycode/schema/schedule"
import { Button } from "@hadrycode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@hadrycode/ui/dialog"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Select } from "@hadrycode/ui/select"
import { Spinner } from "@hadrycode/ui/spinner"
import { TextField } from "@hadrycode/ui/text-field"
import { useLanguage } from "@/runtime/i18n/language"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import type { CreateScheduleInput, ScheduleEntry, UpdateScheduleInput, useSchedulesController } from "./controller"
import { weekdayName } from "./format"

type Controller = ReturnType<typeof useSchedulesController>

type Repeat = "once" | "daily" | "weekly" | "monthly" | "interval" | "cron"
type IntervalUnit = "minutes" | "hours" | "days"
type EndsMode = "never" | "times" | "date"

type FormState = {
  name: string
  prompt: string
  bot: string
  model: string
  repeat: Repeat
  date: string
  time: string
  weekday: string
  monthDay: string
  intervalValue: string
  intervalUnit: IntervalUnit
  cron: string
  ends: EndsMode
  endTimes: string
  endDate: string
  endTime: string
  error: string
  creating: boolean
}

const pad = (value: number) => String(value).padStart(2, "0")

function dateInput(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const TASK_PREAMBLE =
  "You are running a scheduled task. The user may not be present, so do not ask questions or wait for confirmation. Make reasonable assumptions, complete the task end to end, then reply with a short summary of the result."

export function taskPrompt(name: string, description: string) {
  const title = name.trim()

  return [title ? `[Scheduled task: ${title}]` : "[Scheduled task]", TASK_PREAMBLE, description.trim()].join("\n\n")
}

/** Reverses `taskPrompt` so the edit form shows only the description the task was written with. */
export function stripTaskPrompt(prompt: string) {
  const parts = prompt.split("\n\n")
  const [header, preamble] = parts
  if (preamble !== TASK_PREAMBLE) return prompt
  if (header !== "[Scheduled task]" && !(header.startsWith("[Scheduled task: ") && header.endsWith("]"))) return prompt
  const description = parts.slice(2).join("\n\n").trim()
  return description || prompt
}

function whenFields(when: ScheduleInfo["when"]): Partial<FormState> {
  switch (when.type) {
    case "in": {
      const millis = durationMillis(when.in)
      if (Option.isNone(millis)) return { repeat: "once" }
      const target = new Date(Math.ceil((Date.now() + millis.value) / 60_000) * 60_000)
      return { repeat: "once", date: dateInput(target), time: `${pad(target.getHours())}:${pad(target.getMinutes())}` }
    }
    case "at": {
      const match = when.at.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/)
      return match ? { repeat: "once", date: match[1], time: match[2] } : { repeat: "once" }
    }
    case "every": {
      const match = when.every.trim().match(/^(\d+(?:\.\d+)?)\s*(second|minute|hour|day|week)s?$/i)
      if (!match) return { repeat: "interval" }
      const raw = Number(match[1])
      if (!Number.isFinite(raw) || raw <= 0) return { repeat: "interval" }
      const amount = Number.isInteger(raw) ? raw : Math.ceil(raw)
      const unit = match[2].toLowerCase()
      if (unit === "minute") return { repeat: "interval", intervalValue: String(amount), intervalUnit: "minutes" }
      if (unit === "hour") return { repeat: "interval", intervalValue: String(amount), intervalUnit: "hours" }
      if (unit === "day") return { repeat: "interval", intervalValue: String(amount), intervalUnit: "days" }
      if (unit === "second") {
        // The form's smallest unit is minutes, so sub-minute periods round up to one minute.
        const minutes = Math.max(1, Math.ceil(raw / 60))
        return { repeat: "interval", intervalValue: String(minutes), intervalUnit: "minutes" }
      }
      return { repeat: "interval", intervalValue: String(amount * 7), intervalUnit: "days" }
    }
    case "cron": {
      const parts = when.cron.trim().split(/\s+/)
      if (parts.length !== 5) return { repeat: "cron", cron: when.cron }
      const [minute, hour, day, month, weekday] = parts
      const numeric = (value: string) => /^\d+$/.test(value)
      const clock =
        numeric(minute) && numeric(hour) && Number(minute) < 60 && Number(hour) < 24
          ? `${pad(Number(hour))}:${pad(Number(minute))}`
          : undefined
      if (clock && day === "*" && month === "*" && weekday === "*") return { repeat: "daily", time: clock }
      if (clock && day === "*" && month === "*" && /^[0-6]$/.test(weekday)) {
        return { repeat: "weekly", time: clock, weekday }
      }
      if (clock && numeric(day) && month === "*" && weekday === "*") {
        return { repeat: "monthly", time: clock, monthDay: day }
      }
      return { repeat: "cron", cron: when.cron }
    }
  }
}

function endsFields(info: ScheduleInfo): Partial<FormState> {
  if (info.endsAt !== undefined) {
    const date = new Date(info.endsAt)
    return {
      ends: "date",
      endDate: dateInput(date),
      endTime: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    }
  }
  if (info.remainingRuns !== undefined) {
    return { ends: "times", endTimes: String(Math.max(1, info.remainingRuns)) }
  }
  return { ends: "never" }
}

function initialStore(entry: ScheduleEntry | undefined): FormState {
  const now = new Date()
  const base: FormState = {
    name: "",
    prompt: "",
    bot: "",
    model: "",
    repeat: "daily",
    date: dateInput(new Date(now.getTime() + 24 * 60 * 60 * 1000)),
    time: "09:00",
    weekday: "1",
    monthDay: "1",
    intervalValue: "1",
    intervalUnit: "hours",
    cron: "0 9 * * 1-5",
    ends: "never",
    endTimes: "3",
    endDate: dateInput(now),
    endTime: "23:59",
    error: "",
    creating: false,
  }
  if (!entry) return base

  const info = entry.info
  const model = info.action.model
  return {
    ...base,
    name: info.name ?? "",
    prompt: stripTaskPrompt(info.action.prompt),
    bot: info.action.bot ?? "",
    model: model ? `${model.providerID}:${model.id}` : "",
    ...whenFields(info.when),
    ...endsFields(info),
  }
}

function conditionInput(condition: ScheduleEntry["info"]["if"]): UpdateScheduleInput["if"] {
  if (!condition) return undefined
  if (condition.type === "code") return { code: condition.code }
  return {
    run: condition.run,
    ...(condition.is === undefined ? {} : { is: condition.is }),
    ...(condition.matches === undefined ? {} : { matches: condition.matches }),
    ...(condition.changes === undefined ? {} : { changes: condition.changes }),
  }
}

export function DialogSchedule(props: { controller: Controller; entry?: ScheduleEntry }) {
  const language = useLanguage()
  const dialog = useDialog()
  const editing = () => props.entry !== undefined

  const [store, setStore] = createStore<FormState>(initialStore(props.entry))

  createEffect(() => {
    if (props.entry) return
    const directory = props.controller.state.workspace
    if (directory) void props.controller.loadModels(directory)
  })

  createEffect(() => {
    const items = props.controller.modelState.items
    const directory = props.controller.modelState.directory
    const workspace = props.controller.state.workspace
    if (props.entry || store.model || items.length === 0) return
    if (directory !== workspace) return

    const preferred = props.controller.modelState.preferred
    const key = preferred
      ? `${preferred.providerID}:${preferred.id}`
      : `${items[0].providerID}:${items[0].id}`
    if (items.some((item) => `${item.providerID}:${item.id}` === key)) setStore("model", key)
  })

  const botOptions = createMemo(() => [
    { value: "", label: language.t("schedules.form.bot.default") },
    ...props.controller.bots().map((bot) => ({ value: bot.id, label: bot.name })),
  ])

  const currentBot = createMemo(() => botOptions().find((item) => item.value === store.bot))

  const selectedBot = () => props.controller.bots().find((item) => item.id === store.bot)

  const selectBot = (id: string | undefined) => {
    const value = id ?? ""
    const bot = props.controller.bots().find((item) => item.id === value)
    const model = bot?.model ? `${bot.model.providerID}:${bot.model.modelID}` : ""
    setStore({ bot: value, model, error: "" })
  }

  const modelOptions = createMemo(() => {
    const items = props.controller.modelState.items.map((model) => ({
      value: `${model.providerID}:${model.id}`,
      label: model.name,
    }))

    if (store.model && !items.some((item) => item.value === store.model)) {
      const at = store.model.indexOf(":")
      const label = at > 0 ? `${store.model.slice(0, at)}/${store.model.slice(at + 1)}` : store.model
      items.push({ value: store.model, label })
    }

    return items
  })

  const currentModel = createMemo(() => modelOptions().find((item) => item.value === store.model))

  const selectedModel = () => {
    const at = store.model.indexOf(":")
    if (at <= 0) return undefined
    return { providerID: store.model.slice(0, at), id: store.model.slice(at + 1) }
  }

  const repeatOptions = createMemo(() => [
    { value: "once" as const, label: language.t("schedules.form.repeat.once") },
    { value: "daily" as const, label: language.t("schedules.form.repeat.daily") },
    { value: "weekly" as const, label: language.t("schedules.form.repeat.weekly") },
    { value: "monthly" as const, label: language.t("schedules.form.repeat.monthly") },
    { value: "interval" as const, label: language.t("schedules.form.repeat.interval") },
    { value: "cron" as const, label: language.t("schedules.form.repeat.cron") },
  ])

  const currentRepeat = createMemo(() => repeatOptions().find((item) => item.value === store.repeat))

  const weekdayOptions = createMemo(() =>
    Array.from({ length: 7 }, (_, index) => ({
      value: String(index),
      label: weekdayName(index, language.locale()),
    })),
  )

  const currentWeekday = createMemo(() => weekdayOptions().find((item) => item.value === store.weekday))

  const unitOptions = createMemo(() => [
    { value: "minutes" as const, label: language.t("schedules.form.unit.minutes") },
    { value: "hours" as const, label: language.t("schedules.form.unit.hours") },
    { value: "days" as const, label: language.t("schedules.form.unit.days") },
  ])

  const currentUnit = createMemo(() => unitOptions().find((item) => item.value === store.intervalUnit))

  const endsOptions = createMemo(() => [
    { value: "never" as const, label: language.t("schedules.form.ends.never") },
    { value: "times" as const, label: language.t("schedules.form.ends.times") },
    { value: "date" as const, label: language.t("schedules.form.ends.date") },
  ])

  const currentEnds = createMemo(() => endsOptions().find((item) => item.value === store.ends))

  const parseClock = (value: string) => {
    const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
    if (!match) return

    const hour = Number(match[1])
    const minute = Number(match[2])
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return
    return { hour, minute, text: `${pad(hour)}:${pad(minute)}` }
  }

  const clock = () => parseClock(store.time)

  const parseDate = (value: string) => {
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (!match) return

    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(year, month - 1, day)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return
    return { date, text: `${match[1]}-${match[2]}-${match[3]}` }
  }

  const build = (): { value?: Pick<CreateScheduleInput, "when" | "ends">; error?: string } => {
    const description = store.prompt.trim()
    if (!description) return { error: language.t("schedules.form.required") }

    const tz = props.entry?.info.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const now = Date.now()
    const time = clock()

    if (store.repeat !== "interval" && store.repeat !== "cron" && !time)
      return { error: language.t("schedules.form.dateRequired") }

    let when: NonNullable<CreateScheduleInput["when"]>

    switch (store.repeat) {
      case "once": {
        const date = parseDate(store.date)
        if (!date || !time) return { error: language.t("schedules.form.dateRequired") }
        const at = new Date(`${date.text}T${time.text}`)
        if (Number.isNaN(at.getTime())) return { error: language.t("schedules.form.dateRequired") }
        if (at.getTime() <= now) return { error: language.t("schedules.form.future") }
        when = { at: `${date.text}T${time.text}`, tz }
        break
      }
      case "daily": {
        when = { cron: `${time!.minute} ${time!.hour} * * *`, tz }
        break
      }
      case "weekly": {
        when = { cron: `${time!.minute} ${time!.hour} * * ${store.weekday}`, tz }
        break
      }
      case "monthly": {
        when = { cron: `${time!.minute} ${time!.hour} ${store.monthDay} * *`, tz }
        break
      }
      case "interval": {
        const amount = Number(store.intervalValue)
        if (!Number.isInteger(amount) || amount < 1) return { error: language.t("schedules.form.intervalInvalid") }
        if (store.intervalUnit === "minutes" && amount < 1)
          return { error: language.t("schedules.form.intervalInvalid") }
        const unit = store.intervalUnit.slice(0, -1)
        when = { every: `${amount} ${unit}`, tz }
        break
      }
      case "cron": {
        if (store.cron.trim().split(/\s+/).length !== 5) return { error: language.t("schedules.form.cronInvalid") }
        when = { cron: store.cron.trim(), tz }
        break
      }
    }

    let ends: CreateScheduleInput["ends"]

    if (store.ends === "times") {
      const times = Number(store.endTimes)
      if (!Number.isInteger(times) || times < 1) return { error: language.t("schedules.form.endInvalid") }
      ends = { times }
    }

    if (store.ends === "date") {
      const date = parseDate(store.endDate)
      const time = store.endTime.trim() ? parseClock(store.endTime) : { text: "23:59" }
      if (!date || !time) return { error: language.t("schedules.form.endInvalid") }
      const at = new Date(`${date.text}T${time.text}`)
      if (Number.isNaN(at.getTime()) || at.getTime() <= now) return { error: language.t("schedules.form.endInvalid") }
      ends = { at: `${date.text}T${time.text}` }
    }

    return { value: { when, ends } }
  }

  const submit = async () => {
    const result = build()
    if (!result.value) {
      setStore("error", result.error ?? language.t("schedules.form.required"))
      return
    }

    setStore({ creating: true, error: "" })

    try {
      const bot = selectedBot()
      if (props.entry) {
        const info = props.entry.info
        await props.controller.update(props.entry, {
          name: store.name.trim() || undefined,
          prompt: taskPrompt(store.name, store.prompt),
          when: result.value.when,
          ends: result.value.ends,
          model: selectedModel(),
          bot: store.bot || undefined,
          if: conditionInput(info.if),
          until: conditionInput(info.until),
        })
        showToast({ title: language.t("schedules.toast.updated") })
      } else {
        await props.controller.create({
          name: store.name,
          prompt: taskPrompt(store.name, store.prompt),
          when: result.value.when,
          ends: result.value.ends,
          model: selectedModel(),
          ...(store.bot
            ? {
                bot: {
                  id: store.bot,
                  ...(bot?.model ? { model: { providerID: bot.model.providerID, id: bot.model.modelID } } : {}),
                },
              }
            : {}),
        })
        showToast({
          title: language.t("schedules.toast.created"),
          description: language.t("schedules.toast.created.description"),
        })
      }
      dialog.close()
    } catch (error) {
      setStore({ creating: false, error: formatServerError(error, language.t, language.t("schedules.toast.failed")) })
    }
  }

  return (
    <Dialog
      size="normal"
      fit
      class="hadrycode-surface-dialog [font-family:var(--v2-font-family-sans)]"
      containerClass="!w-[min(calc(100vw-32px),560px)]"
    >
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(editing() ? "schedules.form.title.edit" : "schedules.form.title")}
        />
      </DialogHeader>
      <DialogBody class="flex max-h-[min(70vh,640px)] flex-col gap-4 overflow-y-auto px-5 pb-2 pt-1">
        <TextField
          label={language.t("schedules.form.name")}
          placeholder={language.t("schedules.form.name.placeholder")}
          value={store.name}
          onChange={(value) => setStore({ name: value, error: "" })}
        />
        <TextField
          multiline
          label={language.t("schedules.form.prompt")}
          placeholder={language.t("schedules.form.prompt.placeholder")}
          value={store.prompt}
          onChange={(value) => setStore({ prompt: value, error: "" })}
          class="min-h-24"
        />

        <div class="schedules-form-field">
          <span class="schedules-form-label">{language.t("schedules.form.bot")}</span>
          <Select
            options={botOptions()}
            current={currentBot()}
            value={(item) => item.value}
            label={(item) => item.label}
            onSelect={(item) => selectBot(item?.value)}
          />
          <span class="schedules-form-hint">{language.t("schedules.form.bot.hint")}</span>
        </div>

        <div class="schedules-form-field">
          <span class="schedules-form-label">{language.t("schedules.form.model")}</span>
          <Select
            options={modelOptions()}
            current={currentModel()}
            value={(item) => item.value}
            label={(item) => item.label}
            placeholder={language.t("schedules.form.model.placeholder")}
            onSelect={(item) => item && setStore({ model: item.value, error: "" })}
          />
          <span class="schedules-form-hint">{language.t("schedules.form.model.hint")}</span>
        </div>

        <div class="schedules-form-grid">
          <div class="schedules-form-field">
            <span class="schedules-form-label">{language.t("schedules.form.repeat")}</span>
            <Select
              options={repeatOptions()}
              current={currentRepeat()}
              value={(item) => item.value}
              label={(item) => item.label}
              onSelect={(item) => item && setStore({ repeat: item.value, error: "" })}
            />
          </div>

          <Show when={store.repeat === "once"}>
            <TextField
              type="text"
              label={language.t("schedules.form.date")}
              description={language.t("schedules.form.date.hint")}
              placeholder="2026-11-02"
              value={store.date}
              onChange={(value) => setStore({ date: value, error: "" })}
              spellcheck={false}
            />
          </Show>

          <Show when={store.repeat === "weekly"}>
            <div class="schedules-form-field">
              <span class="schedules-form-label">{language.t("schedules.form.weekday")}</span>
              <Select
                options={weekdayOptions()}
                current={currentWeekday()}
                value={(item) => item.value}
                label={(item) => item.label}
                onSelect={(item) => item && setStore("weekday", item.value)}
              />
            </div>
          </Show>

          <Show when={store.repeat === "monthly"}>
            <TextField
              type="number"
              min={1}
              max={31}
              label={language.t("schedules.form.monthDay")}
              value={store.monthDay}
              onChange={(value) => setStore("monthDay", value)}
            />
          </Show>

          <Show when={store.repeat !== "interval" && store.repeat !== "cron"}>
            <TextField
              type="text"
              label={language.t("schedules.form.time")}
              description={language.t("schedules.form.time.hint")}
              placeholder="09:00"
              value={store.time}
              onChange={(value) => setStore({ time: value, error: "" })}
              spellcheck={false}
            />
          </Show>

          <Show when={store.repeat === "interval"}>
            <TextField
              type="number"
              min={1}
              label={language.t("schedules.form.every")}
              value={store.intervalValue}
              onChange={(value) => setStore({ intervalValue: value, error: "" })}
            />
            <div class="schedules-form-field">
              <span class="schedules-form-label">{language.t("schedules.form.every")}</span>
              <Select
                options={unitOptions()}
                current={currentUnit()}
                value={(item) => item.value}
                label={(item) => item.label}
                onSelect={(item) => item && setStore("intervalUnit", item.value)}
              />
            </div>
          </Show>

          <Show when={store.repeat === "cron"}>
            <div class="schedules-form-field schedules-form-wide">
              <TextField
                label={language.t("schedules.form.cron")}
                description={language.t("schedules.form.cron.hint")}
                placeholder={language.t("schedules.form.cron.placeholder")}
                value={store.cron}
                onChange={(value) => setStore({ cron: value, error: "" })}
                spellcheck={false}
              />
            </div>
          </Show>
        </div>

        <div class="schedules-form-grid">
          <div class="schedules-form-field">
            <span class="schedules-form-label">{language.t("schedules.form.ends")}</span>
            <Select
              options={endsOptions()}
              current={currentEnds()}
              value={(item) => item.value}
              label={(item) => item.label}
              onSelect={(item) => item && setStore({ ends: item.value, error: "" })}
            />
          </div>

          <Show when={store.ends === "times"}>
            <TextField
              type="number"
              min={1}
              label={language.t("schedules.form.ends.timesField")}
              value={store.endTimes}
              onChange={(value) => setStore({ endTimes: value, error: "" })}
            />
          </Show>

          <Show when={store.ends === "date"}>
            <TextField
              type="text"
              label={language.t("schedules.form.ends.dateField")}
              description={language.t("schedules.form.date.hint")}
              placeholder="2026-11-02"
              value={store.endDate}
              onChange={(value) => setStore({ endDate: value, error: "" })}
              spellcheck={false}
            />
            <TextField
              type="text"
              label={language.t("schedules.form.time")}
              description={language.t("schedules.form.time.hint")}
              placeholder="23:59"
              value={store.endTime}
              onChange={(value) => setStore({ endTime: value, error: "" })}
              spellcheck={false}
            />
          </Show>
        </div>

        <p class="schedules-form-note">{language.t("schedules.form.automation")}</p>
        <p class="schedules-form-note schedules-form-note-muted">{language.t("schedules.form.agentNote")}</p>

        <Show when={store.error}>
          {(error) => <div class="text-12-regular text-v2-state-fg-danger">{error()}</div>}
        </Show>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="contrast" disabled={store.creating} onClick={() => void submit()}>
          <Show
            when={store.creating}
            fallback={language.t(editing() ? "schedules.form.submit.edit" : "schedules.form.submit")}
          >
            <Spinner class="size-4" />
          </Show>
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
