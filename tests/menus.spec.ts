import { describe, expect, it, vi } from "vitest"
import { GroupController } from "../src/client/controller.ts"
import { registerMenus } from "../src/client/menus.ts"
import { SnapshotStore, INITIAL_UI_STATE } from "../src/client/ui-store.ts"
import type { GroupCommand, GroupState } from "../src/protocol.ts"
import {
  createActions, createFakeContext, translate, workspaceFixture, workspaceSnapshot,
  type FakeContext, type RecordedMenuContribution,
} from "./helpers.ts"
import type { MenuActionLike } from "../src/client/contract.ts"
import type { WorkspaceSnapshotLike } from "../src/client/contract.ts"

const state: GroupState = {
  version: 1,
  revision: 4,
  workspaces: {
    w1: {
      groups: [
        { id: "g1", name: "Work", sessionIds: ["s1"] },
        { id: "g2", name: "Personal", sessionIds: [] },
      ],
    },
  },
}

const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

function setup() {
  const posted: GroupCommand[] = []
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { command: GroupCommand }
      posted.push(body.command)
    }
    return new Response(JSON.stringify({ state }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  })
  const controller = new GroupController({
    initialState: state,
    fetch: fetchMock,
    baseURI: () => "http://host/",
  })
  const workspaces = new SnapshotStore<WorkspaceSnapshotLike>(workspaceSnapshot([
    workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"]),
    workspaceFixture("w2", "Beta", ["s9"]),
  ]))
  const uiStore = new SnapshotStore(INITIAL_UI_STATE)
  const actions = createActions()
  const fake: FakeContext = createFakeContext()
  registerMenus(fake.ctx, { controller, workspaces, uiStore, actions, t: translate() })
  const find = (id: string): RecordedMenuContribution => {
    const found = fake.menuContributions.find(contribution => contribution.id === id)
    if (found === undefined) throw new Error(`missing contribution ${id}`)
    return found
  }
  const resolve = async (id: string, target: unknown): Promise<readonly MenuActionLike[]> =>
    await find(id).resolve(target)
  return { fake, controller, actions, posted, find, resolve }
}

