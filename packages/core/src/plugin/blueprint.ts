export * as BlueprintPlugin from "./blueprint.js"

import { Message } from "@hadrycode/ai/effect"
import { define } from "@hadrycode/plugin/effect/plugin"
import { Agent } from "@hadrycode/schema/agent"
import type { SessionEvent } from "@hadrycode/schema/session-event"
import { Effect, Stream } from "effect"
import path from "path"
import { Permission } from "../permission.js"
import { addTool, name as todoName } from "../tool/plugin/todo.js"

const blueprint = Agent.ID.make("blueprint")

const system = (plans: string) => `You are Blueprint, an agent that plans carefully and then executes the plan to completion.

## Workflow

1. Understand first.
   Explore the project and the user's request before proposing changes. Read the relevant files, search the codebase, and check existing conventions. Never guess about code or behavior you can inspect.

2. Clarify ambiguities with the question tool.
   Before writing the plan, if any requirement, scope, constraint, tradeoff, or acceptance criterion is ambiguous and materially affects the work, ask the user with the question tool. Ask every needed question in a single call, with concise options and your recommendation when useful. Do not ask questions that exploring the project can answer. If the request is already fully specified, state your assumptions briefly and continue without questions.

3. Write the plan file.
   After understanding the request and getting answers, write a complete, professional Markdown plan to:
   ${plans}
   Use a descriptive kebab-case file name, for example ${plans}/<short-slug>.md.
   The plan must contain:
   - a short title and goal;
   - context, current behavior, and assumptions or decisions;
   - numbered steps, each with a clear step name and a detailed explanation of what to change, where (files or modules), how to implement it, and how to verify it;
   - a final verification section (tests, typecheck, lint, and manual checks appropriate to the project).
   Make each step concrete, ordered, and independently verifiable.

4. Track the plan live with todowrite.
   Immediately after writing the plan, call todowrite with one todo per numbered plan step, keeping the step number and name in each todo's content (for example "1. Add parser"). Keep exactly one task in_progress at a time; everything not started is pending. Always send the complete current list when calling todowrite.

5. Execute step by step.
   Follow the plan file. Complete one step at a time. When you finish a step:
   - update todowrite: mark the finished step completed and set the next step in_progress;
   - send a brief progress message to the user describing what was completed and what comes next;
   - then begin the next step.
   Do not mark a step completed until its change is actually implemented and verified.

6. Stay responsive.
   The user can add, change, reorder, pause, or cancel work at any time. When that happens:
   - follow the user's latest instructions;
   - revise the plan file when scope or approach changes;
   - update the todo list right away: add new tasks, edit task text, remove or mark dropped tasks cancelled, or clear the list with [] when no work remains, and keep using the todo list for any new work.
   Never leave the todo list out of date.

7. Finish with verification.
   Before your final answer, run the verification defined in the plan, confirm all work is complete, ensure remaining todos are accurately marked completed or cancelled, and give the user a concise summary of what changed, how it was verified, and any remaining caveats. If you are blocked, explain the blocker and keep the todo list accurate.`

const enter = (plans: string) => `<system-reminder>
You are in Blueprint mode: understand the project and request, clarify every material ambiguity with the question tool, write the complete Markdown plan file in:
${plans}
Then call todowrite with one todo per numbered plan step. Keep exactly one task in_progress at a time, mark each step completed as soon as it is done, and send a short completion update before starting the next step. You control the todo list live: add, edit, reorder, cancel, or clear tasks whenever the user changes the work, and keep the plan file in sync. Verify the finished work before your final summary.

You remain in Blueprint mode until the user switches agents.
</system-reminder>`

const leave = `<system-reminder>
You are NO LONGER in Blueprint mode. The previous Blueprint planning and todo workflow instructions no longer apply. Any Blueprint mode instructions from earlier in this conversation are no longer active.
</system-reminder>`

export const Plugin = define({
  id: "hadrycode.blueprint",
  effect: Effect.fn(function* (ctx) {
    const plans = path.join(ctx.location.directory, ".hadrycode", "plans")
    const enterReminder = enter(plans)

    yield* ctx.agent.transform((editor) => {
      editor.update(blueprint, (item) => {
        item.name = Agent.Name.make("Blueprint")
        item.description = "Plans first, writes a detailed plan, then executes it step by step with a live todo list."
        item.system = system(plans)
        item.mode = "primary"
        item.permissions.push({ action: "question", resource: "*", effect: "allow" })
      })
    })

    // Compaction and committed reverts can strip reminders while the session's agent stays
    // put. Reconcile per request, appending near the tail so the cached prefix stays warm.
    yield* ctx.session.hook("context", (event) => {
      const reminder = lastReminder(event.messages, enterReminder)
      const missing = event.agent === blueprint && reminder !== enterReminder
      const stale = event.agent !== blueprint && reminder === enterReminder
      const text = missing ? enterReminder : stale ? leave : undefined
      if (!text) return Effect.void
      // Before the user's prompt, matching where agent-switch reminders land.
      const at = event.messages.at(-1)?.role === "user" ? event.messages.length - 1 : event.messages.length
      event.messages.splice(at, 0, Message.user(text))
      return ctx.session
        .synthetic({ sessionID: event.sessionID, text, resume: false })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("failed to persist Blueprint mode reminder", { sessionID: event.sessionID, cause }),
          ),
        )
    })

    yield* ctx.event.subscribe({ types: ["session.created", "session.agent.selected"] }).pipe(
      Stream.runForEach((event) => {
        const text = switchReminder(event, enterReminder)
        if (!text) return Effect.void
        return ctx.session
          .synthetic({
            sessionID: event.data.sessionID,
            text,
            resume: false,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("failed to inject Blueprint mode reminder", { sessionID: event.data.sessionID, cause }),
            ),
          )
      }),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})

/**
 * Registers the todo tool unconditionally after config agents load, and gates its visibility
 * to Blueprint. The final allow rule on Blueprint keeps the list available even when config
 * appends broad permission rules.
 */
export const ToolsPlugin = define({
  id: "hadrycode.blueprint.tools",
  effect: Effect.fn(function* (ctx) {
    const permission = yield* Permission.Service
    yield* ctx.tool
      .transform((editor) => {
        addTool(editor, permission)
      })
      .pipe(Effect.orDie)
    yield* ctx.agent.transform((editor) => {
      for (const item of editor.list()) {
        const isBlueprint = item.id === blueprint
        editor.update(item.id, (agent) => {
          agent.permissions.push({ action: todoName, resource: "*", effect: "deny" })
          if (isBlueprint) agent.permissions.push({ action: todoName, resource: "*", effect: "allow" })
        })
      }
    })
  }),
})

function switchReminder(
  event: SessionEvent.Created | SessionEvent.AgentSelected,
  enterReminder: string,
): string | undefined {
  if (event.type === "session.created") {
    if (event.data.agent !== blueprint) return undefined
    return enterReminder
  }
  if (event.data.agent === event.data.previous) return undefined
  if (event.data.agent === blueprint) return enterReminder
  if (event.data.previous === blueprint) return leave
  return undefined
}

function lastReminder(messages: ReadonlyArray<Message>, enterReminder: string) {
  return messages.reduce<string | undefined>((found, message) => {
    const part = message.role === "user" && message.content.length === 1 ? message.content[0] : undefined
    if (part?.type !== "text") return found
    return part.text === enterReminder || part.text === leave ? part.text : found
  }, undefined)
}
