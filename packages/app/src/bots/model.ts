import type { Agent } from "@/runtime/server/types"

export const BOT_LOGOS = [
  "square",
  "blob",
  "circle",
  "drop",
  "cloud",
  "bubble",
  "pill",
  "triangle",
  "flower",
  "hexagon",
] as const

export type BotLogoId = (typeof BOT_LOGOS)[number]

export function isBotLogo(value: unknown): value is BotLogoId {
  return typeof value === "string" && (BOT_LOGOS as readonly string[]).includes(value)
}

// Older bots.json files stored these ids; map them to the nearest shape from the current set.
const LEGACY_BOT_LOGOS: Record<string, BotLogoId> = {
  spark: "square",
  leaf: "blob",
  orbit: "circle",
  prism: "triangle",
  bolt: "bubble",
  bloom: "flower",
  wave: "cloud",
  knot: "hexagon",
  shield: "drop",
}

export function normalizeBotLogo(value: unknown): BotLogoId | undefined {
  if (isBotLogo(value)) return value
  if (typeof value === "string" && Object.hasOwn(LEGACY_BOT_LOGOS, value)) return LEGACY_BOT_LOGOS[value]
  return undefined
}

/** Uploaded images are stored inline in bots.json as a small resized base64 data URL. */
export const MAX_CUSTOM_BOT_LOGO_LENGTH = 3_000_000

const customBotLogoPattern = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/

export function isCustomBotLogo(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_CUSTOM_BOT_LOGO_LENGTH &&
    customBotLogoPattern.test(value)
  )
}

/**
 * Preset shape for a flat white bot mark. Uploaded images have no monochrome silhouette, so they fall
 * back to the default preset instead of rendering a colored tile.
 */
export function botMarkLogo(value: unknown): BotLogoId {
  return isCustomBotLogo(value) ? BOT_LOGOS[0] : (normalizeBotLogo(value) ?? BOT_LOGOS[0])
}

export type BotPermissionMode = "ask" | "auto" | "full"

export type BotToolId =
  | "read"
  | "edit"
  | "shell"
  | "glob"
  | "grep"
  | "webfetch"
  | "websearch"
  | "subagent"
  | "skill"
  | "todowrite"
  | "question"
  | "artifact"
  | "schedule"
  | "image"

export type BotToolDef = {
  readonly id: BotToolId
  readonly icon: string
  readonly labelKey: `bots.tool.${BotToolId}`
  readonly descriptionKey: `bots.tool.${BotToolId}.description`
  readonly actions: readonly string[]
}

/** Tools a bot can use, in the order the picker lists them. `actions` are the permission actions each tool checks. */
export const BOT_TOOLS: readonly BotToolDef[] = [
  { id: "read", icon: "filetree", labelKey: "bots.tool.read", descriptionKey: "bots.tool.read.description", actions: ["read"] },
  { id: "edit", icon: "edit", labelKey: "bots.tool.edit", descriptionKey: "bots.tool.edit.description", actions: ["edit"] },
  { id: "shell", icon: "code-slash", labelKey: "bots.tool.shell", descriptionKey: "bots.tool.shell.description", actions: ["shell"] },
  { id: "glob", icon: "folder", labelKey: "bots.tool.glob", descriptionKey: "bots.tool.glob.description", actions: ["glob"] },
  {
    id: "grep",
    icon: "magnifying-glass",
    labelKey: "bots.tool.grep",
    descriptionKey: "bots.tool.grep.description",
    actions: ["grep"],
  },
  {
    id: "webfetch",
    icon: "outline-globe",
    labelKey: "bots.tool.webfetch",
    descriptionKey: "bots.tool.webfetch.description",
    actions: ["webfetch"],
  },
  {
    id: "websearch",
    icon: "globe",
    labelKey: "bots.tool.websearch",
    descriptionKey: "bots.tool.websearch.description",
    actions: ["websearch"],
  },
  {
    id: "subagent",
    icon: "branch",
    labelKey: "bots.tool.subagent",
    descriptionKey: "bots.tool.subagent.description",
    actions: ["subagent"],
  },
  {
    id: "skill",
    icon: "graduation-cap",
    labelKey: "bots.tool.skill",
    descriptionKey: "bots.tool.skill.description",
    actions: ["skill"],
  },
  {
    id: "todowrite",
    icon: "bullet-list",
    labelKey: "bots.tool.todowrite",
    descriptionKey: "bots.tool.todowrite.description",
    actions: ["todowrite"],
  },
  {
    id: "question",
    icon: "help",
    labelKey: "bots.tool.question",
    descriptionKey: "bots.tool.question.description",
    actions: ["question"],
  },
  {
    id: "artifact",
    icon: "select-element",
    labelKey: "bots.tool.artifact",
    descriptionKey: "bots.tool.artifact.description",
    actions: ["artifact_create", "artifact_read", "artifact_update", "artifact_delete"],
  },
  {
    id: "schedule",
    icon: "clock",
    labelKey: "bots.tool.schedule",
    descriptionKey: "bots.tool.schedule.description",
    actions: [
      "schedule",
      "schedule_create",
      "schedule_list",
      "schedule_pause",
      "schedule_resume",
      "schedule_delete",
    ],
  },
  {
    id: "image",
    icon: "flask",
    labelKey: "bots.tool.image",
    descriptionKey: "bots.tool.image.description",
    actions: ["experimental_image_generate"],
  },
]

