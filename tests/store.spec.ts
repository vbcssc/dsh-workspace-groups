import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { GroupStore, defaultStatePath, dshHome, newGroupId } from "../src/store.ts"

let dir = ""

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "wsg-store-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("dshHome / defaultStatePath", () => {
  it("resolves DSH_HOME variants and default", () => {
    expect(dshHome({})).toMatch(/[\\/]\.dsh$/)
    expect(dshHome({ DSH_HOME: "  " })).toMatch(/[\\/]\.dsh$/)
    expect(dshHome({ DSH_HOME: "/custom/home" })).toBe("/custom/home")
    expect(dshHome({ DSH_HOME: "~/x" })).toMatch(/[\\/]x$/)
    expect(dshHome({ DSH_HOME: "relative" })).toMatch(/relative$/)
    expect(defaultStatePath({ DSH_HOME: "/h" })).toBe(join("/h", "plugin-data", "dsh-workspace-groups", "state.json"))
  })
})

describe("newGroupId", () => {
  it("produces distinct g_ prefixed ids", () => {
    const a = newGroupId()
    const b = newGroupId()
    expect(a).toMatch(/^g_[0-9a-f]{12}$/)
    expect(a).not.toBe(b)
  })
})

describe("GroupStore", () => {
  it("opens a missing file as empty state and creates the directory", async () => {
    const path = join(dir, "nested", "state.json")
    const store = new GroupStore(path, undefined, () => "g_1")
    await store.open()
    expect(store.getState().revision).toBe(0)
    expect(store.getState().workspaces).toEqual({})
  })

  it("persists applied commands and reloads from a fresh instance", async () => {
    const path = join(dir, "state.json")
    let n = 0
    const store = new GroupStore(path, undefined, () => `g_${++n}`)
    await store.open()
    const state = await store.apply({ type: "group.create", workspaceId: "w1", name: "A" })
    expect(state.revision).toBe(1)
    expect(state.workspaces["w1"]?.groups[0]?.name).toBe("A")
    const disk = JSON.parse(await readFile(path, "utf8")) as { revision: number }
    expect(disk.revision).toBe(1)
    const reopened = new GroupStore(path)
    await reopened.open()
    expect(reopened.getState()).toEqual(state)
  })

  it("quarantines a corrupt JSON file and starts empty", async () => {
    const path = join(dir, "state.json")
    await writeFile(path, "{not json", "utf8")
    const warnings: string[] = []
    const store = new GroupStore(path, { warn: message => warnings.push(message) })
    await store.open()
    expect(store.getState().revision).toBe(0)
    expect(warnings.some(w => w.includes("not JSON"))).toBe(true)
    expect(warnings.some(w => w.includes("moved unreadable state file"))).toBe(true)
    const names = await readdir(dir)
    expect(names.some(name => name.startsWith("state.json.corrupt-"))).toBe(true)
    const next = await store.apply({ type: "group.create", workspaceId: "w1", name: "Fresh" })
    expect(next.workspaces["w1"]?.groups[0]?.name).toBe("Fresh")
  })

  it("quarantines an unsupported document version", async () => {
    const path = join(dir, "state.json")
    await writeFile(path, JSON.stringify({ version: 99, revision: 4, workspaces: {} }), "utf8")
    const warnings: string[] = []
    const store = new GroupStore(path, { warn: message => warnings.push(message) })
    await store.open()
    expect(store.getState().revision).toBe(0)
    expect(warnings.some(w => w.includes("unsupported document"))).toBe(true)
  })

  it("reloads external modifications before applying a command", async () => {
    const path = join(dir, "state.json")
    const store = new GroupStore(path, undefined, () => "g_new")
    await store.open()
    await store.apply({ type: "group.create", workspaceId: "w1", name: "First" })
    const external = {
      version: 1,
      revision: 10,
      workspaces: { w1: { groups: [{ id: "g_ext", name: "External", sessionIds: [] }] } },
    }
    await writeFile(path, JSON.stringify(external, null, 2), "utf8")
    const state = await store.apply({ type: "group.create", workspaceId: "w1", name: "Second" })
    expect(state.revision).toBe(11)
    expect(state.workspaces["w1"]?.groups.map(g => g.name)).toEqual(["External", "Second"])
  })

  it("loads legacy manual orders without invented timestamps and persists explicit promotions", async () => {
    const path = join(dir, "state.json")
    const legacy = {
      version: 1,
      revision: 7,
      workspaces: {
        w1: {
          ungroupedOrder: ["u2", "u1"],
          groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"] }],
        },
      },
    }
    await writeFile(path, JSON.stringify(legacy, null, 2), "utf8")
    const store = new GroupStore(path, undefined, () => "g_new")
    await store.open()
    expect(store.getState().workspaces["w1"]).toEqual({
      ungroupedOrder: ["u2", "u1"],
      groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2"], order: ["s2", "s1"] }],
    })
    const next = await store.apply({ type: "session.promote", workspaceId: "w1", sessionId: "s2" })
    expect(next.workspaces["w1"]?.promoted?.["s2"]).toEqual(expect.any(Number))
    expect(next.workspaces["w1"]?.groups[0]?.orderAt).toBeUndefined()
    const disk = JSON.parse(await readFile(path, "utf8")) as { workspaces: Record<string, { promoted?: Record<string, number> }> }
    expect(disk.workspaces["w1"]?.promoted).toEqual(next.workspaces["w1"]?.promoted)
    const reopened = new GroupStore(path)
    await reopened.open()
    expect(reopened.getState()).toEqual(next)
  })

  it("serializes concurrent applies", async () => {
    const path = join(dir, "state.json")
    let n = 0
    const store = new GroupStore(path, undefined, () => `g_${++n}`)
    await store.open()
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      store.apply({ type: "group.create", workspaceId: "w1", name: `G${i}` })))
    const last = results[results.length - 1]
    expect(last?.revision).toBe(5)
    expect(last?.workspaces["w1"]?.groups).toHaveLength(5)
    const reopened = new GroupStore(path)
    await reopened.open()
    expect(reopened.getState().workspaces["w1"]?.groups).toHaveLength(5)
  })

  it("rejects a failing write and leaves in-memory state unchanged", async () => {
    const path = join(dir, "state.json")
    const store = new GroupStore(path, undefined, () => "g_1")
    await store.open()
    await writeFile(join(dir, "not-a-dir"), "file blocks mkdir", "utf8")
    const bad = new GroupStore(join(dir, "not-a-dir", "state.json"), undefined, () => "g_1")
    await bad.open()
    await expect(bad.apply({ type: "group.create", workspaceId: "w1", name: "A" })).rejects.toBeDefined()
    expect(bad.getState().revision).toBe(0)
    const ok = await store.apply({ type: "group.create", workspaceId: "w1", name: "OK" })
    expect(ok.revision).toBe(1)
  })
})
