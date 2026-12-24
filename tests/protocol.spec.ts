import { describe, expect, it } from "vitest"
import {
  GROUP_NAME_MAX_LENGTH, GROUP_STATE_VERSION, GroupError, emptyState, normalizeGroupName,
  parseCommand, parseCommandRequest, parseState, reduce,
  type GroupCommand, type GroupState,
} from "../src/protocol.ts"

const at = (timestamp: number): (() => number) => () => timestamp

const expectGroupError = (fn: () => unknown, code: GroupError["code"]): void => {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(GroupError)
    expect((error as GroupError).code).toBe(code)
    return
  }
  throw new Error(`expected GroupError(${code})`)
}

const idFactory = (): () => string => {
  let n = 0
  return () => `g_${++n}`
}

const applyAll = (commands: readonly GroupCommand[], start: GroupState = emptyState()): GroupState => {
  let state = start
  const next = idFactory()
  for (const command of commands) state = reduce(state, command, next)
  return state
}

describe("normalizeGroupName", () => {
  it("trims and keeps inner spaces", () => {
    expect(normalizeGroupName("  hello  world  ")).toBe("hello  world")
  })
  it("rejects empty or whitespace-only names", () => {
    expectGroupError(() => normalizeGroupName(""), "invalid")
    expectGroupError(() => normalizeGroupName("   "), "invalid")
  })
  it("accepts exactly the max length and rejects one more", () => {
    expect(normalizeGroupName("a".repeat(GROUP_NAME_MAX_LENGTH))).toHaveLength(GROUP_NAME_MAX_LENGTH)
    expectGroupError(() => normalizeGroupName("a".repeat(GROUP_NAME_MAX_LENGTH + 1)), "invalid")
  })
  it("allows duplicate names", () => {
    expect(normalizeGroupName("dup")).toBe(normalizeGroupName("dup"))
  })
})

describe("parseState", () => {
  it("round-trips a valid document", () => {
    const state: GroupState = {
      version: GROUP_STATE_VERSION,
      revision: 3,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"] }] } },
    }
    expect(parseState(state)).toEqual(state)
  })
  it("returns null for malformed roots", () => {
    expect(parseState(null)).toBeNull()
    expect(parseState("x")).toBeNull()
    expect(parseState([])).toBeNull()
    expect(parseState({ version: 2, revision: 0, workspaces: {} })).toBeNull()
    expect(parseState({ version: 1, revision: -1, workspaces: {} })).toBeNull()
    expect(parseState({ version: 1, revision: 1.5, workspaces: {} })).toBeNull()
    expect(parseState({ version: 1, revision: 0 })).toBeNull()
    expect(parseState({ version: 1, revision: 0, workspaces: { "": { groups: [] } } })).toBeNull()
    expect(parseState({ version: 1, revision: 0, workspaces: { w: { groups: "no" } } })).toBeNull()
  })
  it("preserves optional manual order fields and drops stale ids", () => {
    const state = parseState({
      version: 1,
      revision: 4,
      workspaces: {
        w1: {
          ungroupedOrder: ["s3", "s3", "s9", 4, "", "s4"],
          groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "stale", "s2", "s1"] }],
        },
        w2: { groups: [] },
      },
    })
    expect(state).toEqual({
      version: 1,
      revision: 4,
      workspaces: {
        w1: {
          ungroupedOrder: ["s3", "s9", "s4"],
          groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"] }],
        },
        w2: { groups: [] },
      },
    })
  })
  it("preserves order timestamps only next to a manual order and drops invalid values", () => {
    const state = parseState({
      version: 1,
      revision: 5,
      workspaces: {
        w1: {
          ungroupedOrder: ["s3"],
          ungroupedOrderAt: 1234.9,
          promoted: { s1: 5000.8, s2: -4, s3: "now", "": 9 },
          groups: [
            { id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"], orderAt: 99 },
            { id: "g2", name: "B", sessionIds: ["s4"], orderAt: 50 },
            { id: "g3", name: "C", sessionIds: ["s5"], order: ["s5"], orderAt: -1 },
          ],
        },
        w2: { groups: [], ungroupedOrder: ["u1"], ungroupedOrderAt: "later" },
      },
    })
    expect(state).toEqual({
      version: 1,
      revision: 5,
      workspaces: {
        w1: {
          ungroupedOrder: ["s3"],
          ungroupedOrderAt: 1234,
          promoted: { s1: 5000 },
          groups: [
            { id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"], orderAt: 99 },
            { id: "g2", name: "B", sessionIds: ["s4"] },
            { id: "g3", name: "C", sessionIds: ["s5"], order: ["s5"] },
          ],
        },
        w2: { groups: [], ungroupedOrder: ["u1"] },
      },
    })
  })
  it("drops malformed groups individually and de-duplicates ids and sessions", () => {
    const state = parseState({
      version: 1,
      revision: 2,
      workspaces: {
        w1: { groups: [
          { id: "g1", name: " A ", sessionIds: ["s1", "s1", ""] },
          null,
          { id: "g1", name: "dup id", sessionIds: ["s2"] },
          { id: "g2", name: "   ", sessionIds: [] },
          { id: "g3", name: "B", sessionIds: ["s1", "s2", 7] },
          { id: "", name: "bad", sessionIds: [] },
        ] },
      },
    })
    expect(state).toEqual({
      version: 1,
      revision: 2,
      workspaces: { w1: { groups: [
        { id: "g1", name: "A", sessionIds: ["s1"] },
        { id: "g3", name: "B", sessionIds: ["s2"] },
      ] } },
    })
  })
})

