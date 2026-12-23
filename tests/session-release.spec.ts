import { Context } from "@deepseek-ai/cordis"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { apply as applyHost, createSessionReleaseHandler } from "../src/index.ts"
import { SESSION_RELEASE_PATH } from "../src/protocol.ts"
import { releaseAttachedSession } from "../src/session-release.ts"

interface LiveAgent {
  id: string
  status: string
  phase?: { kind: string }
  whenIdle?: () => Promise<void>
  session: { header: { id: string; origin?: string; parentSession?: string } }
}

interface AttachOptions {
  status?: string
  phase?: string
  origin?: string
  parentSession?: string
  dispose?: () => Promise<void> | void
}

function createHost() {
  const ctx = new Context()
  const agents = new Map<string, LiveAgent>()
  const sessions = new Map<string, { id: string }>()
  ctx.provide("agents", {
    get: (id: string) => agents.get(id),
    list: () => [...agents.values()],
  } as never)
  ctx.provide("sessions", { get: (id: string) => sessions.get(id) } as never)
  const fibers: Array<{ dispose(): Promise<void> }> = []
  const attach = async (id: string, options: AttachOptions = {}) => {
    const agent: LiveAgent = {
      id,
      status: options.status ?? "idle",
      ...(options.phase === undefined ? {} : { phase: { kind: options.phase } }),
      session: {
        header: {
          id,
          ...(options.origin === undefined ? {} : { origin: options.origin }),
          ...(options.parentSession === undefined ? {} : { parentSession: options.parentSession }),
        },
      },
    }
    agents.set(id, agent)
    sessions.set(id, { id })
    const dispose = vi.fn(async () => {
      if (options.dispose !== undefined) await options.dispose()
      agents.delete(id)
      sessions.delete(id)
    })
    const fiber = await ctx.plugin((child) => {
      child.effect(function* () {
        yield async () => { await dispose() }
      }, `agentLoop.lifecycle(${id})`)
    })
    fibers.push(fiber)
    return { agent, dispose, fiber }
  }
  const dispose = async () => {
    for (const fiber of fibers) await fiber.dispose()
    await ctx.fiber.dispose()
  }
  return { ctx, agents, sessions, attach, dispose }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("releaseAttachedSession", () => {
  it("tears down an idle attached session through its lifecycle effect and clears both registries", async () => {
    const host = createHost()
    const { dispose } = await host.attach("session-1")
    const outcome = await releaseAttachedSession(host.ctx, "session-1")
    expect(outcome).toEqual({ status: "released" })
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(host.agents.has("session-1")).toBe(false)
    expect(host.sessions.has("session-1")).toBe(false)
    await host.dispose()
  })

  it("releases a session that is no longer attached without touching other sessions", async () => {
    const host = createHost()
    const other = await host.attach("session-2")
    const outcome = await releaseAttachedSession(host.ctx, "session-1")
    expect(outcome).toEqual({ status: "released" })
    expect(other.dispose).not.toHaveBeenCalled()
    expect(host.agents.has("session-2")).toBe(true)
    await host.dispose()
  })

  it("refuses the session on screen and running sessions without disposing them", async () => {
    const host = createHost()
    const current = await host.attach("session-1")
    expect(await releaseAttachedSession(host.ctx, "session-1", "session-1")).toEqual({ status: "refused", reason: "current" })
    expect(current.dispose).not.toHaveBeenCalled()
    const running = await host.attach("session-2", { status: "running" })
    expect(await releaseAttachedSession(host.ctx, "session-2", "session-1")).toEqual({ status: "refused", reason: "running" })
    expect(running.dispose).not.toHaveBeenCalled()
    expect(host.agents.has("session-2")).toBe(true)
    await host.dispose()
  })

  it("waits for finishing maintenance work before disposing", async () => {
    const host = createHost()
    const { agent, dispose } = await host.attach("session-1", { phase: "maintenance" })
    let finish: (() => void) | undefined
    agent.whenIdle = () => new Promise<void>((resolve) => {
      finish = () => { agent.phase = { kind: "idle" }; resolve() }
    })
    const pending = releaseAttachedSession(host.ctx, "session-1")
    await Promise.resolve()
    expect(dispose).not.toHaveBeenCalled()
    finish?.()
    expect(await pending).toEqual({ status: "released" })
    expect(dispose).toHaveBeenCalledTimes(1)
    await host.dispose()
  })

  it("refuses a session whose maintenance does not settle in time", async () => {
    vi.useFakeTimers()
    const host = createHost()
    const { agent, dispose } = await host.attach("session-1", { phase: "maintenance" })
    agent.whenIdle = () => new Promise<void>(() => {})
    const pending = releaseAttachedSession(host.ctx, "session-1")
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await pending).toEqual({ status: "refused", reason: "settling" })
    expect(dispose).not.toHaveBeenCalled()
    await host.dispose()
  })

  it("refuses sessions referenced by another live agent or a subagent itself", async () => {
    const host = createHost()
    const parent = await host.attach("session-1")
    const child = await host.attach("session-2", { origin: "subagent", parentSession: "session-1" })
    expect(await releaseAttachedSession(host.ctx, "session-1")).toEqual({ status: "refused", reason: "in-use" })
    expect(parent.dispose).not.toHaveBeenCalled()
    expect(child.dispose).not.toHaveBeenCalled()
    expect(await releaseAttachedSession(host.ctx, "session-2")).toEqual({ status: "refused", reason: "in-use" })
    expect(child.dispose).not.toHaveBeenCalled()
    await host.dispose()
  })

  it("detects nested descendants and releases after the whole subtree is gone", async () => {
    const host = createHost()
    const root = await host.attach("session-1")
    const child = await host.attach("session-2", { origin: "subagent", parentSession: "session-1" })
    const grandchild = await host.attach("session-3", { origin: "subagent", parentSession: "session-2" })
    expect(await releaseAttachedSession(host.ctx, "session-1")).toEqual({ status: "refused", reason: "in-use" })
    expect(root.dispose).not.toHaveBeenCalled()
    expect(child.dispose).not.toHaveBeenCalled()
    await child.fiber.dispose()
    expect(await releaseAttachedSession(host.ctx, "session-1")).toEqual({ status: "refused", reason: "in-use" })
    expect(root.dispose).not.toHaveBeenCalled()
    await grandchild.fiber.dispose()
    expect(await releaseAttachedSession(host.ctx, "session-1")).toEqual({ status: "released" })
    expect(root.dispose).toHaveBeenCalledTimes(1)
    await host.dispose()
  })

  it("reports unavailable when the lifecycle effect is missing or ambiguous", async () => {
    const host = createHost()
    host.agents.set("session-1", { id: "session-1", status: "idle", session: { header: { id: "session-1" } } })
    host.sessions.set("session-1", { id: "session-1" })
    expect(await releaseAttachedSession(host.ctx, "session-1")).toMatchObject({ status: "refused", reason: "release-unavailable" })
    expect(host.agents.has("session-1")).toBe(true)

    const duplicate = await host.attach("session-2")
    const secondCleanup = vi.fn()
    const extra = host.ctx.plugin((child) => {
      child.effect(function* () { yield secondCleanup }, "agentLoop.lifecycle(session-2)")
    })
    await extra
    expect(await releaseAttachedSession(host.ctx, "session-2")).toMatchObject({ status: "refused", reason: "release-unavailable" })
    expect(duplicate.dispose).not.toHaveBeenCalled()
    expect(secondCleanup).not.toHaveBeenCalled()
    await extra.dispose()
    await host.dispose()
  })

  it("reports unavailable when only the session store still holds the session", async () => {
    const host = createHost()
    host.sessions.set("session-1", { id: "session-1" })
    expect(await releaseAttachedSession(host.ctx, "session-1")).toMatchObject({ status: "refused", reason: "release-unavailable" })
    await host.dispose()
  })

  it("reports a disposal failure when the session stays attached, and succeeds when it detached", async () => {
    const host = createHost()
    await host.attach("session-1", { dispose: async () => {
      host.agents.delete("session-1")
      host.sessions.delete("session-1")
      throw new Error("flush warning")
    } })
    const logs: string[] = []
    expect(await releaseAttachedSession(host.ctx, "session-1", undefined, message => logs.push(message))).toEqual({ status: "released" })
    expect(logs.join(" ")).toContain("flush warning")

    await host.attach("session-2", { dispose: async () => { throw new Error("writer busy") } })
    const failed = await releaseAttachedSession(host.ctx, "session-2", undefined, message => logs.push(message))
    expect(failed).toEqual({ status: "refused", reason: "release-failed", detail: "writer busy" })
    expect(host.agents.has("session-2")).toBe(true)
    await host.dispose()
  })
})

