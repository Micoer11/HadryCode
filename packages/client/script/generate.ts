import { NodeFileSystem } from "@effect/platform-node"
import { compile, emitEffectImported, emitEffectShape, emitPromise, write } from "@hadrycode/httpapi-codegen"
import {
  ClientApi,
  clientNamespace,
  effectOmitEndpoints,
  groupNames,
  promiseOmitEndpoints,
} from "@hadrycode/protocol/client"
import { Agent } from "@hadrycode/schema/agent"
import { Artifact } from "@hadrycode/schema/artifact"
import { Command } from "@hadrycode/schema/command"
import { Config } from "@hadrycode/schema/config"
import { Credential } from "@hadrycode/schema/credential"
import { Event } from "@hadrycode/schema/event"
import { EventLog } from "@hadrycode/schema/event-log"
import { FileDiff } from "@hadrycode/schema/file-diff"
import { FileSystem } from "@hadrycode/schema/filesystem"
import { Form } from "@hadrycode/schema/form"
import { Generate } from "@hadrycode/schema/generate"
import { Instruction } from "@hadrycode/schema/instruction"
import { InstructionEntry } from "@hadrycode/schema/instruction-entry"
import { Integration } from "@hadrycode/schema/integration"
import { Location } from "@hadrycode/schema/location"
import { Mcp } from "@hadrycode/schema/mcp"
import { Model } from "@hadrycode/schema/model"
import { Money } from "@hadrycode/schema/money"
import { Permission } from "@hadrycode/schema/permission"
import { PermissionSaved } from "@hadrycode/schema/permission-saved"
import { Plugin } from "@hadrycode/schema/plugin"
import { Project } from "@hadrycode/schema/project"
import { Worktree } from "@hadrycode/schema/worktree"
import { AgentAttachment, FileAttachment, Prompt, PromptMention } from "@hadrycode/schema/prompt"
import { PromptInput } from "@hadrycode/schema/prompt-input"
import { Provider } from "@hadrycode/schema/provider"
import { ProviderUsage } from "@hadrycode/schema/provider-usage"
import { Pty } from "@hadrycode/schema/pty"
import { PtyTicket } from "@hadrycode/schema/pty-ticket"
import { Question } from "@hadrycode/schema/question"
import { Reference } from "@hadrycode/schema/reference"
import { AbsolutePath, RelativePath } from "@hadrycode/schema/schema"
import { Schedule } from "@hadrycode/schema/schedule"
import { Session } from "@hadrycode/schema/session"
import { SessionMessage } from "@hadrycode/schema/session-message"
import { SessionInbox } from "@hadrycode/schema/session-inbox"
import { Shell } from "@hadrycode/schema/shell"
import { Skill } from "@hadrycode/schema/skill"
import { Snapshot } from "@hadrycode/schema/snapshot"
import { UsageLimits } from "@hadrycode/schema/usage-limits"
import { Vcs } from "@hadrycode/schema/vcs"
import { WebSearch } from "@hadrycode/schema/websearch"
import { Workspace } from "@hadrycode/schema/workspace"
import { Effect, Schema } from "effect"
import { fileURLToPath } from "url"

const promiseContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: promiseOmitEndpoints,
  namespace: clientNamespace,
  aliases: true,
})
const effectContract = compile(ClientApi, {
  groupNames,
  omitEndpoints: effectOmitEndpoints,
  namespace: clientNamespace,
  aliases: true,
})
const effectTypeReferences = [
  ...namespaceTypes("Agent", "@hadrycode/schema/agent", Agent),
  ...namespaceTypes("Artifact", "@hadrycode/schema/artifact", Artifact),
  ...namespaceTypes("Command", "@hadrycode/schema/command", Command),
  ...namespaceTypes("Config", "@hadrycode/schema/config", Config),
  ...namespaceTypes("Credential", "@hadrycode/schema/credential", Credential),
  ...namespaceTypes("Event", "@hadrycode/schema/event", Event),
  ...namespaceTypes("EventLog", "@hadrycode/schema/event-log", EventLog),
  ...namespaceTypes("FileDiff", "@hadrycode/schema/file-diff", FileDiff),
  ...namespaceTypes("FileSystem", "@hadrycode/schema/filesystem", FileSystem),
  ...namespaceTypes("Form", "@hadrycode/schema/form", Form),
  ...namespaceTypes("Generate", "@hadrycode/schema/generate", Generate),
  ...namespaceTypes("Instruction", "@hadrycode/schema/instruction", Instruction),
  ...namespaceTypes("InstructionEntry", "@hadrycode/schema/instruction-entry", InstructionEntry),
  ...namespaceTypes("Integration", "@hadrycode/schema/integration", Integration),
  typeReference("Location.PublicRef", "@hadrycode/schema/location", Location.PublicRef),
  typeReference("Location.PublicInfo", "@hadrycode/schema/location", Location.PublicInfo),
  ...namespaceTypes("Mcp", "@hadrycode/schema/mcp", Mcp),
  ...namespaceTypes("Model", "@hadrycode/schema/model", Model),
  ...namespaceTypes("Money", "@hadrycode/schema/money", Money),
  ...namespaceTypes("Permission", "@hadrycode/schema/permission", Permission),
  ...namespaceTypes("PermissionSaved", "@hadrycode/schema/permission-saved", PermissionSaved),
  ...namespaceTypes("Plugin", "@hadrycode/schema/plugin", Plugin),
  ...namespaceTypes("Project", "@hadrycode/schema/project", Project),
  ...namespaceTypes("Worktree", "@hadrycode/schema/worktree", Worktree),
  ...namespaceTypes("PromptInput", "@hadrycode/schema/prompt-input", PromptInput),
  ...namespaceTypes("Provider", "@hadrycode/schema/provider", Provider),
  ...namespaceTypes("ProviderUsage", "@hadrycode/schema/provider-usage", ProviderUsage),
  ...namespaceTypes("Pty", "@hadrycode/schema/pty", Pty),
  ...namespaceTypes("PtyTicket", "@hadrycode/schema/pty-ticket", PtyTicket),
  ...namespaceTypes("Question", "@hadrycode/schema/question", Question),
  ...namespaceTypes("Reference", "@hadrycode/schema/reference", Reference),
  ...namespaceTypes("Schedule", "@hadrycode/schema/schedule", Schedule),
  ...namespaceTypes("Session", "@hadrycode/schema/session", Session),
  ...namespaceTypes("SessionMessage", "@hadrycode/schema/session-message", SessionMessage),
  ...namespaceTypes("SessionInbox", "@hadrycode/schema/session-inbox", SessionInbox),
  ...namespaceTypes("Shell", "@hadrycode/schema/shell", Shell),
  ...namespaceTypes("Skill", "@hadrycode/schema/skill", Skill),
  ...namespaceTypes("Snapshot", "@hadrycode/schema/snapshot", Snapshot),
  ...namespaceTypes("UsageLimits", "@hadrycode/schema/usage-limits", UsageLimits),
  ...namespaceTypes("Vcs", "@hadrycode/schema/vcs", Vcs),
  ...namespaceTypes("WebSearch", "@hadrycode/schema/websearch", WebSearch),
  ...namespaceTypes("Workspace", "@hadrycode/schema/workspace", Workspace),
  typeReference("Prompt", "@hadrycode/schema/prompt", Prompt),
  typeReference("PromptMention", "@hadrycode/schema/prompt", PromptMention),
  typeReference("FileAttachment", "@hadrycode/schema/prompt", FileAttachment),
  typeReference("AgentAttachment", "@hadrycode/schema/prompt", AgentAttachment),
  typeReference("AbsolutePath", "@hadrycode/schema/schema", AbsolutePath),
  typeReference("RelativePath", "@hadrycode/schema/schema", RelativePath),
]

await Effect.runPromise(
  Effect.all(
    [
      write(
        emitPromise(promiseContract, {
          mutableOutputs: true,
        }),
        fileURLToPath(new URL("../src/promise/generated", import.meta.url)),
      ),
      write(
        emitEffectImported(effectContract, {
          module: "../../contract",
          api: "ClientApi",
          shapeModule: "../api/api.js",
        }),
        fileURLToPath(new URL("../src/effect/generated", import.meta.url)),
      ),
      write(
        emitEffectShape(effectContract, {
          typeReferences: effectTypeReferences,
          outputTypes: {
            "event.subscribe": {
              name: "HadryCodeEvent",
              import: 'import type { HadryCodeEvent } from "@hadrycode/protocol/groups/event"',
            },
          },
        }),
        fileURLToPath(new URL("../src/effect/api", import.meta.url)),
      ),
    ],
    { concurrency: 3, discard: true },
  ).pipe(Effect.provide(NodeFileSystem.layer)),
)

function namespaceTypes(namespace: string, module: string, values: object) {
  return Object.entries(values).flatMap(([name, schema]) =>
    Schema.isSchema(schema) ? [typeReference(`${namespace}.${name}`, module, schema)] : [],
  )
}

function typeReference(name: string, module: string, schema: Schema.Top) {
  return {
    schema,
    name,
    import: `import type { ${name.split(".")[0]} } from ${JSON.stringify(module)}`,
  }
}
