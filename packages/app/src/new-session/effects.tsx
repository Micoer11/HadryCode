import { createMediaQuery } from "@solid-primitives/media"
import { For, Show, onCleanup, onMount } from "solid-js"
import {
  landSnow,
  snowClumpPoint,
  snowRimY,
  snowSurface,
  sweepSnow,
  type SnowClump,
  type SnowClumpPoint,
} from "./snow-cap"
import "./effects.css"

// Every flake is an independent dot with its own fall, wind and pointer depth. The fall uses literal
// per-flake transform keyframes on compositor-only layers (no layout, paint or main-thread work), so
// the count stays cheap even on integrated GPUs: six flakes read as a gentle winter drift without
// touching the start-screen frame budget.
const FLAKE_COUNT = 6

type Snowflake = {
  left: number
  size: number
  duration: number
  delay: number
  wind: number
  depth: number
  opacity: number
}

// Deterministic flakes keep the snowfall steady across re-renders and window resizes.
function createSnowflakes(): Snowflake[] {
  let seed = 20261225

  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0

    return seed / 4294967296
  }

  return Array.from({ length: FLAKE_COUNT }, (_, index) => {
    // Stratify depth from far to near so the small scene covers both distance layers.
    const depth = 0.3 + (index / Math.max(1, FLAKE_COUNT - 1)) * 0.7
    // Offset each clock slightly so no two flakes ever share the same speed.
    const duration = 10 + (1 - depth) * 8 + random() * 2 + index * 0.041

    return {
      // Spread flakes evenly across the width so the sparse scene never clumps to one side.
      left: ((index + 0.5 + (random() - 0.5) * 0.45) / FLAKE_COUNT) * 100,
      // Fine snow dust: far specks are ~4px across and near ones stay under 6.4px, so they settle on
      // the glass instead of reading as heavy dots.
      size: 1.55 + depth * 1.35 + random() * 0.25,
      duration,
      delay: random() * duration,
      // Each flake catches the same breeze differently: some drift right, some left, at their own angle.
      wind: (random() - 0.5) * 2 * (10 + (1 - depth) * 24),
      depth,
      opacity: 0.42 + depth * 0.28 + random() * 0.06,
    }
  })
}

const snowflakes = createSnowflakes()

// Literal per-flake keyframes keep Chromium's compositor in charge of the fall. Keyframes that read
// CSS custom properties cannot be composited and ran on the main thread, dropping frames. The
// viewport height keeps each fall ending just below the glass on resize without rebuilding animations.
const snowKeyframes = snowflakes
  .map(
    (flake, index) =>
      `@keyframes new-session-snow-fall-${index}{from{transform:translate3d(0,-12px,0)}to{transform:translate3d(${flake.wind.toFixed(1)}px,calc(100vh + 24px),0)}}`,
  )
  .join("\n")

