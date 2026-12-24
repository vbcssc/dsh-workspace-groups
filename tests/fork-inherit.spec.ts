import { Context, Service } from "@deepseek-ai/cordis"
import { afterEach, describe, expect, it, vi } from "vitest"
import { apply } from "../src/client/index.ts"
import { installForkInheritance, planForkPlacement } from "../src/client/fork-inherit.ts"
import { reduce, type GroupCommand, type GroupState } from "../src/protocol.ts"
import { deriveTree } from "../src/client/tree.ts"
import type { UiWorkspaceService } from "../src/client/contract.ts"
import {
  createFakeContext, sessionFixture, sessionList, viewFixture, workspaceFixture, workspaceSnapshot,
} from "./helpers.ts"

const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function groupedState(): GroupState {
  return {
    version: 1,
    revision: 4,
    workspaces: {
      w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"], order: ["s2", "s1"] }] },
    },
  }
}

describe("planForkPlacement", () => {
  it("puts a child of a grouped source at the front of the same group", () => {
    const placement = planForkPlacement({
      sourceSessionId: "s1",
      childSessionId: "child",
      list: sessionList(
        sessionFixture("s1", "One", 100),
        sessionFixture("s2", "Two", 200),
        sessionFixture("s3", "Three", 300),
      ),
      workspaceSet: workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])]),
      groups: groupedState(),
      view: viewFixture(),
    })
    expect(placement).toEqual({ workspaceId: "w1", groupId: "g1", order: ["child", "s2", "s1"] })
  })

  it("keeps the child above older siblings after the Host reducer and tree derivation, below pins", () => {
    const state: GroupState = {
      version: 1, revision: 6,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] } },
    }
    const list = sessionList(
      sessionFixture("s1", "One", 100),
      sessionFixture("s2", "Two", 200),
      sessionFixture("child", "One (2)", 1),
      sessionFixture("s3", "Three", 300),
    )
    const workspaceSet = workspaceSnapshot(
      [workspaceFixture("w1", "Alpha", ["s1", "s2", "child", "s3"])],
      { pinnedSessionIds: ["s2"] },
    )
    const placement = planForkPlacement({
      sourceSessionId: "s1", childSessionId: "child", list, workspaceSet, groups: state, view: viewFixture(),
    })
    expect(placement).toEqual({ workspaceId: "w1", groupId: "g1", order: ["child", "s2", "s1"] })
    const next = reduce(state, {
      type: "session.place", workspaceId: "w1", sessionId: "child", groupId: "g1", order: placement!.order,
    }, () => "unused")
    const group = next.workspaces["w1"]?.groups[0]
    expect(group?.sessionIds).toEqual(["s1", "s2", "child"])
    expect(group?.order).toEqual(["child", "s2", "s1"])
    const tree = deriveTree({ list, workspaceSet, statuses: new Map(), groups: next, view: viewFixture() })
    expect(tree.workspaces[0]?.sections[0]?.memberIds).toEqual(["s2", "child", "s1"])
    expect(tree.workspaces[0]?.ungrouped?.memberIds).toEqual(["s3"])
  })

  it("puts a child of an ungrouped source at the front of its ungrouped bucket", () => {
    const state: GroupState = {
      version: 1,
      revision: 5,
      workspaces: {
        w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }], ungroupedOrder: ["u1", "s3"] },
      },
    }
    const placement = planForkPlacement({
      sourceSessionId: "s3",
      childSessionId: "child",
      list: sessionList(
        sessionFixture("s1", "One", 100),
        sessionFixture("s2", "Two", 200),
        sessionFixture("s3", "Three", 300),
        sessionFixture("u1", "Loose", 50),
      ),
      workspaceSet: workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1", "s2", "s3", "u1"])]),
      groups: state,
      view: viewFixture(),
    })
    expect(placement).toEqual({ workspaceId: "w1", groupId: null, order: ["child", "u1", "s3"] })
  })

  it("uses natural recency for an unsaved ungrouped section", () => {
    const placement = planForkPlacement({
      sourceSessionId: "s3",
      childSessionId: "child",
      list: sessionList(
        sessionFixture("s1", "One", 100),
        sessionFixture("s2", "Two", 200),
        sessionFixture("s3", "Three", 300),
        sessionFixture("s4", "Four", 400),
      ),
      workspaceSet: workspaceSnapshot(
        [workspaceFixture("w1", "Alpha", ["s1", "s2", "s3", "s4"])],
        { pinnedSessionIds: ["s2"] },
      ),
      groups: { version: 1, revision: 1, workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] } } },
      view: viewFixture(),
    })
    expect(placement).toEqual({ workspaceId: "w1", groupId: null, order: ["child", "s4", "s3"] })
  })

  it("inherits a group even while the workspace is collapsed and the archive filter hides rows", () => {
    const list = sessionList(
      sessionFixture("s1", "One", 100),
      sessionFixture("s2", "Two", 200),
      sessionFixture("s3", "Three", 300),
    )
    const placement = planForkPlacement({
      sourceSessionId: "s1",
      childSessionId: "child",
      list,
      workspaceSet: workspaceSnapshot(
        [workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])],
        { archivedSessionIds: ["s1", "s2"] },
      ),
      groups: groupedState(),
      view: viewFixture({ workspaceExpanded: { w1: false }, archivedFilter: "only" }),
    })
    expect(placement).toEqual({ workspaceId: "w1", groupId: "g1", order: ["child", "s2", "s1"] })
  })

  it("does not place a child when the source belongs to no known workspace", () => {
    const input = {
      sourceSessionId: "unknown",
      childSessionId: "child",
      list: sessionList(sessionFixture("s1", "One", 100), sessionFixture("child", "Fork", 50)),
      workspaceSet: workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1"])]),
      groups: groupedState(),
      view: viewFixture(),
    }
    expect(planForkPlacement(input)).toBeNull()
    expect(planForkPlacement({ ...input, sourceSessionId: "s1", childSessionId: "s1" })).toBeNull()
  })
})

