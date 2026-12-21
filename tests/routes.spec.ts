import { describe, expect, it } from "vitest"
import { createHandlers, sameOrigin, type RouteStore } from "../src/index.ts"
import { GROUP_COMMANDS_PATH, GROUP_STATE_PATH, emptyState, reduce, type GroupCommand } from "../src/protocol.ts"

const makeStore = (): RouteStore & { state: ReturnType<typeof emptyState> } => {
  const store = {
    state: emptyState(),
    getState() { return this.state },
    async apply(command: GroupCommand) {
      this.state = reduce(this.state, command, () => "g_1")
      return this.state
    },
  }
  return store
}

const req = (url: string, init?: RequestInit): Request => new Request(`http://dsh.internal${url}`, init)

describe("sameOrigin", () => {
  it("accepts missing Origin and matching Origin", () => {
    expect(sameOrigin(req("/x"))).toBe(true)
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "http://localhost:3080", host: "localhost:3080" } }))).toBe(true)
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "https://dsh.example", "x-forwarded-host": "dsh.example" } }))).toBe(true)
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "http://dsh.internal" } }))).toBe(true)
  })
  it("rejects null, foreign and malformed origins", () => {
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "null" } }))).toBe(false)
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "http://evil.example", host: "localhost:3080" } }))).toBe(false)
    expect(sameOrigin(new Request("http://dsh.internal/x", { headers: { origin: "not a url", host: "localhost" } }))).toBe(false)
  })
})

describe("routes metadata", () => {
  it("uses the expected paths", () => {
    expect(GROUP_STATE_PATH).toBe("/api/workspace-groups/state")
    expect(GROUP_COMMANDS_PATH).toBe("/api/workspace-groups/commands")
  })
})

describe("createHandlers", () => {
  it("GET returns the state with no-store", async () => {
    const store = makeStore()
    const h = createHandlers(store, Promise.resolve())
    const res = await h.getState(req("/api/workspace-groups/state"))
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ state: emptyState() })
  })

  it("GET with since equal returns unchanged short-circuit", async () => {
    const store = makeStore()
    store.state = { ...emptyState(), revision: 3 }
    const h = createHandlers(store, Promise.resolve())
    const res = await h.getState(req("/api/workspace-groups/state?since=3"))
    expect(await res.json()).toEqual({ revision: 3, unchanged: true })
    const stale = await h.getState(req("/api/workspace-groups/state?since=2"))
    expect(await stale.json()).toEqual({ state: store.state })
  })

  it("POST applies a command and returns the next state", async () => {
    const store = makeStore()
    const h = createHandlers(store, Promise.resolve())
    const res = await h.commands(req("/api/workspace-groups/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: { type: "group.create", workspaceId: "w1", name: "A" } }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json() as { state: { revision: number; workspaces: Record<string, { groups: { name: string }[] }> } }
    expect(body.state.revision).toBe(1)
    expect(body.state.workspaces["w1"]?.groups[0]?.name).toBe("A")
  })

  it("POST refuses cross-origin writes with 403 and leaves state untouched", async () => {
    const store = makeStore()
    const h = createHandlers(store, Promise.resolve())
    const res = await h.commands(req("/api/workspace-groups/commands", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://evil.example", host: "localhost:3080" },
      body: JSON.stringify({ command: { type: "group.create", workspaceId: "w1", name: "A" } }),
    }))
    expect(res.status).toBe(403)
    expect(store.state.revision).toBe(0)
  })

  it("POST rejects invalid JSON and invalid commands with 400", async () => {
    const store = makeStore()
    const h = createHandlers(store, Promise.resolve())
    const badJson = await h.commands(req("/api/workspace-groups/commands", { method: "POST", body: "{" }))
    expect(badJson.status).toBe(400)
    const unknown = await h.commands(req("/api/workspace-groups/commands", {
      method: "POST", body: JSON.stringify({ command: { type: "wat" } }),
    }))
    expect(unknown.status).toBe(400)
    expect((await unknown.json() as { code: string }).code).toBe("invalid")
    const missingWorkspace = await h.commands(req("/api/workspace-groups/commands", {
      method: "POST", body: JSON.stringify({ command: { type: "group.rename", workspaceId: "wX", groupId: "g", name: "n" } }),
    }))
    expect(missingWorkspace.status).toBe(400)
    expect((await missingWorkspace.json() as { code: string }).code).toBe("unknown_workspace")
  })

  it("POST returns 500 and reports unexpected store failures", async () => {
    const errors: unknown[] = []
    const store: RouteStore = {
      getState: emptyState,
      apply: async () => { throw new Error("disk full") },
    }
    const h = createHandlers(store, Promise.resolve(), error => errors.push(error))
    const res = await h.commands(req("/api/workspace-groups/commands", {
      method: "POST", body: JSON.stringify({ command: { type: "group.delete", workspaceId: "w", groupId: "g" } }),
    }))
    expect(res.status).toBe(500)
    expect(errors.length).toBe(1)
  })
})
