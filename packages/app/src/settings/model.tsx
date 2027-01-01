import { produce, reconcile, unwrap } from "solid-js/store"
import { createEffect, createMemo } from "solid-js"
import { Effect, Option, Predicate, Schema, SchemaGetter } from "effect"
import { createSimpleContext } from "@hadrycode/ui/context"
import { timelinePresets, type TimelineCategory, type TimelineDetail } from "@hadrycode/session-ui/timeline/detail"
import { persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { ScopedKey, type ServerScope } from "@/runtime/server/scope"

export type Settings = typeof settingsSchema.Type

export type WorkspaceDefaultDestination = Settings["workspaces"]["defaultDestination"]

export type WorkspaceLastUsed = Settings["workspaces"]["lastUsed"][string]

export type TerminalPlacement = Settings["general"]["terminalPlacement"]

export type FollowUpBehavior = Settings["general"]["followUpBehavior"]

export type NewSessionTheme = Settings["general"]["newSessionTheme"]

export type ChatTheme = Settings["general"]["chatTheme"]

export type SidebarTheme = Settings["general"]["sidebarTheme"]

export type SettingsTheme = Settings["general"]["settingsTheme"]

export type NewSessionEffects = Settings["general"]["newSessionEffects"]

export type NotificationSettings = Settings["notifications"]

export type SoundSettings = Settings["sounds"]

// Names a project for per-project settings: project IDs are only unique within one server.
export function projectSettingsKey(scope: ServerScope, projectID: string | undefined) {
  return projectID ? ScopedKey.from(scope, projectID) : undefined
}

export const monoDefault = "IBM Plex Mono"

export const sansDefault = "Tahoma"

export const terminalDefault = "JetBrainsMono Nerd Font Mono"

const monoFallback =
  '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

// Tahoma carries both Arabic and Latin, so the interface keeps one font across scripts.
const sansFallback =
  '"Tahoma", "Inter", "Cairo", "Segoe UI", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif'

const terminalFallback =
  '"JetBrainsMono Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

const monoBase = monoFallback

const sansBase = sansFallback

const terminalBase = terminalFallback

function input(font: string | undefined) {
  return font ?? ""
}

function family(font: string) {
  if (/^[\w-]+$/.test(font)) return font

  return `"${font.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
}

function stack(font: string | undefined, base: string) {
  const value = font?.trim() ?? ""

  if (!value) return base

  return `${family(value)}, ${base}`
}

export function monoInput(font: string | undefined) {
  return input(font)
}

// Earlier HadryCode builds defaulted the interface to Inter. A profile that stored it never chose it, so it now
// follows the Tahoma default instead of pinning the retired face.
function uiFont(font: string | undefined) {
  return font === "Inter" ? undefined : font
}

export function sansInput(font: string | undefined) {
  return input(font)
}

export const DEFAULT_COMPOSER_GLOW = "#3b82f6"

/** Returns `#rrggbb` for a valid 3- or 6-digit hex color, or undefined for anything else. */
export function normalizeHexColor(value: string | undefined) {
  const raw = (value ?? "").trim().replace(/^#/, "")
  const expanded = raw.length === 3 ? [...raw].map((part) => part + part).join("") : raw

  if (!/^[0-9a-f]{6}$/i.test(expanded)) return undefined

  return `#${expanded.toLowerCase()}`
}

/** Space-separated RGB channels for use inside `rgb(var(--composer-glow-rgb) / alpha)`. */
export function composerGlowRgb(value: string | undefined) {
  const hex = normalizeHexColor(value) ?? DEFAULT_COMPOSER_GLOW

  return `${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)}`
}

export function monoFontFamily(font: string | undefined) {
  return stack(font, monoBase)
}

export function sansFontFamily(font: string | undefined) {
  return stack(font, sansBase)
}

export function terminalInput(font: string | undefined) {
  return input(font)
}

export function terminalFontFamily(font: string | undefined) {
  return stack(font, terminalBase)
}

const placementSchema = Schema.Literals(["separate", "grouped", "hidden"])

const detailsSchema = Schema.Literals(["collapsed", "expanded"])

const activitySchema = Persistence.struct({ placement: placementSchema, details: detailsSchema })

const placementOnlySchema = Persistence.struct({ placement: placementSchema })

const generalSchema = Persistence.struct({
  // Retired preferences without readers; kept so stored values still decode and round-trip.
  autoSave: Persistence.optional(Schema.Boolean),
  // Owned by the updater extension, which copies it out once; kept so settings rewrites cannot drop it first.
  releaseNotes: Persistence.optional(Schema.Boolean),
  showFileTree: Schema.Boolean,
  showNavigation: Persistence.optional(Schema.Boolean),
  showSearch: Persistence.optional(Schema.Boolean),
  showTerminal: Persistence.optional(Schema.Boolean),
  timelineDetail: Persistence.struct({
    shell: activitySchema,
    edit: activitySchema,
    thinking: activitySchema,
    subagents: placementOnlySchema,
    notices: placementOnlySchema,
    tools: placementOnlySchema,
  }),
  showCustomAgents: Schema.Boolean,
  showTurnDiffs: Schema.Boolean,
  mobileTitlebarPosition: Schema.Literals(["top", "bottom"]),
  sidebarCollapsed: Schema.Boolean,
  // Owned by the review extension, which copies it out once; kept so settings rewrites cannot drop it first.
  mobileDiffWrap: Persistence.optional(Schema.Boolean),
  terminalPlacement: Schema.Literals(["side", "bottom"]),
  followUpBehavior: Schema.Literals(["queue", "steer"]),
  showSessionSize: Persistence.optional(Schema.Boolean),
  // Retired "ember" values fail the literals and recover to the classic default below.
  newSessionTheme: Schema.Literals(["glass", "classic"]),
  chatTheme: Schema.Literals(["classic", "glass", "clear"]),
  sidebarTheme: Schema.Literals(["classic", "glass"]),
  settingsTheme: Schema.Literals(["classic", "glass", "follow"]),
  // Hex color used for the glow around a focused composer; absent uses the blue default.
  composerGlowColor: Persistence.optional(Schema.String),
  newSessionEffects: Persistence.record(Schema.Boolean),
})

const appearanceSchema = Persistence.struct({
  fontSize: Schema.Number,
  mono: Schema.String,
  sans: Schema.String,
  terminal: Schema.String,
})

export type PermissionMode = "full" | "auto" | "ask"

export const permissionModes: readonly PermissionMode[] = ["full", "auto", "ask"]

export const permissionModeLabelKeys: Record<
  PermissionMode,
  "settings.permissions.mode.full" | "settings.permissions.mode.auto" | "settings.permissions.mode.ask"
> = {
  full: "settings.permissions.mode.full",
  auto: "settings.permissions.mode.auto",
  ask: "settings.permissions.mode.ask",
}

export const permissionModeDescriptionKeys: Record<
  PermissionMode,
  | "settings.permissions.mode.full.description"
  | "settings.permissions.mode.auto.description"
  | "settings.permissions.mode.ask.description"
> = {
  full: "settings.permissions.mode.full.description",
  auto: "settings.permissions.mode.auto.description",
  ask: "settings.permissions.mode.ask.description",
}

// Read-only work Auto approves without asking. Everything else (edits, shell, external
// directories, MCP tools, image generation, doom loops) waits for the user.
const autoApprovedActions: ReadonlySet<string> = new Set([
  "read",
  "glob",
  "grep",
  "list",
  "lsp",
  "todowrite",
  "skill",
  "webfetch",
  "websearch",
  "question",
  "conversation.read",
  "hadrycode_list_mcp_resources",
  "hadrycode_read_mcp_resource",
])

/** Whether a permission mode approves a request action without asking. */
export function permissionAutoApproves(mode: PermissionMode, action: string) {
  if (mode === "full") return true
  if (mode === "ask") return false

  return autoApprovedActions.has(action)
}

const permissionModeSchema = Schema.Literals(["full", "auto", "ask"])

const permissionsSchema = Persistence.struct({
  // The default for every project.
  mode: permissionModeSchema,
  // Projects that override the default, keyed by server scope and project ID. Absent projects use the default.
  modeProjects: Persistence.record(
    permissionModeSchema.pipe(Schema.catchDecoding(() => Effect.succeed(Option.none()))),
  ),
})

const workspacesSchema = Persistence.struct({
  defaultDestination: Schema.Literals(["last-used", "local", "new"]),
  lastUsed: Persistence.record(
    Schema.Literals(["local", "workspace"]).pipe(Schema.catchDecoding(() => Effect.succeed(Option.none()))),
  ),
})

const notificationsSchema = Persistence.struct({
  agent: Schema.Boolean,
  permissions: Schema.Boolean,
  errors: Schema.Boolean,
})

const soundsSchema = Persistence.struct({
  agentEnabled: Schema.Boolean,
  agent: Schema.String,
  permissionsEnabled: Schema.Boolean,
  permissions: Schema.String,
  errorsEnabled: Schema.Boolean,
  errors: Schema.String,
})

export const settingsSchema = Persistence.struct({
  general: generalSchema,
  // Owned by the details extension, which copies it out once; kept so settings rewrites cannot drop it first.
  sessionSummary: Schema.optional(
    Persistence.struct({ projectExpanded: Schema.Boolean, serverExpanded: Schema.Boolean }),
  ),
  appearance: appearanceSchema,
  keybinds: Persistence.record(Schema.String.pipe(Schema.catchDecoding(() => Effect.succeed(Option.none())))),
  permissions: permissionsSchema,
  workspaces: workspacesSchema,
  notifications: notificationsSchema,
  sounds: soundsSchema,
})

function storedTimelineCategory(category: TimelineCategory) {
  return Persistence.optional(
    Schema.Union([
      Persistence.legacy({
        placement: Persistence.optional(placementSchema),
        details: Persistence.optional(detailsSchema),
      }),
      Schema.Literals(["expanded", "collapsed", "hidden", "visible"]),
    ]).pipe(
      Schema.decode({
        decode: SchemaGetter.transform((value) => {
          if (!Predicate.isString(value)) return value

          return {
            placement:
              value === "hidden"
                ? "hidden"
                : category === "subagents"
                  ? "separate"
                  : category === "tools"
                    ? "grouped"
                    : value === "expanded"
                      ? "separate"
                      : value === "collapsed"
                        ? "grouped"
                        : undefined,
            details: value === "expanded" ? "expanded" : "collapsed",
          }
        }),
        encode: SchemaGetter.passthrough(),
      }),
    ),
  )
}

function legacyTimelineActivity(value: boolean | "hidden" | "compact" | "full" | null | undefined) {
  if (value === undefined || value === null) return
  const expanded = value === true || value === "full"

  return {
    placement: value === "hidden" ? "hidden" : expanded ? "separate" : "grouped",
    details: expanded ? "expanded" : "collapsed",
  } as const
}

// Older builds stored a global auto-approve switch plus per-project overrides, where off was also the
// default. Full access is the new default, so only the explicit project choices carry over.
function legacyPermissions(value: unknown): Record<string, unknown> {
  if (!Predicate.isObject(value) || value.mode !== undefined) return value as Record<string, unknown>

  const projects: Record<string, PermissionMode> = {}

  if (Predicate.isObject(value.modeProjects)) {
    for (const [key, entry] of Object.entries(value.modeProjects)) {
      if (entry === "full" || entry === "auto" || entry === "ask") projects[key] = entry
    }
  } else if (Predicate.isObject(value.autoApproveProjects)) {
    for (const [key, entry] of Object.entries(value.autoApproveProjects)) {
      if (entry === true) projects[key] = "full"
      else if (entry === false) projects[key] = "ask"
    }
  }

  const { autoApprove: _autoApprove, autoApproveProjects: _autoApproveProjects, ...rest } = value

  return { ...rest, mode: "full", modeProjects: projects }
}

export const settingsPersistence = Persistence.migrate(
  settingsSchema,
  Persistence.legacy({
    permissions: Persistence.optional(
      Persistence.legacy({
        autoApprove: Schema.optional(Schema.Unknown),
        autoApproveProjects: Schema.optional(Schema.Unknown),
      }),
    ),
    general: Persistence.optional(
      Persistence.legacy({
        // Keep invalid explicit values distinct from absent values so legacy preferences cannot replace them.
        timelineDetail: Schema.optional(
          Schema.NullOr(
            Persistence.legacy({
              shell: storedTimelineCategory("shell"),
              edit: storedTimelineCategory("edit"),
              thinking: storedTimelineCategory("thinking"),
              subagents: storedTimelineCategory("subagents"),
              notices: storedTimelineCategory("notices"),
              tools: storedTimelineCategory("tools"),
            }),
          ),
        ).pipe(Schema.catchDecoding(() => Effect.succeed(Option.some(null)))),
        reasoningMode: Schema.optional(Schema.NullOr(Schema.Literals(["hidden", "compact", "full"]))).pipe(
          Schema.catchDecoding(() => Effect.succeed(Option.some(null))),
        ),
        showReasoningSummaries: Persistence.optional(Schema.Boolean),
        shellToolPartsExpanded: Persistence.optional(Schema.Boolean),
        editToolPartsExpanded: Persistence.optional(Schema.Boolean),
      }),
    ),
  }).pipe(
    Schema.decode({
      decode: SchemaGetter.transform((value) => {
        const general = value.general
        const permissions = value.permissions

        const next = {
          ...value,
          permissions: permissions === undefined ? undefined : legacyPermissions(permissions),
        }

        if (!general || general.timelineDetail !== undefined) return next

        return {
          ...next,
          general: {
            ...general,
            timelineDetail: {
              shell: legacyTimelineActivity(general.shellToolPartsExpanded),
              edit: legacyTimelineActivity(general.editToolPartsExpanded),
              thinking: legacyTimelineActivity(
                general.reasoningMode === undefined ? general.showReasoningSummaries : general.reasoningMode,
              ),
            },
          },
        }
      }),
      encode: SchemaGetter.transform((value) => value),
    }),
  ),
)

export const defaultSettings: Settings = {
  general: {
    showFileTree: false,
    timelineDetail: { ...timelinePresets[2].value },
    showCustomAgents: false,
    showTurnDiffs: false,
    mobileTitlebarPosition: "top",
    sidebarCollapsed: false,
    terminalPlacement: "side",
    followUpBehavior: "steer",
    showSessionSize: true,
    newSessionTheme: "classic",
    chatTheme: "classic",
    sidebarTheme: "classic",
    settingsTheme: "classic",
    composerGlowColor: "#3b82f6",
    newSessionEffects: { snow: false },
  },
  appearance: { fontSize: 14, mono: "", sans: "", terminal: "" },
  keybinds: {},
  permissions: { mode: "full", modeProjects: {} },
  workspaces: { defaultDestination: "last-used", lastUsed: {} },
  notifications: { agent: true, permissions: true, errors: false },
  sounds: {
    agentEnabled: true,
    agent: "bip-bop-05",
    permissionsEnabled: true,
    permissions: "bip-bop-05",
    errorsEnabled: true,
    errors: "staplebops-04",
  },
}

function withFallback<T>(read: () => T | undefined, fallback: T) {
  return createMemo(() => read() ?? fallback)
}

export const { use: useSettings, provider: SettingsProvider } = createSimpleContext({
  name: "Settings",
  gate: false,
  init: () => {
    const [store, setStore, , ready] = persisted({ key: "settings.v3" }, settingsPersistence, defaultSettings)
    const showFileTree = withFallback(() => store.general?.showFileTree, defaultSettings.general.showFileTree)

    createEffect(() => {
      if (typeof document === "undefined") return
      const root = document.documentElement
      const mono = monoFontFamily(store.appearance?.mono)
      root.style.setProperty("--font-family-mono", mono)
      root.style.setProperty("--font-family-sans", sansFontFamily(uiFont(store.appearance?.sans)))
      root.style.setProperty("--composer-glow-rgb", composerGlowRgb(store.general?.composerGlowColor))
      // Inline code can first appear during history backfill. Load its selected
      // face with the shell so that font discovery does not resize that mount.
      void document.fonts?.load(`440 13px ${mono}`).catch(() => undefined)
    })

    const permissionModeDefault = withFallback(() => store.permissions?.mode, defaultSettings.permissions.mode)

    // A project's explicit choice, or undefined when it uses the default.
    const permissionModeOverride = (project: ScopedKey | undefined): PermissionMode | undefined =>
      project ? store.permissions?.modeProjects?.[project] : undefined

    const effectivePermissionMode = (project: ScopedKey | undefined): PermissionMode =>
      permissionModeOverride(project) ?? permissionModeDefault()

    return {
      ready,
      get current() {
        return store
      },
      general: {
        showFileTree,
        setShowFileTree(value: boolean) {
          setStore("general", "showFileTree", value)
        },
        timelineDetail: withFallback(() => store.general?.timelineDetail, defaultSettings.general.timelineDetail),
        setTimelineDetail(value: TimelineDetail) {
          setStore("general", "timelineDetail", structuredClone(unwrap(value)))
        },
        showCustomAgents: createMemo(() => true),
        setShowCustomAgents(_value: boolean) {},
        showTurnDiffs: withFallback(() => store.general?.showTurnDiffs, defaultSettings.general.showTurnDiffs),
        setShowTurnDiffs(value: boolean) {
          setStore("general", "showTurnDiffs", value)
        },
        mobileTitlebarPosition: withFallback(
          () => store.general?.mobileTitlebarPosition,
          defaultSettings.general.mobileTitlebarPosition,
        ),
        setMobileTitlebarPosition(value: "top" | "bottom") {
          setStore("general", "mobileTitlebarPosition", value)
        },
        sidebarCollapsed: withFallback(
          () => store.general?.sidebarCollapsed,
          defaultSettings.general.sidebarCollapsed,
        ),
        setSidebarCollapsed(value: boolean) {
          setStore("general", "sidebarCollapsed", value)
        },
        terminalPlacement: withFallback(
          () => store.general?.terminalPlacement,
          defaultSettings.general.terminalPlacement,
        ),
        setTerminalPlacement(value: TerminalPlacement) {
          setStore("general", "terminalPlacement", value)
        },
        followUpBehavior: withFallback(() => store.general?.followUpBehavior, defaultSettings.general.followUpBehavior),
        setFollowUpBehavior(value: FollowUpBehavior) {
          setStore("general", "followUpBehavior", value)
        },
        showSessionSize: withFallback(() => store.general?.showSessionSize, defaultSettings.general.showSessionSize),
        setShowSessionSize(value: boolean) {
          setStore("general", "showSessionSize", value)
        },
        newSessionTheme: withFallback(
          () => store.general?.newSessionTheme,
          defaultSettings.general.newSessionTheme,
        ),
        setNewSessionTheme(value: NewSessionTheme) {
          setStore("general", "newSessionTheme", value)
        },
        chatTheme: withFallback(() => store.general?.chatTheme, defaultSettings.general.chatTheme),
        setChatTheme(value: ChatTheme) {
          setStore("general", "chatTheme", value)
        },
        sidebarTheme: withFallback(() => store.general?.sidebarTheme, defaultSettings.general.sidebarTheme),
        setSidebarTheme(value: SidebarTheme) {
          setStore("general", "sidebarTheme", value)
        },
        settingsTheme: withFallback(() => store.general?.settingsTheme, defaultSettings.general.settingsTheme),
        setSettingsTheme(value: SettingsTheme) {
          setStore("general", "settingsTheme", value)
        },
        composerGlowColor: createMemo(
          () => normalizeHexColor(store.general?.composerGlowColor) ?? DEFAULT_COMPOSER_GLOW,
        ),
        setComposerGlowColor(value: string) {
          setStore("general", "composerGlowColor", normalizeHexColor(value) ?? DEFAULT_COMPOSER_GLOW)
        },
        resetComposerGlowColor() {
          setStore("general", "composerGlowColor", DEFAULT_COMPOSER_GLOW)
        },
        newSessionEffects: createMemo(
          (): NewSessionEffects => ({
            ...defaultSettings.general.newSessionEffects,
            ...store.general?.newSessionEffects,
          }),
        ),
        setNewSessionEffect(effect: string, value: boolean) {
          setStore("general", "newSessionEffects", (current) => ({
            ...defaultSettings.general.newSessionEffects,
            ...current,
            [effect]: value,
          }))
        },
      },
      visibility: {
        fileTree: showFileTree,
        customAgents: createMemo(() => true),
      },
      appearance: {
        fontSize: withFallback(() => store.appearance?.fontSize, defaultSettings.appearance.fontSize),
        setFontSize(value: number) {
          setStore("appearance", "fontSize", value)
        },
        font: withFallback(() => store.appearance?.mono, defaultSettings.appearance.mono),
        setFont(value: string) {
          setStore("appearance", "mono", value.trim() ? value : "")
        },
        uiFont: withFallback(() => uiFont(store.appearance?.sans), defaultSettings.appearance.sans),
        setUIFont(value: string) {
          setStore("appearance", "sans", value.trim() ? value : "")
        },
        terminalFont: withFallback(() => store.appearance?.terminal, defaultSettings.appearance.terminal),
        setTerminalFont(value: string) {
          setStore("appearance", "terminal", value.trim() ? value : "")
        },
      },
      keybinds: {
        get: (action: string) => store.keybinds?.[action],
        set(action: string, keybind: string) {
          setStore("keybinds", action, keybind)
        },
        reset(action: string) {
          // A returned object would merge into the stored one, keeping the key; delete it on the store itself.
          setStore(
            "keybinds",
            produce((draft) => {
              delete draft[action]
            }),
          )
        },
        resetAll() {
          setStore("keybinds", reconcile({}))
        },
      },
      permissions: {
        modeDefault: permissionModeDefault,
        setModeDefault(value: PermissionMode) {
          setStore("permissions", "mode", value)
        },
        modeOverride: permissionModeOverride,
        // Undefined makes the project use the default again.
        setModeOverride(project: ScopedKey, value: PermissionMode | undefined) {
          const projects = { ...store.permissions?.modeProjects }

          if (value === undefined) delete projects[project]
          else projects[project] = value
          setStore("permissions", "modeProjects", reconcile(projects))
        },
        // The mode in force for a project: its override, or the app-wide default.
        mode: effectivePermissionMode,
        // Whether a request action in a project is approved without asking.
        autoApproves: (project: ScopedKey | undefined, action: string) =>
          permissionAutoApproves(effectivePermissionMode(project), action),
        // Whether any request on the server may be approved without asking.
        autoApprovesOnServer(scope: ServerScope) {
          if (permissionModeDefault() !== "ask") return true
          const prefix = ScopedKey.prefix(scope)

          return Object.entries(store.permissions?.modeProjects ?? {}).some(
            ([key, value]) => !!value && value !== "ask" && key.startsWith(prefix),
          )
        },
      },
      workspaces: {
        defaultDestination: withFallback(
          () => store.workspaces?.defaultDestination,
          defaultSettings.workspaces.defaultDestination,
        ),
        setDefaultDestination(value: WorkspaceDefaultDestination) {
          setStore("workspaces", (current) => ({
            ...defaultSettings.workspaces,
            ...current,
            defaultDestination: value,
          }))
        },
        lastUsed(scope: ServerScope, projectID: string) {
          return store.workspaces?.lastUsed?.[ScopedKey.from(scope, projectID)]
        },
        setLastUsed(scope: ServerScope, projectID: string, value: WorkspaceLastUsed) {
          setStore("workspaces", (current) => ({
            ...defaultSettings.workspaces,
            ...current,
            lastUsed: { ...current?.lastUsed, [ScopedKey.from(scope, projectID)]: value },
          }))
        },
      },
      notifications: {
        agent: withFallback(() => store.notifications?.agent, defaultSettings.notifications.agent),
        setAgent(value: boolean) {
          setStore("notifications", "agent", value)
        },
        permissions: withFallback(() => store.notifications?.permissions, defaultSettings.notifications.permissions),
        setPermissions(value: boolean) {
          setStore("notifications", "permissions", value)
        },
        errors: withFallback(() => store.notifications?.errors, defaultSettings.notifications.errors),
        setErrors(value: boolean) {
          setStore("notifications", "errors", value)
        },
      },
      sounds: {
        agentEnabled: withFallback(() => store.sounds?.agentEnabled, defaultSettings.sounds.agentEnabled),
        setAgentEnabled(value: boolean) {
          setStore("sounds", "agentEnabled", value)
        },
        agent: withFallback(() => store.sounds?.agent, defaultSettings.sounds.agent),
        setAgent(value: string) {
          setStore("sounds", "agent", value)
        },
        permissionsEnabled: withFallback(
          () => store.sounds?.permissionsEnabled,
          defaultSettings.sounds.permissionsEnabled,
        ),
        setPermissionsEnabled(value: boolean) {
          setStore("sounds", "permissionsEnabled", value)
        },
        permissions: withFallback(() => store.sounds?.permissions, defaultSettings.sounds.permissions),
        setPermissions(value: string) {
          setStore("sounds", "permissions", value)
        },
        errorsEnabled: withFallback(() => store.sounds?.errorsEnabled, defaultSettings.sounds.errorsEnabled),
        setErrorsEnabled(value: boolean) {
          setStore("sounds", "errorsEnabled", value)
        },
        errors: withFallback(() => store.sounds?.errors, defaultSettings.sounds.errors),
        setErrors(value: string) {
          setStore("sounds", "errors", value)
        },
      },
    }
  },
})