class FakeUiService extends Service {
  readonly sources: string[] = []
  constructor(ctx: Context) {
    super(ctx, "uiWorkspace")
  }

  async forkSession(sessionId: string, onCreated?: (childId: string) => void): Promise<string> {
    this.sources.push(sessionId)
    onCreated?.("child")
    return "child"
  }
}

describe("installForkInheritance", () => {
  it("wraps and restores a method on a real Cordis service through the injected proxy", async () => {
    const ctx = new Context()
    const service = new FakeUiService(ctx)
    const ui = ctx.get("uiWorkspace") as UiWorkspaceService
    const onForked = vi.fn(async () => {})
    const restore = installForkInheritance(ui, onForked)
    expect(Object.prototype.hasOwnProperty.call(service, "forkSession")).toBe(true)
    const created = vi.fn()
    await expect(ui.forkSession!("s1", created)).resolves.toBe("child")
    expect(created).toHaveBeenCalledWith("child")
    expect(onForked).toHaveBeenCalledWith("s1", "child")
    expect(service.sources).toEqual(["s1"])
    restore()
    expect(Object.prototype.hasOwnProperty.call(service, "forkSession")).toBe(false)
    await expect(ui.forkSession!("s2")).resolves.toBe("child")
    expect(service.sources).toEqual(["s1", "s2"])
    expect(onForked).toHaveBeenCalledTimes(1)
  })

  it("returns the child id, reports the source, and restores an own method on cleanup", async () => {
    const original = vi.fn(async (_source: string, onCreated?: (child: string) => void) => {
      onCreated?.("child")
      return "child"
    })
    const ui: UiWorkspaceService = {
      openSession: vi.fn(), startSession: vi.fn(), connectWorkspace: vi.fn(), archiveSession: vi.fn(),
      unarchiveSession: vi.fn(), pinSession: vi.fn(), unpinSession: vi.fn(), archiveAllSessions: vi.fn(),
      pickDirectory: vi.fn(), forkSession: original,
    }
    const onForked = vi.fn(async () => {})
    const onError = vi.fn()
    const restore = installForkInheritance(ui, onForked, onError)
    const created = vi.fn()
    await expect(ui.forkSession!("s1", created)).resolves.toBe("child")
    expect(created).toHaveBeenCalledWith("child")
    expect(original).toHaveBeenCalledWith("s1", created, undefined)
    expect(onForked).toHaveBeenCalledWith("s1", "child")
    expect(onError).not.toHaveBeenCalled()
    restore()
    expect(ui.forkSession).toBe(original)
  })

  it("restores a prototype-owned method by deleting the own wrapper", async () => {
    const original = vi.fn(async () => "child")
    const prototype = { forkSession: original }
    const ui = Object.assign(Object.create(prototype), { openSession: vi.fn() }) as UiWorkspaceService
    expect(Object.prototype.hasOwnProperty.call(ui, "forkSession")).toBe(false)
    const restore = installForkInheritance(ui, async () => {})
    expect(Object.prototype.hasOwnProperty.call(ui, "forkSession")).toBe(true)
    await expect(ui.forkSession!("s1")).resolves.toBe("child")
    restore()
    expect(Object.prototype.hasOwnProperty.call(ui, "forkSession")).toBe(false)
    expect(ui.forkSession).toBe(original)
  })

  it("propagates fork refusal without inheriting and contains inheritance refusal", async () => {
    const original = vi.fn(async () => "child")
    const ui: UiWorkspaceService = {
      openSession: vi.fn(), startSession: vi.fn(), connectWorkspace: vi.fn(), archiveSession: vi.fn(),
      unarchiveSession: vi.fn(), pinSession: vi.fn(), unpinSession: vi.fn(), archiveAllSessions: vi.fn(),
      pickDirectory: vi.fn(), forkSession: original,
    }
    const onForked = vi.fn(async () => { throw new Error("host offline") })
    const onError = vi.fn()
    installForkInheritance(ui, onForked, onError)
    original.mockRejectedValueOnce(new Error("fork refused"))
    await expect(ui.forkSession!("s1")).rejects.toThrow("fork refused")
    expect(onForked).not.toHaveBeenCalled()
    await expect(ui.forkSession!("s1")).resolves.toBe("child")
    expect(onError).toHaveBeenCalledWith(new Error("host offline"))
  })

  it("is a no-op when the client has no forkSession", () => {
    const ui = { openSession: vi.fn() } as unknown as UiWorkspaceService
    const restore = installForkInheritance(ui, async () => {})
    restore()
    expect(ui.forkSession).toBeUndefined()
  })
})

