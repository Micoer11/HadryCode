import { describe, expect, test } from "bun:test"
import {
  landSnow,
  remainingSnow,
  snowClumpPoint,
  snowRimY,
  snowSurface,
  sweepSnow,
  SNOW_BRUSH_RADIUS,
  SNOW_CAPACITY,
  type SnowClump,
} from "./snow-cap"

function seeded(seed: number) {
  let state = seed >>> 0

  return () => {
    state = (state * 1664525 + 1013904223) >>> 0

    return state / 4294967296
  }
}

describe("composer snow accumulation", () => {
  test("starts bare and only piles snow where a flake landed", () => {
    const clumps: SnowClump[] = []
    const random = seeded(7)
    const added = landSnow(clumps, 800, 400, random)

    expect(clumps.length).toBeGreaterThan(0)
    expect(added.length).toBe(clumps.length)

    for (const clump of clumps) {
      expect(Math.abs(clump.x * 800 - 400)).toBeLessThanOrEqual(14)
    }

    expect(remainingSnow(clumps, 800)).toBeGreaterThan(0)
    expect(sweepSnow(clumps, 800, 120, 120, SNOW_BRUSH_RADIUS)).toHaveLength(0)
    expect(remainingSnow(clumps, 800)).toBeGreaterThan(0)

    const removed = sweepSnow(clumps, 800, 400, 400, SNOW_BRUSH_RADIUS)

    expect(removed.length).toBeGreaterThan(0)
    expect(clumps).toHaveLength(0)
    expect(remainingSnow(clumps, 800)).toBe(0)
  })

  test("a busy column rises above a fresh landing and spreads wider", () => {
    const random = seeded(11)
    const clumps: SnowClump[] = []

    for (let index = 0; index < 40; index++) landSnow(clumps, 800, 400, random)

    const lone: SnowClump[] = []
    landSnow(lone, 800, 180, random)

    const busyTop = snowSurface(clumps, 800, 400)
    const loneTop = snowSurface(lone, 800, 180)

    if (busyTop === undefined || loneTop === undefined) throw new Error("expected snow surface")
    expect(busyTop).toBeLessThan(loneTop)
    expect(clumps.length).toBeGreaterThan(40)
    const last = clumps[clumps.length - 1]

    if (!last) throw new Error("expected clumps")
    expect(Math.abs(last.x * 800 - 400)).toBeLessThanOrEqual(14)
  })

  test("a small brush carves only the columns it crosses", () => {
    const random = seeded(23)
    const clumps: SnowClump[] = []

    for (let index = 0; index < 260; index++) landSnow(clumps, 800, random() * 800, random)

    const before = remainingSnow(clumps, 800)
    const removed = sweepSnow(clumps, 800, 380, 420)

    expect(removed.length).toBeGreaterThan(0)

    for (const item of removed) {
      expect(item.x).toBeGreaterThanOrEqual(380 - SNOW_BRUSH_RADIUS - 20)
      expect(item.x).toBeLessThanOrEqual(420 + SNOW_BRUSH_RADIUS + 20)
    }

    expect(clumps.some((clump) => snowClumpPoint(clump, 800).x < 330)).toBe(true)
    expect(clumps.some((clump) => snowClumpPoint(clump, 800).x > 470)).toBe(true)
    expect(remainingSnow(clumps, 800)).toBe(before - removed.length)
  })

  test("a drag across the rim wipes every drift clean", () => {
    const random = seeded(31)
    const clumps: SnowClump[] = []

    for (let index = 0; index < 300; index++) landSnow(clumps, 800, random() * 800, random)

    const removed = sweepSnow(clumps, 800, 0, 800, SNOW_BRUSH_RADIUS)

    expect(removed.length).toBeGreaterThan(200)
    expect(remainingSnow(clumps, 800)).toBe(0)

    // Once swept, freshly falling flakes can build it back up.
    landSnow(clumps, 800, 240, random)
    expect(remainingSnow(clumps, 800)).toBeGreaterThan(0)
  })

  test("accumulation caps out, and sweeping frees room for new snow", () => {
    const random = seeded(41)
    const clumps: SnowClump[] = []

    for (let index = 0; index < 1200; index++) landSnow(clumps, 800, 120 + (index % 560), random)

    expect(clumps.length).toBeLessThanOrEqual(SNOW_CAPACITY)
    expect(clumps.length).toBeGreaterThan(SNOW_CAPACITY - 5)

    sweepSnow(clumps, 800, 300, 500)
    expect(clumps.length).toBeLessThan(SNOW_CAPACITY)

    const added = landSnow(clumps, 800, 400, random)
    expect(added.length).toBeGreaterThan(0)
    expect(remainingSnow(clumps, 800)).toBeGreaterThan(0)
  })

  test("landings close to the rounded ends stay out of the invisible corner taper", () => {
    const clumps: SnowClump[] = []
    const random = seeded(53)

    expect(landSnow(clumps, 800, 2, random)).toHaveLength(0)
    expect(landSnow(clumps, 800, 798, random)).toHaveLength(0)
    expect(landSnow(clumps, 800, 36, random).length).toBeGreaterThan(0)
    expect(snowRimY(0, 800)).toBe(28)
    expect(snowRimY(400, 800)).toBe(0)
    expect(snowRimY(28, 800)).toBe(0)
  })
})
