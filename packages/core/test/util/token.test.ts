import { expect, test } from "bun:test"
import { Token } from "@hadrycode/core/util/token"

test("estimates ordinary and repeated text at four characters per token", () => {
  expect(Token.estimate("")).toBe(0)
  expect(Token.estimate("You are a helpful assistant.")).toBe(7)
  expect(Token.estimate("x".repeat(4_000))).toBe(1_000)
  expect(Token.estimate("text".repeat(10_000))).toBe(10_000)
  expect(Token.estimate('{"type":"object"}')).toBe(4)
})

test("estimates dense alphanumeric runs at about two characters per token", () => {
  const encoded = "cvcwtpmnbckc6oz3".repeat(1_000)
  expect(Token.estimate(encoded)).toBe(8_000)
  expect(Token.estimate(encoded)).toBeGreaterThan(Token.estimate("x".repeat(encoded.length)))
})