describe("parseCommand / parseCommandRequest", () => {
  it("parses each command type", () => {
    expect(parseCommand({ type: "group.create", workspaceId: "w", name: "n" })).toEqual({ type: "group.create", workspaceId: "w", name: "n" })
    expect(parseCommand({ type: "group.rename", workspaceId: "w", groupId: "g", name: "n" })).toEqual({ type: "group.rename", workspaceId: "w", groupId: "g", name: "n" })
    expect(parseCommand({ type: "group.delete", workspaceId: "w", groupId: "g" })).toEqual({ type: "group.delete", workspaceId: "w", groupId: "g" })
    expect(parseCommand({ type: "group.move", workspaceId: "w", groupId: "g", toIndex: 2 })).toEqual({ type: "group.move", workspaceId: "w", groupId: "g", toIndex: 2 })
    expect(parseCommand({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: null })).toEqual({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: null })
    expect(parseCommand({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: "g" })).toEqual({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: "g" })
    expect(parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "g", order: ["s", "t"] }))
      .toEqual({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "g", order: ["s", "t"] })
    expect(parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: null, order: [] }))
      .toEqual({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: null, order: [] })
    expect(parseCommand({ type: "session.remove", sessionId: "s" })).toEqual({ type: "session.remove", sessionId: "s" })
  })
  it("rejects invalid commands", () => {
    expectGroupError(() => parseCommand(null), "invalid")
    expectGroupError(() => parseCommand([]), "invalid")
    expectGroupError(() => parseCommand({ type: "nope" }), "invalid")
    expectGroupError(() => parseCommand({ type: "group.create", workspaceId: "", name: "n" }), "invalid")
    expectGroupError(() => parseCommand({ type: "group.create", workspaceId: "w", name: 3 }), "invalid")
    expectGroupError(() => parseCommand({ type: "group.rename", workspaceId: "w", groupId: "g" }), "invalid")
    expectGroupError(() => parseCommand({ type: "group.move", workspaceId: "w", groupId: "g", toIndex: 1.5 }), "invalid")
    expectGroupError(() => parseCommand({ type: "group.move", workspaceId: "w", groupId: "g", toIndex: "1" }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: "" }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.assign", workspaceId: "w", sessionId: "s", groupId: 5 }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "", order: [] }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "g", order: "x" }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "g", order: ["s", 4] }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.place", workspaceId: "w", sessionId: "s", groupId: "g", order: [""] }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.remove", sessionId: "" }), "invalid")
  })
  it("wraps {command} for the POST body", () => {
    expect(parseCommandRequest({ command: { type: "group.delete", workspaceId: "w", groupId: "g" } })).toEqual({ type: "group.delete", workspaceId: "w", groupId: "g" })
    expectGroupError(() => parseCommandRequest({}), "invalid")
    expectGroupError(() => parseCommandRequest("x"), "invalid")
  })
})