describe("client fork inheritance", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function setup(state: GroupState) {
    const calls: Array<{ readonly url: string; readonly method: string; readonly body: unknown }> = []
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body: unknown = method === "POST" && typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      calls.push({ url: input, method, body })
      return jsonResponse({ state })
    })
    vi.stubGlobal("fetch", fetchMock)
    const fake = createFakeContext()
    fake.sessionsList.set(sessionList(
      sessionFixture("s1", "One", 100),
      sessionFixture("s2", "Two", 200),
      sessionFixture("s3", "Three", 300),
    ))
    fake.workspaceList.set(workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])]))
    apply(fake.ctx)
    return { fetchMock, calls, fake }
  }

  it("places a grouped fork into its source group through session.place", async () => {
    const { calls, fake } = setup(groupedState())
    await flush()
    const childId = await fake.ctx.uiWorkspace.forkSession!("s1")
    expect(childId).toBe("session-fork")
    expect(fake.spies.forkSession).toHaveBeenCalledTimes(1)
    const commands = calls.filter(call => call.method === "POST")
    expect(commands).toHaveLength(1)
    expect(commands[0]?.url).toContain("/api/workspace-groups/commands")
    expect(commands[0]?.body).toEqual({
      command: {
        type: "session.place", workspaceId: "w1", sessionId: "session-fork", groupId: "g1",
        order: ["session-fork", "s2", "s1"],
      } satisfies GroupCommand,
    })
    fake.disposeAll()
    expect(fake.ctx.uiWorkspace.forkSession).toBe(fake.spies.forkSession)
  })

  it("places an ungrouped fork at the front of the ungrouped bucket", async () => {
    const state: GroupState = {
      version: 1, revision: 9,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] } },
    }
    const { calls, fake } = setup(state)
    await flush()
    await expect(fake.ctx.uiWorkspace.forkSession!("s3")).resolves.toBe("session-fork")
    const commands = calls.filter(call => call.method === "POST")
    expect(commands).toHaveLength(1)
    expect((commands[0]?.body as { command: GroupCommand }).command).toEqual({
      type: "session.place", workspaceId: "w1", sessionId: "session-fork", groupId: null,
      order: ["session-fork", "s3"],
    })
    fake.disposeAll()
  })

  it("leaves a refused fork untouched and still returns a child when grouping fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { fetchMock, calls, fake } = setup(groupedState())
    await flush()
    fake.spies.forkSession.mockRejectedValueOnce(new Error("fork refused"))
    await expect(fake.ctx.uiWorkspace.forkSession!("s1")).rejects.toThrow("fork refused")
    expect(calls.filter(call => call.method === "POST")).toHaveLength(0)

    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      calls.push({ url: input, method, body: undefined })
      return method === "POST" ? jsonResponse({ error: "state busy" }, 503) : jsonResponse({ state: groupedState() })
    })
    await expect(fake.ctx.uiWorkspace.forkSession!("s1")).resolves.toBe("session-fork")
    expect(calls.filter(call => call.method === "POST")).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith("workspace-groups: failed to inherit fork placement", "session-fork")
    fake.disposeAll()
  })

  it("sends nothing when the source belongs to no workspace", async () => {
    const { calls, fake } = setup(groupedState())
    await flush()
    fake.spies.forkSession.mockResolvedValueOnce("orphan")
    await expect(fake.ctx.uiWorkspace.forkSession!("missing")).resolves.toBe("orphan")
    expect(calls.filter(call => call.method === "POST")).toHaveLength(0)
    fake.disposeAll()
  })
})
