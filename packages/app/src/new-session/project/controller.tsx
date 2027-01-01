import { createMemo } from "solid-js"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { useDirectoryPicker } from "@/workspaces/selection/picker"
import { useGlobal, useServerCtx } from "@/runtime/server/runtime"
import { useServerSDK } from "@/runtime/server/client"
import { serverName, ServerConnection, useServers } from "@/runtime/server/registry"
import { useWorkspaceLocation } from "@/workspaces/location"
import { pathKey } from "@/workspaces/path-key"
import { workspaceSelectionDestination } from "@/workspaces/paths"
import { useTabs } from "@/shell/tabs/tabs"
import { useLanguage } from "@/runtime/i18n/language"
import { useProjectDeletion } from "@/projects/delete"
import { isDefaultProject } from "@/projects/default"
import type { PromptProject, PromptProjectControls } from "./selector"

export function createComposerProjectControls(props: { draftId: string; worktree: () => string }) {
  const language = useLanguage()
  const servers = useServers()
  const serverSDK = useServerSDK()
  const location = useWorkspaceLocation()
  const tabs = useTabs()
  const global = useGlobal()
  const dialog = useDialog()
  const { deleteProject } = useProjectDeletion()
  const pickDirectory = useDirectoryPicker()
  const projectServer = () => serverSDK.server
  const projectServerCtx = useServerCtx(projectServer)

  const projects = createMemo<PromptProject[]>(() => {
    if (servers.list.length <= 1) return projectServerCtx().projects.list()

    return servers.list.flatMap((connection) => {
      const server = { key: ServerConnection.key(connection), name: serverName(connection) }

      return global
        .ensureServerCtx(connection)
        .projects.list()
        .map((project) => ({ ...project, server }))
    })
  })

  const selectProject = (worktree: string, serverKey?: string) => {
    const connection = serverKey
      ? servers.list.find((connection) => ServerConnection.key(connection) === serverKey)
      : projectServer()

    if (!connection) return

    const target = global.ensureServerCtx(connection)
    target.projects.open(worktree)
    target.projects.touch(worktree)
    tabs.updateDraft(props.draftId, {
      server: ServerConnection.key(connection),
      directory: worktree,
      worktree: workspaceSelectionDestination(props.worktree(), location().directory),
      branch: undefined,
    })
  }

  const addProject = (title: string, serverKey?: string) => {
    const connection = serverKey
      ? servers.list.find((connection) => ServerConnection.key(connection) === serverKey)
      : projectServer()

    if (!connection) return
    pickDirectory({
      server: connection,
      location: ServerConnection.key(connection) === ServerConnection.key(projectServer()) ? location().ref : undefined,
      title,
      onSelect: (result) => {
        const directory = Array.isArray(result) ? result[0] : result

        if (directory) selectProject(directory, serverKey)
      },
    })
  }

  const selectedProject = () => {
    const serverKey = servers.list.length > 1 ? ServerConnection.key(projectServer()) : undefined
    const list = projects()
    const candidates = list.filter((project) => !project.server || project.server.key === serverKey)
    const key = pathKey(location().directory)
    const projectID = location().current?.project.id

    const current =
      candidates.find(
        (project) =>
          pathKey(project.worktree) === key || project.sandboxes?.some((sandbox) => pathKey(sandbox) === key),
      ) ?? candidates.find((project) => projectID && project.id === projectID)

    return current ?? list[0]
  }

  const removeProject = (worktree: string, serverKey?: string) => {
    const connection = serverKey
      ? servers.list.find((connection) => ServerConnection.key(connection) === serverKey)
      : projectServer()

    if (!connection) return

    const target = global.ensureServerCtx(connection)
    const project = target.projects.list().find((item) => pathKey(item.worktree) === pathKey(worktree))

    if (isDefaultProject(project ?? { worktree }, language.t("desktop.onboarding.defaultProject"))) return
    const before = selectedProject()

    const removedCurrent =
      !!before && pathKey(before.worktree) === pathKey(worktree) && before.server?.key === serverKey

    void deleteProject({ connection, ctx: target, worktree, sandboxes: project?.sandboxes })

    if (!removedCurrent) return

    const next = projects().find((project) => pathKey(project.worktree) !== pathKey(worktree))

    if (next) selectProject(next.worktree, next.server?.key)
  }

  const cloneProject = (serverKey?: string) => {
    const connection = serverKey
      ? servers.list.find((connection) => ServerConnection.key(connection) === serverKey)
      : projectServer()

    if (!connection) return
    void import("@/projects/clone-dialog").then(({ DialogCloneProject }) => {
      void dialog.show(() => (
        <DialogCloneProject server={connection} onDone={(directory) => selectProject(directory, serverKey)} />
      ))
    })
  }

  return createMemo<PromptProjectControls>(() => ({
    available: projects(),
    directory: location().directory,
    projectID: location().current?.project.id,
    server: servers.list.length > 1 ? ServerConnection.key(projectServer()) : undefined,
    select: selectProject,
    add: addProject,
    clone: cloneProject,
    remove: removeProject,
  }))
}
