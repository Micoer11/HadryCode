interface ImportMetaEnv {
  readonly HADRYCODE_CHANNEL: string
  readonly HADRYCODE_VERSION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
