import { createEffect, Show } from "solid-js"
import { BOT_LOGOS, botMarkLogo, isCustomBotLogo, normalizeBotLogo, type BotLogoId } from "./model"
import "./bots.css"

const eye = (x: number, y: number, height: number, rotation: number) =>
  `<g transform="rotate(${rotation} ${x} ${y})"><rect class="bot-eye" x="${(x - 1.45).toFixed(2)}" y="${(y - height / 2).toFixed(2)}" width="2.9" height="${height}" rx="1.45" fill="#000000"/></g>`

const eyes = (cx: number, cy: number, spread = 7, height = 6.6, rotation = 10) =>
  `<g class="bot-eyes">${eye(cx - spread / 2, cy, height, rotation)}${eye(cx + spread / 2, cy, height, rotation)}</g>`

const drop =
  "M16 2.8C18.9 7.4 27.4 13.6 27.4 20.2C27.4 26.6 22.3 30.2 16 30.2C9.7 30.2 4.6 26.6 4.6 20.2C4.6 13.6 13.1 7.4 16 2.8Z"

// Each preset is a white character with two black eyes, matching the playful geometric shapes from the brand reference.
const marks: Record<BotLogoId, string> = {
  square: `<rect x="3.6" y="3.6" width="24.8" height="24.8" rx="7.8" fill="currentColor"/>${eyes(16, 16)}`,
  blob: `<path d="M16.2 3.4C22.6 3.4 28.4 7.8 28.4 14.4C28.4 21.2 23.4 28.6 16 28.6C8.8 28.6 3.6 22.6 3.6 15.6C3.6 8.8 9.8 3.4 16.2 3.4Z" fill="currentColor"/>${eyes(16, 15.8, 7, 6.6, 8)}`,
  circle: `<circle cx="16" cy="16" r="13.2" fill="currentColor"/>${eyes(16, 16)}`,
  drop: `<path d="${drop}" fill="currentColor"/>${eyes(16, 20.2, 6.8, 6.4)}`,
  cloud: `<g fill="currentColor"><circle cx="16" cy="19.4" r="9.2"/><circle cx="9.6" cy="14" r="6.2"/><circle cx="17.2" cy="11.2" r="6.6"/><circle cx="23.2" cy="16.8" r="5.4"/></g>${eyes(16, 18.4, 6.8, 6.4)}`,
  bubble: `<circle cx="14.8" cy="18.2" r="11.4" fill="currentColor"/><circle cx="24.6" cy="7.8" r="5.2" fill="currentColor"/>${eyes(14.8, 18.4, 6.8, 6.4)}`,
  pill: `<rect x="2.8" y="9.2" width="26.4" height="13.6" rx="6.8" fill="currentColor"/>${eyes(16, 16, 6.8, 6.4)}`,
  triangle: `<path d="M14.3 5.2C15.2 3.6 16.8 3.6 17.7 5.2L28.9 23.8C29.9 25.5 28.7 27.6 26.7 27.6H5.3C3.3 27.6 2.1 25.5 3.1 23.8Z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>${eyes(16, 21.4, 6.2, 5.8)}`,
  flower: `<g fill="currentColor"><circle cx="16" cy="16" r="9.4"/><circle cx="25.6" cy="16" r="4.4"/><circle cx="22.8" cy="22.8" r="4.4"/><circle cx="16" cy="25.6" r="4.4"/><circle cx="9.2" cy="22.8" r="4.4"/><circle cx="6.4" cy="16" r="4.4"/><circle cx="9.2" cy="9.2" r="4.4"/><circle cx="16" cy="6.4" r="4.4"/><circle cx="22.8" cy="9.2" r="4.4"/></g>${eyes(16, 16, 6.6, 6.4)}`,
  hexagon: `<path d="M16 3.8 26.3 9.7C27 10.1 27.4 10.8 27.4 11.6V20.4C27.4 21.2 27 21.9 26.3 22.3L16 28.2 5.7 22.3C5 21.9 4.6 21.2 4.6 20.4V11.6C4.6 10.8 5 10.1 5.7 9.7Z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>${eyes(16, 16.2, 6.6, 6.4)}`,
}

export function BotLogo(props: {
  logo?: string
  size?: "tiny" | "small" | "medium" | "large"
  animated?: boolean
  /** Flat white silhouette with no tile or background; uploaded images fall back to the default shape. */
  variant?: "mark"
  class?: string
}) {
  const mark = () => props.variant === "mark"
  const custom = () => !mark() && isCustomBotLogo(props.logo)
  const id = () => (mark() ? botMarkLogo(props.logo) : custom() ? BOT_LOGOS[0] : (normalizeBotLogo(props.logo) ?? BOT_LOGOS[0]))
  let svg: SVGSVGElement | undefined

  createEffect(() => {
    const shape = marks[id()]

    if (svg && !custom()) svg.innerHTML = shape
  })

  return (
    <span
      class={`bot-logo ${props.class ?? ""}`}
      data-size={props.size ?? "medium"}
      data-variant={mark() ? "mark" : undefined}
      data-logo={custom() ? undefined : id()}
      data-custom={custom() ? "true" : undefined}
      data-animated={props.animated && !custom() ? "true" : undefined}
      aria-hidden="true"
    >
      <Show
        when={custom()}
        fallback={
          <svg
            ref={(element) => {
              svg = element
              if (element) element.innerHTML = marks[id()]
            }}
            viewBox="0 0 32 32"
            class="bot-logo-mark"
          />
        }
      >
        <img class="bot-logo-image" src={props.logo ?? ""} alt="" draggable={false} />
      </Show>
    </span>
  )
}

/** Distinctive animated sidebar mark: a white rounded bot with black eyes that look around and blink. */
export function BotSidebarLogo(props: { class?: string }) {
  return (
    <svg class={`bot-sidebar-logo ${props.class ?? ""}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4.6V3.4" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" />
      <circle cx="12" cy="2.4" r="1.5" fill="#ffffff" />
      <rect x="2.4" y="4.6" width="19.2" height="17" rx="6.4" fill="#ffffff" />
      <g class="bot-sidebar-eyes">
        <ellipse class="bot-sidebar-eye" cx="8.4" cy="12.6" rx="1.7" ry="2.2" fill="#000000" />
        <ellipse class="bot-sidebar-eye" cx="15.6" cy="12.6" rx="1.7" ry="2.2" fill="#000000" />
      </g>
    </svg>
  )
}
