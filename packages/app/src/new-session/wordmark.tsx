import { Glyph, Logo } from "@hadrycode/ui/logo"
import "./wordmark.css"

export function NewSessionWordmark() {
  return (
    <>
      <div
        data-component="new-session-wordmark"
        aria-hidden="true"
        class="pointer-events-none mx-auto flex w-full max-w-[388px] items-center justify-center gap-2.5"
        dir="ltr"
      >
        <div data-slot="wordmark-app-icon" class="flex shrink-0 items-center justify-center">
          <Glyph class="block h-[30px] w-auto" />
        </div>
        <div data-slot="wordmark-reveal" class="relative h-[42px] w-[182px] shrink-0 text-white">
          <Logo class="block size-full" />
          <Logo class="wordmark-shimmer absolute inset-0 block size-full" />
        </div>
      </div>
      <svg width="0" height="0" class="absolute" aria-hidden="true">
        <defs>
          <linearGradient id="new-session-wordmark-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98" />
            <stop offset="48%" stop-color="#d9e7ff" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#9bb6e4" stop-opacity="0.58" />
          </linearGradient>
        </defs>
      </svg>
    </>
  )
}
