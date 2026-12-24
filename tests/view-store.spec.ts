import { describe, expect, it } from "vitest"
import {
  DEFAULT_VIEW_STATE, VIEW_STORAGE_KEY, ViewStore, parseViewState,
  type StorageLike,
} from "../src/client/view-store.ts"

class FakeStorage implements StorageLike {
  data = new Map<string, string>()
  setCalls = 0
  failGet = false
  failSet = false
  getItem(key: string): string | null {
    if (this.failGet) throw new Error("denied")
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.setCalls += 1
    if (this.failSet) throw new Error("quota")
    this.data.set(key, value)
  }
}

describe("parseViewState", () => {
  it("returns defaults for null, corrupt and non-object input", () => {
    expect(parseViewState(null)).toBe(DEFAULT_VIEW_STATE)
    expect(parseViewState("{oops")).toBe(DEFAULT_VIEW_STATE)
    expect(parseViewState("42")).toBe(DEFAULT_VIEW_STATE)
    expect(parseViewState("[]")).toBe(DEFAULT_VIEW_STATE)
  })

  it("keeps valid fields and drops invalid entries individually", () => {
    const parsed = parseViewState(JSON.stringify({
      workspaceExpanded: { w1: false, w2: "yes", "": true },
      groupCollapsed: { g1: true, g2: 1 },
      ungroupedCollapsed: { "u:w1": true },
      archivedFilter: "only",
      watermarks: { k1: 3, k2: -1, k3: 1.5, k4: "x", "": 2 },
    }))
    expect(parsed).toEqual({
      workspaceExpanded: { w1: false },
      groupCollapsed: { g1: true },
      ungroupedCollapsed: { "u:w1": true },
      archivedFilter: "only",
      watermarks: {},
    })
  })

  it("ignores watermarks left in storage by older builds", () => {
    const parsed = parseViewState(JSON.stringify({
      archivedFilter: "default",
      watermarks: { "g:g1": 1_000_000_000, "u:w1": 95 },
    }))
    expect(parsed.watermarks).toEqual({})
  })

  it("falls back to default archived filter for unknown values", () => {
    expect(parseViewState(JSON.stringify({ archivedFilter: "all" })).archivedFilter).toBe("default")
    expect(parseViewState(JSON.stringify({ archivedFilter: "show" })).archivedFilter).toBe("show")
  })
})

describe("ViewStore", () => {
  it("starts from defaults with an empty or absent storage", () => {
    expect(new ViewStore(new FakeStorage()).getSnapshot()).toEqual(DEFAULT_VIEW_STATE)
    expect(new ViewStore(null).getSnapshot()).toEqual(DEFAULT_VIEW_STATE)
  })

  it("persists toggles under the versioned key and reloads them", () => {
    const storage = new FakeStorage()
    const store = new ViewStore(storage)
    let emissions = 0
    const unsubscribe = store.subscribe(() => { emissions += 1 })
    store.toggleWorkspaceExpanded("w1")
    store.toggleGroupCollapsed("g1")
    store.toggleUngroupedCollapsed("u:w1")
    store.setArchivedFilter("show")
    store.setWatermark("g:g1", 7)
    expect(emissions).toBe(5)
    expect(store.getSnapshot()).toEqual({
      workspaceExpanded: { w1: false },
      groupCollapsed: { g1: true },
      ungroupedCollapsed: { "u:w1": true },
      archivedFilter: "show",
      watermarks: { "g:g1": 7 },
    })
    expect(storage.data.has(VIEW_STORAGE_KEY)).toBe(true)
    expect(JSON.parse(storage.data.get(VIEW_STORAGE_KEY) ?? "{}")).not.toHaveProperty("watermarks")
    const reloaded = new ViewStore(storage)
    expect(reloaded.getSnapshot()).toEqual({ ...store.getSnapshot(), watermarks: {} })
    store.toggleWorkspaceExpanded("w1")
    expect(store.getSnapshot().workspaceExpanded["w1"]).toBe(true)
    unsubscribe()
    store.toggleGroupCollapsed("g1")
    expect(emissions).toBe(6)
  })

  it("does not emit when the archived filter is unchanged", () => {
    const store = new ViewStore(new FakeStorage())
    let emissions = 0
    store.subscribe(() => { emissions += 1 })
    store.setArchivedFilter("default")
    expect(emissions).toBe(0)
    store.setArchivedFilter("only")
    expect(emissions).toBe(1)
  })

  it("clamps and sanitizes watermarks", () => {
    const store = new ViewStore(new FakeStorage())
    store.setWatermark("a", -4)
    store.setWatermark("a", 2.9)
    expect(store.getSnapshot().watermarks["a"]).toBe(2)
    store.setWatermark("b", Number.NaN)
    expect(store.getSnapshot().watermarks["b"]).toBe(0)
  })

  it("falls back to defaults when reading storage throws", () => {
    const storage = new FakeStorage()
    storage.failGet = true
    expect(new ViewStore(storage).getSnapshot()).toEqual(DEFAULT_VIEW_STATE)
  })

  it("keeps live state when writing storage throws", () => {
    const storage = new FakeStorage()
    storage.failSet = true
    const store = new ViewStore(storage)
    store.setArchivedFilter("only")
    expect(store.getSnapshot().archivedFilter).toBe("only")
    store.setWatermark("k", 4)
    expect(store.getSnapshot().watermarks["k"]).toBe(4)
  })

  it("drops the named watermarks in one write and ignores keys that are not stored", () => {
    const store = new ViewStore(new FakeStorage())
    store.setWatermark("g:g1", 20)
    store.setWatermark("u:w1", 30)
    let emissions = 0
    store.subscribe(() => { emissions += 1 })
    store.clearWatermarks(["g:g1", "missing"])
    expect(store.getSnapshot().watermarks).toEqual({ "u:w1": 30 })
    expect(emissions).toBe(1)
    store.clearWatermarks(["missing"])
    store.clearWatermarks([])
    expect(emissions).toBe(1)
    store.setWatermark("g:g1", 40)
    store.clearWatermarks(["g:g1"])
    expect(store.getSnapshot().watermarks).toEqual({ "u:w1": 30 })
  })

  it("collapses every listed section in one write and expands back to defaults", () => {
    const storage = new FakeStorage()
    const store = new ViewStore(storage)
    store.setWatermark("g:g1", 5)
    store.setArchivedFilter("only")
    let emissions = 0
    store.subscribe(() => { emissions += 1 })
    store.collapseAll(["w1", "w2", ""], ["g1", "g2"], ["u:w1", "u:w2", "stray"])
    expect(store.getSnapshot()).toEqual({
      workspaceExpanded: { w1: false, w2: false },
      groupCollapsed: { g1: true, g2: true },
      ungroupedCollapsed: { "u:w1": true, "u:w2": true, stray: true },
      archivedFilter: "only",
      watermarks: {},
    })
    expect(emissions).toBe(1)
    expect(new ViewStore(storage).getSnapshot()).toEqual(store.getSnapshot())
    store.expandAll()
    expect(store.getSnapshot()).toEqual({
      workspaceExpanded: {},
      groupCollapsed: {},
      ungroupedCollapsed: {},
      archivedFilter: "only",
      watermarks: {},
    })
    expect(emissions).toBe(2)
    store.expandAll()
    expect(emissions).toBe(2)
  })

  it("restores from corrupt stored JSON with defaults", () => {
    const storage = new FakeStorage()
    storage.data.set(VIEW_STORAGE_KEY, "{broken")
    expect(new ViewStore(storage).getSnapshot()).toEqual(DEFAULT_VIEW_STATE)
  })
})