describe("createSessionReleaseHandler", () => {
  const post = (body: string, headers: Record<string, string> = {}): Request => new Request(`http://dsh.internal${SESSION_RELEASE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  })

  it("releases an idle session and answers no-store JSON", async () => {
    const host = createHost()
    const { dispose } = await host.attach("session-1")
    const handler = createSessionReleaseHandler(host.ctx)
    const response = await handler(post(JSON.stringify({ sessionId: "session-1", currentSessionId: "session-9" })))
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ status: "released" })
    expect(dispose).toHaveBeenCalledTimes(1)
    await host.dispose()
  })

  it("returns refusal reasons as JSON and never releases the current or a running session", async () => {
    const host = createHost()
    const current = await host.attach("session-1")
    const running = await host.attach("session-2", { status: "running" })
    const handler = createSessionReleaseHandler(host.ctx)
    const currentResponse = await handler(post(JSON.stringify({ sessionId: "session-1", currentSessionId: "session-1" })))
    expect(await currentResponse.json()).toEqual({ status: "refused", reason: "current" })
    const runningResponse = await handler(post(JSON.stringify({ sessionId: "session-2" })))
    expect(runningResponse.status).toBe(200)
    expect(await runningResponse.json()).toEqual({ status: "refused", reason: "running" })
    expect(current.dispose).not.toHaveBeenCalled()
    expect(running.dispose).not.toHaveBeenCalled()
    expect(host.agents.has("session-1")).toBe(true)
    expect(host.agents.has("session-2")).toBe(true)
    await host.dispose()
  })

  it("refuses cross-origin, malformed, and incomplete bodies", async () => {
    const host = createHost()
    const handler = createSessionReleaseHandler(host.ctx)
    const foreign = await handler(post(JSON.stringify({ sessionId: "session-1" }), { origin: "http://evil.example", host: "localhost:3080" }))
    expect(foreign.status).toBe(403)
    expect((await handler(post("{"))).status).toBe(400)
    expect((await handler(post("[1]"))).status).toBe(400)
    expect((await handler(post(JSON.stringify({ sessionId: "" })))).status).toBe(400)
    expect((await handler(post(JSON.stringify({ sessionId: 7 })))).status).toBe(400)
    expect((await handler(post(JSON.stringify({ sessionId: "session-1", currentSessionId: 5 })))).status).toBe(400)
    await host.dispose()
  })
})

describe("host apply registration", () => {
  it("registers the release route beside the state and command routes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "workspace-groups-release-"))
    const ctx = new Context()
    const routes: Array<{ path: string; methods: readonly string[]; fetch: (request: Request) => Promise<Response> }> = []
    ctx.provide("agents", { get: () => undefined, list: () => [] } as never)
    ctx.provide("sessions", { get: () => undefined } as never)
    ctx.provide("connection", {
      fetch: {
        register(route: { path: string; methods: readonly string[]; fetch: (request: Request) => Promise<Response> }) {
          routes.push(route)
          return async () => { routes.splice(routes.indexOf(route), 1) }
        },
      },
    } as never)
    const fiber = await ctx.plugin({
      name: "workspace-groups-host-under-test",
      apply(child) { applyHost(child, { path: join(dir, "state.json") }) },
    })
    try {
      expect(routes.map(route => route.path)).toEqual([
        "/api/workspace-groups/state",
        "/api/workspace-groups/commands",
        "/api/workspace-groups/sessions/release",
      ])
      const release = routes.find(route => route.path === SESSION_RELEASE_PATH)
      expect(release?.methods).toEqual(["POST"])
      const response = await release!.fetch(new Request(`http://dsh.internal${SESSION_RELEASE_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: "session-not-open" }),
      }))
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: "released" })
    } finally {
      await fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
