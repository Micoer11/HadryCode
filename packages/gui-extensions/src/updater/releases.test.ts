import { describe, expect, test } from "bun:test"
import { toReleases, type GithubRelease } from "./releases"
import { isNewerVersion } from "./version"

describe("toReleases", () => {
  test("maps published releases in order, stripping the tag prefix", () => {
    expect(
      toReleases(
        [
          release({ tag_name: "v0.1.5", name: "HadryCode 0.1.5", published_at: "2026-11-06T05:57:13Z" }),
          release({ tag_name: "v0.1.4", name: "HadryCode 0.1.4", published_at: "2026-11-06T05:37:58Z" }),
        ],
        "win32",
      ),
    ).toEqual([
      {
        version: "0.1.5",
        name: "HadryCode 0.1.5",
        publishedAt: "2026-11-06T05:57:13Z",
        url: "https://github.com/Micoer11/HadryCode/releases/download/v0.1.5/hadrycode-desktop-windows-x64.exe",
      },
      {
        version: "0.1.4",
        name: "HadryCode 0.1.4",
        publishedAt: "2026-11-06T05:37:58Z",
        url: "https://github.com/Micoer11/HadryCode/releases/download/v0.1.4/hadrycode-desktop-windows-x64.exe",
      },
    ])
  })

  test("leaves out drafts, prereleases, undated releases and empty tags", () => {
    expect(
      toReleases(
        [
          release({ draft: true }),
          release({ prerelease: true }),
          release({ published_at: null }),
          release({ tag_name: "v" }),
          release({ tag_name: "v0.1.0" }),
        ],
        "win32",
      ).map((item) => item.version),
    ).toEqual(["0.1.0"])
  })

  test("falls back to another executable, then to the release page", () => {
    const [other, page] = toReleases(
      [
        release({
          assets: [{ name: "hadrycode-cli-windows-x64.exe", browser_download_url: "https://example.com/cli.exe" }],
        }),
        release({ tag_name: "v0.0.9", assets: [] }),
      ],
      "win32",
    )

    expect(other.url).toBe("https://example.com/cli.exe")
    expect(page.url).toBe("https://github.com/Micoer11/HadryCode/releases/tag/v0.0.9")
  })

  test("links Linux to the AppImage and older Windows-only releases to the release page", () => {
    const [current, windowsOnly] = toReleases(
      [
        release({
          assets: [
            {
              name: "hadrycode-desktop-windows-x64.exe",
              browser_download_url: "https://example.com/win.exe",
            },
            {
              name: "hadrycode-desktop-linux-x64.AppImage",
              browser_download_url:
                "https://github.com/Micoer11/HadryCode/releases/download/v0.1.5/hadrycode-desktop-linux-x64.AppImage",
            },
          ],
        }),
        release({
          tag_name: "v0.0.9",
          assets: [{ name: "hadrycode-desktop-windows-x64.exe", browser_download_url: "https://example.com/win.exe" }],
        }),
      ],
      "linux",
    )

    expect(current.url).toBe(
      "https://github.com/Micoer11/HadryCode/releases/download/v0.1.5/hadrycode-desktop-linux-x64.AppImage",
    )
    expect(windowsOnly.url).toBe("https://github.com/Micoer11/HadryCode/releases/tag/v0.0.9")
  })

  test("uses the tag when the release has no title", () => {
    const [item] = toReleases([release({ tag_name: "v0.1.0", name: null })], "win32")

    expect(item.name).toBe("v0.1.0")
  })

  test("reads anything that is not a list as no releases", () => {
    expect(toReleases({ message: "Not Found" }, "win32")).toEqual([])
    expect(toReleases(null, "win32")).toEqual([])
  })
})

describe("isNewerVersion", () => {
  test("compares dotted numeric parts instead of the whole string", () => {
    expect(isNewerVersion("0.2.10", "0.2.9")).toBe(true)
    expect(isNewerVersion("0.2.9", "0.2.10")).toBe(false)
    expect(isNewerVersion("v0.3.0", "0.2.9")).toBe(true)
    expect(isNewerVersion("1.0", "0.9.9")).toBe(true)
    expect(isNewerVersion("0.2.4", "0.2.4")).toBe(false)
  })
})

function release(overrides: Partial<GithubRelease> = {}): GithubRelease {
  const tag = overrides.tag_name ?? "v0.1.5"

  return {
    tag_name: tag,
    name: "HadryCode",
    published_at: "2026-11-06T05:57:13Z",
    draft: false,
    prerelease: false,
    html_url: `https://github.com/Micoer11/HadryCode/releases/tag/${tag}`,
    assets: [
      {
        name: "hadrycode-cli-windows-x64.exe",
        browser_download_url: "https://example.com/cli.exe",
      },
      {
        name: "hadrycode-desktop-windows-x64.exe",
        browser_download_url: `https://github.com/Micoer11/HadryCode/releases/download/${tag}/hadrycode-desktop-windows-x64.exe`,
      },
    ],
    ...overrides,
  }
}
