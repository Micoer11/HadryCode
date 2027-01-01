// Pure geometry for snow that falls onto the composer rim, packs into drifts, and is swept off by the pointer.

export type SnowClump = {
  /** Normalized horizontal position across the composer (0..1). */
  x: number
  /** Vertical offset in pixels from the rounded composer rim (negative rises above it). */
  y: number
  /** Base puff size in pixels before the edge taper. */
  radius: number
  /** Horizontal ellipse stretch. */
  stretch: number
  alpha: number
  sparkle: boolean
}

export type SnowClumpPoint = {
  x: number
  y: number
  radius: number
  stretch: number
  alpha: number
  sparkle: boolean
}

export const SNOW_CORNER_RADIUS = 28

export const SNOW_BRUSH_RADIUS = 9

export const SNOW_CAPACITY = 420

export const SNOW_MAX_RISE = 13

const SNOW_EDGE_START = 5

const SNOW_EDGE_RAMP = 26

const SNOW_LOCAL_SPAN = 10

const SNOW_SPREAD_MAX = 13

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

/** Top edge of the composer's rounded outline at a horizontal pixel position. */
export function snowRimY(x: number, width: number): number {
  const radius = Math.min(SNOW_CORNER_RADIUS, width / 2)

  if (x >= radius && x <= width - radius) return 0
  const dx = x < radius ? radius - x : x - (width - radius)

  if (dx >= radius) return radius

  return radius - Math.sqrt(Math.max(0, radius * radius - dx * dx))
}

/** Pixel geometry after the corners taper the snow down around the rounded rim. */
export function snowClumpPoint(clump: SnowClump, width: number): SnowClumpPoint {
  const x = clump.x * width
  const edge = Math.min(x, width - x)
  const taper = clamp01((edge - SNOW_EDGE_START) / SNOW_EDGE_RAMP)

  if (width <= 0 || taper <= 0) {
    return { x, y: 0, radius: 0, stretch: clump.stretch, alpha: 0, sparkle: clump.sparkle }
  }

  return {
    x,
    y: snowRimY(x, width) + clump.y,
    radius: clump.radius * (0.3 + 0.7 * taper),
    stretch: clump.stretch,
    alpha: clump.alpha * (0.55 + 0.45 * taper),
    sparkle: clump.sparkle,
  }
}

/** Highest packed layer near a column, or undefined when the rim there is still bare. */
export function snowSurface(clumps: SnowClump[], width: number, x: number): number | undefined {
  if (width <= 0) return undefined
  let top: number | undefined

  for (const clump of clumps) {
    if (Math.abs(clump.x * width - x) > SNOW_LOCAL_SPAN) continue

    if (top === undefined || clump.y < top) top = clump.y
  }

  return top
}

/**
 * One landed flake joins the drift where it touched. Snow only exists where flakes actually landed:
 * a fresh spot gets a low loose puff, while a busy spot stacks upward and spreads sideways.
 */
export function landSnow(
  clumps: SnowClump[],
  width: number,
  x: number,
  random: () => number = Math.random,
): SnowClump[] {
  const added: SnowClump[] = []

  if (width <= 0 || clumps.length >= SNOW_CAPACITY) return added

  const px = Math.max(0, Math.min(width, x))

  if (Math.min(px, width - px) <= SNOW_EDGE_START) return added

  let nearby = 0
  let top: number | undefined

  for (const clump of clumps) {
    if (Math.abs(clump.x * width - px) > SNOW_LOCAL_SPAN) continue
    nearby += 1

    if (top === undefined || clump.y < top) top = clump.y
  }

  const puffs = 1 + (nearby >= 3 && random() < 0.42 ? 1 : 0)
  const spread = nearby >= 6 ? Math.min(SNOW_SPREAD_MAX, 1.5 + (nearby - 6) * 0.32) : 1.4
  const loose = top === undefined || nearby < 4

  for (let index = 0; index < puffs && clumps.length < SNOW_CAPACITY; index++) {
    const offset = (random() - 0.5) * 2 * spread
    const nx = clamp01((px + offset) / width)
    const restY = -0.35 - random() * 1.35
    const piledY = top === undefined ? restY : Math.max(-SNOW_MAX_RISE, top - (0.28 + random() * 0.72))

    const clump: SnowClump = {
      x: nx,
      y: loose ? restY : piledY,
      radius: index === 0 ? 1.35 + random() * 1.05 : 0.9 + random() * 0.65,
      stretch: 1.15 + random() * 0.55,
      alpha: 0.72 + random() * 0.24,
      sparkle: random() < 0.08,
    }

    clumps.push(clump)
    added.push(clump)
  }

  return added
}

/**
 * Sweeps a horizontal pointer stroke through the rim. Only snow columns the brush crosses are knocked
 * off, so dragging left or right carves a clean trail and leaves the rest of the drift untouched.
 */
export function sweepSnow(
  clumps: SnowClump[],
  width: number,
  fromX: number,
  toX: number,
  brushRadius = SNOW_BRUSH_RADIUS,
): SnowClumpPoint[] {
  const removed: SnowClumpPoint[] = []

  if (width <= 0) return removed

  const minX = Math.min(fromX, toX) - brushRadius
  const maxX = Math.max(fromX, toX) + brushRadius

  for (let index = clumps.length - 1; index >= 0; index--) {
    const clump = clumps[index]

    if (!clump) continue
    const point = snowClumpPoint(clump, width)

    if (point.radius <= 0) continue

    const reach = point.radius * 0.6

    if (point.x < minX - reach || point.x > maxX + reach) continue

    clumps.splice(index, 1)
    removed.push(point)
  }

  return removed
}

/** Number of visible clumps still resting on the bar. */
export function remainingSnow(clumps: SnowClump[], width: number): number {
  let count = 0

  for (const clump of clumps) {
    if (snowClumpPoint(clump, width).radius > 0) count += 1
  }

  return count
}
