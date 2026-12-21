/** Compact relative-time bucketing and localization helpers. */

export type RelativeTimeUnit = "now" | "minutes" | "hours" | "days" | "months" | "years"

export interface RelativeTime {
  readonly unit: RelativeTimeUnit
  readonly n: number
}

/** Structural translate function matching the renderer-injected `t`. */
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/**
 * Bucket a dated moment relative to now.
 * @param at - epoch ms of the dated moment.
 * @param now - current epoch ms.
 * @returns the compact bucket and magnitude (0 for now).
 */
export function relativeTime(at: number, now: number): RelativeTime {
  const MINUTE = 60_000
  const HOUR = 3_600_000
  const DAY = 86_400_000
  const diff = Math.max(0, now - at)
  if (diff < MINUTE) return { unit: "now", n: 0 }
  if (diff < HOUR) return { unit: "minutes", n: Math.floor(diff / MINUTE) }
  if (diff < DAY) return { unit: "hours", n: Math.floor(diff / HOUR) }
  if (diff < 30 * DAY) return { unit: "days", n: Math.floor(diff / DAY) }
  if (diff < 365 * DAY) return { unit: "months", n: Math.floor(diff / (30 * DAY)) }
  return { unit: "years", n: Math.floor(diff / (365 * DAY)) }
}

/**
 * Localized compact relative time ("刚刚"/"5分钟" in zh, "now"/"5min" in en).
 * @param updatedAt - session update epoch ms.
 * @param now - current epoch ms.
 * @param t - dictionary translate function.
 * @returns the row trailing label.
 */
export function timeLabel(updatedAt: number, now: number, t: Translate): string {
  const { unit, n } = relativeTime(updatedAt, now)
  return unit === "now" ? t("time.now") : t(`time.${unit}`, { n })
}

/**
 * Hover variant wrapping distances in the ago template; the now bucket stays bare.
 * @param updatedAt - session update epoch ms.
 * @param now - current epoch ms.
 * @param t - dictionary translate function.
 * @returns the hover card label.
 */
export function agoLabel(updatedAt: number, now: number, t: Translate): string {
  const { unit, n } = relativeTime(updatedAt, now)
  return unit === "now" ? t("time.now") : t("time.ago", { t: t(`time.${unit}`, { n }) })
}
