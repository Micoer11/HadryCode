import { useMutation } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { persistConnection } from "@/connections/config"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useServerSDK } from "@/runtime/server/client"
import { openAuthorizationPage } from "@/runtime/platform/open-auth"
import { usePlatform } from "@/runtime/platform/platform"
import { showToast } from "@/shell/notifications/toast"

export type McpControls = {
  readonly preview: boolean
  readonly states: Readonly<Record<string, boolean>>
  readonly pending: boolean
  change: (name: string, enabled: boolean) => void
}

export type McpToggleInput =
  | { readonly type: "toggle"; readonly name: string }
  | { readonly type: "set"; readonly name: string; readonly enabled: boolean; readonly directory?: string }

export function useMcpToggle(directory?: Accessor<string | undefined>, onSuccess?: () => void) {
  const data = useData()
  const serverSDK = useServerSDK()
  const platform = usePlatform()
  const language = useLanguage()

  const location = () => {
    const value = directory ? directory() : data.location.default().directory

    return value ? { directory: value } : undefined
  }

  return useMutation(() => ({
    mutationFn: async (input: McpToggleInput) => {
      const name = input.name
      const explicitDirectory = input.type === "set" ? input.directory : undefined
      const ref = explicitDirectory ? { directory: explicitDirectory } : location()
      const server = (await serverSDK.api.mcp.list({ location: ref })).data.find((item) => item.name === name)

      if (!server || (server.status.status === "pending" && input.type === "toggle")) return

      const enabled = input.type === "toggle" ? server.status.status !== "connected" : input.enabled

      if (!enabled) {
        await serverSDK.api.mcp.disconnect({ server: name, location: ref })
      }

      if (enabled && server.status.status !== "needs_auth") {
        await serverSDK.api.mcp.connect({ server: name, location: ref })
      }

      // Keep the explicit choice across restarts instead of reverting to the saved "disabled" state.
      await persistConnection(serverSDK, name, enabled)

      data.location.mcp.server.invalidate(ref)
      await data.location.mcp.server.sync(ref)
      const current = data.location.mcp.server.list(ref)?.find((item) => item.name === name)

      if (enabled && current?.status.status === "needs_auth" && current.integrationID) {
        const integration = await serverSDK.api.integration.get({ integrationID: current.integrationID, location: ref })
        const method = integration.data?.methods.find((item) => item.type === "oauth" && !item.form?.length)

        if (!method || method.type !== "oauth") throw new Error(language.t("mcp.auth.interactiveForm", { name }))

        const attempt = await serverSDK.api.integration.oauth.connect({
          integrationID: current.integrationID,
          methodID: method.id,
          location: ref,
        })

        await openAuthorizationPage(platform, attempt.data.url)
      }

      data.location.mcp.resource.invalidate(ref)
      await Promise.all([data.location.mcp.resource.sync(ref), onSuccess?.()])
      // A successful HTTP response can still leave the MCP connection in a failed state.
      const status = current?.status

      if (status?.status === "failed") throw new Error(`${name}: ${status.error}`)
    },
    onError: (error) =>
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: error instanceof Error ? error.message : String(error),
      }),
  }))
}
