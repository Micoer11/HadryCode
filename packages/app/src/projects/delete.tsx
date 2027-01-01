import { useQueryClient } from "@tanstack/solid-query"
import { Button } from "@hadrycode/ui/button"
import { useDialog } from "@hadrycode/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@hadrycode/ui/dialog"
import { containsDirectory } from "@hadrycode/util/path"
import type { SessionInfo } from "@hadrycode/client/promise"
import { useLanguage } from "@/runtime/i18n/language"
import { ServerConnection } from "@/runtime/server/registry"
import type { ServerCtx } from "@/runtime/server/runtime"
import { listAllSessions } from "@/session/list"
import { useTabs } from "@/shell/tabs/tabs"

function DialogDeleteConfirm(props: {
  title: string
  confirm: string
  description: string
  button: string
  onDelete: () => void | Promise<void>
}) {
  const dialog = useDialog()
  const language = useLanguage()

  const remove = () => {
    const deleting = props.onDelete()
    dialog.close()
    void deleting
  }

  return (
    <Dialog fit>
      <DialogHeader>
        <DialogTitleGroup
          title={props.title}
          description={
            <div class="flex flex-col gap-2">
              <div>{props.confirm}</div>
              <div>{props.description}</div>
            </div>
          }
        />
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="neutral" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button type="button" variant="danger" onClick={remove}>
          {props.button}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export function DialogDeleteProject(props: { name: string; onDelete: () => void | Promise<void> }) {
  const language = useLanguage()

  return (
    <DialogDeleteConfirm
      title={language.t("sidebar.project.delete.title")}
      confirm={language.t("sidebar.project.delete.confirm", { name: props.name })}
      description={language.t("sidebar.project.delete.description")}
      button={language.t("sidebar.project.delete.button")}
      onDelete={props.onDelete}
    />
  )
}

export function DialogDeleteProjectSessions(props: { name: string; onDelete: () => void | Promise<void> }) {
  const language = useLanguage()

  return (
    <DialogDeleteConfirm
      title={language.t("sidebar.project.deleteSessions.title")}
      confirm={language.t("sidebar.project.deleteSessions.confirm", { name: props.name })}
      description={language.t("sidebar.project.deleteSessions.description")}
      button={language.t("sidebar.project.deleteSessions.button")}
      onDelete={props.onDelete}
    />
  )
}

export type DeleteProjectInput = {
  connection: ServerConnection.Any
  ctx: ServerCtx
  worktree: string
  sandboxes?: readonly string[]
}

export function useProjectDeletion() {
  const dialog = useDialog()
  const tabs = useTabs()
  const queryClient = useQueryClient()

  const deleteProjectSessions = (input: DeleteProjectInput) => {
    const serverKey = ServerConnection.key(input.connection)
    const directories = [input.worktree, ...(input.sandboxes ?? [])]
    const queryKey = ["home-sessions", input.connection] as const

    const belongs = (session: SessionInfo) =>
      directories.some((directory) => containsDirectory(directory, session.location.directory))

    const closeTabs = (sessions: readonly SessionInfo[]) => {
      const sessionIDs = [...new Set(sessions.map((session) => session.id))]

      if (sessionIDs.length === 0) return
      tabs.removeSessions({ server: serverKey, directory: input.worktree, sessionIDs })
    }

    const forget = (sessions: readonly SessionInfo[]) => {
      if (sessions.length === 0) return
      const ids = new Set(sessions.map((session) => session.id))
      queryClient.setQueryData<SessionInfo[]>(queryKey, (list) => list?.filter((item) => !ids.has(item.id)))
    }

    const indexed = queryClient.getQueryData<SessionInfo[]>(queryKey) ?? []
    const cached = new Map<string, SessionInfo>()

    for (const session of [...input.ctx.data.session.list(), ...indexed]) {
      if (belongs(session)) cached.set(session.id, session)
    }

    closeTabs([...cached.values()])
    forget([...cached.values()])

    return (async () => {
      try {
        const fetched = await Promise.all(
          directories.map((directory) =>
            listAllSessions(input.ctx.sdk.api.session, { order: "desc", directory }).catch(() => []),
          ),
        )

        const sessions = new Map<string, SessionInfo>()

        for (const session of [
          ...fetched.flat(),
          ...input.ctx.data.session.list().filter(belongs),
          ...(queryClient.getQueryData<SessionInfo[]>(queryKey) ?? []).filter(belongs),
        ]) {
          sessions.set(session.id, session)
        }

        const target = [...sessions.values()]
        closeTabs(target)
        forget(target)
        await Promise.all(target.map((session) => input.ctx.data.session.remove(session.id).catch(() => undefined)))
      } finally {
        await queryClient.invalidateQueries({ queryKey, exact: true })
      }
    })()
  }

  const deleteProject = (input: DeleteProjectInput) => {
    input.ctx.projects.remove(input.worktree)
    return deleteProjectSessions(input)
  }

  const confirmDeleteProject = (input: DeleteProjectInput & { name: string }) => {
    const { name, ...target } = input

    void dialog.push(() => <DialogDeleteProject name={name} onDelete={() => deleteProject(target)} />)
  }

  const confirmDeleteProjectSessions = (input: DeleteProjectInput & { name: string }) => {
    const { name, ...target } = input

    void dialog.push(() => (
      <DialogDeleteProjectSessions name={name} onDelete={() => deleteProjectSessions(target)} />
    ))
  }

  return { deleteProject, confirmDeleteProject, confirmDeleteProjectSessions }
}
