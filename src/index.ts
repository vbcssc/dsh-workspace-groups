/**
 * Host half of dsh-workspace-groups.
 *
 * Owns the durable group document and serves the authenticated Fetch routes
 * on the shared /api channel: the state read, the command write, and the
 * release of idle attached sessions before the archive service deletes them.
 */
import type { Context } from "@deepseek-ai/cordis"
import Schema from "@deepseek-ai/schemastery"
import {
  GROUP_COMMANDS_PATH, GROUP_STATE_PATH, SESSION_RELEASE_PATH, GroupError, parseCommandRequest,
  type GroupCommand, type GroupState,
} from "./protocol.ts"
import { registerUserMessagePromotion } from "./session-promotion.ts"
import { releaseAttachedSession } from "./session-release.ts"
import { GroupStore, defaultStatePath } from "./store.ts"

/** Deployment controls for the store document. */
export interface Config {
  /** Override for the state document; defaults under the dsh home. */
  path?: string
}

/** Loader schema for {@link Config}. */
export const Config: Schema<Config> = Schema.object({ path: Schema.string() })

/** Minimal store face the routes read. */
export interface RouteStore {
  getState(): GroupState
  apply(command: GroupCommand): Promise<GroupState>
}

/** Fetch handlers for the two exact routes. */
export interface RouteHandlers {
  getState: (request: Request) => Promise<Response>
  commands: (request: Request) => Promise<Response>
}

const NO_STORE = { "cache-control": "no-store" }

/**
 * Whether a state-changing request came from this application's own page.
 * Mirrors the Host contract: the connection bridge rebuilds requests against a
 * synthetic origin, so only a foreign browser Origin is refused.
 * @param request - the request as the bridge built it.
 * @returns whether the write may proceed.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin")
  if (origin === null) return true
  if (origin === "null") return false
  const forwarded = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  if (forwarded === null) return true
  try {
    return new URL(origin).host === forwarded
  } catch {
    return false
  }
}

/**
 * Build the route handlers over a store face.
 * @param store - state source and command sink.
 * @param ready - resolves when the store finished its initial load.
 * @param onError - observer for unexpected failures.
 * @returns the two handlers.
 */
export function createHandlers(
  store: RouteStore,
  ready: Promise<void>,
  onError?: (error: unknown) => void,
): RouteHandlers {
  const failure = (status: number, error: string, code?: string): Response =>
    Response.json({ error, ...(code === undefined ? {} : { code }) }, { status, headers: NO_STORE })

  return {
    getState: async (request: Request): Promise<Response> => {
      await ready
      const since = new URL(request.url).searchParams.get("since")
      const state = store.getState()
      if (since !== null && /^\d+$/.test(since) && Number(since) === state.revision) {
        return Response.json({ revision: state.revision, unchanged: true }, { headers: NO_STORE })
      }
      return Response.json({ state }, { headers: NO_STORE })
    },
    commands: async (request: Request): Promise<Response> => {
      if (!sameOrigin(request)) return failure(403, "cross-origin writes are refused")
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return failure(400, "body must be JSON")
      }
      let command: GroupCommand
      try {
        command = parseCommandRequest(body)
      } catch (error) {
        if (error instanceof GroupError) return failure(400, error.message, error.code)
        onError?.(error)
        return failure(500, "internal error")
      }
      try {
        await ready
        const state = await store.apply(command)
        return Response.json({ state }, { headers: NO_STORE })
      } catch (error) {
        if (error instanceof GroupError) return failure(400, error.message, error.code)
        onError?.(error)
        return failure(500, "internal error")
      }
    },
  }
}

/**
 * Build the handler that releases one idle attached session from this Host process.
 * @param ctx - Host context carrying the agent registry and Cordis registry.
 * @param log - observer for disposal diagnostics.
 * @returns the Fetch handler for {@link SESSION_RELEASE_PATH}.
 */
export function createSessionReleaseHandler(
  ctx: Context,
  log?: (message: string) => void,
): (request: Request) => Promise<Response> {
  const failure = (status: number, error: string): Response =>
    Response.json({ error }, { status, headers: NO_STORE })
  return async (request: Request): Promise<Response> => {
    if (!sameOrigin(request)) return failure(403, "cross-origin writes are refused")
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return failure(400, "body must be JSON")
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return failure(400, "body must be a JSON object")
    }
    const record = body as Record<string, unknown>
    const sessionId = record["sessionId"]
    if (typeof sessionId !== "string" || sessionId === "" || sessionId.length > 200) {
      return failure(400, "sessionId must be a non-empty string")
    }
    const current = record["currentSessionId"]
    if (current !== undefined && typeof current !== "string") {
      return failure(400, "currentSessionId must be a string")
    }
    try {
      const outcome = await releaseAttachedSession(ctx, sessionId, current === "" ? undefined : current, log)
      if (outcome.status === "released") return Response.json({ status: "released" }, { headers: NO_STORE })
      return Response.json({
        status: "refused",
        reason: outcome.reason,
        ...(outcome.detail === undefined ? {} : { detail: outcome.detail }),
      }, { headers: NO_STORE })
    } catch (error) {
      log?.(`workspace-groups: session release failed (${String(error)})`)
      return failure(500, "internal error")
    }
  }
}

interface FetchRoute {
  readonly path: string
  readonly methods: readonly ("GET" | "HEAD" | "POST")[]
  readonly requestBody: "buffered" | "streaming"
  readonly fetch: (request: Request) => Promise<Response>
}

interface ConnectionLike {
  fetch: { register(route: FetchRoute): () => Promise<void> }
}

type ConnectionContext = Context & { connection: ConnectionLike }

/**
 * Host plugin body: open the store and register the two routes when a
 * connection carrier exists.
 * @param ctx - Host root context.
 * @param config - resolved deployment controls.
 */
export function apply(ctx: Context, config?: Config): void {
  const store = new GroupStore(config?.path ?? defaultStatePath(), ctx.logger)
  const ready = store.open()
  ctx.effect(() => registerUserMessagePromotion(ctx, store, {
    ready,
    log: (message) => { ctx.logger.warn(message) },
  }), "workspace-groups: user message promotion")
  ctx.inject(["connection"], (connectionCtx) => {
    const connection = connectionCtx as ConnectionContext
    const handlers = createHandlers(store, ready, (error) => {
      connection.logger.warn(`workspace-groups: command failed (${String(error)})`)
    })
    connection.effect(() => connection.connection.fetch.register({
      path: GROUP_STATE_PATH, methods: ["GET"], requestBody: "buffered", fetch: handlers.getState,
    }), "workspace-groups: state route")
    connection.effect(() => connection.connection.fetch.register({
      path: GROUP_COMMANDS_PATH, methods: ["POST"], requestBody: "buffered", fetch: handlers.commands,
    }), "workspace-groups: commands route")
    const releaseSession = createSessionReleaseHandler(connection, (message) => {
      connection.logger.warn(message)
    })
    connection.effect(() => connection.connection.fetch.register({
      path: SESSION_RELEASE_PATH, methods: ["POST"], requestBody: "buffered", fetch: releaseSession,
    }), "workspace-groups: session release route")
  })
}
