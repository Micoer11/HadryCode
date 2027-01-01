import { describe, expect } from "bun:test"
import { Message } from "@hadrycode/ai/effect"
import { DateTime, Effect, Stream, Types } from "effect"
import type { SessionContext } from "@hadrycode/plugin/effect/session"
import { Agent } from "@hadrycode/core/agent"
import { BlueprintPlugin } from "@hadrycode/core/plugin/blueprint"
import { Permission } from "@hadrycode/core/permission"
import { Provider } from "@hadrycode/core/provider"
import { Model } from "@hadrycode/core/model"
import { Project } from "@hadrycode/core/project"
import { Session } from "@hadrycode/core/session"
import { SessionEvent } from "@hadrycode/core/session/event"
import { SessionInbox } from "@hadrycode/core/session/inbox"
import { SessionMessage } from "@hadrycode/core/session/message"
import { Location } from "@hadrycode/core/location"
import { Event } from "@hadrycode/schema/event"
import { TodoTool } from "@hadrycode/core/tool/plugin/todo"
import type { Tool } from "@hadrycode/core/tool"
import path from "path"
import { it } from "../lib/effect"
import { permissionService } from "../lib/permission"
import { host } from "./host"

const sessionID = Session.ID.make("ses_blueprint_test")
const blueprint = Agent.ID.make("blueprint")
const build = Agent.ID.make("build")
const plan = Agent.ID.make("plan")
const workspace = host().location.directory
const plans = path.join(workspace, ".hadrycode", "plans")

const agentSelected = (agent: Agent.ID, previous: Agent.ID): SessionEvent.AgentSelected => ({
  id: Event.ID.create(),
  created: 0,
  durable: { aggregateID: sessionID, seq: Event.Seq.make(0), version: Event.Version.make(1) },
  type: "session.agent.selected",
  data: { sessionID, agent, previous },
})

const sessionCreated = (agent: Agent.ID): SessionEvent.Created => ({
  id: Event.ID.create(),
  created: 0,
  durable: { aggregateID: sessionID, seq: Event.Seq.make(0), version: Event.Version.make(1) },
  type: "session.created",
  data: {
    sessionID,
    projectID: Project.ID.global,
    location: Location.Ref.make({ directory: workspace }),
    slug: "blueprint-test",
    agent,
    version: "1",
  },
})

/** Runs the blueprint agent plugin against stubbed domains, capturing reminders and the context hook. */
const run = Effect.fnUntraced(function* (
  events: ReadonlyArray<SessionEvent.Created | SessionEvent.AgentSelected> = [],
) {
  const persisted = new Array<string>()
  let contextHook: ((input: SessionContext) => Effect.Effect<void>) | undefined
  const defaults = Agent.Info.default(blueprint)
  const blueprintAgent = {
    ...defaults,
    permissions: [...defaults.permissions],
  } satisfies Types.DeepMutable<Agent.Info>
  yield* BlueprintPlugin.Plugin.effect(
    host({
      location: new Location.Info({
        directory: workspace,
        project: {
          id: Project.ID.global,
          directory: workspace,
          canonical: workspace,
        },
      }),
      agent: {
        get: () => Effect.die("unused agent.get"),
        list: () => Effect.die("unused agent.list"),
        reload: () => Effect.die("unused agent.reload"),
        transform: (callback) => {
          callback({
            list: () => [blueprintAgent],
            get: (id) => (id === blueprint ? blueprintAgent : undefined),
            default: () => {},
            update: (id, update) => {
              if (id === blueprint) update(blueprintAgent)
            },
            remove: () => {},
          })
          return Effect.succeed({ dispose: Effect.void })
        },
      },
      tool: {
        transform: () => Effect.die("unused tool.transform"),
        reload: () => Effect.die("unused tool.reload"),
        list: () => Effect.die("unused tool.list"),
        hook: () => Effect.die("unused tool.hook"),
      },
      event: { subscribe: () => Stream.fromIterable(events) },
      session: {
        hook: (name, callback) => {
          if (name === "context") contextHook = callback as (input: SessionContext) => Effect.Effect<void>
          return Effect.succeed({ dispose: Effect.void })
        },
        synthetic: (input) => {
          persisted.push(input.text)
          return Effect.succeed(
            SessionInbox.Synthetic.make({
              id: SessionMessage.ID.make("msg_blueprint_test"),
              sessionID,
              time: { created: DateTime.makeUnsafe(0) },
              type: "synthetic",
              payload: { text: input.text },
              delivery: "steer",
            }),
          )
        },
      },
    }),
  )
  if (!contextHook) return yield* Effect.die("blueprint plugin did not register a context hook")
  return { persisted, contextHook, blueprintAgent }
})