describe("registerMenus", () => {
  it("registers the keyed icon slot and every menu contribution with stable ids and orders", () => {
    const { fake, controller } = setup()
    expect(fake.injectedSlotKeys).toContain("contextMenu.icon")
    expect(fake.slotRegistrations).toHaveLength(9)
    for (const entry of fake.slotRegistrations) {
      expect(entry.options.name).toBe("contextMenu.icon")
      expect(typeof entry.options.key).toBe("string")
      expect((entry.options.key ?? "").startsWith("workspaceGroup.")).toBe(true)
    }
    const summary = fake.menuContributions.map(c => `${c.target}|${c.id}|${c.order}`)
    expect(summary).toEqual([
      "session|workspaceGroups.moveTo|350",
      "session|workspaceGroups.deleteSession|700",
      "workspaceGroups.group|workspaceGroups.group.rename|100",
      "workspaceGroups.group|workspaceGroups.group.moveUp|200",
      "workspaceGroups.group|workspaceGroups.group.moveDown|250",
      "workspaceGroups.group|workspaceGroups.group.newSession|300",
      "workspaceGroups.group|workspaceGroups.group.delete|400",
      "workspaceGroups.workspace|workspaceGroups.workspace.menu|150",
      "workspaceGroups.filter|workspaceGroups.filter|100",
    ])
    const moveTo = fake.menuContributions.find(c => c.id === "workspaceGroups.moveTo")
    if (moveTo === undefined || moveTo.observe === undefined) throw new Error("moveTo observe missing")
    expect(moveTo.observe({ sessionId: "s1", displayTitle: "One" })).toHaveLength(2)
    expect(controller.getSnapshot().state).toBe(state)
  })

  it("builds the session move-to submenu with the current group disabled and an ungrouped exit", async () => {
    const { resolve, posted } = setup()
    const actions = await resolve("workspaceGroups.moveTo", { sessionId: "s1", displayTitle: "One" })
    expect(actions).toHaveLength(1)
    const root = actions[0]
    if (root === undefined) throw new Error("missing root")
    expect(root.id).toBe("moveTo")
    expect(root.icon).toEqual({ key: "workspaceGroup.moveTo" })
    const children = root.children ?? []
    expect(children.map(child => child.id)).toEqual(["group:g1", "group:g2", "ungrouped"])
    expect(children[0]?.disabled).toBe(true)
    expect(children[1]?.disabled).toBe(false)
    children[1]?.run?.()
    await flush()
    children[2]?.run?.()
    await flush()
    expect(posted).toEqual([
      { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: "g2" },
      { type: "session.assign", workspaceId: "w1", sessionId: "s1", groupId: null },
    ])
  })

  it("omits the ungrouped exit for ungrouped sessions and returns nothing without a groupable workspace", async () => {
    const { resolve } = setup()
    const grouped = await resolve("workspaceGroups.moveTo", { sessionId: "s2", displayTitle: "Two" })
    const children = grouped[0]?.children ?? []
    expect(children.map(child => child.id)).toEqual(["group:g1", "group:g2"])
    expect(children.every(child => child.disabled !== true)).toBe(true)
    expect(await resolve("workspaceGroups.moveTo", { sessionId: "s9", displayTitle: "Nine" })).toEqual([])
    expect(await resolve("workspaceGroups.moveTo", { sessionId: "ghost", displayTitle: "Ghost" })).toEqual([])
  })

  it("routes group rename, move, new session and delete actions with boundary disables", async () => {
    const { resolve, actions, posted } = setup()
    const target = { workspaceId: "w1", groupId: "g1", name: "Work" }
    const rename = (await resolve("workspaceGroups.group.rename", target))[0]
    rename?.run?.()
    expect(actions.requestRenameGroup).toHaveBeenCalledWith("w1", "g1", "Work")
    const upFirst = (await resolve("workspaceGroups.group.moveUp", target))[0]
    const upSecond = (await resolve("workspaceGroups.group.moveUp", { workspaceId: "w1", groupId: "g2", name: "Personal" }))[0]
    expect(upFirst?.disabled).toBe(true)
    expect(upSecond?.disabled).toBe(false)
    upSecond?.run?.()
    await flush()
    const downFirst = (await resolve("workspaceGroups.group.moveDown", target))[0]
    const downSecond = (await resolve("workspaceGroups.group.moveDown", { workspaceId: "w1", groupId: "g2", name: "Personal" }))[0]
    expect(downFirst?.disabled).toBe(false)
    expect(downSecond?.disabled).toBe(true)
    downFirst?.run?.()
    await flush()
    const missing = (await resolve("workspaceGroups.group.moveUp", { workspaceId: "w1", groupId: "nope", name: "?" }))[0]
    expect(missing?.disabled).toBe(true)
    const newSession = (await resolve("workspaceGroups.group.newSession", target))[0]
    await newSession?.run?.()
    expect(actions.createSessionInGroup).toHaveBeenCalledWith("w1", "g1")
    const remove = (await resolve("workspaceGroups.group.delete", target))[0]
    expect(remove?.danger).toBe(true)
    expect(remove?.separatorBefore).toBe(true)
    remove?.run?.()
    await flush()
    expect(posted).toEqual([
      { type: "group.move", workspaceId: "w1", groupId: "g2", toIndex: 0 },
      { type: "group.move", workspaceId: "w1", groupId: "g1", toIndex: 1 },
      { type: "group.delete", workspaceId: "w1", groupId: "g1" },
    ])
  })

  it("offers a danger delete-session item in the session footer", async () => {
    const { resolve, actions } = setup()
    const items = await resolve("workspaceGroups.deleteSession", { sessionId: "s1", displayTitle: "One" })
    expect(items).toHaveLength(1)
    const item = items[0]
    expect(item?.id).toBe("deleteSession")
    expect(item?.label).toBe(translate()("deleteSession"))
    expect(item?.icon).toEqual({ key: "workspaceGroup.deleteSession" })
    expect(item?.danger).toBe(true)
    expect(item?.afterContent).toBe(true)
    item?.run?.()
    expect(actions.requestDeleteSession).toHaveBeenCalledWith("s1", "One")
  })

  it("offers the workspace actions including an inline rename and confirmed delete", async () => {
    const { resolve, actions } = setup()
    const target = { workspaceId: "w1", path: "/repo/w1", displayTitle: "Alpha" }
    const items = await resolve("workspaceGroups.workspace.menu", target)
    expect(items.map(item => item.id)).toEqual(["newGroup", "newSession", "rename", "archiveAll", "delete"])
    expect(items[4]?.danger).toBe(true)
    expect(items[4]?.separatorBefore).toBe(true)
    items[0]?.run?.()
    items[1]?.run?.()
    items[2]?.run?.()
    await items[3]?.run?.()
    items[4]?.run?.()
    expect(actions.requestNewGroup).toHaveBeenCalledWith("w1")
    expect(actions.startSession).toHaveBeenCalledWith("w1")
    expect(actions.requestRenameWorkspace).toHaveBeenCalledWith("w1")
    expect(actions.archiveAllSessions).toHaveBeenCalledWith("w1")
    expect(actions.requestDeleteWorkspace).toHaveBeenCalledWith("w1")
  })

  it("checks the current archived filter and applies another", async () => {
    const { resolve, actions } = setup()
    const items = await resolve("workspaceGroups.filter", { current: "show" })
    expect(items.map(item => item.id)).toEqual(["default", "show", "only"])
    expect(items.map(item => item.disabled)).toEqual([false, true, false])
    expect(items[0]?.label).toBe(translate()("archivedFilter.default"))
    items[0]?.run?.()
    items[2]?.run?.()
    expect(actions.setArchivedFilter).toHaveBeenNthCalledWith(1, "default")
    expect(actions.setArchivedFilter).toHaveBeenNthCalledWith(2, "only")
  })
})
