import type { Platform } from "./platform"

/**
 * Opens an authorization page in the user's ready default browser. Desktop reports whether the
 * browser accepted the URL; web falls back to opening a new tab.
 */
export function openAuthorizationPage(platform: Pick<Platform, "openExternal" | "openBrowser">, url: string) {
  if (platform.openBrowser) {
    return platform
      .openBrowser(url)
      .then((opened) => {
        if (!opened) platform.openExternal(url)

        return opened
      })
      .catch(() => {
        platform.openExternal(url)

        return false
      })
  }

  platform.openExternal(url)

  return Promise.resolve(true)
}
