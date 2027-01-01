import { type ComponentProps } from "solid-js"

// Rounded app mark generated from the HadryCode logo artwork (256px PNG, transparent corners).
// Kept inline so the mark renders synchronously in every shell without an asset request.
const mark = [
  "data:image/png;base64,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",
].join("")

// Bare white app glyph extracted from the same HadryCode artwork with a transparent
// background, for surfaces where the mark sits beside the wordmark instead of inside
// the rounded dark tile.
const glyph =
  "data:image/png;base64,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"

const MarkArt = (props: { slot: string }) => {
  return (
    <image
      data-slot={props.slot}
      href={mark}
      x="0"
      y="0"
      width="100"
      height="100"
      preserveAspectRatio="xMidYMid meet"
    />
  )
}

// Bare glyph (no tile/background) for lockups that sit next to the HadryCode wordmark.
export const Glyph = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-glyph"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 128 83"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <image
        data-slot="logo-glyph-image"
        href={glyph}
        x="0"
        y="0"
        width="128"
        height="83"
        preserveAspectRatio="xMidYMid meet"
      />
    </svg>
  )
}

export const Mark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <MarkArt slot="logo-mark-image" />
    </svg>
  )
}

// HadryCode Free provider mark, using the shared app mark.
export const FreeMark = (props: { class?: string }) => {
  return (
    <svg
      data-component="logo-free-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <MarkArt slot="logo-free-mark-image" />
    </svg>
  )
}

// Compact HadryCode mark for splash surfaces, same artwork as Mark above.
export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <MarkArt slot="logo-splash-image" />
    </svg>
  )
}

// The wordmark renders at its natural Tahoma metrics (no textLength squeeze). Keep the viewBox
// close to the real advance width so titles sized by height keep the designed proportions.
export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 182 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <text
        x="0"
        y="31"
        direction="ltr"
        unicode-bidi="isolate"
        font-family="Tahoma, 'Segoe UI', system-ui, sans-serif"
        font-size="32"
        font-weight="700"
        letter-spacing="0"
        fill="currentColor"
      >
        HadryCode
      </text>
    </svg>
  )
}
