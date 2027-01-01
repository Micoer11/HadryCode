import { Database } from "@hadrycode/core/database/database"
import { V1Migration } from "@hadrycode/core/database/v1-migration"
import { App } from "@hadrycode/core/app"
import { LayerNode } from "@hadrycode/util/effect/layer-node"
import { Node } from "@hadrycode/util/effect/app-node"
import { httpClient } from "@hadrycode/util/effect/app-node-platform"
import { AppNodeBuilder } from "@hadrycode/core/effect/app-node-builder"
import { Bus } from "@hadrycode/core/bus"
import { EventLogger } from "@hadrycode/core/event-logger"
import { FileSystemSearch } from "@hadrycode/core/filesystem/search"
import { Credential } from "@hadrycode/core/credential"
import { Config } from "@hadrycode/core/config"
import { PermissionSaved } from "@hadrycode/core/permission/saved"
import { PtyTicket } from "@hadrycode/core/pty/ticket"
import { PersistentPty } from "@hadrycode/core/persistent-pty"
import { Project } from "@hadrycode/core/project"
import { Worktree } from "@hadrycode/core/worktree"
import { Session } from "@hadrycode/core/session"
import { Instance } from "@hadrycode/core/instance/service"
import { SessionTransfer } from "@hadrycode/core/session/transfer"
import { InstructionEntry } from "@hadrycode/core/session/instruction-entry"
import { ShellSelect } from "@hadrycode/core/shell/select"
import { Job } from "@hadrycode/core/job"
import { KV } from "@hadrycode/core/kv"
import { Mcp } from "@hadrycode/core/mcp/index"
import { Global } from "@hadrycode/util/global"
import { FSUtil } from "@hadrycode/util/fs-util"
import { InstructionDiscovery } from "@hadrycode/core/instruction-discovery"
import { LocationServiceMap } from "@hadrycode/core/location-service-map"
import { LocationActivity } from "@hadrycode/core/location-activity"
import { ModelsDev } from "@hadrycode/core/models-dev"
import { SessionRestart } from "@hadrycode/core/session/execution/restart"
import { Schedule } from "@hadrycode/core/schedule"
import { PluginUpdate } from "@hadrycode/core/plugin/update"
import { SdkPlugins } from "@hadrycode/core/plugin/sdk"
import { WellKnown } from "@hadrycode/core/wellknown"
import { Workspace } from "@hadrycode/core/workspace"
import { Tunnel } from "@hadrycode/core/tunnel"
import { Watcher } from "@hadrycode/core/filesystem/watcher"
import { FileWatch } from "@hadrycode/core/filesystem/file-watch"
import { HttpRouter } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Context, Effect, Layer, Option } from "effect"
import { Api } from "./api"
import { ServerAuth } from "./auth"
import { CorsConfig } from "./cors"
import { handlers } from "./handlers"
import { authorizationLayer } from "./middleware/authorization"
import { schemaErrorLayer } from "./middleware/schema-error"
import { ServerPairing } from "./pairing"
import { layer } from "./location"
import { formLocationLayer } from "./middleware/form-location"
import { sessionLocationLayer } from "./middleware/session-location"
import { ServerInfo } from "./server-info"
import type { ServerOptions } from "./options"

const applicationServiceNodes = [
  Global.node,
  FSUtil.node,
  Database.node,
  KV.node,
  Bus.node,
  EventLogger.node,
  httpClient,
  Job.node,
  Project.node,
  Project.sweepNode,
  Worktree.node,
  ModelsDev.node,
  Session.node,
  Instance.node,
  SessionTransfer.node,
  InstructionEntry.node,
  SdkPlugins.node,
  PluginUpdate.node,
  PermissionSaved.node,
  PtyTicket.node,
  PersistentPty.node,
  Credential.node,
  WellKnown.node,
  ServerPairing.node,
  LocationServiceMap.node,
  LocationActivity.node,
  SessionRestart.node,
  Schedule.node,
  Workspace.node,
  Tunnel.node,
  FileWatch.node,
] as const
const applicationServices = LayerNode.group(applicationServiceNodes)

export function createRoutes(
  options: ServerOptions = {},
  serviceURLs: () => ReadonlyArray<string> = () => [],
  overrides: LayerNode.Replacements = [],
) {
  return makeRoutes(
    options.password
      ? ServerAuth.Config.configLayer({ password: Option.some(options.password) })
      : ServerAuth.Config.layer,
    options,
    serviceURLs,
    overrides,
  )
}