const settle = (persisted: ReadonlyArray<string>, expected: number, remaining = 1000): Effect.Effect<void, Error> =>
  Effect.gen(function* () {
    if (persisted.length >= expected) return
    if (remaining === 0) {
      return yield* Effect.fail(new Error(`Timed out waiting for ${expected} reminders, saw ${persisted.length}`))
    }
    yield* Effect.promise(() => Bun.sleep(1))
    yield* settle(persisted, expected, remaining - 1)
  })

const request = (agent: Agent.ID, messages: Array<Message>): SessionContext => ({
  sessionID,
  agent,
  model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test") },
  system: [],
  messages,
  tools: {},
  options: {},
})

const reminders = Effect.gen(function* () {
  const blueprintRun = yield* run()
  yield* blueprintRun.contextHook(request(blueprint, []))
  const buildRun = yield* run()
  yield* buildRun.contextHook(request(build, [Message.user(blueprintRun.persisted[0]!)]))
  return { enter: blueprintRun.persisted[0]!, leave: buildRun.persisted[0]! }
})

describe("blueprint agent plugin", () => {
  it.effect("defines a primary Blueprint agent with a plan-first workflow and question access", () =>
    Effect.gen(function* () {
      const { blueprintAgent } = yield* run()
      expect(blueprintAgent.name).toBe("Blueprint")
      expect(blueprintAgent.mode).toBe("primary")
      expect(blueprintAgent.system).toContain(plans)
      expect(blueprintAgent.system).toContain("question tool")
      expect(blueprintAgent.system).toContain("todowrite")
      expect(blueprintAgent.system).toContain("exactly one task in_progress")
      expect(Permission.evaluate("question", "*", blueprintAgent.permissions).effect).toBe("allow")
    }),
  )

  it.effect("injects enter and leave reminders on agent switches and session creation", () =>
    Effect.gen(function* () {
      const { persisted } = yield* run([
        sessionCreated(blueprint),
        sessionCreated(build),
        agentSelected(build, blueprint),
        agentSelected(blueprint, build),
      ])
      yield* settle(persisted, 3)
      expect(persisted[0]).toContain("You are in Blueprint mode")
      expect(persisted[0]).toContain(plans)
      expect(persisted[0]).toContain("exactly one task in_progress")
      expect(persisted[1]).toContain("NO LONGER in Blueprint mode")
      expect(persisted[2]).toContain("You are in Blueprint mode")
    }),
  )

  it.effect("reconciles a missing enter reminder into the request and persists it", () =>
    Effect.gen(function* () {
      const { persisted, contextHook } = yield* run()
      const messages = [Message.user("what mode are you in?")]
      yield* contextHook(request(blueprint, messages))
      expect(messages).toHaveLength(2)
      const first = messages[0]?.content[0]
      expect(first?.type === "text" && first.text).toContain("You are in Blueprint mode")
      expect(persisted).toHaveLength(1)
    }),
  )

  it.effect("does nothing when the transcript already has a live enter reminder", () =>
    Effect.gen(function* () {
      const { enter } = yield* reminders
      const { persisted, contextHook } = yield* run()
      const messages = [Message.user(enter), Message.user("hello")]
      yield* contextHook(request(blueprint, messages))
      expect(messages).toHaveLength(2)
      expect(persisted).toHaveLength(0)
    }),
  )

  it.effect("reconciles a stale enter reminder with a leave reminder", () =>
    Effect.gen(function* () {
      const { enter } = yield* reminders
      const { persisted, contextHook } = yield* run()
      const messages = [Message.user(enter), Message.user("ok implement it")]
      yield* contextHook(request(build, messages))
      expect(messages).toHaveLength(3)
      const middle = messages[1]?.content[0]
      expect(middle?.type === "text" && middle.text).toContain("NO LONGER in Blueprint mode")
      expect(persisted).toHaveLength(1)
    }),
  )

  it.effect("does nothing for non-blueprint sessions without blueprint history", () =>
    Effect.gen(function* () {
      const { persisted, contextHook } = yield* run()
      const messages = [Message.user("hello")]
      yield* contextHook(request(plan, messages))
      expect(messages).toHaveLength(1)
      expect(persisted).toHaveLength(0)
    }),
  )
})

