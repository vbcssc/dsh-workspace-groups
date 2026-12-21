/** Search query sanitization for the session.search wire contract. */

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
