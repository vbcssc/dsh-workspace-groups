/** Shared status tone and label resolution for session rows and search results. */
import type { SessionPendingInteraction } from "./tree.ts"
import type { Translate } from "./time.ts"

/** Visual tone of a session status indicator. */
export type StatusTone = "pending" | "running" | "failed" | "completed"

/** Status facts shared by SessionNode and SearchResultNode. */
export interface StatusFacts {
  readonly pendingInteraction?: SessionPendingInteraction | undefined
  readonly running: boolean
  readonly failed: boolean
  readonly completed: boolean
}

/** @param facts - session status facts. @returns the tone to display, or undefined for idle rows. */
export function statusTone(facts: StatusFacts): StatusTone | undefined {
  if (facts.pendingInteraction !== undefined) return "pending"
  if (facts.running) return "running"
  if (facts.failed) return "failed"
  if (facts.completed) return "completed"
  return undefined
}

/** @param facts - session status facts. @param t - translator. @returns the accessible tooltip text. */
export function statusLabel(facts: StatusFacts, t: Translate): string | undefined {
  switch (facts.pendingInteraction) {
    case "approval": return t("status.approval")
    case "plan-review": return t("status.planReview")
    case "question": return t("status.question")
    case undefined: break
  }
  if (facts.running) return t("status.running")
  if (facts.failed) return t("status.failed")
  if (facts.completed) return t("status.completed")
  return undefined
}