export function NewSessionSnow() {
  const reducedMotion = createMediaQuery("(prefers-reduced-motion: reduce)")
  let host: HTMLDivElement | undefined
  let frame = 0
  let target = { x: 0, y: 0 }

  onMount(() => {
    // Snow answers to the mouse only: the pointer nudges each flake through one shared unitless
    // variable, multiplied by that flake's own depth on its outer wrapper. Typing, scrolling and the
    // composer never move or repaint it, and the fall animation stays on the inner dot.
    const apply = () => {
      frame = 0
      host?.style.setProperty("--snow-drift-x", target.x.toFixed(3))
      host?.style.setProperty("--snow-drift-y", target.y.toFixed(3))
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply)
    }

    const onMove = (event: PointerEvent) => {
      if (reducedMotion()) return
      const width = window.innerWidth || 1
      const height = window.innerHeight || 1

      target = {
        x: Math.max(-1, Math.min(1, (event.clientX / width) * 2 - 1)),
        y: Math.max(-1, Math.min(1, (event.clientY / height) * 2 - 1)),
      }
      schedule()
    }

    const onLeave = () => {
      if (reducedMotion()) return
      target = { x: 0, y: 0 }
      schedule()
    }

    window.addEventListener("pointermove", onMove, { passive: true })
    document.addEventListener("mouseleave", onLeave)
    onCleanup(() => {
      window.removeEventListener("pointermove", onMove)
      document.removeEventListener("mouseleave", onLeave)

      if (frame) cancelAnimationFrame(frame)
    })
  })

  return (
    <div ref={host} aria-hidden="true" data-slot="new-session-snow" class="pointer-events-none absolute inset-0">
      <Show when={!reducedMotion()}>
        <style>{snowKeyframes}</style>
        <For each={snowflakes}>
          {(flake, index) => (
            <div
              data-slot="new-session-snow-flake"
              style={{
                left: `${flake.left.toFixed(2)}%`,
                width: `${(flake.size * 2).toFixed(2)}px`,
                height: `${(flake.size * 2).toFixed(2)}px`,
                "margin-left": `${(-flake.size).toFixed(2)}px`,
                "--snow-depth": flake.depth.toFixed(2),
              }}
            >
              <div
                data-slot="new-session-snow-dot"
                style={{
                  opacity: flake.opacity.toFixed(2),
                  animation: `new-session-snow-fall-${index()} ${flake.duration.toFixed(3)}s linear -${flake.delay.toFixed(3)}s infinite`,
                }}
              />
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}

const COMPOSER_SNOW_FALL = 160

const COMPOSER_SNOW_MAX_PARTICLES = 480

const COMPOSER_SNOW_FLAKES = 10

const COMPOSER_SNOW_RIM_ABOVE = 24

const COMPOSER_SNOW_RIM_BELOW = 14

type SnowParticle = {
  x: number
  y: number
  vx: number
  vy: number
  gravity: number
  size: number
  alpha: number
  age: number
  life: number
}

type DriftingFlake = {
  x: number
  y: number
  vx: number
  vy: number
  sway: number
  swayPhase: number
  swaySpeed: number
  size: number
  alpha: number
}

type SnowBounds = {
  left: number
  top: number
  width: number
  height: number
}

function createSnowRandom(seed: number) {
  let state = seed >>> 0

  return () => {
    state = (state * 1664525 + 1013904223) >>> 0

    return state / 4294967296
  }
}

function createPuffSprite(stops: Array<[number, string]>) {
  const sprite = document.createElement("canvas")
  const size = 64
  sprite.width = size
  sprite.height = size
  const context = sprite.getContext("2d")

  if (!context) return sprite
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)

  for (const [offset, color] of stops) gradient.addColorStop(offset, color)
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)

  return sprite
}

// Snow starts with a clean chat bar. Foreground flakes fall onto the rounded rim and each landing packs
// a little more snow exactly where it touched; sweeping the pointer along the rim knocks only the touched
// columns off so they rain down the chat bar while the rest of the drift stays. New flakes keep landing
// afterwards, so the bar slowly rebuilds. The canvas never takes pointer events, and it is hidden under
// prefers-reduced-motion like the ambient snowfall.
export function ComposerSnow() {
  const reducedMotion = createMediaQuery("(prefers-reduced-motion: reduce)")

  return (
    <Show when={!reducedMotion()}>
      <ComposerSnowCanvas />
    </Show>
  )
}