const TOOL_IDS = new Set<string>(BOT_TOOLS.map((tool) => tool.id))

export const DEFAULT_BOT_TOOLS: readonly BotToolId[] = [
  "read",
  "edit",
  "shell",
  "glob",
  "grep",
  "webfetch",
  "websearch",
  "skill",
  "todowrite",
  "question",
]

export const BUILTIN_AGENT_IDS = new Set([
  "build",
  "general",
  "explore",
  "compaction",
  "title",
  "summary",
  "plan",
  "blueprint",
])

const READ_ONLY_ACTIONS = ["read", "glob", "grep", "todowrite", "skill", "question", "artifact_read"]
const AUTO_READ_ACTIONS = ["webfetch", "websearch"]
const MUTATING_ACTIONS = [
  "edit",
  "shell",
  "subagent",
  "artifact_create",
  "artifact_update",
  "artifact_delete",
  "schedule_create",
  "schedule_pause",
  "schedule_resume",
  "schedule_delete",
  "experimental_image_generate",
]

export type BotRule = {
  action: string
  resource: string
  effect: "allow" | "ask" | "deny"
}

/**
 * Rules appended to a bot agent. They come after the global rules and evaluate last-wins, so read-only actions are
 * allowed explicitly, mutating ones follow the chosen approval mode, and disabled tools end with a deny rule.
 */
export function botPermissionRules(input: {
  tools: readonly string[]
  permissionMode: BotPermissionMode
}): BotRule[] {
  const rules: BotRule[] = []

  if (input.permissionMode === "full") {
    rules.push({ action: "*", resource: "*", effect: "allow" })
  } else {
    for (const action of READ_ONLY_ACTIONS) rules.push({ action, resource: "*", effect: "allow" })
    for (const action of AUTO_READ_ACTIONS) {
      rules.push({ action, resource: "*", effect: input.permissionMode === "auto" ? "allow" : "ask" })
    }
    for (const action of MUTATING_ACTIONS) rules.push({ action, resource: "*", effect: "ask" })
    // Pin external paths explicitly so a broader global rule cannot let a bot leave the project folder.
    rules.push({ action: "external_directory", resource: "*", effect: "ask" })
  }

  for (const tool of BOT_TOOLS) {
    if (input.tools.includes(tool.id)) continue
    for (const action of tool.actions) rules.push({ action, resource: "*", effect: "deny" })
  }

  return rules
}

/**
 * Rules for runs nobody can answer mid-conversation, such as group chats: every action the bot's own mode would ask
 * about becomes a denial instead of slipping through as full access.
 */
export function unattendedBotPermissionRules(input: {
  tools: readonly string[]
  permissionMode: BotPermissionMode
}): BotRule[] {
  return botPermissionRules(input).map((rule) => (rule.effect === "ask" ? { ...rule, effect: "deny" as const } : rule))
}

export type BotModelRef = { providerID: string; modelID: string }

export type BotMeta = {
  id: string
  name: string
  description: string
  /** Preset shape id or a custom uploaded image data URL. */
  logo: string
  tools: string[]
  skills: string[]
  permissionMode: BotPermissionMode
  /** System prompt body kept beside the agent file so the editor can round-trip it. */
  system?: string
  model?: BotModelRef
  /** Advanced agent options mirrored from the agent frontmatter for the editor. */
  hidden?: boolean
  steps?: number
  color?: string
  createdAt: number
  updatedAt: number
}

