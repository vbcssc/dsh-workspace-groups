import { describe, expect, it, vi } from "vitest"
import { GroupController, type VisibilityDocument } from "../src/client/controller.ts"
import { GROUP_COMMANDS_PATH, GROUP_STATE_PATH, type GroupState } from "../src/protocol.ts"

const stateAt = (revision: number, names: string[] = []): GroupState => ({
  version: 1,
  revision,
  workspaces: names.length === 0 ? {} : {
    w1: { groups: names.map((name, i) => ({ id: `g_${i + 1}`, name, sessionIds: [] })) },
  },
})

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const tick = async (): Promise<void> => {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
}

interface Call { url: string; init?: RequestInit }

const recordingController = (responder: (call: Call, index: number) => Response | Promise<Response>) => {
  const calls: Call[] = []
  const controller = new GroupController({
    baseURI: () => "http://dsh.internal/sub/",
    fetch: async (url, init) => {
      const call = { url, init }
      calls.push(call)
      await Promise.resolve()
      return await responder(call, calls.length - 1)
    },
  })
  return { controller, calls }
}

describe("GroupController loading", () => {
  it("loads state from the base-relative route and becomes ready", async () => {
    const { controller, calls } = recordingController(() => json({ state: stateAt(1, ["A"]) }))
    const seen: number[] = []
    controller.subscribe(() => seen.push(controller.getSnapshot().revision))
    await controller.load()
    expect(calls[0]?.url).toBe(`http://dsh.internal/sub${GROUP_STATE_PATH}`)
    expect(calls[0]?.init?.method).toBeUndefined()
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", revision: 1, error: null, state: stateAt(1, ["A"]) })
    expect(seen).toEqual([0, 1])
  })

  it("reports Host refusal text and keeps the empty state", async () => {
    const { controller } = recordingController(() => json({ error: "boom" }, 500))
    await controller.load()
    expect(controller.getSnapshot()).toMatchObject({ status: "error", revision: 0, error: "boom" })
    expect(controller.getSnapshot().state).toEqual(stateAt(0))
  })

  it("falls back to HTTP status when a refusal has no JSON", async () => {
    const { controller } = recordingController(() => new Response("oops", { status: 503 }))
    await controller.load()
    expect(controller.getSnapshot().error).toBe("HTTP 503")
  })

  it("treats a malformed state envelope as a failure", async () => {
    const { controller } = recordingController(() => json({ state: { version: 9 } }))
    await controller.load()
    expect(controller.getSnapshot().status).toBe("error")
    expect(controller.getSnapshot().error).toBe("invalid state response")
  })
})

describe("GroupController refresh", () => {
  it("leaves the snapshot untouched when the Host reports unchanged", async () => {
    const { controller, calls } = recordingController((_, index) =>
      index === 0 ? json({ state: stateAt(2, ["A"]) }) : json({ revision: 2, unchanged: true }))
    await controller.load()
    let emissions = 0
    controller.subscribe(() => { emissions += 1 })
    const before = controller.getSnapshot()
    expect(await controller.refresh()).toBe(false)
    expect(calls[1]?.url).toBe(`http://dsh.internal/sub${GROUP_STATE_PATH}?since=2`)
    expect(controller.getSnapshot()).toBe(before)
    expect(emissions).toBe(0)
  })

  it("replaces state when the revision advanced", async () => {
    const { controller } = recordingController((_, index) =>
      index === 0 ? json({ state: stateAt(2) }) : json({ state: stateAt(5, ["A"]) }))
    await controller.load()
    expect(await controller.refresh()).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", revision: 5, state: stateAt(5, ["A"]) })
  })

  it("keeps ready status on failure and clears the error on the next success", async () => {
    const { controller } = recordingController((_, index) => {
      if (index === 0) return json({ state: stateAt(2, ["A"]) })
      if (index === 1) return json({ error: "down" }, 502)
      return json({ revision: 2, unchanged: true })
    })
    await controller.load()
    const good = controller.getSnapshot()
    expect(await controller.refresh()).toBe(false)
    expect(controller.getSnapshot().status).toBe("ready")
    expect(controller.getSnapshot().error).toBe("down")
    expect(controller.getSnapshot().state).toEqual(good.state)
    expect(await controller.refresh()).toBe(false)
    expect(controller.getSnapshot().error).toBeNull()
    expect(controller.getSnapshot().state).toEqual(good.state)
  })

  it("loads the full state when refresh is called before any load", async () => {
    const { controller, calls } = recordingController(() => json({ state: stateAt(1) }))
    expect(await controller.refresh()).toBe(true)
    expect(calls[0]?.url).toBe(`http://dsh.internal/sub${GROUP_STATE_PATH}`)
    expect(controller.getSnapshot().status).toBe("ready")
  })
})

