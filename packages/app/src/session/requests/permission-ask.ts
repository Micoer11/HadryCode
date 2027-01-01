import type { PermissionRequest, SessionInfo } from "@hadrycode/client/promise"
import type { Data } from "@hadrycode/client/solid"
import { isBotSession } from "@/bots/store"
import { normalizeAgentList } from "@/runtime/server/global-sync/utils"

export type PermissionRuleLike = {
  action: string
  resource: string
  effect: "allow" | "ask" | "deny"
}

/** Mirrors core `Wildcard.match` so the client reads the same agent rules the server evaluates. */
export function permissionWildcardMatches(input: string, pattern: string) {
  const normalized = input.replaceAll("\\", "/")
  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")

  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?"

  const caseInsensitive =
    (typeof navigator === "object" && /Win/i.test(navigator.platform)) ||
    (typeof process !== "undefined" && process.platform === "win32")

  return new RegExp("^" + escaped + "$", caseInsensitive ? "si" : "s").test(normalized)
}

/** Agent rules (global config plus agent definition) followed by the session's own rules, like core merges them. */
export function permissionRulesForSession(
  data: Pick<Data, "location">,
  session: Pick<SessionInfo, "agent" | "location" | "permissions"> | undefined,
): PermissionRuleLike[] {
  if (!session) return []

  const agents = normalizeAgentList(data.location.agent.list({ directory: session.location.directory }) ?? [])
  const agent = agents.find((item) => item.name === session.agent)
  const rules: PermissionRuleLike[] = (agent?.permission ?? []).map((rule) => ({
    action: rule.permission,
    resource: rule.pattern,
    effect: rule.action,
  }))

  rules.push(...(session.permissions ?? []))

  return rules
}

/** Whether the last matching rule for any requested resource is an explicit `ask` (not the no-rule default). */
export function permissionExplicitlyAsks(
  request: Pick<PermissionRequest, "action" | "resources">,
  rules: readonly PermissionRuleLike[],
) {
  return request.resources.some((resource) => {
    const rule = rules.findLast(
      (item) =>
        permissionWildcardMatches(request.action, item.action) && permissionWildcardMatches(resource, item.resource),
    )

    return rule?.effect === "ask"
  })
}

/**
 * Whether a permission request must reach the user even when the app's permission mode would auto-approve it.
 * Bot sessions always ask through the user, and an explicit `ask` rule is a restriction (global config, agent
 * definition, bot mode, or session rules) that the auto-approver must never answer behind the user's back.
 */
export function permissionNeedsUser(input: {
  data: Pick<Data, "location">
  serverKey: string
  request: Pick<PermissionRequest, "action" | "resources">
  session: Pick<SessionInfo, "agent" | "location" | "permissions"> | undefined
  autoApproves: boolean
}) {
  if (isBotSession(input.serverKey, input.session?.agent)) return true
  if (!input.autoApproves) return true
  if (!input.session) return true
  // Agent rules cannot be checked before the location's agent list loads, so do not approve behind their back.
  if (input.data.location.agent.list({ directory: input.session.location.directory }) === undefined) return true

  return permissionExplicitlyAsks(input.request, permissionRulesForSession(input.data, input.session))
}
