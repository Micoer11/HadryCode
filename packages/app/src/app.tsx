import "@/index.css"
import { DialogProvider } from "@hadrycode/ui/context/dialog"
import { FileComponentProvider } from "@hadrycode/ui/context/file"
import { Font } from "@hadrycode/ui/font"
import { ThemeProvider } from "@hadrycode/ui/theme/context"
import { MetaProvider } from "@solidjs/meta"
import { type BaseRouterProps, Router } from "@solidjs/router"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createRenderEffect,
  ErrorBoundary,
  type JSX,
  on,
  onCleanup,
  onMount,
  type ParentProps,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { CommandProvider } from "@/shell/commands/command"
import { DesktopCommands } from "@/shell/commands/desktop"
import { McpStartupSync } from "@/connections/startup"
import { GlobalProvider, useGlobal } from "@/runtime/server/runtime"
import {
  LanguageProvider,
  UiI18nBridge,
  loadLocaleDict,
  normalizeLocale,
  useLanguage,
  type Locale,
} from "@/runtime/i18n/language"
import {
  hasLoadedServerLocale,
  loadServerLocale,
  saveServerLocale,
  saveServerPreferences,
  type ServerPreferencesSnapshot,
} from "@/runtime/i18n/server-preferences"
import { usePlatform } from "@/runtime/platform/platform"
import { ServerConnection, ServersProvider } from "@/runtime/server/registry"
import { SettingsProvider, useSettings } from "@/settings/model"
import { TabsProvider } from "@/shell/tabs/tabs"
import { ErrorPage } from "@/shell/errors/error"
import { AppRoutes, File, preloadRoute } from "@/shell/routes/routes"
import { ExtensionRoot } from "@/runtime/extension/root"

export { preloadRoute }

function QueryProvider(props: ParentProps) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
        refetchOnMount: false,
      },
    },
  })

  return <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
}

function LocalePreferenceSync() {
  const language = useLanguage()
  const global = useGlobal()
  const platform = usePlatform()
  const web = platform.platform === "web"
  const initialLocale = language.locale()

  const sidecar = () => global.servers.list().find((item) => item.type === "sidecar")
  const base = () => sidecar()?.http.url ?? platform.currentServerUrl

  const password = () => {
    const url = base()

    if (!url) return
    const connection = global.servers.list().find((item) => item.type === "http" && item.http.url === url)

    return connection?.type === "http" ? connection.http.password : undefined
  }

  // Keep the server's shared locale in step so a web link opened from the desktop app starts in
  // the same language. Web clients are already seeded from the server before first render, so
  // they only publish a language the user picks here; publishing their inherited one could replace
  // the desktop's choice with the browser default before the desktop had a chance to save it.
  createEffect(
    on([language.locale, base, password], ([locale]) => {
      const url = base()

      if (!url) return

      if (web && locale === initialLocale) return

      void saveServerLocale(url, locale, password())
    }),
  )

  // A web link can render its shell before the browser has proved itself to the server, for example while the
  // password form is still up. Once a credential is available, or after a short wait for a public link session
  // cookie, read the shared language again and follow the desktop's choice.
  let loading = false

  const syncLocale = async (url: string, secret?: string) => {
    if (loading || hasLoadedServerLocale()) return
    loading = true

    try {
      const remote = await loadServerLocale(url, secret)

      if (!remote) return
      const next = normalizeLocale(remote)

      if (next === language.locale()) return
      await loadLocaleDict(next).catch(() => undefined)
      language.setLocale(next)
    } finally {
      loading = false
    }
  }

  createEffect(
    on([base, password], ([url, secret]) => {
      if (!web || !url || hasLoadedServerLocale()) return
      void syncLocale(url, secret)
    }),
  )

  onMount(() => {
    if (!web) return

    const timer = setTimeout(() => {
      const url = base()

      if (url) void syncLocale(url, password())
    }, 1500)

    onCleanup(() => clearTimeout(timer))
  })

  return null
}