describe("GroupController commands", () => {
  it("posts a wrapped command and adopts the returned state", async () => {
    const { controller, calls } = recordingController((_, index) =>
      index === 0 ? json({ state: stateAt(1, ["A"]) }) : json({ state: stateAt(2, ["A", "B"]) }))
    await controller.load()
    expect(await controller.createGroup("w1", "B")).toBe(true)
    expect(calls[1]?.url).toBe(`http://dsh.internal/sub${GROUP_COMMANDS_PATH}`)
    expect(calls[1]?.init?.method).toBe("POST")
    expect(new Headers(calls[1]?.init?.headers).get("content-type")).toBe("application/json")
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({ command: { type: "group.create", workspaceId: "w1", name: "B" } })
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", revision: 2, error: null })
  })

  it("surfaces a refused command and keeps the previous state", async () => {
    const { controller } = recordingController((_, index) =>
      index === 0 ? json({ state: stateAt(4, ["A"]) }) : json({ error: "unknown group: gX", code: "unknown_group" }, 400))
    await controller.load()
    expect(await controller.deleteGroup("w1", "gX")).toBe(false)
    expect(controller.getSnapshot()).toMatchObject({ status: "ready", revision: 4, error: "unknown group: gX" })
    expect(controller.getSnapshot().state).toEqual(stateAt(4, ["A"]))
  })

  it("sends the expected command for each helper", async () => {
    const { controller, calls } = recordingController((_, index) => json({ state: stateAt(index + 1) }))
    await controller.createGroup("w1", "A")
    await controller.renameGroup("w1", "g_1", "B")
    await controller.deleteGroup("w1", "g_1")
    await controller.moveGroup("w1", "g_1", 2)
    await controller.assignSession("w1", "s1", "g_1")
    await controller.assignSession("w1", "s1", null)
    await controller.placeSession("w1", "s1", "g_1", ["s2", "s1"])
    await controller.placeSession("w1", "s1", null, ["s1"])
    await controller.removeSession("s1")
    const bodies = calls.map(call => (JSON.parse(String(call.init?.body)) as { command: unknown }).command)
    expect(bodies).toEqual([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.rename", workspaceId: "w1", groupId: "g_1", name: "B" },
      { type: "group.delete", workspaceId: "w1", groupId: "g_1" },
      { type: "group.move", workspaceId: "w1", groupId: "g_1", toIndex: 2 },
      { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g_1" },
      { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: null },
      { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: "g_1", order: ["s2", "s1"] },
      { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: null, order: ["s1"] },
      { type: "session.remove", sessionId: "s1" },
    ])
  })

  it("serializes overlapping commands so they reach the Host in order", async () => {
    const resolvers: (() => void)[] = []
    const calls: Call[] = []
    const controller = new GroupController({
      baseURI: () => "http://dsh.internal/",
      fetch: async (url, init) => {
        calls.push({ url, init })
        const index = calls.length
        await new Promise<void>(resolve => { resolvers.push(resolve) })
        return json({ state: stateAt(index) })
      },
    })
    const first = controller.createGroup("w1", "A")
    const second = controller.createGroup("w1", "B")
    await tick()
    expect(calls).toHaveLength(1)
    resolvers[0]?.()
    await tick()
    expect(calls).toHaveLength(2)
    resolvers[1]?.()
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(controller.getSnapshot().revision).toBe(2)
  })

  it("rejects a malformed command response without losing state", async () => {
    const { controller } = recordingController((_, index) =>
      index === 0 ? json({ state: stateAt(3, ["A"]) }) : json({ nope: true }))
    await controller.load()
    expect(await controller.renameGroup("w1", "g_1", "B")).toBe(false)
    expect(controller.getSnapshot().error).toBe("invalid state response")
    expect(controller.getSnapshot().revision).toBe(3)
  })
})

describe("GroupController polling and disposal", () => {
  const fakeDocument = (): VisibilityDocument & { visibilityState: string; emit: (type: "visibilitychange" | "focus") => void; count: (type: string) => number } => {
    const listeners = new Map<string, Set<() => void>>()
    return {
      visibilityState: "visible",
      addEventListener(type, listener) {
        let set = listeners.get(type)
        if (set === undefined) { set = new Set(); listeners.set(type, set) }
        set.add(listener)
      },
      removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
      emit(type) { for (const listener of [...(listeners.get(type) ?? [])]) listener() },
      count(type) { return listeners.get(type)?.size ?? 0 },
    }
  }

  it("polls only while visible and refreshes on focus with a throttle", async () => {
    vi.useFakeTimers()
    try {
      const doc = fakeDocument()
      let clock = 100_000
      const calls: Call[] = []
      let first = true
      const controller = new GroupController({
        baseURI: () => "http://dsh.internal/",
        document: doc,
        now: () => clock,
        fetch: async (url) => {
          calls.push({ url })
          if (first) {
            first = false
            return json({ state: stateAt(3) })
          }
          return json({ revision: 3, unchanged: true })
        },
      })
      await controller.load()
      calls.length = 0
      const stop = controller.startPolling(10_000)
      expect(doc.count("focus")).toBe(1)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.url).toBe(`http://dsh.internal${GROUP_STATE_PATH}?since=3`)
      doc.visibilityState = "hidden"
      await vi.advanceTimersByTimeAsync(10_000)
      expect(calls).toHaveLength(1)
      doc.visibilityState = "visible"
      doc.emit("focus")
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toHaveLength(2)
      clock = 100_500
      doc.emit("visibilitychange")
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toHaveLength(2)
      clock = 101_200
      doc.emit("focus")
      await vi.advanceTimersByTimeAsync(0)
      expect(calls).toHaveLength(3)
      stop()
      expect(doc.count("focus")).toBe(0)
      expect(doc.count("visibilitychange")).toBe(0)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(calls).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("defaults to polling every second while visible so Host-side promotions appear promptly", async () => {
    vi.useFakeTimers()
    try {
      const doc = fakeDocument()
      const calls: Call[] = []
      let first = true
      const controller = new GroupController({
        baseURI: () => "http://dsh.internal/",
        document: doc,
        fetch: async (url) => {
          calls.push({ url })
          if (first) {
            first = false
            return json({ state: stateAt(3) })
          }
          return json({ revision: 3, unchanged: true })
        },
      })
      await controller.load()
      calls.length = 0
      const stop = controller.startPolling()
      await vi.advanceTimersByTimeAsync(999)
      expect(calls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.url).toBe(`http://dsh.internal${GROUP_STATE_PATH}?since=3`)
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it("dispose aborts in-flight requests and silences further updates", async () => {
    let aborted = false
    const controller = new GroupController({
      baseURI: () => "http://dsh.internal/",
      fetch: (_url, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true
          reject(new DOMException("aborted", "AbortError"))
        })
      }),
    })
    let emissions = 0
    controller.subscribe(() => { emissions += 1 })
    const pending = controller.load()
    await tick()
    expect(controller.getSnapshot().status).toBe("loading")
    const beforeDispose = emissions
    controller.dispose()
    await pending
    expect(aborted).toBe(true)
    expect(controller.getSnapshot().status).toBe("loading")
    expect(controller.getSnapshot().error).toBeNull()
    expect(await controller.createGroup("w1", "A")).toBe(false)
    expect(emissions).toBe(beforeDispose)
  })

  it("reports a timeout as an error through the abort signal", async () => {
    const controller = new GroupController({
      baseURI: () => "http://dsh.internal/",
      timeoutMs: 15,
      fetch: (_url, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")))
      }),
    })
    await controller.load()
    expect(controller.getSnapshot().status).toBe("error")
    expect(controller.getSnapshot().error).toBeTruthy()
  })
})
