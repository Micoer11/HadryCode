import { expect, test } from "bun:test"
import { SessionSystemPrompt } from "@hadrycode/core/session/system-prompt"

test("renders the default system prompt instructions", () => {
  const prompt = SessionSystemPrompt.make(["edit", "read", "shell"])
  expect(prompt).not.toContain("${HADRYCODE_TOOL_GUIDANCE}")
  expect(prompt).toContain("Use the edit tool for targeted changes to existing text files")
  // Built-in mcp and schedules skills travel inside the core system instructions so models
  // always know their exact tools and inputs instead of hallucinating them.
  expect(prompt).toContain("Call `hadrycode_mcp_add`")
  expect(prompt).toContain("Call `hadrycode_schedule_create`")
})

test("embeds the built-in skills once and keeps template rendering free of them", () => {
  const template = "Base template\n${HADRYCODE_TOOL_GUIDANCE}"
  const rendered = SessionSystemPrompt.render(template, ["shell"])
  expect(rendered.match(/# Built-in skills embedded in these instructions/g)).toHaveLength(1)
  expect(SessionSystemPrompt.render(rendered, ["shell"])).toBe(rendered)
  expect(SessionSystemPrompt.renderTemplate(template, ["shell"])).not.toContain("Built-in skills")
})