export type BotsFile = {
  version: 1
  bots: BotMeta[]
}

export function botSlug(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
}

export function validBotId(input: string) {
  return /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(input)
}

export function reservedBotId(input: string) {
  return BUILTIN_AGENT_IDS.has(input)
}

export function nextBotId(name: string, taken: Iterable<string>) {
  const used = new Set(taken)
  const base = botSlug(name) || "bot"

  if (!used.has(base) && !reservedBotId(base)) return base

  for (let index = 2; index < 1000; index++) {
    const candidate = `${base}-${index}`
    if (!used.has(candidate) && !reservedBotId(candidate)) return candidate
  }

  return `${base}-${Date.now()}`
}

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

const modelRef = (value: unknown): BotModelRef | undefined => {
  if (typeof value !== "object" || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.providerID !== "string" || typeof record.modelID !== "string") return undefined
  if (!record.providerID || !record.modelID) return undefined

  return { providerID: record.providerID, modelID: record.modelID }
}

export function parseBotsFile(text: string | undefined): BotMeta[] {
  if (!text) return []

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }

  const raw =
    Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { bots?: unknown }).bots)
        ? (parsed as { bots: unknown[] }).bots
        : []

  const bots: BotMeta[] = []
  const seen = new Set<string>()

  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue
    const record = item as Record<string, unknown>
    const id = typeof record.id === "string" ? record.id : ""
    const name = typeof record.name === "string" ? record.name.trim() : ""
    if (!id || !name || !validBotId(id) || seen.has(id)) continue
    seen.add(id)

    const mode =
      record.permissionMode === "auto" || record.permissionMode === "full" || record.permissionMode === "ask"
        ? record.permissionMode
        : "ask"
    const system = typeof record.system === "string" ? record.system : undefined
    const model = modelRef(record.model)
    const steps =
      typeof record.steps === "number" && Number.isInteger(record.steps) && record.steps > 0 ? record.steps : undefined
    const color = typeof record.color === "string" && /^#[0-9a-fA-F]{6}$/.test(record.color) ? record.color : undefined

    bots.push({
      id,
      name,
      description: typeof record.description === "string" ? record.description : "",
      logo: isCustomBotLogo(record.logo)
        ? record.logo
        : (normalizeBotLogo(record.logo) ?? BOT_LOGOS[0]),
      tools:
        record.tools === undefined
          ? [...DEFAULT_BOT_TOOLS]
          : stringArray(record.tools).filter((tool) => TOOL_IDS.has(tool)),
      skills: stringArray(record.skills),
      permissionMode: mode,
      ...(system === undefined ? {} : { system }),
      ...(model === undefined ? {} : { model }),
      ...(record.hidden === true ? { hidden: true } : {}),
      ...(steps === undefined ? {} : { steps }),
      ...(color === undefined ? {} : { color }),
      createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
      updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
    })
  }

  return bots
}

export function serializeBotsFile(bots: readonly BotMeta[]) {
  return `${JSON.stringify({ version: 1, bots } satisfies { version: 1; bots: readonly BotMeta[] }, null, 2)}\n`
}

export function composeBotSystem(system: string, skills: readonly string[]) {
  const body = system.trim()
  if (skills.length === 0) return body

  const list = skills.map((id) => `- ${id}`).join("\n")
  const section = `## Skills\nLoad and follow these skills with the skill tool when they apply:\n${list}`

  return body ? `${body}\n\n${section}` : section
}

/** Recovers the author-written system prompt from an agent body that may end with the Skills section we append. */
export function stripBotSkills(prompt: string, skills: readonly string[]) {
  const body = prompt.trim()
  if (!body || skills.length === 0) return body

  const section = composeBotSystem("", skills)
  if (body === section) return ""
  const suffix = `\n\n${section}`

  return body.endsWith(suffix) ? body.slice(0, -suffix.length).trim() : body
}

export type BotAgentInput = {
  description: string
  system: string
  model?: { providerID: string; modelID: string; variant?: string }
  mode: "primary" | "subagent" | "all"
  hidden: boolean
  color?: string
  steps?: number
  permissions: readonly BotRule[]
}

const quote = (value: string) => JSON.stringify(value)

