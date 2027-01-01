import { splitProps, type ComponentProps } from "solid-js"
import "./session-progress-indicator-v2.css"

/**
 * Working-session mark: the HadryCode code glyph (`</>`) with each stroke pulsing in sequence.
 * Drawn inline so it stays crisp at 12–24px and follows the surrounding text color.
 */
export function SessionProgressIndicatorV2(props: ComponentProps<"svg">) {
  const [local, rest] = splitProps(props, ["class", "classList", "width", "height"])
  const width = () => local.width ?? 16

  return (
    <svg
      {...rest}
      class={local.class}
      classList={local.classList}
      width={width()}
      height={local.height ?? 16}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      data-component="session-progress-indicator-v2"
      aria-hidden={rest["aria-hidden"] ?? "true"}
    >
      <g stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path data-glyph="open" d="M5.7 3.5 2.2 8l3.5 4.5" />
        <path data-glyph="slash" d="M9.7 2.7 6.3 13.3" />
        <path data-glyph="close" d="M10.3 3.5 13.8 8l-3.5 4.5" />
      </g>
    </svg>
  )
}
