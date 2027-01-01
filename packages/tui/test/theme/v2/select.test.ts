import { expect, test } from "bun:test"
import { selectTheme, selectThemeMode, supportsThemeMode, themeModes } from "@hadrycode/theme/tui"
import { getHadryCodeTheme } from "../../../src/theme"

test("selects complete light and dark themes independently", () => {
  const light = selectTheme(getHadryCodeTheme(), "light")
  const dark = selectTheme(getHadryCodeTheme(), "dark")
  expect(selectTheme(getHadryCodeTheme())).toEqual(light)
  expect(light.hue).toEqual(getHadryCodeTheme().light.hue)
  expect(dark.text).toEqual(getHadryCodeTheme().base.text)
  expect(dark.hue).toEqual(getHadryCodeTheme().dark.hue)
  expect(selectThemeMode(getHadryCodeTheme(), "dark")).toEqual({ theme: dark, mode: "dark" })
})

test("selects the available mode when the requested mode is missing", () => {
  const lightOnly = { base: getHadryCodeTheme().base, light: getHadryCodeTheme().light } as const
  const darkOnly = { base: getHadryCodeTheme().base, dark: getHadryCodeTheme().dark } as const

  expect(themeModes(lightOnly)).toEqual(["light"])
  expect(themeModes(darkOnly)).toEqual(["dark"])
  expect(supportsThemeMode(lightOnly, "light")).toBeTrue()
  expect(supportsThemeMode(lightOnly, "dark")).toBeFalse()
  expect(selectThemeMode(lightOnly, "dark")).toEqual({ theme: selectTheme(getHadryCodeTheme(), "light"), mode: "light" })
  expect(selectThemeMode(darkOnly, "light")).toEqual({ theme: selectTheme(getHadryCodeTheme(), "dark"), mode: "dark" })
})
