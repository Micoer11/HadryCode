import { describe, expect, test } from "bun:test"
import type { PermissionRuleset } from "@hadrycode/client/promise"
import type { Data } from "@hadrycode/client/solid"
import { botPermissionRules } from "@/bots/model"
import { syncBotAgents } from "@/bots/store"
import type { Agent } from "@/runtime/server/types"
import {
  permissionExplicitlyAsks,
  permissionNeedsUser,
  permissionRulesForSession,
  permissionWildcardMatches,
} from "./permission-ask"

const rule = (action: string, resource: string, effect: "allow" | "ask" | "deny") => ({ action, resource, effect })

const agent = (name: string, permission: Agent["permission"]): Agent => ({
  name,
  mode: "primary",
  permission,
  options: {},
})

function dataWith(agents: Agent[]) {
  return {
    location: { agent: { list: () => agents } },
  } as unknown as Pick<Data, "location">
}

function session(agentName: string, permissions?: PermissionRuleset) {
  return { agent: agentName, location: { directory: "/project" }, permissions }
}

describe("permissionWildcardMatches", () => {
  test("matches action and resource patterns like core", () => {
    expect(permissionWildcardMatches("edit", "*")).toBe(true)
    expect(permissionWildcardMatches("edit", "edit")).toBe(true)
    expect(permissionWildcardMatches("external_directory", "*")).toBe(true)
    expect(permissionWildcardMatches(".env", "*.env")).toBe(true)
    expect(permissionWildcardMatches("C:\\project\\a.ts", "C:/project/*")).toBe(true)
  })
})

describe("permissionExplicitlyAsks", () => {
  test("only a last matching ask rule counts as an explicit restriction", () => {
    const cases: Array<{
      name: string
      action: string
      resources: string[]
      rules: ReturnType<typeof rule>[]
      expected: boolean
    }> = [
      { name: "no rules falls back to the default ask", action: "edit", resources: ["a.ts"], rules: [], expected: false },
      {
        name: "allow-all then ask shell",
        action: "shell",
        resources: ["rm -rf build"],
        rules: [rule("*", "*", "allow"), rule("shell", "*", "ask")],
        expected: true,
      },
      {
        name: "ask shell then allow-list one command",
        action: "shell",
        resources: ["ls"],
        rules: [rule("shell", "*", "ask"), rule("shell", "ls", "allow")],
        expected: false,
      },
      {
        name: "deny is not an ask",
        action: "edit",
        resources: ["a.ts"],
        rules: [rule("edit", "*", "deny")],
        expected: false,
      },
      {
        name: "rules for another action do not match",
        action: "edit",
        resources: ["a.ts"],
        rules: [rule("*", "*", "allow"), rule("read", "*.env", "ask")],
        expected: false,
      },
      {
        name: "wildcard resource ask",
        action: "read",
        resources: ["/project/.env"],
        rules: [rule("*", "*", "allow"), rule("read", "*.env", "ask")],
        expected: true,
      },
      {
        name: "external directory ask",
        action: "external_directory",
        resources: ["C:/outside/*"],
        rules: [rule("*", "*", "allow"), rule("external_directory", "*", "ask")],
        expected: true,
      },
    ]

    for (const item of cases) {
      expect({
        name: item.name,
        actual: permissionExplicitlyAsks({ action: item.action, resources: item.resources }, item.rules),
      }).toEqual({ name: item.name, actual: item.expected })
    }
  })
})

describe("permissionRulesForSession", () => {
  test("merges agent rules before session rules", () => {
    const data = dataWith([
      agent("build", [
        { permission: "*", pattern: "*", action: "allow" },
        { permission: "shell", pattern: "*", action: "allow" },
      ]),
    ])

    expect(permissionRulesForSession(data, session("build", [rule("shell", "*", "ask")]))).toEqual([
      rule("*", "*", "allow"),
      rule("shell", "*", "allow"),
      rule("shell", "*", "ask"),
    ])
    expect(permissionRulesForSession(data, undefined)).toEqual([])
  })

  test("session rules override earlier agent ask rules in both directions", () => {
    const data = dataWith([
      agent("custom", [
        { permission: "*", pattern: "*", action: "allow" },
        { permission: "edit", pattern: "*", action: "ask" },
        { permission: "shell", pattern: "*", action: "ask" },
      ]),
    ])

    const rules = permissionRulesForSession(data, session("custom", [rule("edit", "*", "deny")]))
    expect(permissionExplicitlyAsks({ action: "edit", resources: ["a.ts"] }, rules)).toBe(false)
    expect(permissionExplicitlyAsks({ action: "shell", resources: ["npm test"] }, rules)).toBe(true)
  })
})

describe("permissionNeedsUser", () => {
  test("keeps full access for unrestricted sessions while surfacing configured restrictions", () => {
    const serverKey = "permission-ask-server"
    const directory = "/project"
    const bot = agent("helper-bot", [])
    bot.permission = botPermissionRules({ tools: ["read", "shell"], permissionMode: "ask" }).map((item) => ({
      permission: item.action,
      pattern: item.resource,
      action: item.effect,
    }))
    syncBotAgents(serverKey, directory, [agent("build", [{ permission: "*", pattern: "*", action: "allow" }]), bot])

    const buildData = dataWith([agent("build", [{ permission: "*", pattern: "*", action: "allow" }])])
    const request = { action: "shell", resources: ["rm -rf build"] }

    // Full access approves a plain request when nothing restricts it.
    expect(
      permissionNeedsUser({
        data: buildData,
        serverKey,
        request,
        session: session("build"),
        autoApproves: true,
      }),
    ).toBe(false)

    // Ask/auto app modes still surface requests.
    expect(
      permissionNeedsUser({
        data: buildData,
        serverKey,
        request,
        session: session("build"),
        autoApproves: false,
      }),
    ).toBe(true)

    // A global or agent rule with an explicit ask effect is a restriction the mode must not override.
    const restrictedData = dataWith([
      agent("build", [
        { permission: "*", pattern: "*", action: "allow" },
        { permission: "shell", pattern: "*", action: "ask" },
      ]),
    ])
    expect(
      permissionNeedsUser({
        data: restrictedData,
        serverKey,
        request,
        session: session("build"),
        autoApproves: true,
      }),
    ).toBe(true)

    // Without a loaded agent list or session, an unrestricted guess is not safe enough to auto-approve.
    const unloadedData = {
      location: { agent: { list: () => undefined } },
    } as unknown as Pick<Data, "location">
    expect(
      permissionNeedsUser({
        data: unloadedData,
        serverKey,
        request,
        session: session("build"),
        autoApproves: true,
      }),
    ).toBe(true)
    expect(
      permissionNeedsUser({
        data: buildData,
        serverKey,
        request,
        session: undefined,
        autoApproves: true,
      }),
    ).toBe(true)

    // Bot sessions always ask through the user, even before their agent rules are loaded.
    const emptyData = dataWith([])
    expect(
      permissionNeedsUser({
        data: emptyData,
        serverKey,
        request,
        session: session("helper-bot"),
        autoApproves: true,
      }),
    ).toBe(true)
  })
})
