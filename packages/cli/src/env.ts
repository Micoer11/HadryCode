import { Config } from "effect"

// Every environment variable the CLI reads, in one place. Consumers yield
// these instead of touching process.env so the full surface stays visible,
// typed, and redacted where secret.

// The HadryCode server password: sent by clients connecting to an explicit
// --server, and adopted by a manually run or standalone server.
export const password = Config.Redacted("HADRYCODE_PASSWORD").pipe(
  Config.orElse(() => Config.Redacted("HADRYCODE_SERVER_PASSWORD")),
  Config.withDefault(undefined),
)

const credential = /^HADRYCODE_(?:SERVER_)?PASSWORD$/

export function session() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && !credential.test(entry[0]),
    ),
  )
}

export * as Env from "./env"
