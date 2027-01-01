import { describe, expect, test } from "bun:test"
import {
  BOT_LOGOS,
  BOT_TOOLS,
  DEFAULT_BOT_TOOLS,
  MAX_CUSTOM_BOT_LOGO_LENGTH,
  botAgentMarkdown,
  botMarkLogo,
  botPermissionRules,
  botSkillMarkdown,
  unattendedBotPermissionRules,
  botSlug,
  composeBotSystem,
  disabledBotMarkdown,
  isBotAgent,
  isCustomBotLogo,
  metaFromAgent,
  nextBotId,
  normalizeBotLogo,
  parseBotsFile,
  serializeBotsFile,
  stripBotSkills,
  type BotAgentView,
  type BotMeta,
} from "./model"

const baseBot: BotMeta = {
  id: "research-bot",
  name: "Research Bot",
  description: "Researches topics",
  logo: "circle",
  tools: ["read", "webfetch"],
  skills: ["pdf"],
  permissionMode: "auto",
  system: "You are careful.",
  model: { providerID: "hadrycode-free", modelID: "deepseek-v4.1-flash-free" },
  hidden: true,
  steps: 12,
  color: "#6366f1",
  createdAt: 10,
  updatedAt: 20,
}

describe("nextBotId", () => {
  test("slugs names and avoids taken or reserved ids", () => {
    expect(botSlug("  Research Bot! ")).toBe("research-bot")
    expect(nextBotId("Research Bot", [])).toBe("research-bot")
    expect(nextBotId("Research Bot", ["research-bot"])).toBe("research-bot-2")
    expect(nextBotId("Build", [])).toBe("build-2")
    expect(nextBotId("!!!", [])).toBe("bot")
  })
})

