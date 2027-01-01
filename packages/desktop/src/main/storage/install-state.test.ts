import { describe, expect, test } from "bun:test"
import { hasExistingAppState } from "./install-state"

const file = (name: string) => ({ name, directory: false })

const directory = (name: string) => ({ name, directory: true })

describe("hasExistingAppState", () => {
  test("recognizes state from an earlier HadryCode launch but not files Electron creates on a fresh install", () => {
    expect(hasExistingAppState([])).toBe(false)
    expect(hasExistingAppState([file("Local State"), directory("Crashpad")])).toBe(false)
    expect(hasExistingAppState([file("hadrycode.settings")])).toBe(true)
    expect(hasExistingAppState([file("hadrycode.global.dat")])).toBe(true)
    expect(hasExistingAppState([file("drafts.sqlite")])).toBe(true)
    expect(hasExistingAppState([file("window-state-abc.json")])).toBe(true)
    expect(hasExistingAppState([directory("hadrycode")])).toBe(true)
  })

  test("does not claim another app's profile as this app's state", () => {
    // A profile this app never wrote (for example HadryCode's own userData) must not be adopted.
    expect(hasExistingAppState([file("hadrycode.settings"), file("hadrycode.global.dat")])).toBe(false)
    expect(hasExistingAppState([directory("opencode")])).toBe(false)
  })
})
