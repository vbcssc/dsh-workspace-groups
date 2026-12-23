/**
 * Host-side release of idle sessions held open by the running DSH process.
 *
 * DSH attaches the agent of every opened session to the process until that
 * agent is torn down, and the archive delete route skips attached sessions.
 * The per-session teardown is the `agentLoop.lifecycle(<id>)` effect that
 * agent-loop registers on its owner fiber; it detaches the agent and session,
 * closes the write handle, and unwinds the agent scope. This module locates
 * that effect for one idle ordinary session and runs it, refusing sessions
 * that are running, still settling, or referenced by another live agent.
 */
import type { Context } from "@deepseek-ai/cordis"

/** Why the Host declined to release a session. */
export type SessionReleaseRefusal =
  | "current"
  | "running"
  | "settling"
  | "in-use"
  | "release-unavailable"
  | "release-failed"

/** Outcome of releasing one attached session. */
export type SessionReleaseOutcome =
  | { readonly status: "released" }
  | { readonly status: "refused"; readonly reason: SessionReleaseRefusal; readonly detail?: string }

const EFFECT_META = Symbol.for("cordis.effect")
const MAINTENANCE_WAIT_MS = 2_000

interface AgentHeaderLike {
  readonly id?: unknown
  readonly origin?: unknown
  readonly parentSession?: unknown
}

interface AgentLike {
  readonly id?: unknown
  readonly status?: unknown
  readonly whenIdle?: () => Promise<void>
  readonly phase?: { readonly kind?: unknown }
  readonly session?: { readonly header?: AgentHeaderLike }
}

interface AgentsLike {
  get(id: string): AgentLike | undefined
  list?(): readonly AgentLike[]
}

interface SessionsLike {
  get(id: string): unknown
}

interface LiveSessionLike {
  readonly header?: AgentHeaderLike
}

interface RegistryLike {
  values(): Iterable<{ readonly fibers?: Iterable<unknown> }>
}

function readService<T>(ctx: Context, name: string): T | undefined {
  const host = ctx as unknown as { get?: (key: string) => unknown }
  if (typeof host.get !== "function") return undefined
  const service = host.get(name)
  return typeof service === "object" && service !== null ? service as T : undefined
}

function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

function effectLabel(disposer: unknown): string | undefined {
  if (typeof disposer !== "function") return undefined
  const meta = (disposer as unknown as Record<symbol, unknown>)[EFFECT_META]
  if (typeof meta !== "object" || meta === null) return undefined
  const label = (meta as { readonly label?: unknown }).label
  return typeof label === "string" ? label : undefined
}

function findLifecycleDisposers(ctx: Context, id: string): Array<() => unknown> {
  const label = `agentLoop.lifecycle(${id})`
  const registry = ctx.registry as unknown as RegistryLike
  const found: Array<() => unknown> = []
  for (const runtime of registry.values()) {
    if (runtime.fibers === undefined || runtime.fibers === null) continue
    for (const fiber of runtime.fibers) {
      if (typeof fiber !== "object" || fiber === null) continue
      const disposables = (fiber as { readonly _disposables?: Iterable<unknown> })._disposables
      if (disposables === undefined || disposables === null) continue
      for (const disposer of disposables) {
        if (effectLabel(disposer) === label) found.push(disposer as () => unknown)
      }
    }
  }
  return found
}

function parentFromHeader(header: AgentHeaderLike | undefined): string | undefined {
  const parent = header?.parentSession
  return typeof parent === "string" && parent !== "" ? parent : undefined
}

function heldByOtherAgent(agents: AgentsLike, sessions: SessionsLike | undefined, targetId: string, target: AgentLike): boolean {
  if (typeof agents.list !== "function") return true
  for (const other of agents.list()) {
    if (other === target || other.id === targetId) continue
    const visited = new Set<string>()
    let parent = parentFromHeader(other.session?.header)
    while (parent !== undefined && !visited.has(parent)) {
      if (parent === targetId) return true
      visited.add(parent)
      const parentAgent = agents.get(parent)
      if (parentAgent !== undefined) {
        parent = parentFromHeader(parentAgent.session?.header)
        continue
      }
      const parentSession = sessions !== undefined && typeof sessions.get === "function"
        ? sessions.get(parent) as LiveSessionLike | undefined
        : undefined
      if (parentSession === undefined) return true
      parent = parentFromHeader(parentSession.header)
    }
  }
  return false
}