describe("bots file", () => {
  test("round-trips metadata and fills defaults for missing fields", () => {
    const parsed = parseBotsFile(serializeBotsFile([baseBot]))
    expect(parsed).toEqual([baseBot])

    const minimal = parseBotsFile(JSON.stringify({ version: 1, bots: [{ id: "helper", name: "Helper" }] }))
    expect(minimal).toEqual([
      {
        id: "helper",
        name: "Helper",
        description: "",
        logo: BOT_LOGOS[0],
        tools: [...DEFAULT_BOT_TOOLS],
        skills: [],
        permissionMode: "ask",
        createdAt: 0,
        updatedAt: 0,
      },
    ])
  })

  test("drops invalid entries and sanitizes unknown tools and options", () => {
    const parsed = parseBotsFile(
      JSON.stringify({
        version: 1,
        bots: [
          { id: "bad id", name: "Bad" },
          { id: "ok", name: "Ok", tools: ["read", "nope", 3], permissionMode: "root", steps: 0, color: "red" },
          { id: "ok", name: "Duplicate" },
          null,
        ],
      }),
    )

    expect(parsed.map((bot) => bot.id)).toEqual(["ok"])
    expect(parsed[0].tools).toEqual(["read"])
    expect(parsed[0].permissionMode).toBe("ask")
    expect(parsed[0].steps).toBeUndefined()
    expect(parsed[0].color).toBeUndefined()
    expect(parseBotsFile("not json")).toEqual([])
    expect(parseBotsFile(undefined)).toEqual([])
  })

  test("normalizes legacy logo ids and keeps valid uploaded logos", () => {
    expect(normalizeBotLogo("spark")).toBe("square")
    expect(normalizeBotLogo("leaf")).toBe("blob")
    expect(normalizeBotLogo("orbit")).toBe("circle")
    expect(normalizeBotLogo("wave")).toBe("cloud")
    expect(normalizeBotLogo("unknown")).toBeUndefined()

    const custom = "data:image/webp;base64,UklGRgAAAABXRUJQ"
    expect(isCustomBotLogo(custom)).toBe(true)
    expect(isCustomBotLogo("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false)
    expect(isCustomBotLogo("data:image/png;base64," + "A".repeat(MAX_CUSTOM_BOT_LOGO_LENGTH))).toBe(false)
    expect(botMarkLogo(custom)).toBe(BOT_LOGOS[0])
    expect(botMarkLogo("flower")).toBe("flower")
    expect(botMarkLogo("orbit")).toBe("circle")
    expect(botMarkLogo("unknown")).toBe(BOT_LOGOS[0])

    const parsed = parseBotsFile(
      JSON.stringify({
        version: 1,
        bots: [
          { id: "custom", name: "Custom", logo: custom },
          { id: "legacy", name: "Legacy", logo: "orbit" },
          { id: "invalid", name: "Invalid", logo: "data:image/png;base64,@@@" },
        ],
      }),
    )
    expect(parsed.map((bot) => [bot.id, bot.logo])).toEqual([
      ["custom", custom],
      ["legacy", "circle"],
      ["invalid", BOT_LOGOS[0]],
    ])

    const roundTrip = parseBotsFile(serializeBotsFile(parsed))
    expect(roundTrip.find((bot) => bot.id === "custom")?.logo).toBe(custom)
  })
})

describe("botPermissionRules", () => {
  test("full access allows everything, then denies disabled tools last", () => {
    const rules = botPermissionRules({ tools: ["read"], permissionMode: "full" })

    expect(rules[0]).toEqual({ action: "*", resource: "*", effect: "allow" })
    expect(rules.slice(1).every((rule) => rule.effect === "deny")).toBe(true)
    expect(rules.filter((rule) => rule.effect === "deny")).toHaveLength(
      BOT_TOOLS.filter((tool) => tool.id !== "read").reduce((count, tool) => count + tool.actions.length, 0),
    )
    expect(rules.at(-1)).toEqual({ action: "experimental_image_generate", resource: "*", effect: "deny" })
    expect(rules.some((rule) => rule.effect === "allow" && rule.action === "edit")).toBe(false)
  })

  test("ask and auto differ only on web tools, with no deny rules when every tool is enabled", () => {
    const all = BOT_TOOLS.map((tool) => tool.id)
    const ask = botPermissionRules({ tools: all, permissionMode: "ask" })
    const auto = botPermissionRules({ tools: all, permissionMode: "auto" })

    expect(ask.some((rule) => rule.effect === "deny")).toBe(false)
    expect(auto.some((rule) => rule.effect === "deny")).toBe(false)
    expect(ask.find((rule) => rule.action === "webfetch")?.effect).toBe("ask")
    expect(auto.find((rule) => rule.action === "webfetch")?.effect).toBe("allow")
    expect(ask.find((rule) => rule.action === "edit")?.effect).toBe("ask")
    expect(ask.find((rule) => rule.action === "read")?.effect).toBe("allow")
    expect(ask.find((rule) => rule.action === "external_directory")?.effect).toBe("ask")
    expect(auto.find((rule) => rule.action === "external_directory")?.effect).toBe("ask")
  })

  test("disabled tools deny every action of the tool after the allow rules", () => {
    const rules = botPermissionRules({ tools: ["read"], permissionMode: "ask" })
    const firstDeny = rules.findIndex((rule) => rule.effect === "deny")
    const lastAllow = rules.findLastIndex((rule) => rule.effect === "allow")

    expect(firstDeny).toBeGreaterThan(lastAllow)
    expect(rules.filter((rule) => rule.effect === "deny").map((rule) => rule.action)).toContain("artifact_delete")
  })

  test("unattended rules turn every ask into a denial and keep full access untouched", () => {
    const ask = unattendedBotPermissionRules({ tools: ["read", "shell"], permissionMode: "ask" })
    const auto = unattendedBotPermissionRules({ tools: ["read", "edit"], permissionMode: "auto" })
    const full = unattendedBotPermissionRules({ tools: ["read"], permissionMode: "full" })

    expect(ask.some((rule) => rule.effect === "ask")).toBe(false)
    expect(ask.find((rule) => rule.action === "shell")?.effect).toBe("deny")
    expect(ask.find((rule) => rule.action === "external_directory")?.effect).toBe("deny")
    expect(auto.find((rule) => rule.action === "edit")?.effect).toBe("deny")
    expect(auto.find((rule) => rule.action === "webfetch")?.effect).toBe("allow")
    expect(full[0]).toEqual({ action: "*", resource: "*", effect: "allow" })
  })
})

describe("bot agent markdown", () => {
  test("writes frontmatter fields, ordered permissions, and the system body", () => {
    const rules = botPermissionRules({ tools: ["read"], permissionMode: "auto" })
    const markdown = botAgentMarkdown({
      description: "Researches topics",
      system: "You are careful.",
      model: { providerID: "hadrycode-free", modelID: "deepseek-v4.1-flash-free", variant: "high" },
      mode: "primary",
      hidden: true,
      color: "#6366f1",
      steps: 16,
      permissions: rules,
    })

    expect(markdown.startsWith("---\n")).toBe(true)
    expect(markdown).toContain('description: "Researches topics"')
    expect(markdown).toContain("mode: primary")
    expect(markdown).toContain("bot: true")
    expect(markdown).toContain("hidden: true")
    expect(markdown).toContain('  providerID: "hadrycode-free"')
    expect(markdown).toContain('  model: "deepseek-v4.1-flash-free"')
    expect(markdown).toContain('  variant: "high"')
    expect(markdown).toContain("steps: 16")
    expect(markdown).toContain('color: "#6366f1"')
    expect(markdown).toContain('permissions:\n  - action: "read"\n    resource: "*"\n    effect: allow')
    expect(markdown).toContain('  - action: "webfetch"\n    resource: "*"\n    effect: allow')
    expect(markdown).toContain('  - action: "edit"\n    resource: "*"\n    effect: ask')
    expect(markdown.trimEnd().endsWith("You are careful.")).toBe(true)
  })

  test("disabled markdown marks the agent disabled so the loader drops it", () => {
    const markdown = disabledBotMarkdown("research-bot")
    expect(markdown).toContain("disabled: true")
    expect(markdown).toContain("mode: primary")
    expect(markdown).toContain('description: "Disabled bot research-bot"')
  })
})

describe("composeBotSystem and stripBotSkills", () => {
  test("round-trips the system prompt with the skills section appended", () => {
    const composed = composeBotSystem("You are careful.", ["pdf", "docs"])
    expect(composed).toContain("## Skills")
    expect(composed).toContain("- pdf\n- docs")
    expect(stripBotSkills(composed, ["pdf", "docs"])).toBe("You are careful.")
    expect(stripBotSkills(composeBotSystem("", ["pdf"]), ["pdf"])).toBe("")
    expect(stripBotSkills("Edited by hand", ["pdf"])).toBe("Edited by hand")
    expect(composeBotSystem("Only body", [])).toBe("Only body")
  })
})

describe("metaFromAgent", () => {
  const agent: BotAgentView = {
    name: "research-bot",
    description: "Agent description",
    mode: "primary",
    prompt: "Agent prompt",
    model: { providerID: "p", modelID: "m" },
    permission: [
      { permission: "read", pattern: "*", action: "allow" },
      { permission: "edit", pattern: "*", action: "deny" },
      { permission: "webfetch", pattern: "*", action: "allow" },
    ],
  }

  test("stored metadata wins and infers missing fields from the agent", () => {
    const stored: BotMeta = {
      ...baseBot,
      description: "",
      system: undefined,
      model: undefined,
      hidden: undefined,
      steps: undefined,
      color: undefined,
    }
    const merged = metaFromAgent(
      {
        ...agent,
        prompt: composeBotSystem("Agent prompt", ["pdf"]),
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
        hidden: true,
        steps: 8,
        color: "#112233",
      },
      stored,
    )

    expect(merged.name).toBe("Research Bot")
    expect(merged.description).toBe("Agent description")
    expect(merged.system).toBe("Agent prompt")
    expect(merged.model).toEqual({ providerID: "p", modelID: "m" })
    expect(merged.hidden).toBe(true)
    expect(merged.steps).toBe(8)
    expect(merged.color).toBe("#112233")
  })

  test("infers tools and permission mode from agent rules when nothing is stored", () => {
    const inferred = metaFromAgent(agent, undefined)
    expect(inferred.id).toBe("research-bot")
    expect(inferred.permissionMode).toBe("auto")
    expect(inferred.tools).not.toContain("edit")
    expect(inferred.tools).toContain("read")
  })
})

describe("isBotAgent", () => {
  test("never treats built-in agents as bots", () => {
    expect(isBotAgent({ name: "build" }, [{ ...baseBot, id: "build" }])).toBe(false)
    expect(isBotAgent({ name: "research-bot" }, [baseBot])).toBe(true)
    expect(isBotAgent({ name: "other" }, { "research-bot": baseBot })).toBe(false)
  })
})

describe("botSkillMarkdown", () => {
  test("documents the config directory with the platform separator", () => {
    const windows = botSkillMarkdown({ directory: "C:\\Users\\me\\.hadrycode\\" })
    expect(windows).toContain("C:\\Users\\me\\.hadrycode\\agents\\<id>.md")
    expect(windows).toContain("C:\\Users\\me\\.hadrycode\\bots.json")

    const unix = botSkillMarkdown({ directory: "/home/me/.hadrycode" })
    expect(unix).toContain("/home/me/.hadrycode/agents/<id>.md")
    expect(unix).toContain("/home/me/.hadrycode/bots.json")
    expect(unix).toContain("deepseek-v4.1-flash-free")
  })

  test("teaches model-picker bots, fixed models, auto-applied permissions, and UI-managed groups", () => {
    const skill = botSkillMarkdown({ directory: "/home/me/.hadrycode" })

    expect(skill).toContain("model picker under `Bots`")
    expect(skill).toContain("groups never override that model")
    expect(skill).toContain("only be changed by editing the bot")
    expect(skill).toContain("automatically, so permissions and features apply at once")
    expect(skill).toContain("Group chats are stored in the app's own data, not in config files")
    expect(skill).toContain("no per-bot model field")
    expect(skill).toContain('<btw to="@Name">short message</btw>')
    expect(skill).toContain("permission requests that would ask become denials")
  })
})
