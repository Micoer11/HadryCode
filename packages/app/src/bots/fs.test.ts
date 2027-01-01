import { describe, expect, test } from "bun:test"
import { markBotAgent } from "./fs"

describe("markBotAgent", () => {
  test("adds bot: true to older bot frontmatter and keeps the body intact", () => {
    const content = '---\ndescription: "Researches topics"\nmode: primary\n---\n\nYou are a research bot.\n'
    expect(markBotAgent(content)).toBe(
      '---\ndescription: "Researches topics"\nmode: primary\nbot: true\n---\n\nYou are a research bot.\n',
    )
  })

  test("keeps CRLF line endings", () => {
    const content = "---\r\nmode: primary\r\n---\r\nBody\r\n"
    expect(markBotAgent(content)).toBe("---\r\nmode: primary\r\nbot: true\r\n---\r\nBody\r\n")
  })

  test("replaces an explicit false marker and skips files already marked as bots", () => {
    expect(markBotAgent("---\nmode: primary\nbot: false\n---\n")).toBe("---\nmode: primary\nbot: true\n---\n")
    expect(markBotAgent("---\nmode: primary\nbot: true\n---\n")).toBeUndefined()
  })

  test("leaves files without frontmatter alone", () => {
    expect(markBotAgent("Just instructions.")).toBeUndefined()
  })
})
