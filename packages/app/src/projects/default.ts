import { displayName } from "@hadrycode/ui/project-avatar"

export const DEFAULT_PROJECT_NAME = "HadryCode Project"

export function isDefaultProjectName(name: string, defaultName?: string) {
  return name === DEFAULT_PROJECT_NAME || (!!defaultName && name === defaultName)
}

export function isDefaultProject(project: { name?: string; worktree: string }, defaultName?: string) {
  return isDefaultProjectName(displayName(project), defaultName)
}
