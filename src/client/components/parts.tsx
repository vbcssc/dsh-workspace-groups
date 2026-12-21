/** Small shared controls: inline editor, overflow button and error banner. */
import { useEffect, useRef, useState, type ReactElement } from "react"
import type { SectionNode } from "../tree.ts"
import { nextWatermark } from "../tree.ts"
import type { Translate } from "../time.ts"

export interface InlineInputProps {
  readonly initial: string
  readonly placeholder: string
  readonly ariaLabel: string
  readonly maxLength?: number
  readonly onSubmit: (value: string) => Promise<boolean>
  readonly onCancel: () => void
}

/** Row-inline editor: Enter submits, Escape cancels, busy blocks double submit. */
export function InlineInput(props: InlineInputProps): ReactElement {
  const [value, setValue] = useState(props.initial)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const input = inputRef.current
    if (input === null) return
    input.focus()
    input.select()
  }, [])
  const submit = async (): Promise<void> => {
    if (busy) return
    const trimmed = value.trim()
    if (trimmed === "") { props.onCancel(); return }
    setBusy(true)
    try {
      const ok = await props.onSubmit(trimmed)
      if (!ok) setBusy(false)
    } catch {
      setBusy(false)
    }
  }
  return (
    <div className="dsh-wg-inline">
      <input
        ref={inputRef}
        className="dsh-wg-inline-input"
        value={value}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        maxLength={props.maxLength}
        disabled={busy}
        onChange={(event) => { setValue(event.target.value) }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); void submit() }
          else if (event.key === "Escape") { event.preventDefault(); props.onCancel() }
        }}
      />
    </div>
  )
}

export interface OverflowButtonProps {
  readonly section: SectionNode
  readonly t: Translate
  readonly onSetWatermark: (sectionKey: string, value: number) => void
}

/** Show-more / show-less control driven by the section watermark state. */
export function OverflowButton({ section, t, onSetWatermark }: OverflowButtonProps): ReactElement | null {
  if (!section.canToggleOverflow) return null
  const expanded = section.sessionsExpanded
  const label = expanded ? t("overflowCollapse") : t("overflowButton", { n: section.hiddenCount })
  return (
    <button
      type="button"
      className="dsh-wg-overflow"
      data-overflow-key={section.key}
      aria-expanded={expanded}
      onClick={() => {
        if (expanded) onSetWatermark(section.key, 0)
        else onSetWatermark(section.key, nextWatermark(section.hiddenCount, section.watermark))
      }}
    >
      {label}
    </button>
  )
}

export interface ErrorBannerProps {
  readonly message: string
  readonly retryLabel: string
  readonly onRetry: () => void
}

/** Inline failure banner with a retry affordance. */
export function ErrorBanner({ message, retryLabel, onRetry }: ErrorBannerProps): ReactElement {
  return (
    <div className="dsh-wg-error" role="alert">
      <span className="dsh-wg-error-text">{message}</span>
      <button type="button" className="dsh-wg-linkbtn" onClick={onRetry}>{retryLabel}</button>
    </div>
  )
}
