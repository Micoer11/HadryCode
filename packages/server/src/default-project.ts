import path from "node:path"

export const DEFAULT_PROJECT_NAME = "HadryCode Project"

// The single canonical place for the default project. Desktop onboarding, unscoped requests, and
// the project list all resolve the same Documents folder, so the default project never moves to
// another path. HADRYCODE_DOCUMENTS_DIR only overrides it for isolated test runs.
export function defaultProjectDirectory(home: string) {
  const documents = process.env.HADRYCODE_DOCUMENTS_DIR?.trim() || path.join(home, "Documents")
  return path.resolve(documents, DEFAULT_PROJECT_NAME)
}