type InstanceNode = (
  replacements: () => LayerNode.Replacements,
) => LayerNode.Provider<Instance.Service, never, typeof Node.tags.values.global>

export function createEmbeddedRoutes(
  options: ServerOptions = {},
  overrides: LayerNode.Replacements = [],
  instances?: InstanceNode,
) {
  return makeRoutes(ServerAuth.Config.configLayer({ password: Option.none() }), options, () => [], overrides, instances)
}

function makeRoutes<AuthError, AuthServices>(
  auth: Layer.Layer<ServerAuth.Config, AuthError, AuthServices>,
  options: ServerOptions,
  serviceURLs: () => ReadonlyArray<string>,
  // Runtime-profile replacements (e.g. workerd) applied after the standard set, so later entries win.
  overrides: LayerNode.Replacements,
  instances?: InstanceNode,
) {
  const standard: LayerNode.Replacements = [
    Database.node.replace(Database.configured(options.database)),
    PersistentPty.node.replace(PersistentPty.configured(options.pty)),
    Bus.node.replace(Bus.configured({ persist: options.events?.persist })),
    App.node.replace(App.configured(options.app)),
    ModelsDev.node.replace(ModelsDev.configured(options.models)),
    Watcher.node.replace(Watcher.configured({ enabled: options.fs?.filewatcher })),
    FileWatch.node.replace(FileWatch.configured({ enabled: options.fs?.filewatcher })),
    FileSystemSearch.node.replace(FileSystemSearch.configured({ fff: options.fs?.fff })),
    Global.node.replace(Global.layerWith(options.config?.directory ? { config: options.config.directory } : {})),
    Config.node.replace(
      Config.configured({
        project: options.config?.project,
        claude: options.config?.claude,
        file: options.config?.file,
        content: options.config?.content,
      }),
    ),
    InstructionDiscovery.node.replace(InstructionDiscovery.configured({ project: options.config?.project })),
    ShellSelect.node.replace(ShellSelect.configured({ gitbash: options.windows?.gitbash })),
    Mcp.node.replace(
      Mcp.configured({
        clientInfo: {
          name: "hadrycode",
          version: options.app?.version ?? "unknown",
        },
      }),
    ),
  ]
  const build = (overrides: LayerNode.Replacements) => {
    const replacements: LayerNode.Replacements = [
      ...standard,
      // Private instances resolve this list lazily so they inherit the complete host graph, including the selector.
      ...(instances ? [Instance.node.replace(instances(() => replacements))] : []),
      ...overrides,
    ]
    return AppNodeBuilder.build(applicationServices, replacements)
  }
  const serviceLayer = options.simulation
    ? Layer.unwrap(
        Effect.gen(function* () {
          const { simulationReplacements } = yield* Effect.promise(() => import("@hadrycode/simulation/backend"))
          const simulation = yield* simulationReplacements({ version: App.make(options.app).version })
          return build([...overrides, ...simulation])
        }),
      )
    : build(overrides)
  return serviceLayer.pipe(
    Layer.flatMap((context) => {
      const services = Layer.succeedContext(context)
      const requestServices = Layer.merge(
        Layer.succeedContext(
          Context.pick(
            Database.Service,
            Credential.Service,
            PermissionSaved.Service,
            PluginUpdate.Service,
            Project.Service,
            WellKnown.Service,
            Tunnel.Service,
            KV.Service,
            ModelsDev.Service,
            FSUtil.Service,
            Global.Service,
          )(context),
        ),
        ServerInfo.layer(serviceURLs, Context.get(context, Global.Service).tmp, options.app),
      )
      const api = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(
        Layer.provide(handlers.pipe(Layer.provide(services), Layer.provide(Layer.succeed(CorsConfig, options)))),
        Layer.provide(formLocationLayer),
        Layer.provide(sessionLocationLayer),
        Layer.provide(layer),
        Layer.provide(authorizationLayer),
        Layer.provide(schemaErrorLayer),
        Layer.provide(auth),
        HttpRouter.provideRequest(requestServices),
        Layer.provideMerge(services),
        Layer.provideMerge(HttpRouter.layer),
      )
      return Layer.merge(api, V1Migration.layer.pipe(Layer.provide(services)))
    }),
  )
}
