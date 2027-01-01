import path from "node:path"
import { HADRYCODE_CHANNEL } from "./version"

export function databasePath(data: string) {
  const filename =
    process.env.HADRYCODE_DB ??
    (["latest", "dev", "beta", "next", "prod"].includes(HADRYCODE_CHANNEL) ||
    process.env.HADRYCODE_DISABLE_CHANNEL_DB === "1" ||
    process.env.HADRYCODE_DISABLE_CHANNEL_DB === "true"
      ? "hadrycode.db"
      : `hadrycode-${HADRYCODE_CHANNEL.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`)
  return filename === ":memory:" ? filename : path.resolve(data, filename)
}
