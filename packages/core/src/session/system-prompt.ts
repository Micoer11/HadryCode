/// <reference path="../markdown.d.ts" />

export * as SessionSystemPrompt from "./system-prompt.js"

import PROMPT from "./runner/prompt/system.txt"
import MCP_SKILL from "../plugin/skill/mcp.md" with { type: "text" }
import SCHEDULES_SKILL from "../plugin/skill/schedules.md" with { type: "text" }

// Built-in skills embedded in the core system instructions. They stay out of the normal
// available-skills catalog (so the model never has to load them to know their exact tools and
// inputs), while every other skill remains listed there for the skill tool.
export const CORE_SKILLS = ["mcp", "schedules"] as const

const CORE_SKILLS_HEADING = "# Built-in skills embedded in these instructions"

const CORE_SKILLS_TEXT = [
  CORE_SKILLS_HEADING,
  "The two built-in skills below are always part of your system instructions so you know their exact tools, fields, and workflows without loading them. Follow them directly when the user asks to add, remove, or connect an MCP server, or to schedule, remind, or repeat a task; never guess tool names or inputs. Bots are custom agents saved with `bot: true` and their own model, tools, and system prompt; group chats and bots are managed from the app and, on request, through the `hadrycode-bots` skill in the available-skills catalog. A scheduled task can target a bot with `bot`. All other skills remain available through the skill tool.",
  "## Built-in skill `mcp`: add, connect, or remove an MCP server",
  MCP_SKILL.trim(),
  "## Built-in skill `schedules`: scheduled tasks, reminders, and repeated runs",
  SCHEDULES_SKILL.trim(),
].join("\n\n")

export function make(tools: string[]) {
  return render(PROMPT, tools)
}

/** Renders a prompt template without embedding the core skills; used for additive prompt fragments. */
export function renderTemplate(prompt: string, tools: string[]) {
  const instructions: string[] = []
  if (tools.includes("shell")) {
    instructions.push(
      "- Prefer dedicated tools over shell commands; fall back to the shell when a tool cannot do what you need.",
      "- Do not chain shell commands with separators like `echo \"====\";` or `printf '---'`; the output becomes noisy in a way that makes the user's side of the conversation worse.",
    )
  }
  if (tools.includes("write")) {
    instructions.push(
      "- Use the write tool to create files or completely replace their content. Prefer using the edit tool for targeted changes.",
    )
  }
  if (tools.includes("edit")) {
    instructions.push(
      "- Use the edit tool for targeted changes to existing text files. It replaces the exact text in `oldString` with `newString`, and the values must differ. By default, `oldString` must occur exactly once. If it occurs multiple times, include more surrounding context to make it unique or set `replaceAll` to true to replace every occurrence.",
    )
  }
  return prompt.replace("${HADRYCODE_TOOL_GUIDANCE}", instructions.join("\n"))
}

/** Renders a system prompt template with the built-in mcp and schedules skills embedded once. */
export function render(prompt: string, tools: string[]) {
  const rendered = renderTemplate(prompt, tools)
  if (rendered.includes(CORE_SKILLS_HEADING)) return rendered
  return `${rendered}\n\n${CORE_SKILLS_TEXT}`
}