describe("blueprint tools plugin", () => {
  const runTools = Effect.fnUntraced(function* (
    options: { disabledBlueprint?: boolean; configPermissions?: Permission.Ruleset } = {},
  ) {
    const registered: Tool.Info[] = []
    const agents = new Map<Agent.ID, Types.DeepMutable<Agent.Info>>()
    for (const id of options.disabledBlueprint ? [build, plan] : [build, plan, blueprint]) {
      const defaults = Agent.Info.default(id)
      agents.set(id, {
        ...defaults,
        id,
        permissions: [...defaults.permissions, ...(options.configPermissions ?? [])],
      })
    }
    const toolEditor: Tool.Editor = {
      list: () => [],
      get: () => undefined,
      namespace: () => {},
      add: (tool) => {
        registered.push(tool)
      },
      update: () => {},
      remove: () => {},
    }
    const agentEditor: Agent.Editor = {
      list: () => Array.from(agents.values()),
      get: (id) => agents.get(id),
      default: () => {},
      // Mirrors the real editor, which creates missing agents on update.
      update: (id, update) => {
        const current = agents.get(id) ?? (Agent.Info.default(id) as Types.DeepMutable<Agent.Info>)
        agents.set(id, current)
        update(current)
        current.id = id
      },
      remove: (id) => {
        agents.delete(id)
      },
    }
    yield* BlueprintPlugin.ToolsPlugin.effect(
      host({
        agent: {
          get: () => Effect.die("unused agent.get"),
          list: () => Effect.die("unused agent.list"),
          reload: () => Effect.die("unused agent.reload"),
          transform: (callback) => {
            callback(agentEditor)
            return Effect.succeed({ dispose: Effect.void })
          },
        },
        tool: {
          transform: (callback) => {
            callback(toolEditor)
            return Effect.succeed({ dispose: Effect.void })
          },
          reload: () => Effect.die("unused tool.reload"),
          list: () => Effect.die("unused tool.list"),
          hook: () => Effect.die("unused tool.hook"),
        },
      }),
    ).pipe(Effect.provideService(Permission.Service, permissionService()))
    return { registered, agents }
  })

  it.effect("registers todowrite and gates it to Blueprint last, even after broad config rules", () =>
    Effect.gen(function* () {
      const { registered, agents } = yield* runTools({
        configPermissions: [
          { action: TodoTool.name, resource: "*", effect: "allow" },
          { action: "*", resource: "*", effect: "allow" },
        ],
      })
      expect(registered.map((tool) => tool.name)).toEqual([TodoTool.name])
      expect(Permission.evaluate(TodoTool.name, "*", agents.get(blueprint)!.permissions).effect).toBe("allow")
      expect(Permission.evaluate(TodoTool.name, "*", agents.get(build)!.permissions).effect).toBe("deny")
      expect(Permission.evaluate(TodoTool.name, "*", agents.get(plan)!.permissions).effect).toBe("deny")
    }),
  )

  it.effect("does not recreate a disabled Blueprint agent", () =>
    Effect.gen(function* () {
      const { agents } = yield* runTools({ disabledBlueprint: true })
      expect(agents.has(blueprint)).toBe(false)
      expect(Permission.evaluate(TodoTool.name, "*", agents.get(build)!.permissions).effect).toBe("deny")
    }),
  )
})
