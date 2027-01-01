import { Option, Schema } from "effect"

declare const HADRYCODE_VERSION: string
declare const HADRYCODE_CHANNEL: string
declare const HADRYCODE_ARTIFACT: string
declare const HADRYCODE_LIBC: string
declare const HADRYCODE_RELEASE_HIGHLIGHTS: string

const version = typeof HADRYCODE_VERSION === "string" ? HADRYCODE_VERSION : "local"
const channel = typeof HADRYCODE_CHANNEL === "string" ? HADRYCODE_CHANNEL : "local"
const artifact = typeof HADRYCODE_ARTIFACT === "string" ? HADRYCODE_ARTIFACT : "cli"
// Set for Linux builds so the updater picks the matching glibc or musl binary.
const libc = typeof HADRYCODE_LIBC === "string" ? HADRYCODE_LIBC : "glibc"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof HADRYCODE_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(HADRYCODE_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as HADRYCODE_VERSION,
  channel as HADRYCODE_CHANNEL,
  artifact as HADRYCODE_ARTIFACT,
  libc as HADRYCODE_LIBC,
  highlights as HADRYCODE_HIGHLIGHTS,
}
export const HADRYCODE_LOCAL = channel === "local"