export function botAgentMarkdown(input: BotAgentInput) {
  const lines = ["---", `description: ${quote(input.description)}`, `mode: ${input.mode}`, "bot: true"]

  if (input.hidden) lines.push("hidden: true")

  if (input.model) {
    lines.push("model:", `  providerID: ${quote(input.model.providerID)}`, `  model: ${quote(input.model.modelID)}`)
    if (input.model.variant) lines.push(`  variant: ${quote(input.model.variant)}`)
  }

  if (input.steps !== undefined) lines.push(`steps: ${input.steps}`)
  if (input.color) lines.push(`color: ${quote(input.color)}`)

  if (input.permissions.length > 0) {
    lines.push("permissions:")
    for (const rule of input.permissions) {
      lines.push(
        `  - action: ${quote(rule.action)}`,
        `    resource: ${quote(rule.resource)}`,
        `    effect: ${rule.effect}`,
      )
    }
  }

  lines.push("---")

  const body = input.system.trim()

  return `${lines.join("\n")}\n${body ? `\n${body}\n` : ""}`
}

/** Retires a bot file without deleting it: the agent plugin removes agents marked disabled. */
export function disabledBotMarkdown(id: string) {
  return [
    "---",
    `description: ${quote(`Disabled bot ${id}`)}`,
    "disabled: true",
    "mode: primary",
    "---",
    "",
  ].join("\n")
}

export type BotAgentView = Pick<
  Agent,
  "name" | "description" | "mode" | "hidden" | "color" | "steps" | "prompt" | "model" | "variant" | "permission"
>

/** Metadata for an agent: stored bot metadata wins, otherwise it is inferred from the agent definition. */
export function metaFromAgent(agent: BotAgentView, stored: BotMeta | undefined): BotMeta {
  const agentModel = agent.model ? { providerID: agent.model.providerID, modelID: agent.model.modelID } : undefined

  if (stored) {
    const steps = stored.steps ?? (typeof agent.steps === "number" && agent.steps > 0 ? agent.steps : undefined)
    const color = stored.color ?? (agent.color ? agent.color : undefined)

    return {
      ...stored,
      name: stored.name || agent.name,
      description: stored.description || agent.description || "",
      system: stored.system ?? stripBotSkills(agent.prompt ?? "", stored.skills),
      model: stored.model ?? agentModel,
      hidden: stored.hidden ?? agent.hidden === true,
      ...(steps === undefined ? {} : { steps }),
      ...(color === undefined ? {} : { color }),
    }
  }

  const rules = agent.permission
  const denied = (actions: readonly string[]) =>
    rules.some((rule) => rule.action === "deny" && rule.pattern === "*" && actions.includes(rule.permission))
  const full = rules.some((rule) => rule.action === "allow" && rule.pattern === "*" && rule.permission === "*")
  const auto = rules.some(
    (rule) => rule.action === "allow" && rule.pattern === "*" && (rule.permission === "webfetch" || rule.permission === "websearch"),
  )

  return {
    id: agent.name,
    name: agent.name,
    description: agent.description ?? "",
    logo: BOT_LOGOS[0],
    tools: BOT_TOOLS.filter((tool) => !denied(tool.actions)).map((tool) => tool.id),
    skills: [],
    permissionMode: full ? "full" : auto ? "auto" : "ask",
    system: agent.prompt ?? "",
    model: agentModel,
    ...(agent.hidden === true ? { hidden: true } : {}),
    ...(typeof agent.steps === "number" && agent.steps > 0 ? { steps: agent.steps } : {}),
    ...(agent.color ? { color: agent.color } : {}),
    createdAt: 0,
    updatedAt: 0,
  }
}

export type BotModelOption = { providerID: string; modelID: string; name: string }

export function isBotAgent(agent: Pick<Agent, "name">, bots: readonly BotMeta[] | Record<string, BotMeta>) {
  if (BUILTIN_AGENT_IDS.has(agent.name)) return false
  if (Array.isArray(bots)) return bots.some((bot) => bot.id === agent.name)
  return Object.hasOwn(bots, agent.name)
}

export const BOT_SKILL_ID = "hadrycode-bots"