function SettingsPreferenceSync() {
  const settings = useSettings()
  const language = useLanguage()
  const global = useGlobal()
  const platform = usePlatform()
  let last: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const serialize = () => {
    if (!settings.ready() || !global.models.ready()) return undefined

    return JSON.stringify({ settings: settings.current, models: global.models.store })
  }

  // Share the desktop's language, settings and model visibility through the server so a web link opens with the
  // same theme, behavior, and enabled/disabled models. Web clients start from that shared snapshot and
  // only publish edits made in the browser, so an untouched browser never replaces the desktop's state.
  createEffect(
    on(serialize, (current) => {
      if (!current || current === last) return

      const initial = last === undefined
      last = current

      if (initial && platform.platform === "web") return

      clearTimeout(timer)
      timer = setTimeout(() => {
        const sidecar = global.servers.list().find((item) => item.type === "sidecar")
        const base = sidecar?.http.url ?? platform.currentServerUrl

        if (!base) return

        const connection = sidecar
          ? undefined
          : global.servers.list().find((item) => item.type === "http" && item.http.url === base)

        const password = connection?.type === "http" ? connection.http.password : undefined
        const snapshot: ServerPreferencesSnapshot = { settings: settings.current, models: global.models.store }

        // The desktop owns the shared language too, so every snapshot it publishes refreshes it.
        if (platform.platform !== "web") snapshot.locale = language.locale()

        void saveServerPreferences(base, snapshot, password)
      }, 400)
    }),
  )

  onCleanup(() => clearTimeout(timer))

  return null
}

function BodyTypography() {
  createRenderEffect(() => {
    if (typeof document === "undefined") return
    document.body.classList.remove("text-12-regular")
    document.body.classList.add("font-(family-name:--font-family-text)", "text-[13px]", "font-[440]")
  })

  return null
}

export function AppBaseProviders(
  props: ParentProps<{
    locale?: Locale
    onNativeTranslations?: Parameters<typeof LanguageProvider>[0]["onNativeTranslations"]
    onThemeApplied?: (mode: "light" | "dark", scheme: "system" | "light" | "dark") => void
  }>,
) {
  return (
    <MetaProvider>
      <Font />
      <ThemeProvider
        onThemeApplied={(_, mode, scheme) => {
          props.onThemeApplied?.(mode, scheme)
        }}
      >
        <LanguageProvider locale={props.locale} onNativeTranslations={props.onNativeTranslations}>
          <UiI18nBridge>
            <ErrorBoundary
              fallback={(error) => {
                void import("@sentry/solid").then(({ captureException }) => captureException(error))

                return <ErrorPage error={error} />
              }}
            >
              <QueryProvider>
                <DialogProvider>
                  <ExtensionRoot>
                    <FileComponentProvider component={File}>{props.children}</FileComponentProvider>
                  </ExtensionRoot>
                </DialogProvider>
              </QueryProvider>
            </ErrorBoundary>
          </UiI18nBridge>
        </LanguageProvider>
      </ThemeProvider>
    </MetaProvider>
  )
}

export function AppInterface(props: {
  children?: JSX.Element
  canonicalLocalServer?: ServerConnection.Key
  servers?: Array<ServerConnection.Any>
  router?: Component<BaseRouterProps>
}) {
  // The visual layout lives in the router root so it remains mounted across
  // route changes. Draft and session routes override only their server-bound data
  // providers beneath it.
  const Root = (rootProps: ParentProps) => (
    <TabsProvider>
      <GlobalProvider>
        <LocalePreferenceSync />
        <SettingsPreferenceSync />
        <McpStartupSync />
        <BodyTypography />
        <CommandProvider>
          <DesktopCommands />
          {props.children}
          {rootProps.children}
        </CommandProvider>
      </GlobalProvider>
    </TabsProvider>
  )

  return (
    <ServersProvider canonicalLocalServer={props.canonicalLocalServer} servers={props.servers}>
      <SettingsProvider>
        <Dynamic component={props.router ?? Router} root={Root}>
          <AppRoutes />
        </Dynamic>
      </SettingsProvider>
    </ServersProvider>
  )
}
