import { Project } from "@hadrycode/core/project"
import { AbsolutePath } from "@hadrycode/schema/schema"
import { FSUtil } from "@hadrycode/util/fs-util"
import { Global } from "@hadrycode/util/global"
import { Effect } from "effect"
import path from "node:path"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { InvalidRequestError, ProjectNotFoundError } from "@hadrycode/protocol/errors"
import { DEFAULT_PROJECT_NAME, defaultProjectDirectory } from "../default-project.js"

// Older builds could register the default folder under the home Documents directory and the
// localized onboarding name as a second, unremovable default project.
const LEGACY_DEFAULT_NAMES = new Set([DEFAULT_PROJECT_NAME, "المشروع الافتراضي"])

export const ProjectHandler = HttpApiBuilder.group(Api, "server.project", (handlers) =>
  Effect.gen(function* () {
    const project = yield* Project.Service
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service

    // One canonical default path for onboarding, unscoped requests, and the project list. Standalone
    // servers fall back to the home Documents folder like the desktop app.
    const defaultDirectory = defaultProjectDirectory(global.home)
    const samePath = (left: string, right: string) =>
      process.platform === "win32"
        ? path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
        : path.resolve(left) === path.resolve(right)
    const home = path.resolve(global.home)
    // Unnamed projects named like the default folder that live somewhere else, and the unnamed home
    // project that unscoped service requests used to register, are old duplicates of the default.
    const isLegacyDefault = (row: Project.Info) => {
      if (row.name) return false
      const directory = path.resolve(row.canonical)
      if (samePath(directory, defaultDirectory)) return false
      return LEGACY_DEFAULT_NAMES.has(path.basename(directory)) || samePath(directory, home)
    }

    // Keep one stable default project at the canonical path: archive unnamed legacy defaults that
    // live somewhere else (their data stays on disk) and always make sure the default folder and
    // its project entry exist, even when the user added other projects or the folder was removed.
    const ensureDefaultProject = Effect.fnUntraced(function* () {
      yield* fs.makeDirectory(defaultDirectory, { recursive: true }).pipe(Effect.ignore)
      yield* project.resolve(AbsolutePath.make(defaultDirectory), { persist: true }).pipe(Effect.ignore)
    })

    return handlers
      .handle(
        "project.list",
        Effect.fn(function* (ctx) {
          if (ctx.query?.archived) return yield* project.list(ctx.query)
          let rows = yield* project.list(ctx.query)
          const duplicates = rows.filter(isLegacyDefault)
          if (duplicates.length > 0) {
            yield* Effect.forEach(duplicates, (row) => project.archive(row.id), { discard: true })
            rows = yield* project.list(ctx.query)
          }
          const current = rows.find((row) => samePath(row.canonical, defaultDirectory))
          if (current) {
            yield* fs.makeDirectory(current.canonical, { recursive: true }).pipe(Effect.ignore)
            return rows
          }
          yield* ensureDefaultProject()
          return yield* project.list(ctx.query)
        }),
      )
      .handle("project.clone", (ctx) =>
        project
          .clone(ctx.payload)
          .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message, kind: "clone" }))),
      )
      .handle("project.update", (ctx) =>
        project.update({ ...ctx.payload, projectID: ctx.params.projectID }).pipe(
          Effect.mapError(
            () =>
              new ProjectNotFoundError({
                projectID: ctx.params.projectID,
                message: `Project not found: ${ctx.params.projectID}`,
              }),
          ),
        ),
      )
  }),
)