describe("reduce", () => {
  it("creates groups in order with generated ids and bumps revision", () => {
    const start = emptyState()
    const state = applyAll([
      { type: "group.create", workspaceId: "w1", name: " First " },
      { type: "group.create", workspaceId: "w1", name: "Second" },
    ], start)
    expect(state.revision).toBe(2)
    expect(state.workspaces["w1"]?.groups).toEqual([
      { id: "g_1", name: "First", sessionIds: [] },
      { id: "g_2", name: "Second", sessionIds: [] },
    ])
    expect(start).toEqual(emptyState())
  })
  it("renames a group and refuses unknown targets", () => {
    const created = applyAll([{ type: "group.create", workspaceId: "w1", name: "A" }])
    const renamed = reduce(created, { type: "group.rename", workspaceId: "w1", groupId: "g_1", name: "B" }, idFactory())
    expect(renamed.workspaces["w1"]?.groups[0]?.name).toBe("B")
    expect(renamed.revision).toBe(2)
    expectGroupError(() => reduce(created, { type: "group.rename", workspaceId: "wX", groupId: "g_1", name: "B" }, idFactory()), "unknown_workspace")
    expectGroupError(() => reduce(created, { type: "group.rename", workspaceId: "w1", groupId: "gX", name: "B" }, idFactory()), "unknown_group")
    expectGroupError(() => reduce(created, { type: "group.rename", workspaceId: "w1", groupId: "g_1", name: "  " }, idFactory()), "invalid")
  })
  it("deletes a group, dropping the workspace key when the last group goes", () => {
    const created = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w1", name: "B" },
    ])
    const one = reduce(created, { type: "group.delete", workspaceId: "w1", groupId: "g_1" }, idFactory())
    expect(one.workspaces["w1"]?.groups.map(g => g.name)).toEqual(["B"])
    const none = reduce(one, { type: "group.delete", workspaceId: "w1", groupId: "g_2" }, idFactory())
    expect(none.workspaces["w1"]).toBeUndefined()
    expectGroupError(() => reduce(one, { type: "group.delete", workspaceId: "w1", groupId: "gX" }, idFactory()), "unknown_group")
  })
  it("moves groups with clamped toIndex", () => {
    const created = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w1", name: "B" },
      { type: "group.create", workspaceId: "w1", name: "C" },
    ])
    const names = (state: GroupState): string[] => (state.workspaces["w1"]?.groups ?? []).map(g => g.name)
    expect(names(reduce(created, { type: "group.move", workspaceId: "w1", groupId: "g_1", toIndex: 0 }, idFactory()))).toEqual(["A", "B", "C"])
    expect(names(reduce(created, { type: "group.move", workspaceId: "w1", groupId: "g_1", toIndex: 1 }, idFactory()))).toEqual(["B", "A", "C"])
    expect(names(reduce(created, { type: "group.move", workspaceId: "w1", groupId: "g_1", toIndex: 99 }, idFactory()))).toEqual(["B", "C", "A"])
    expect(names(reduce(created, { type: "group.move", workspaceId: "w1", groupId: "g_3", toIndex: -5 }, idFactory()))).toEqual(["C", "A", "B"])
    expectGroupError(() => reduce(created, { type: "group.move", workspaceId: "w1", groupId: "gX", toIndex: 0 }, idFactory()), "unknown_group")
    expectGroupError(() => reduce(created, { type: "group.move", workspaceId: "wX", groupId: "g_1", toIndex: 0 }, idFactory()), "unknown_workspace")
  })
  it("assigns sessions uniquely, moves between groups and removes with null", () => {
    const created = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w1", name: "B" },
    ])
    let state = reduce(created, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g_1" }, idFactory())
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s2", groupId: "g_1" }, idFactory())
    expect(state.workspaces["w1"]?.groups[0]?.sessionIds).toEqual(["s1", "s2"])
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g_1" }, idFactory())
    const groupA = state.workspaces["w1"]?.groups[0]?.sessionIds ?? []
    expect([...groupA].sort()).toEqual(["s1", "s2"])
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g_2" }, idFactory())
    expect(state.workspaces["w1"]?.groups[0]?.sessionIds).toEqual(["s2"])
    expect(state.workspaces["w1"]?.groups[1]?.sessionIds).toEqual(["s1"])
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: null }, idFactory())
    expect(state.workspaces["w1"]?.groups[1]?.sessionIds).toEqual([])
    expectGroupError(() => reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "gX" }, idFactory()), "unknown_group")
    expectGroupError(() => reduce(state, { type: "session.assign", workspaceId: "wX", sessionId: "s1", groupId: null }, idFactory()), "unknown_workspace")
  })
  it("removes a session from every group across all workspaces without touching empty groups", () => {
    const state = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w1", name: "B" },
      { type: "group.create", workspaceId: "w2", name: "C" },
      { type: "session.assign", workspaceId: "w1", sessionId: "gone", groupId: "g_1" },
      { type: "session.assign", workspaceId: "w1", sessionId: "keep", groupId: "g_2" },
      { type: "session.assign", workspaceId: "w2", sessionId: "gone", groupId: "g_3" },
    ])
    const next = reduce(state, { type: "session.remove", sessionId: "gone" }, idFactory())
    expect(next.revision).toBe(state.revision + 1)
    expect(next.workspaces["w1"]?.groups.map(group => group.sessionIds)).toEqual([[], ["keep"]])
    expect(next.workspaces["w2"]?.groups.map(group => group.sessionIds)).toEqual([[]])
    expect(state.workspaces["w1"]?.groups[0]?.sessionIds).toEqual(["gone"])
    const unchanged = reduce(next, { type: "session.remove", sessionId: "missing" }, idFactory())
    expect(unchanged.workspaces).toEqual(next.workspaces)
    expect(unchanged.revision).toBe(next.revision + 1)
  })
  it("places sessions with an explicit order, keeps orders consistent across groups, and removes stale entries", () => {
    let state = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w1", name: "B" },
    ])
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: "g_1", order: ["ghost", "s1"] }, idFactory(), at(100))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g_1", name: "A", sessionIds: ["s1"], order: ["s1"], orderAt: 100 })
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s2", groupId: "g_1", order: ["s2", "s1", "s2"] }, idFactory(), at(200))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g_1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"], orderAt: 200 })
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: null, order: ["s1", "s1"] }, idFactory(), at(300))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["s1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(300)
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g_1", name: "A", sessionIds: ["s2"], order: ["s2"], orderAt: 200 })
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s2", groupId: "g_2", order: ["s2", "ghost"] }, idFactory(), at(400))
    expect(state.workspaces["w1"]?.groups[0]?.order).toEqual([])
    expect(state.workspaces["w1"]?.groups[0]?.orderAt).toBe(200)
    expect(state.workspaces["w1"]?.groups[1]).toEqual({ id: "g_2", name: "B", sessionIds: ["s2"], order: ["s2"], orderAt: 400 })
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["s1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(300)
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: "g_2", order: ["s1"] }, idFactory(), at(500))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual([])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(300)
    expect(state.workspaces["w1"]?.groups[1]).toEqual({ id: "g_2", name: "B", sessionIds: ["s2", "s1"], order: ["s1", "s2"], orderAt: 500 })
    expectGroupError(() => reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s1", groupId: "gX", order: ["s1"] }, idFactory()), "unknown_group")
    expectGroupError(() => reduce(state, { type: "session.place", workspaceId: "wX", sessionId: "s1", groupId: null, order: ["s1"] }, idFactory()), "unknown_workspace")
  })
  it("keeps manual orders consistent across assign, remove and group operations", () => {
    let state: GroupState = {
      version: 1,
      revision: 0,
      workspaces: {
        w1: {
          ungroupedOrder: ["u1", "u2"],
          groups: [
            { id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"] },
            { id: "g2", name: "B", sessionIds: [], order: [] },
          ],
        },
      },
    }
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g2" }, idFactory(), at(1000))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g1", name: "A", sessionIds: ["s2"], order: ["s2"] })
    expect(state.workspaces["w1"]?.groups[1]).toEqual({ id: "g2", name: "B", sessionIds: ["s1"], order: ["s1"], orderAt: 1000 })
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "u1", groupId: null }, idFactory(), at(2000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1", "u2"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
    state = reduce(state, { type: "group.rename", workspaceId: "w1", groupId: "g1", name: "Renamed" }, idFactory(), at(3000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1", "u2"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
    state = reduce(state, { type: "group.move", workspaceId: "w1", groupId: "g1", toIndex: 1 }, idFactory(), at(4000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1", "u2"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
    state = reduce(state, { type: "group.create", workspaceId: "w1", name: "C" }, idFactory(), at(5000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1", "u2"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
    state = reduce(state, { type: "session.remove", sessionId: "s1" }, idFactory(), at(6000))
    expect(state.workspaces["w1"]?.groups.find(group => group.id === "g2")).toEqual({ id: "g2", name: "B", sessionIds: [], order: [], orderAt: 1000 })
    state = reduce(state, { type: "session.remove", sessionId: "u2" }, idFactory(), at(7000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
    state = reduce(state, { type: "group.delete", workspaceId: "w1", groupId: "g1" }, idFactory(), at(8000))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(2000)
  })
  it("prepends newly assigned sessions to an existing manual order and removes them from the former section", () => {
    let state: GroupState = {
      version: 1,
      revision: 0,
      workspaces: {
        w1: {
          ungroupedOrder: ["u2", "u1"],
          groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"] }],
        },
      },
    }
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s3", groupId: "g1" }, idFactory(), at(100))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g1", name: "A", sessionIds: ["s1", "s2", "s3"], order: ["s3", "s2", "s1"], orderAt: 100 })
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: null }, idFactory(), at(200))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g1", name: "A", sessionIds: ["s2", "s3"], order: ["s3", "s2"], orderAt: 100 })
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["s1", "u2", "u1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(200)
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g1" }, idFactory(), at(300))
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g1", name: "A", sessionIds: ["s2", "s3", "s1"], order: ["s1", "s3", "s2"], orderAt: 300 })
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["u2", "u1"])
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(200)
  })
  it("keeps sessions separate per workspace", () => {
    const state = applyAll([
      { type: "group.create", workspaceId: "w1", name: "A" },
      { type: "group.create", workspaceId: "w2", name: "B" },
      { type: "session.assign", workspaceId: "w1", sessionId: "shared", groupId: "g_1" },
    ])
    expect(state.workspaces["w1"]?.groups[0]?.sessionIds).toEqual(["shared"])
    expect(state.workspaces["w2"]?.groups[0]?.sessionIds).toEqual([])
  })
})

describe("session.promote", () => {
  it("parses a promotion command and refuses empty ids", () => {
    expect(parseCommand({ type: "session.promote", workspaceId: "w1", sessionId: "s1" }))
      .toEqual({ type: "session.promote", workspaceId: "w1", sessionId: "s1" })
    expectGroupError(() => parseCommand({ type: "session.promote", workspaceId: "", sessionId: "s1" }), "invalid")
    expectGroupError(() => parseCommand({ type: "session.promote", workspaceId: "w1" }), "invalid")
  })

  it("records the latest user-message promotion time per session in the owning workspace", () => {
    const base: GroupState = {
      version: 1, revision: 3,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s1", "s2"], orderAt: 10 }] } },
    }
    let state = reduce(base, { type: "session.promote", workspaceId: "w1", sessionId: "s2" }, idFactory(), at(100))
    expect(state.revision).toBe(4)
    expect(state.workspaces["w1"]?.promoted).toEqual({ s2: 100 })
    expect(state.workspaces["w1"]?.groups[0]).toEqual({ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s1", "s2"], orderAt: 10 })
    state = reduce(state, { type: "session.promote", workspaceId: "w1", sessionId: "s2" }, idFactory(), at(150))
    state = reduce(state, { type: "session.promote", workspaceId: "w1", sessionId: "s1" }, idFactory(), at(160))
    expect(state.workspaces["w1"]?.promoted).toEqual({ s2: 150, s1: 160 })
    expectGroupError(() => reduce(state, { type: "session.promote", workspaceId: "wX", sessionId: "s1" }, idFactory(), at(200)), "unknown_workspace")
  })

  it("clears a placement's target-section promotions when a manual drop supersedes them", () => {
    let state: GroupState = {
      version: 1, revision: 1,
      workspaces: {
        w1: {
          promoted: { s1: 50, s2: 60, s3: 70, u1: 80 },
          ungroupedOrder: ["u1"],
          ungroupedOrderAt: 10,
          groups: [
            { id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s1", "s2"], orderAt: 10 },
            { id: "g2", name: "B", sessionIds: ["s3"], order: ["s3"], orderAt: 10 },
          ],
        },
      },
    }
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s2", groupId: "g1", order: ["s2", "s1"] }, idFactory(), at(100))
    expect(state.workspaces["w1"]?.groups[0]?.orderAt).toBe(100)
    expect(state.workspaces["w1"]?.promoted).toEqual({ s3: 70, u1: 80 })
    state = reduce(state, { type: "session.place", workspaceId: "w1", sessionId: "s3", groupId: null, order: ["s3", "u1"] }, idFactory(), at(200))
    expect(state.workspaces["w1"]?.ungroupedOrderAt).toBe(200)
    expect(state.workspaces["w1"]?.promoted).toBeUndefined()
    expect("promoted" in (state.workspaces["w1"] ?? {})).toBe(false)
  })

  it("clears superseded promotions on assign and removes a deleted session's entry", () => {
    let state: GroupState = {
      version: 1, revision: 1,
      workspaces: {
        w1: {
          promoted: { s1: 50, s2: 60, s3: 70, u1: 80 },
          ungroupedOrder: ["u2", "u1"],
          ungroupedOrderAt: 10,
          groups: [
            { id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s1", "s2"], orderAt: 10 },
            { id: "g2", name: "B", sessionIds: ["s3"], order: ["s3"], orderAt: 10 },
          ],
        },
      },
    }
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s2", groupId: null }, idFactory(), at(100))
    expect(state.workspaces["w1"]?.ungroupedOrder).toEqual(["s2", "u2", "u1"])
    expect(state.workspaces["w1"]?.promoted).toEqual({ s1: 50, s3: 70 })
    state = reduce(state, { type: "session.remove", sessionId: "s1" }, idFactory(), at(110))
    expect(state.workspaces["w1"]?.promoted).toEqual({ s3: 70 })
    state = reduce(state, { type: "session.assign", workspaceId: "w1", sessionId: "s3", groupId: "g1" }, idFactory(), at(120))
    expect(state.workspaces["w1"]?.promoted).toBeUndefined()
    expect("promoted" in (state.workspaces["w1"] ?? {})).toBe(false)
  })
})