async function settledWithin(task: () => Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task().then(() => true, () => true),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), ms) }),
    ])
  } catch {
    return false
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Release one attached session that has no active work.
 * @param ctx - Host context carrying the agent registry, session store, and Cordis registry.
 * @param sessionId - session to detach from this process.
 * @param currentSessionId - session on screen, which is never released.
 * @param log - optional observer for disposal diagnostics.
 * @returns released once both registries no longer hold the session, or a refusal reason.
 */
export async function releaseAttachedSession(
  ctx: Context,
  sessionId: string,
  currentSessionId?: string,
  log?: (message: string) => void,
): Promise<SessionReleaseOutcome> {
  if (currentSessionId !== undefined && currentSessionId !== "" && currentSessionId === sessionId) {
    return { status: "refused", reason: "current" }
  }
  const agents = readService<AgentsLike>(ctx, "agents")
  const sessions = readService<SessionsLike>(ctx, "sessions")
  if (agents === undefined || typeof agents.get !== "function") {
    return { status: "refused", reason: "release-unavailable", detail: "agent registry unavailable" }
  }
  const isAttached = (id: string): boolean =>
    sessions !== undefined && typeof sessions.get === "function" && sessions.get(id) !== undefined
  const attached = agents.get(sessionId)
  if (attached === undefined) {
    return isAttached(sessionId)
      ? { status: "refused", reason: "release-unavailable", detail: "session has no live agent" }
      : { status: "released" }
  }
  const actualId = typeof attached.id === "string" && attached.id !== "" ? attached.id : sessionId
  if (attached.status === "running") return { status: "refused", reason: "running" }
  if (attached.status !== "idle") {
    return { status: "refused", reason: "release-unavailable", detail: "agent status unavailable" }
  }
  if (attached.session?.header?.origin === "subagent") return { status: "refused", reason: "in-use" }
  if (attached.phase?.kind === "maintenance") {
    if (typeof attached.whenIdle !== "function") return { status: "refused", reason: "settling" }
    const idle = await settledWithin(() => attached.whenIdle!(), MAINTENANCE_WAIT_MS)
    if (!idle) return { status: "refused", reason: "settling" }
  }
  const live = agents.get(actualId)
  if (live === undefined) {
    return isAttached(actualId)
      ? { status: "refused", reason: "release-unavailable", detail: "session has no live agent" }
      : { status: "released" }
  }
  if (live.status === "running") return { status: "refused", reason: "running" }
  if (live.status !== "idle") {
    return { status: "refused", reason: "release-unavailable", detail: "agent status unavailable" }
  }
  if (live.phase?.kind === "maintenance") return { status: "refused", reason: "settling" }
  if (heldByOtherAgent(agents, sessions, actualId, live)) return { status: "refused", reason: "in-use" }
  let disposers: Array<() => unknown>
  try {
    disposers = findLifecycleDisposers(ctx, actualId)
  } catch (error) {
    log?.(`workspace-groups: could not inspect lifecycle effects (${describeError(error)})`)
    return { status: "refused", reason: "release-unavailable", detail: "lifecycle effects unavailable" }
  }
  if (disposers.length !== 1) {
    if (disposers.length === 0 && agents.get(actualId) === undefined && !isAttached(actualId)) {
      return { status: "released" }
    }
    const detail = disposers.length === 0 ? "lifecycle disposer not found" : "lifecycle disposer is ambiguous"
    log?.(`workspace-groups: ${detail} for ${actualId}`)
    return { status: "refused", reason: "release-unavailable", detail }
  }
  let failure: unknown
  try {
    await disposers[0]!()
  } catch (error) {
    failure = error
  }
  const agentsAfter = readService<AgentsLike>(ctx, "agents") ?? agents
  const sessionsAfter = readService<SessionsLike>(ctx, "sessions") ?? sessions
  const agentGone = typeof agentsAfter.get === "function" && agentsAfter.get(actualId) === undefined
  const sessionGone = sessionsAfter !== undefined && typeof sessionsAfter.get === "function"
    && sessionsAfter.get(actualId) === undefined
  if (agentGone && sessionGone) {
    if (failure !== undefined) {
      log?.(`workspace-groups: disposed ${actualId} with a reported failure (${describeError(failure)})`)
    }
    return { status: "released" }
  }
  const detail = failure === undefined ? "session remained attached after disposal" : describeError(failure)
  log?.(`workspace-groups: failed to release ${actualId} (${detail})`)
  return { status: "refused", reason: "release-failed", detail }
}
