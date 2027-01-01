import { describe, expect } from "bun:test"
import { AppNodeBuilder } from "@hadrycode/core/effect/app-node-builder"
import { Config } from "@hadrycode/core/config"
import { Document, Info } from "@hadrycode/schema/config"
import { Effect, Layer, Stream } from "effect"
import { SkillPlugin } from "@hadrycode/core/plugin/skill"
import { Skill } from "@hadrycode/core/skill"
import { testEffect } from "../lib/effect"
import { host } from "./host"

const it = testEffect(AppNodeBuilder.build(Skill.node))
const config = (plugins: Info["plugins"] = []) =>
  Layer.succeed(
    Config.Service,
    Config.Service.of({
      entries: () => Effect.succeed([new Document({ type: "document", info: new Info({ plugins }) })]),
      changes: () => Stream.never,
    }),
  )

describe("SkillPlugin.Plugin", () => {
  it.effect("registers built-in skills", () =>
    Effect.gen(function* () {
      const skill = yield* Skill.Service
      yield* SkillPlugin.Plugin.effect(
        host({
          app: { name: "test", version: "1.2.3", channel: "beta" },
          skill: {
            list: () => Effect.die("unused skill.list"),
            transform: skill.transform,
            reload: skill.reload,
          },
        }),
      ).pipe(Effect.provide(config()))
      const skills = yield* skill.list()
      const report = skills.find((item) => item.id === "report")

      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "hadrycode",
          name: "HadryCode",
          description: expect.stringContaining("any question about HadryCode itself"),
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "report",
          name: "Report",
          description: expect.stringContaining("HadryCode issue"),
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "base",
          name: "Base",
          description: expect.stringContaining("coding or file task"),
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "capabilities",
          name: "HadryCode Capabilities",
          description: expect.stringContaining("schedule a prompt for later"),
          path: "/builtin/capabilities.md",
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "add-skill",
          name: "Add a Skill",
          description: expect.stringContaining("reusable workflow saved as a skill"),
          path: "/builtin/add-skill.md",
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "mcp",
          name: "Add an MCP Server",
          description: expect.stringContaining("add, remove, or connect an MCP server"),
          path: "/builtin/mcp.md",
        }),
      )
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "schedules",
          name: "Scheduled Tasks",
          description: expect.stringContaining("every interval, a cron job"),
          path: "/builtin/schedules.md",
        }),
      )
      const base = skills.find((item) => item.id === "base")
      expect(base?.content).toContain("## Paths")
      expect(base?.content).toContain("Verify and report")
      const capabilities = skills.find((item) => item.id === "capabilities")
      expect(capabilities?.content).toContain("## When to use each skill")
      expect(capabilities?.content).toContain("`add-skill`")
      expect(capabilities?.content).toContain("`mcp`")
      expect(capabilities?.content).toContain("`schedules`")
      const addSkill = skills.find((item) => item.id === "add-skill")
      expect(addSkill?.content).toContain("hadrycode_skill_add")
      expect(addSkill?.content).toContain("## Supporting files")
      const mcp = skills.find((item) => item.id === "mcp")
      expect(mcp?.content).toContain("hadrycode_mcp_add")
      expect(mcp?.content).toContain("Remote servers use OAuth by default")
      const schedules = skills.find((item) => item.id === "schedules")
      expect(schedules?.content).toContain("hadrycode_schedule_create")
      expect(schedules?.content).toContain("## Mapping requests")
      expect(report?.content).toContain("- HadryCode version: 1.2.3")
      expect(report?.content).toContain("- install/channel: beta")
    }),
  )

  it.effect("reports canonical configured plugin sources with existing labels and ordering", () =>
    Effect.gen(function* () {
      const skill = yield* Skill.Service
      yield* SkillPlugin.Plugin.effect(
        host({
          skill: {
            list: () => Effect.die("unused skill.list"),
            transform: skill.transform,
            reload: skill.reload,
          },
        }),
      )
      const report = (yield* skill.list()).find((item) => item.id === "report")
      expect(report?.content).toContain("- Active plugins: -disabled, local.ts, package-plugin, package-plugin")
    }).pipe(
      Effect.provide(
        config([
          "package-plugin",
          "-disabled",
          "local.ts",
          { package: "package-plugin", options: { enabled: true } },
        ]),
      ),
    ),
  )
})
