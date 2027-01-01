import { Agent } from "@hadrycode/core/agent"
import { Artifact } from "@hadrycode/core/artifact"
import { AISDK } from "@hadrycode/core/aisdk"
import { Command } from "@hadrycode/core/command"
import { Config } from "@hadrycode/core/config"
import { Credential } from "@hadrycode/core/credential"
import { Database } from "@hadrycode/core/database/database"
import { Environment } from "@hadrycode/core/environment/index"
import { FileAccess } from "@hadrycode/core/file-access"
import { LayerNodePlatform } from "@hadrycode/util/effect/app-node-platform"
import { AppProcess } from "@hadrycode/util/process"
import { LayerNode } from "@hadrycode/util/effect/layer-node"
import { Bus } from "@hadrycode/core/bus"
import { FileSystem } from "@hadrycode/core/filesystem"
import { FSUtil } from "@hadrycode/util/fs-util"
import { Global } from "@hadrycode/util/global"
import { Form } from "@hadrycode/core/form"
import { Generate } from "@hadrycode/core/generate"
import { Integration } from "@hadrycode/core/integration"
import { Job } from "@hadrycode/core/job"
import { KV } from "@hadrycode/core/kv"
import { Location } from "@hadrycode/core/location"
import { Mcp } from "@hadrycode/core/mcp/index"
import { ModelsDev } from "@hadrycode/core/models-dev"
import { Model } from "@hadrycode/core/model"
import { Npm } from "@hadrycode/util/npm"
import { Plugin } from "@hadrycode/core/plugin"
import { PluginHooks } from "@hadrycode/core/plugin/hooks"
import { Provider } from "@hadrycode/core/provider"
import { Session } from "@hadrycode/core/session"
import { InstructionEntry } from "@hadrycode/core/session/instruction-entry"
import { PersistentPty } from "@hadrycode/core/persistent-pty"
import { LocationServiceMap } from "@hadrycode/core/location-service-map"
import { AppNodeBuilder } from "@hadrycode/core/effect/app-node-builder"
import { Permission } from "@hadrycode/core/permission"
import { Reference } from "@hadrycode/core/reference"
import { Rpc } from "@hadrycode/core/rpc"
import { Skill } from "@hadrycode/core/skill"
import { SkillDiscovery } from "@hadrycode/core/skill/discovery"
import { Watcher } from "@hadrycode/core/filesystem/watcher"
import { Tool } from "@hadrycode/core/tool"
import { Vcs } from "@hadrycode/core/vcs"
import { WebSearch } from "@hadrycode/core/websearch"
import { Worktree } from "@hadrycode/core/worktree"
import { WorktreeStrategies } from "@hadrycode/core/worktree/strategies"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"
import { emptyMcpLayer } from "../fixture/mcp"
import { offlineModels } from "../fixture/models"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: (name) => Effect.succeed({ directory: "", name }),
    resolve: (name) => Effect.succeed({ directory: "", name }),
    check: () => Effect.succeed(false),
    update: (name) => Effect.succeed({ directory: "", name }),
    which: () => Effect.undefined,
  }),
)

const generateLayer = Layer.succeed(
  Generate.Service,
  Generate.Service.of({
    text: () => Effect.succeed(""),
    image: () => Effect.die("unused"),
    decisions: () => Effect.die("unused"),
  }),
)

const configLayer = Config.testLayer()

const permissionLayer = Layer.succeed(
  Permission.Service,
  Permission.Service.of({
    close: Effect.void,
    ask: (input) => Effect.succeed({ id: input.id ?? Permission.ID.create(), effect: "ask" }),
    assert: () => Effect.void,
    assertNotDenied: () => Effect.void,
    reply: () => Effect.void,
    get: () => Effect.succeed(undefined),
    forSession: () => Effect.succeed([]),
    list: () => Effect.succeed([]),
  }),
)

export const makePluginTestLayer = (permission = permissionLayer, generate = generateLayer) =>
  AppNodeBuilder.build(
    LayerNode.group([
      AppProcess.node,
      FileSystem.node,
      FSUtil.node,
      Location.node,
      Npm.node,
      Credential.node,
      Config.node,
      Database.node,
      Environment.node,
      FileAccess.node,
      Global.node,
      Bus.node,
      Form.node,
      Generate.node,
      LayerNodePlatform.httpClient,
      Plugin.node,
      Agent.node,
      Artifact.node,
      AISDK.node,
      Provider.node,
      Model.node,
      ModelsDev.node,
      Command.node,
      Integration.node,
      Job.node,
      KV.node,
      Mcp.node,
      Session.node,
      InstructionEntry.node,
      PersistentPty.node,
      LocationServiceMap.node,
      Permission.node,
      PluginHooks.node,
      Reference.node,
      Rpc.node,
      Skill.node,
      SkillDiscovery.node,
      Tool.node,
      Vcs.node,
      Watcher.node,
      WebSearch.node,
      Worktree.node,
      WorktreeStrategies.node,
    ]),
    [
      Location.node.replace(tempLocationLayer),
      Npm.node.replace(npmLayer),
      Config.node.replace(configLayer),
      Mcp.node.replace(emptyMcpLayer),
      Generate.node.replace(generate),
      Permission.node.replace(permission),
      offlineModels,
    ],
  ).pipe(Layer.provideMerge(configLayer))

export const PluginTestLayer = makePluginTestLayer()
