// TODO: Keep additional network capabilities inside Schema and Protocol as the client grows; /effect must never import
// Core or Server. Preserve these datatype exports so internal model reorganizations do not require caller migrations.
import type { Effect } from "effect"
import type { HadryCode } from "./client.js"

export * from "./generated/index"
export { HadryCode } from "./client.js"
export type {
  AgentApi,
  AppApi,
  CommandApi,
  ConfigApi,
  EventApi,
  IntegrationApi,
  ModelApi,
  PluginApi,
  ProviderApi,
  ReferenceApi,
  RpcApi,
  RpcClient,
  WebSearchApi,
  SessionApi,
  SkillApi,
} from "./api.js"
export { Agent } from "@hadrycode/schema/agent"
export { Command } from "@hadrycode/schema/command"
export { Config } from "@hadrycode/schema/config"
export { Credential } from "@hadrycode/schema/credential"
export { Event } from "@hadrycode/schema/event"
export { EventLog } from "@hadrycode/schema/event-log"
export { FileSystem } from "@hadrycode/schema/filesystem"
export { Form } from "@hadrycode/schema/form"
export { Integration } from "@hadrycode/schema/integration"
export { Location } from "@hadrycode/schema/location"
export { Model } from "@hadrycode/schema/model"
export { Permission } from "@hadrycode/schema/permission"
export { PermissionSaved } from "@hadrycode/schema/permission-saved"
export { Project } from "@hadrycode/schema/project"
export { Worktree } from "@hadrycode/schema/worktree"
export { Vcs } from "@hadrycode/schema/vcs"
export { Provider } from "@hadrycode/schema/provider"
export { Pty } from "@hadrycode/schema/pty"
export { Question } from "@hadrycode/schema/question"
export { Reference } from "@hadrycode/schema/reference"
export { WebSearch } from "@hadrycode/schema/websearch"
export { AbsolutePath, RelativePath } from "@hadrycode/schema/schema"
export { Session } from "@hadrycode/schema/session"
export { SessionInbox } from "@hadrycode/schema/session-inbox"
export { SessionMessage } from "@hadrycode/schema/session-message"
export { Skill } from "@hadrycode/schema/skill"
export { Prompt } from "@hadrycode/schema/prompt"
export { PromptInput } from "@hadrycode/schema/prompt-input"
export type { HadryCodeEvent } from "@hadrycode/protocol/groups/event"
export type HadryCodeClient = Effect.Success<ReturnType<typeof HadryCode.make>>