function ComposerSnowCanvas() {
  let canvas: HTMLCanvasElement | undefined

  onMount(() => {
    const flakeCanvas = canvas
    const host = flakeCanvas?.parentElement
    const flakeContext = flakeCanvas?.getContext("2d")

    if (!flakeCanvas || !host || !flakeContext) return

    // Settled snow gets its own canvas so it repaints only when a clump lands or is swept away.
    const pileCanvas = document.createElement("canvas")
    pileCanvas.setAttribute("aria-hidden", "true")
    pileCanvas.dataset.slot = "composer-snow-pile"
    const pileContext = pileCanvas.getContext("2d")

    if (!pileContext) return

    host.insertBefore(pileCanvas, flakeCanvas)

    const random = createSnowRandom(20261229)
    const clumps: SnowClump[] = []
    const particles: SnowParticle[] = []
    const flakes: DriftingFlake[] = []

    const flakeSprite = createPuffSprite([
      [0, "rgba(255,255,255,1)"],
      [0.52, "rgba(255,255,255,0.98)"],
      [0.8, "rgba(232,242,255,0.52)"],
      [1, "rgba(226,238,255,0)"],
    ])

    const pileSprite = createPuffSprite([
      [0, "rgba(255,255,255,1)"],
      [0.3, "rgba(255,255,255,0.95)"],
      [0.62, "rgba(242,248,255,0.66)"],
      [0.86, "rgba(228,240,255,0.22)"],
      [1, "rgba(226,238,255,0)"],
    ])

    const shadeSprite = createPuffSprite([
      [0, "rgba(154,187,240,0.52)"],
      [0.62, "rgba(154,187,240,0.3)"],
      [1, "rgba(154,187,240,0)"],
    ])

    let bounds: SnowBounds = { left: 0, top: 0, width: 1, height: 1 }
    let canvasHeight = 1
    let dpr = 1
    let pixelWidth = 1
    let pixelHeight = 1
    let boundsInvalid = true
    let pileDirty = true
    let frame = 0
    let lastTime = 0
    let pointer: { x: number; y: number; time: number } | undefined
    const marks: Array<{ x: number; y: number; radius: number }> = []

    const spawnFlake = (initial: boolean): DriftingFlake => {
      const depth = random()

      return {
        x: random() * bounds.width,
        y: initial ? -8 + random() * Math.max(16, bounds.top * 0.4) : -8 - random() * 30,
        vx: (random() - 0.5) * 18,
        // A slightly quicker fall reads clearly while keeping the calm winter drift.
        vy: 66 + depth * 76 + random() * 12,
        sway: 3 + random() * 8,
        swayPhase: random() * Math.PI * 2,
        swaySpeed: 0.7 + random() * 1.1,
        size: 1 + depth * 0.75 + random() * 0.25,
        alpha: 0.52 + depth * 0.34 + random() * 0.08,
      }
    }

    const clearFlakes = () => {
      marks.length = 0
      flakeContext.setTransform(1, 0, 0, 1, 0, 0)
      flakeContext.clearRect(0, 0, pixelWidth, pixelHeight)
    }

    const syncBounds = () => {
      boundsInvalid = false
      const rect = host.getBoundingClientRect()
      const width = Math.max(1, rect.width)
      const height = Math.max(1, rect.height)
      const top = rect.top
      const left = rect.left

      if (width === bounds.width && height === bounds.height && top === bounds.top && left === bounds.left) return

      const widthChanged = width !== bounds.width
      bounds = { left, top, width, height }
      canvasHeight = Math.max(1, top + height + COMPOSER_SNOW_FALL)
      dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      pixelWidth = Math.max(1, Math.round(width * dpr))
      pixelHeight = Math.max(1, Math.round(canvasHeight * dpr))

      // Both surfaces span the viewport above the composer so the pile and flakes share coordinates.
      for (const surface of [pileCanvas, flakeCanvas]) {
        surface.style.top = `${-top}px`
        surface.style.height = `${canvasHeight}px`

        if (surface.width !== pixelWidth) surface.width = pixelWidth

        if (surface.height !== pixelHeight) surface.height = pixelHeight
      }

      pileDirty = true
      clearFlakes()

      if (!flakes.length || widthChanged) {
        flakes.length = 0

        for (let index = 0; index < COMPOSER_SNOW_FLAKES; index++) flakes.push(spawnFlake(true))
      }
    }

    const redrawPile = () => {
      pileDirty = false
      pileContext.setTransform(dpr, 0, 0, dpr, 0, 0)
      pileContext.clearRect(0, 0, bounds.width, canvasHeight)
      pileContext.save()
      pileContext.translate(0, bounds.top)

      // Cool underside first so the white drifts read as packed snow lifting off the glass.
      for (const clump of clumps) {
        const point = snowClumpPoint(clump, bounds.width)

        if (point.radius <= 0) continue
        const drawWidth = point.radius * point.stretch * 3.2
        const drawHeight = point.radius * 2.9
        pileContext.globalAlpha = point.alpha * 0.4
        pileContext.drawImage(shadeSprite, point.x - drawWidth / 2, point.y + 1 - drawHeight / 2, drawWidth, drawHeight)
      }

      for (const clump of clumps) {
        const point = snowClumpPoint(clump, bounds.width)

        if (point.radius <= 0) continue
        const drawWidth = point.radius * point.stretch * 3.2
        const drawHeight = point.radius * 2.9
        pileContext.globalAlpha = point.alpha
        pileContext.drawImage(pileSprite, point.x - drawWidth / 2, point.y - drawHeight / 2, drawWidth, drawHeight)

        if (point.sparkle) {
          pileContext.globalAlpha = Math.min(1, point.alpha + 0.05)
          pileContext.fillStyle = "#ffffff"
          pileContext.beginPath()
          pileContext.arc(point.x - point.radius * 0.18, point.y - point.radius * 0.3, 0.7, 0, Math.PI * 2)
          pileContext.fill()
        }
      }

      pileContext.globalAlpha = 1
      pileContext.restore()
    }

    const drawFlakes = () => {
      if (pileDirty) redrawPile()
      flakeContext.setTransform(dpr, 0, 0, dpr, 0, 0)
      flakeContext.globalAlpha = 1

      // Only the previous frame's sprites are cleared; the falling layer never touches the pile canvas.
      for (const mark of marks) {
        const left = Math.floor(mark.x - mark.radius)
        const top = Math.floor(mark.y - mark.radius)
        flakeContext.clearRect(left, top, Math.ceil(mark.radius * 2) + 1, Math.ceil(mark.radius * 2) + 1)
      }

      marks.length = 0

      const paint = (x: number, y: number, size: number, alpha: number) => {
        flakeContext.globalAlpha = alpha
        flakeContext.drawImage(flakeSprite, x - size / 2, y - size / 2, size, size)
        marks.push({ x, y, radius: size / 2 + 1.5 })
      }

      for (const flake of flakes) {
        const x = flake.x + Math.sin(flake.swayPhase) * flake.sway
        paint(x, flake.y, flake.size * 2.3, flake.alpha)
      }

      for (const particle of particles) {
        const fade = Math.min(1, (1 - particle.age / particle.life) * 2.6)
        paint(particle.x, particle.y, particle.size * 2.2, Math.max(0, particle.alpha * fade))
      }

      flakeContext.globalAlpha = 1
    }

    const tick = (time: number) => {
      frame = requestAnimationFrame(tick)
      const dt = lastTime ? Math.min(0.05, (time - lastTime) / 1000) : 0.016
      lastTime = time

      if (boundsInvalid) syncBounds()

      const width = bounds.width
      const rimBase = bounds.top

      for (const flake of flakes) {
        flake.y += flake.vy * dt
        flake.x += flake.vx * dt
        flake.swayPhase += flake.swaySpeed * dt

        const x = flake.x + Math.sin(flake.swayPhase) * flake.sway

        if (x < -12 || x > width + 12 || flake.y > canvasHeight + 20) {
          Object.assign(flake, spawnFlake(false))
          continue
        }

        const clamped = Math.max(0, Math.min(width, x))
        const surface = snowSurface(clumps, width, clamped) ?? 0
        const landingY = rimBase + snowRimY(clamped, width) + surface

        if (flake.y < landingY) continue

        if (x > 0 && x < width) {
          landSnow(clumps, width, x, random)
          pileDirty = true
        }

        Object.assign(flake, spawnFlake(false))
      }

      for (let index = particles.length - 1; index >= 0; index--) {
        const particle = particles[index]

        if (!particle) continue
        particle.age += dt

        if (particle.age >= particle.life || particle.y > canvasHeight + 16) {
          particles.splice(index, 1)
          continue
        }

        particle.vy += particle.gravity * dt
        particle.vx *= Math.pow(0.988, dt * 60)
        particle.x += particle.vx * dt
        particle.y += particle.vy * dt
      }

      drawFlakes()
    }

    const knockOff = (
      removed: SnowClumpPoint[],
      velocityX: number,
      velocityY: number,
    ) => {
      for (const item of removed) {
        const count = item.radius > 1.85 ? 2 : 1

        for (let index = 0; index < count; index++) {
          if (particles.length >= COMPOSER_SNOW_MAX_PARTICLES) particles.shift()

          particles.push({
            x: item.x + (Math.random() - 0.5) * item.radius * item.stretch * 2.4,
            y: bounds.top + item.y + (Math.random() - 0.5) * item.radius * 0.6,
            vx: velocityX * (0.1 + Math.random() * 0.16) + (Math.random() - 0.5) * 42,
            vy: velocityY * (0.08 + Math.random() * 0.12) + Math.random() * 30 - 12,
            gravity: 560 + Math.random() * 260,
            size: Math.max(0.7, item.radius * (0.48 + Math.random() * 0.32)),
            alpha: 0.78 + Math.random() * 0.2,
            age: 0,
            life: 0.62 + Math.random() * 0.62,
          })
        }
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!clumps.length) {
        pointer = undefined

        return
      }

      if (boundsInvalid) syncBounds()

      const width = bounds.width
      const x = event.clientX - bounds.left
      const y = event.clientY - bounds.top

      if (x < -8 || x > width + 8) {
        pointer = undefined

        return
      }

      const clamped = Math.max(0, Math.min(width, x))
      const rim = snowRimY(clamped, width)

      if (y < rim - COMPOSER_SNOW_RIM_ABOVE || y > rim + COMPOSER_SNOW_RIM_BELOW) {
        pointer = undefined

        return
      }

      const now = performance.now()
      const previous = pointer
      pointer = { x: clamped, y, time: now }

      if (!previous || !clumps.length) return

      // A paused or re-entered pointer starts a fresh stroke instead of carving across the gap.
      if (now - previous.time > 220) return

      const removed = sweepSnow(clumps, width, previous.x, clamped)

      if (!removed.length) return
      pileDirty = true
      const elapsed = Math.max(1, now - previous.time)
      knockOff(
        removed,
        Math.max(-1800, Math.min(1800, ((clamped - previous.x) / elapsed) * 1000)),
        Math.max(-1800, Math.min(1800, ((y - previous.y) / elapsed) * 1000)),
      )
    }

    const onPointerLeave = () => {
      pointer = undefined
    }

    const invalidate = () => {
      boundsInvalid = true
    }

    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(invalidate)

    observer?.observe(host)

    if (host.parentElement) observer?.observe(host.parentElement)

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (frame) cancelAnimationFrame(frame)
        frame = 0

        return
      }

      if (!frame) {
        lastTime = 0
        frame = requestAnimationFrame(tick)
      }
    }

    onCleanup(() => {
      window.removeEventListener("pointermove", onPointerMove)
      document.removeEventListener("mouseleave", onPointerLeave)
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("resize", invalidate)
      observer?.disconnect()
      pileCanvas.remove()

      if (frame) cancelAnimationFrame(frame)
    })

    window.addEventListener("pointermove", onPointerMove, { passive: true })
    document.addEventListener("mouseleave", onPointerLeave)
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("resize", invalidate, { passive: true })
    syncBounds()

    if (document.visibilityState !== "hidden") frame = requestAnimationFrame(tick)
  })

  return <canvas ref={canvas} aria-hidden="true" data-slot="composer-snow" />
}
