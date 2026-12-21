/** Browser caller for the dsh-session-archive single-session delete route. */
import type { SessionListLike } from "./tree.ts"

export const SESSION_DELETE_PATH = "/api/dsh-session-archive/delete"
const DELETE_TIMEOUT_MS = 300_000

/** Raised when the archive delete route is absent or answers with something other than JSON. */
export class SessionDeleteUnavailableError extends Error {
  override readonly name = "SessionDeleteUnavailableError"
  constructor() {
    super("session delete service unavailable")
  }
}

/** Result of asking the archive service to delete one session (and its descendants). */
export type SessionDeleteOutcome =
  | { readonly status: "ok" }
  | { readonly status: "blocked"; readonly reason: string; readonly detail: string | undefined }

export interface SessionDeleteOptions {
  readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>
  readonly baseURI?: () => string
  readonly currentSessionId?: string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function defaultBaseURI(): string {
  return typeof document === "undefined" ? "http://localhost/" : document.baseURI
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (text === "") return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

interface RawResult {
  readonly status: string
  readonly reason?: string
  readonly detail?: string
}

function parseResults(body: Record<string, unknown>): RawResult[] {
  const raw = body["results"]
  if (!Array.isArray(raw)) throw new Error("invalid delete response")
  const results: RawResult[] = []
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry["status"] !== "string") throw new Error("invalid delete response")
    results.push({
      status: entry["status"],
      reason: typeof entry["reason"] === "string" ? entry["reason"] : undefined,
      detail: typeof entry["detail"] === "string" ? entry["detail"] : undefined,
    })
  }
  return results
}

/**
 * Ask the dsh-session-archive route to physically delete a session.
 * @param sessionId - session id to delete.
 * @param options - fetch/base-URI overrides and the currently viewed session id.
 * @returns ok, or the first skipped/failed reason reported by the Host.
 * @throws {SessionDeleteUnavailableError} when the route is missing or non-JSON.
 */
export async function requestSessionDelete(sessionId: string, options: SessionDeleteOptions = {}): Promise<SessionDeleteOutcome> {
  const base = (options.baseURI ?? defaultBaseURI)().replace(/\/+$/u, "")
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const currentSessionId = options.currentSessionId
  const body = {
    ids: [sessionId],
    ...(currentSessionId === undefined || currentSessionId === "" ? {} : { currentSessionId }),
  }
  const response = await fetchImpl(`${base}${SESSION_DELETE_PATH}`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
  })
  const parsed = await readBody(response)
  if (response.status === 404) throw new SessionDeleteUnavailableError()
  if (!response.ok) {
    const detail = isRecord(parsed) && typeof parsed["error"] === "string" ? parsed["error"] : `HTTP ${response.status}`
    throw new Error(detail)
  }
  if (!isRecord(parsed)) throw new SessionDeleteUnavailableError()
  const results = parseResults(parsed)
  if (results.length === 0) return { status: "blocked", reason: "not-found", detail: undefined }
  const failed = results.find(result => result.status !== "ok")
  if (failed !== undefined) {
    return { status: "blocked", reason: failed.reason ?? "error", detail: failed.detail }
  }
  return { status: "ok" }
}

/** @param list - session list snapshot. @returns the main-view session id, if any. */
export function currentMainSessionId(list: SessionListLike | undefined): string | undefined {
  if (list === undefined) return undefined
  for (const row of Object.values(list.byId)) {
    if (row !== undefined && (row.retainedBy?.["mainView"] ?? 0) > 0) return row.id
  }
  return undefined
}
