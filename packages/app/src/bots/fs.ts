import type { HadryCodeClient } from "@hadrycode/client/promise"
import type { ServerConnection } from "@/runtime/server/registry"
import { authTokenFromCredentials } from "@/runtime/server/api"
import { BOT_SKILL_ID, botSkillMarkdown } from "./model"

const dirname = (path: string) => {
  const at = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"))

  return at <= 0 ? path : path.slice(0, at)
}

const join = (base: string, ...parts: string[]) => {
  const separator = base.includes("\\") ? "\\" : "/"

  return [base.replace(/[\\/]+$/, ""), ...parts].join(separator)
}

export const botAgentPath = (directory: string, id: string) => join(directory, "agents", `${id}.md`)
export const botsFilePath = (directory: string) => join(directory, "bots.json")
export const botSkillPath = (directory: string) => join(directory, "skills", BOT_SKILL_ID, "SKILL.md")

/**
 * Adds `bot: true` to an agent file's frontmatter so older bots get the bot marker and core instructions too. Returns
 * undefined when the file is not frontmatter markdown or already has the marker.
 */
export function markBotAgent(content: string) {
  const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/)
  if (!match) return undefined

  const [, open, body, close] = match
  if (/(?:^|\r?\n)bot:\s*true\s*(?=\r?\n|$)/.test(body)) return undefined

  const eol = open.endsWith("\r\n") ? "\r\n" : "\n"
  const nextBody = /(?:^|\r?\n)bot:[^\r\n]*/.test(body)
    ? body.replace(/(^|\r?\n)bot:[^\r\n]*/, (_whole, lead: string) => `${lead}bot: true`)
    : `${body}${eol}bot: true`
  const replacement = `${open}${nextBody}${close}`
  if (replacement === match[0]) return undefined
  return content.replace(match[0], replacement)
}

/** Rewrites older bot agent files that are missing the `bot: true` marker; the server reloads agents on its own. */
export async function migrateBotAgents(input: {
  api: HadryCodeClient
  conn: ServerConnection.Any
  directory: string
  ids: readonly string[]
}) {
  for (const id of input.ids) {
    try {
      const bytes = await input.api.file.read({
        path: `agents/${id}.md`,
        location: { directory: input.directory },
      })
      const next = markBotAgent(new TextDecoder().decode(bytes))
      if (!next) continue
      await writeConfigFile(input.conn, botAgentPath(input.directory, id), next)
    } catch {
      // A bot defined under another agent folder keeps working; only standard agents/<id>.md files are migrated.
    }
  }
}

/** The global config directory: the last config document before the first directory entry, or that directory. */
export async function resolveConfigDirectory(api: HadryCodeClient) {
  const entries = await api.config.get().catch(() => [])
  const boundary = entries.findIndex((entry) => entry.type === "directory")
  const global = boundary === -1 ? entries : entries.slice(0, boundary)
  const file = global.flatMap((entry) => (entry.type === "document" && entry.path ? [entry.path] : [])).at(-1)

  if (file !== undefined) return dirname(file)

  return entries.flatMap((entry) => (entry.type === "directory" ? [entry.path] : []))[0]
}

export async function readBotsFile(api: HadryCodeClient, directory: string) {
  try {
    const bytes = await api.file.read({ path: "bots.json", location: { directory } })

    return new TextDecoder().decode(bytes)
  } catch {
    return undefined
  }
}

export async function writeConfigFile(conn: ServerConnection.Any, path: string, body: string) {
  const url = new URL("/api/experimental/fs/write", conn.http.url)
  url.searchParams.set("path", path)
  const password = conn.http.password
  const headers = new Headers({ "content-type": "application/octet-stream" })

  if (password) headers.set("authorization", `Basic ${authTokenFromCredentials({ password })}`)

  // A stalled write must not leave the dialog stuck on "Saving" forever.
  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(20_000),
  })

  if (!response.ok) throw new Error(`fs.write failed with status ${response.status}`)
}

/**
 * Installs the bot-creation skill once so any agent can create or edit bots on request. The skill embeds the config
 * directory path because the model has no other way to know where the global config lives.
 */
export async function ensureBotSkill(input: {
  api: HadryCodeClient
  conn: ServerConnection.Any
  directory: string
  workspace?: string
}) {
  try {
    const skills = await input.api.skill.list(input.workspace ? { location: { directory: input.workspace } } : undefined)
    if (skills.data.some((skill) => skill.id === BOT_SKILL_ID)) return false

    await writeConfigFile(input.conn, botSkillPath(input.directory), botSkillMarkdown({ directory: input.directory }))

    return true
  } catch {
    return false
  }
}
