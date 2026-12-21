/** Accessible status glyph: spinning ring, clock, green dot, or alert ring. */
import type { ReactElement } from "react"
import type { StatusTone } from "../status.ts"

export interface StatusIconProps {
  readonly tone: StatusTone
  readonly label: string
}

function glyph(tone: StatusTone): ReactElement {
  switch (tone) {
    case "running":
      return (
        <svg className="dsh-wg-spinner" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden="true">
          <path d="M8 2.4a5.6 5.6 0 1 1-5.6 5.6" />
        </svg>
      )
    case "pending":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" />
          <path d="M8 4.7V8l2.2 1.4" />
        </svg>
      )
    case "failed":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" />
          <path d="M8 4.9v3.4" />
          <circle cx="8" cy="11.1" r="0.7" fill="currentColor" stroke="none" />
        </svg>
      )
    case "completed":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="8" r="4" />
        </svg>
      )
  }
}

/** Renders one status indicator with tooltip and img semantics. */
export function StatusIcon({ tone, label }: StatusIconProps): ReactElement {
  return (
    <span className={`dsh-wg-ind ${tone}`} title={label} aria-label={label} role="img">
      {glyph(tone)}
    </span>
  )
}
