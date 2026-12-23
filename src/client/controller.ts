/**
 * Browser-side group state: reads the Host document, posts commands and
 * polls for external changes while the page is visible.
 */
import {
  GROUP_COMMANDS_PATH, GROUP_STATE_PATH, emptyState, parseState,
  type GroupCommand, type GroupState,
} from "../protocol.ts"

export type ControllerStatus = "idle" | "loading" | "ready" | "error"

/** Immutable view of the controller; replaced on every observable change. */
export interface GroupControllerSnapshot {
  readonly status: ControllerStatus
  readonly state: GroupState
  readonly revision: number
  readonly error: string | null
}

/** Minimal document surface used for visibility-aware polling. */
export interface VisibilityDocument {
  readonly visibilityState: string
  addEventListener(type: "visibilitychange" | "focus", listener: () => void): void
  removeEventListener(type: "visibilitychange" | "focus", listener: () => void): void
}

export interface GroupControllerOptions {
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  /** Resolves the deployment base; defaults to document.baseURI. */
  baseURI?: () => string
  timeoutMs?: number
  document?: VisibilityDocument
  /** Clock used by the polling throttle; injectable for tests. */
  now?: () => number
  initialState?: GroupState
}

const DEFAULT_TIMEOUT_MS = 10_000
const POLL_INTERVAL_MS = 10_000
const FOCUS_THROTTLE_MS = 1_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function failureOf(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    if (isRecord(body) && typeof body.error === "string" && body.error !== "") return body.error
  } catch {
    // A refusal without a JSON body still carries its status.
  }
  return `HTTP ${response.status}`
}

function defaultDocument(): VisibilityDocument | undefined {
  return typeof document === "undefined" ? undefined : document as VisibilityDocument
}

export class GroupController {
  private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>
  private readonly resolveBase: () => string
  private readonly timeoutMs: number
  private readonly doc: VisibilityDocument | undefined
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  private readonly aborts = new Set<AbortController>()
  private snapshot: GroupControllerSnapshot
  private chain: Promise<void> = Promise.resolve()
  private pollTimer: ReturnType<typeof setInterval> | undefined
  private disposeFocus: (() => void) | undefined
  private lastFocusRefresh = 0
  private disposed = false

  constructor(options: GroupControllerOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.resolveBase = options.baseURI ?? (() => (typeof document === "undefined" ? "http://localhost/" : document.baseURI))
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.doc = options.document ?? defaultDocument()
    this.now = options.now ?? (() => Date.now())
    const initial = options.initialState ?? emptyState()
    this.snapshot = { status: "idle", state: initial, revision: initial.revision, error: null }
  }

  getSnapshot = (): GroupControllerSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private url(path: string): string {
    return `${this.resolveBase().replace(/\/+$/u, "")}${path}`
  }

  private signal(): { signal: AbortSignal; controller: AbortController } {
    const controller = new AbortController()
    this.aborts.add(controller)
    const timeout = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(this.timeoutMs) : undefined
    const signal = timeout !== undefined && typeof AbortSignal.any === "function"
      ? AbortSignal.any([controller.signal, timeout])
      : timeout ?? controller.signal
    return { signal, controller }
  }

  private release(controller: AbortController): void {
    this.aborts.delete(controller)
  }

  private commit(state: GroupState, status: ControllerStatus, error: string | null): void {
    this.setSnapshot({ status, state, revision: state.revision, error })
  }

