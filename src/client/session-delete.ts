/** Browser caller for session deletion, including releasing idle sessions the archive route reports as attached. */
import { SESSION_RELEASE_PATH } from "../protocol.ts"
import type { SessionListLike } from "./tree.ts"

export const SESSION_DELETE_PATH = "/api/dsh-session-archive/delete"
export { SESSION_RELEASE_PATH }
const DELETE_TIMEOUT_MS = 300_000
const RELEASE_TIMEOUT_MS = 60_000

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

/**
 * Ask this plugin's Host half to tear down the idle live copy of an attached session.
 * @param sessionId - session the archive route reported as attached.
 * @param options - fetch/base-URI overrides and the currently viewed session id.
 * @returns ok once released, or a refusal reason suitable for the delete notice.
 */
export async function requestSessionRelease(sessionId: string, options: SessionDeleteOptions = {}): Promise<SessionDeleteOutcome> {
  const base = (options.baseURI ?? defaultBaseURI)().replace(/\/+$/u, "")
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const currentSessionId = options.currentSessionId
  const body = {
    sessionId,
    ...(currentSessionId === undefined || currentSessionId === "" ? {} : { currentSessionId }),
  }
  const response = await fetchImpl(`${base}${SESSION_RELEASE_PATH}`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
  })
  const parsed = await readBody(response)
  if (response.status === 404) return { status: "blocked", reason: "release-unavailable", detail: undefined }
  if (!response.ok) {
    const detail = isRecord(parsed) && typeof parsed["error"] === "string" ? parsed["error"] : `HTTP ${response.status}`
    return { status: "blocked", reason: "release-failed", detail }
  }
  if (!isRecord(parsed)) return { status: "blocked", reason: "release-unavailable", detail: undefined }
  if (parsed["status"] === "released") return { status: "ok" }
  if (parsed["status"] === "refused" && typeof parsed["reason"] === "string") {
    return {
      status: "blocked",
      reason: parsed["reason"],
      detail: typeof parsed["detail"] === "string" ? parsed["detail"] : undefined,
    }
  }
  return { status: "blocked", reason: "release-unavailable", detail: undefined }
}

/**
 * Delete one session through the archive route. When the route reports the
 * session as attached, release its idle live copy from this Host process and
 * retry the deletion once; running, settling, or referenced sessions are not released.
 * Auto-release requires the id of the session on screen: without it the target
 * cannot be distinguished from the session the user is still viewing.
 * @param sessionId - session id to delete.
 * @param options - fetch/base-URI overrides and the currently viewed session id.
 * @returns ok, or the reason deletion was blocked.
 */
export async function deleteSessionWithRelease(sessionId: string, options: SessionDeleteOptions = {}): Promise<SessionDeleteOutcome> {
  const first = await requestSessionDelete(sessionId, options)
  if (first.status === "ok" || first.reason !== "attached") return first
  const viewed = options.currentSessionId
  if (viewed === undefined || viewed === "") return first
  if (viewed === sessionId) return { status: "blocked", reason: "current", detail: first.detail }
  let release: SessionDeleteOutcome
  try {
    release = await requestSessionRelease(sessionId, options)
  } catch (error) {
    return { status: "blocked", reason: "release-failed", detail: error instanceof Error ? error.message : String(error) }
  }
  if (release.status === "blocked") return release
  return requestSessionDelete(sessionId, options)
}

/** @param list - session list snapshot. @returns the main-view session id, if any. */
export function currentMainSessionId(list: SessionListLike | undefined): string | undefined {
  if (list === undefined) return undefined
  for (const row of Object.values(list.byId)) {
    if (row !== undefined && (row.retainedBy?.["mainView"] ?? 0) > 0) return row.id
  }
  return undefined
}
