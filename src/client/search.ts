/** Search query sanitization and failure classification for the session.search wire contract. */

/** Pause between the latest keystroke and a Host content-search request. */
export const SEARCH_DEBOUNCE_MS = 250
/** `session.search` wire bound, measured in JavaScript UTF-16 code units. */
export const SEARCH_QUERY_MAX_CODE_UNITS = 500

/**
 * Strip NUL characters and cap the query at the wire bound without splitting a surrogate pair.
 * @param value - raw input value.
 * @returns the sanitized query.
 */
export function sanitizeSearchQuery(value: string): string {
  const withoutNul = value.replaceAll("\0", "")
  if (withoutNul.length <= SEARCH_QUERY_MAX_CODE_UNITS) return withoutNul
  let end = SEARCH_QUERY_MAX_CODE_UNITS
  const last = withoutNul.charCodeAt(end - 1)
  const next = withoutNul.charCodeAt(end)
  if (last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) end -= 1
  return withoutNul.slice(0, end)
}

/** Failure raised when the Host session search returns an application error. */
export class SessionSearchError extends Error {
  override readonly name = "SessionSearchError"
  readonly code: string | undefined

  constructor(message: string, code: string | undefined) {
    super(message)
    this.code = code
  }
}

const SEARCH_DISABLED_CODE = "SESSION_QUERY_SEARCH_DISABLED"

/** Whether a search failure means the deployment disabled full-text session search. */
export function isSearchDisabledError(error: unknown): boolean {
  if (error instanceof SessionSearchError && error.code === SEARCH_DISABLED_CODE) return true
  if (typeof error === "object" && error !== null && "code" in error && error.code === SEARCH_DISABLED_CODE) return true
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return message.includes(SEARCH_DISABLED_CODE) || message.includes("session search is disabled")
}
