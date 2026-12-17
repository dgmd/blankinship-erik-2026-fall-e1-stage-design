// ============================================================================
// Theme.tsx: the few things every code file shares, written once.
//
// The code files import from here:
//   import { BACKEND, INK, off } from "./Theme.tsx"
//
// COLORS: these are the project's Color Styles (Assets › Colors › Stage),
// not copies of them. Each one is the style's CSS variable, so changing a
// color in the Assets panel changes it in the code too. (The value after the
// comma is only a fallback, used if the style were ever deleted.)
// ============================================================================

import type { CSSProperties } from "react"

// The backend (Convex). See stage-design-convex/convex/http.ts.
export const BACKEND = "https://YOUR-DEPLOYMENT.convex.site"

export const INK = "var(--token-ee5e60e5-c013-4707-898d-7d3218d0f5c0, rgb(26, 6, 10))"
export const GOLD = "var(--token-0d17e075-8890-4b41-8a01-f7dc5a2bf71b, rgba(212, 167, 58, 0.95))"
export const GOLD_LINE = "var(--token-800e3c04-edb7-40dc-8fb2-c3478c76681f, rgba(212, 167, 58, 0.6))"
export const LINEN = "var(--token-3656bac1-3a51-4f5d-85ed-fcb5223a12e5, rgb(240, 235, 223))"
export const PAPER = "var(--token-801918be-ed66-450a-8bd5-23837513b05c, rgb(255, 248, 231))"

// A see-through version of a color: faded(LINEN, 0.06) is Linen at 6%.
export function faded(color: string, amount: number) {
    return `color-mix(in srgb, ${color} ${amount * 100}%, transparent)`
}

// A button that's switched off: dimmed, and it ignores clicks (so Framer's
// own Click interaction doesn't fire either).
export function off(style: CSSProperties | undefined): CSSProperties {
    return { ...style, opacity: 0.35, pointerEvents: "none" }
}
