import { describe, expect, test } from "bun:test"
import { detectHemisphere, snowSeason } from "./season"

describe("snow season", () => {
  test("uses the locale region and falls back to the time zone", () => {
    expect(detectHemisphere(["ar-EG", "ar"], "ar-EG", "Africa/Cairo")).toBe("north")
    expect(detectHemisphere(["en-AU"], "en-AU", "Australia/Sydney")).toBe("south")
    expect(detectHemisphere(["pt-BR"], "pt-BR", "America/Sao_Paulo")).toBe("south")
    expect(detectHemisphere([], "ar", "Australia/Sydney")).toBe("south")
    expect(detectHemisphere(["en"], "en", "Africa/Cairo")).toBe("north")
  })

  test("shows snow in northern winter and around New Year", () => {
    const date = (month: number, day: number) => new Date(2026, month - 1, day)

    for (const [month, day] of [
      [12, 1],
      [1, 15],
      [2, 28],
      [12, 25],
      [1, 5],
    ]) {
      expect(snowSeason(date(month, day), "north")).toBe(true)
    }

    for (const [month, day] of [
      [3, 1],
      [7, 15],
      [11, 30],
    ]) {
      expect(snowSeason(date(month, day), "north")).toBe(false)
    }
  })

  test("shifts winter for southern countries while keeping New Year snow", () => {
    const date = (month: number, day: number) => new Date(2026, month - 1, day)

    for (const [month, day] of [
      [6, 1],
      [7, 15],
      [8, 31],
      [12, 25],
      [1, 5],
    ]) {
      expect(snowSeason(date(month, day), "south")).toBe(true)
    }

    for (const [month, day] of [
      [1, 6],
      [3, 1],
      [5, 31],
      [9, 1],
      [12, 24],
    ]) {
      expect(snowSeason(date(month, day), "south")).toBe(false)
    }
  })
})