  private setSnapshot(next: GroupControllerSnapshot): void {
    if (this.disposed) return
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  private reportFailure(error: unknown): void {
    if (this.disposed) return
    if (error instanceof Error && error.name === "AbortError") return
    const message = errorMessage(error)
    const status: ControllerStatus = this.snapshot.status === "ready" ? "ready" : "error"
    this.setSnapshot({ ...this.snapshot, status, error: message })
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(() => task())
    this.chain = run.then(() => undefined, () => undefined)
    return run
  }

  /** Fetch the full state document; the first load and manual retries use this. */
  load(): Promise<void> {
    return this.enqueue(async () => {
      if (this.disposed) return
      if (this.snapshot.status === "idle" || this.snapshot.status === "error") {
        this.setSnapshot({ ...this.snapshot, status: "loading" })
      }
      await this.fetchState()
    })
  }

  /** Check for changes since the held revision; returns whether the state changed. */
  refresh(): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.disposed) return false
      if (this.snapshot.status === "idle") {
        await this.fetchState()
        return this.getSnapshot().status === "ready"
      }
      const { signal, controller } = this.signal()
      try {
        const response = await this.fetchImpl(`${this.url(GROUP_STATE_PATH)}?since=${this.snapshot.revision}`, {
          headers: { accept: "application/json" },
          signal,
        })
        if (!response.ok) throw new Error(await failureOf(response))
        const body: unknown = await response.json()
        if (isRecord(body) && body.unchanged === true) {
          if (this.snapshot.error !== null) this.setSnapshot({ ...this.snapshot, error: null })
          return false
        }
        const state = this.stateOf(body)
        this.commit(state, "ready", null)
        return true
      } catch (error) {
        this.reportFailure(error)
        return false
      } finally {
        this.release(controller)
      }
    })
  }

  /** Post one command; resolves true when the Host accepted and returned the new state. */
  run(command: GroupCommand): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.disposed) return false
      const { signal, controller } = this.signal()
      try {
        const response = await this.fetchImpl(this.url(GROUP_COMMANDS_PATH), {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ command }),
          signal,
        })
        if (!response.ok) throw new Error(await failureOf(response))
        const body: unknown = await response.json()
        const state = this.stateOf(body)
        this.commit(state, "ready", null)
        return true
      } catch (error) {
        this.reportFailure(error)
        return false
      } finally {
        this.release(controller)
      }
    })
  }

  createGroup(workspaceId: string, name: string): Promise<boolean> {
    return this.run({ type: "group.create", workspaceId, name })
  }

  renameGroup(workspaceId: string, groupId: string, name: string): Promise<boolean> {
    return this.run({ type: "group.rename", workspaceId, groupId, name })
  }

  deleteGroup(workspaceId: string, groupId: string): Promise<boolean> {
    return this.run({ type: "group.delete", workspaceId, groupId })
  }

  moveGroup(workspaceId: string, groupId: string, toIndex: number): Promise<boolean> {
    return this.run({ type: "group.move", workspaceId, groupId, toIndex })
  }

  assignSession(workspaceId: string, sessionId: string, groupId: string | null): Promise<boolean> {
    return this.run({ type: "session.assign", workspaceId, sessionId, groupId })
  }

  placeSession(workspaceId: string, sessionId: string, groupId: string | null, order: readonly string[]): Promise<boolean> {
    return this.run({ type: "session.place", workspaceId, sessionId, groupId, order })
  }

  removeSession(sessionId: string): Promise<boolean> {
    return this.run({ type: "session.remove", sessionId })
  }

  /** Poll while the page is visible and refresh on focus; returns a stop function. */
  startPolling(intervalMs: number = POLL_INTERVAL_MS): () => void {
    if (this.disposed || this.pollTimer !== undefined) return () => { this.stopPolling() }
    const tick = (): void => {
      if (this.doc !== undefined && this.doc.visibilityState !== "visible") return
      void this.refresh()
    }
    this.pollTimer = setInterval(tick, intervalMs)
    const doc = this.doc
    if (doc !== undefined) {
      const onWake = (): void => {
        if (doc.visibilityState !== "visible") return
        const now = this.now()
        if (now - this.lastFocusRefresh < FOCUS_THROTTLE_MS) return
        this.lastFocusRefresh = now
        void this.refresh()
      }
      doc.addEventListener("visibilitychange", onWake)
      doc.addEventListener("focus", onWake)
      this.disposeFocus = () => {
        doc.removeEventListener("visibilitychange", onWake)
        doc.removeEventListener("focus", onWake)
      }
    }
    return () => { this.stopPolling() }
  }

  private stopPolling(): void {
    if (this.pollTimer !== undefined) {
      clearInterval(this.pollTimer)
      this.pollTimer = undefined
    }
    this.disposeFocus?.()
    this.disposeFocus = undefined
  }

  /** Stop timers and listeners and abort any request still in flight. */
  dispose(): void {
    this.disposed = true
    this.stopPolling()
    for (const controller of [...this.aborts]) controller.abort()
    this.aborts.clear()
    this.listeners.clear()
  }

  private stateOf(body: unknown): GroupState {
    const state = isRecord(body) ? parseState(body.state) : null
    if (state === null) throw new Error("invalid state response")
    return state
  }

  private async fetchState(): Promise<void> {
    const { signal, controller } = this.signal()
    try {
      const response = await this.fetchImpl(this.url(GROUP_STATE_PATH), {
        headers: { accept: "application/json" },
        signal,
      })
      if (!response.ok) throw new Error(await failureOf(response))
      const body: unknown = await response.json()
      const state = this.stateOf(body)
      this.commit(state, "ready", null)
    } catch (error) {
      this.reportFailure(error)
    } finally {
      this.release(controller)
    }
  }
}