/** Global skill that teaches any agent how to create and edit bots and group chats on request. */
export function botSkillMarkdown(input: { directory: string }) {
  const tools = BOT_TOOLS.map((tool) => `- \`${tool.id}\`: permission actions ${tool.actions.map((action) => `\`${action}\``).join(", ")}`).join("\n")
  const dir = input.directory.replace(/[\\/]+$/, "")
  const sep = dir.includes("\\") ? "\\" : "/"
  const join = (...parts: string[]) => [dir, ...parts].join(sep)
  const example = botAgentMarkdown({
    description: "Researches a topic and reports concise findings.",
    system: "You are a careful research assistant. Cite sources and summarize clearly.",
    model: { providerID: "hadrycode-free", modelID: "deepseek-v4.1-flash-free" },
    mode: "primary",
    hidden: false,
    steps: 16,
    permissions: botPermissionRules({ tools: ["read", "webfetch", "websearch"], permissionMode: "auto" }),
  })

  return [
    "---",
    'name: "Create HadryCode bots and groups"',
    'description: "Create, edit, or remove a HadryCode bot, set up and edit bot group chats, or schedule a task for a bot, at the user\'s request."',
    "metadata:",
    "  hadrycode/autoinvoke: true",
    "---",
    "",
    "# Bots and group chats",
    "",
    "A bot is a custom agent with its own name, logo, system prompt, fixed model, tools, skills, and permissions. Bots appear as entries in the model picker under `Bots` (never in the agent/mode picker). Selecting a bot in the model picker automatically applies its system prompt, tools, and enabled features to the session, and the trigger shows the bot's logo and name. A bot always runs on the single model saved in its own settings: groups never override that model, and the model can only be changed by editing the bot itself.",
    "",
    "## Creating or editing a bot",
    "",
    "Preferred path (settings UI): have the user open the Bots page from the sidebar and use the New bot / Edit form. The form covers every setting:",
    "- Name, description, and logo (one of the built-in shapes or an uploaded image)",
    "- System prompt and model (only enabled providers/models are listed)",
    "- Tools and skills (tools control which features the bot may use; skills are injected into its system prompt)",
    "- Permission mode: `ask` (mutating actions ask first), `auto` (web fetch/search are allowed too), or `full` (unrestricted)",
    "",
    "Saving the form writes the agent file and `bots.json` and generates the permission rules for the chosen tools and mode automatically, so permissions and features apply at once without hand-writing rules. Restricting a tool adds deny rules after the allow/ask rules.",
    "",
    "When the user asks you to create or change a bot directly, write both files below yourself with the write/edit tools, then tell the user the bot is ready and appears in the model picker under `Bots`.",
    "",
    "## Locations",
    "",
    `- Agent file: \`${join("agents", "<id>.md")}\``,
    `- Metadata file: \`${join("bots.json")}\` (JSON: \`{"version":1,"bots":[...]}\`)`,
    `- Config directory: \`${dir}\``,
    "",
    "The `<id>` is a short slug (letters, numbers, dots, dashes; keep it lowercase ASCII when possible, for example `research-bot`). Never use the built-in ids: build, general, explore, compaction, title, summary, plan, blueprint.",
    "",
    "## Agent file format",
    "",
    "YAML frontmatter between `---` lines followed by the system prompt body:",
    "",
    "```markdown",
    example.trimEnd(),
    "```",
    "",
    "Frontmatter fields:",
    "- `description` (required): one sentence shown in pickers.",
    "- `bot`: always `true` for a bot. It marks the agent as a bot so it gets the core harness instructions, schedules, and bot/group awareness while keeping its own persona prompt.",
    '- `mode`: always `primary` for a bot; it appears in the model picker under `Bots`.',
    "- `model` (required): object `{ providerID, model, variant? }` (the metadata file stores `modelID`). Use a model the user enabled; when unsure ask or reuse the current session model. Users change it later from the bot edit form.",
    "- `steps` (optional): maximum agent steps, a positive integer.",
    "- `color` (optional): `#rrggbb`.",
    "- `hidden` (optional): `true` keeps the bot out of normal pickers.",
    "- `permissions`: rules `{ action, resource, effect }` evaluated last-wins after global rules. Append allow/ask rules first, then deny rules for every disabled tool last.",
    "",
    "## Permission actions",
    "",
    tools,
    "",
    "Read-only actions: read, glob, grep, todowrite, skill, question, artifact_read. Auto-approved requests can also include webfetch and websearch. Mutating actions: edit, shell, subagent, artifact_create, artifact_update, artifact_delete, schedule_create, schedule_pause, schedule_resume, schedule_delete, experimental_image_generate.",
    "",
    "- Full access: first rule `{ action: \"*\", resource: \"*\", effect: \"allow\" }`.",
    '- Ask mode: allow read-only actions, `effect: \"ask\"` for webfetch, websearch, and mutating actions, plus `{ action: \"external_directory\", resource: \"*\", effect: \"ask\" }`.',
    '- Auto mode: like Ask, but `webfetch` and `websearch` are `allow`.',
    "- Disable a tool: last rule(s) `{ action: \"<action>\", resource: \"*\", effect: \"deny\" }` for every action of that tool.",
    "- Unattended runs (group chats) treat every `ask` rule as `deny`; keep that in mind when a bot should work in groups without interruption.",
    "",
    "## Metadata file",
    "",
    "Read `bots.json` first (it may not exist yet), keep every existing bot, then add or update this bot's entry:",
    "",
    "```json",
    JSON.stringify(
      {
        version: 1,
        bots: [
          {
            id: "research-bot",
            name: "Research Bot",
            description: "Researches a topic and reports concise findings.",
            logo: BOT_LOGOS[0],
            tools: ["read", "webfetch", "websearch"],
            skills: [],
            permissionMode: "auto",
            system: "You are a careful research assistant. Cite sources and summarize clearly.",
            model: { providerID: "hadrycode-free", modelID: "deepseek-v4.1-flash-free" },
            createdAt: 0,
            updatedAt: 0,
          },
        ],
      },
      null,
      2,
    ),
    "```",
    "",
    `\`logo\` is one of: ${BOT_LOGOS.join(", ")}, or a custom \`data:image/...;base64,...\` URL uploaded from the bot editor. \`tools\` lists enabled tool ids; \`skills\` lists skill ids to highlight in the system prompt (the skill tool must be enabled to load them); \`permissionMode\` is \`ask\`, \`auto\`, or \`full\` and must match the permission rules written in the agent file. Also include \`system\` (the same prompt body as the agent file) and \`model\` (\`{ providerID, modelID }\`) so the bot editor and other features can read them.`,
    "",
    "## Group chats",
    "",
    "Group chats are stored in the app's own data, not in config files, so never try to create or edit them by writing files. They are managed from the app UI:",
    "- Groups page (sidebar → Group chats): create a group with a name, optional description, project folder, and its bots (shown with their logos); edit or delete the group later. The group form has no per-bot model field because every bot keeps its own configured model.",
    "- Each group holds conversations. Conversations are listed in the sidebar under the group name and disappear when the group has none; create or delete them from the sidebar or the group page. Opening a conversation shows the normal chat panel (no project picker) with the group's bots enabled.",
    "- Messages are sent to every routed bot in parallel. Each bot works in its own isolated session that receives the real user messages plus teammates' replies (labeled with the bot's logo and name), while internal wrappers and prompts stay hidden. Use `@Name` to address one bot.",
    "- Bots can message each other by mentioning `@Name`. For a quick side note to a busy teammate that must not interrupt its current work, write `<btw to=\"@Name\">short message</btw>` on its own line: it is delivered privately and stripped from the bot's posted reply.",
    "- Group runs are unattended, so permission requests that would ask become denials. Edit the bot's tools or permission mode on its Bots page form if it needs more access in groups.",
    "",
    "## Scheduled tasks for a bot",
    "",
    "To schedule work for a bot, call `hadrycode_schedule_create` with `bot: \"<bot id>\"` (plus `prompt`, `when` or `until`, and optional `name`, `if`, `ends`, `model`). The task runs in that bot's shared scheduler session inside the isolated scheduled-tasks workspace, not in a project folder, so shell checks and file work run there. The bot keeps its own configured model; pass `model` matching the bot's model when it should be explicit. Tasks created for a bot stay manageable from the session that created them with `hadrycode_schedule_list`, `hadrycode_schedule_pause`, `hadrycode_schedule_resume`, and `hadrycode_schedule_delete`, and from the app's Scheduled tasks page where the user can open the workspace and edit each task. Scheduled prompts run unattended: write them to stand alone, never ask questions, and make reasonable assumptions.",
    "",
    "## Editing or deleting",
    "",
    "- Edit: use the Bots page edit form, or rewrite the agent file and update the matching `bots.json` entry (keep its `id` and `createdAt`).",
    "- Delete: remove the entry from `bots.json` and rewrite the agent file with frontmatter `disabled: true` (and `mode: primary`) so the agent plugin stops loading it.",
    "- After writing, the server reloads agents automatically within a moment. Do not restart anything.",
    "",
  ].join("\n")
}
