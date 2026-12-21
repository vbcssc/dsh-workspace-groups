import { afterEach, describe, expect, it, vi } from "vitest"
import { apply } from "../src/client/index.ts"
import { WorkspaceGroupsBrowser } from "../src/client/components/Browser.tsx"
import { NS } from "../src/client/locales.ts"
import { INITIAL_UI_STATE, type UiState } from "../src/client/ui-store.ts"
import type { ViewState } from "../src/client/view-store.ts"
import type { GroupControllerSnapshot } from "../src/client/controller.ts"
import type { GroupCommand, GroupState } from "../src/protocol.ts"
import { createFakeContext, workspaceFixture, workspaceSnapshot, type FakeContext } from "./helpers.ts"

const state: GroupState = {
  version: 1,
  revision: 2,
  workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: [] }] } },
}

const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

interface Face {
  readonly actions: WorkspaceGroupsBrowserFaceActions
  readonly hooks: {
    readonly groups: { getSnapshot(): GroupControllerSnapshot }
    readonly view: { getSnapshot(): ViewState }
    readonly ui: { getSnapshot(): UiState }
  }
}

type WorkspaceGroupsBrowserFaceActions = import("../src/client/contract.ts").BrowserActions

function faceOf(fake: FakeContext): Face {
  const registration = fake.slotRegistrations.find(entry => entry.options.name === "sidebar.workspaces")
  if (registration === undefined) throw new Error("sidebar.workspaces was not registered")
  const factory = registration.options.inject
  if (factory === undefined) throw new Error("sidebar.workspaces has no inject factory")
  return factory() as Face
}

function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function setupFetch() {
  const calls: Array<{ readonly url: string; readonly method: string; readonly body: unknown }> = []
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const body: unknown = method === "POST" && typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    calls.push({ url: input, method, body })
    return jsonResponse({ state })
  })
  vi.stubGlobal("fetch", fetchMock)
  return { fetchMock, calls }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("client apply", () => {
  it("registers locale, menus, and the priority -1 sidebar.workspaces occupant with a live face", async () => {
    const { fetchMock } = setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    expect(fake.registeredLocales.map(entry => entry.ns)).toEqual([NS])
    expect(fake.registeredLocales[0]?.dictionaries).toMatchObject({ zh: expect.any(Object), en: expect.any(Object) })
    expect(fake.menuContributions).toHaveLength(8)
    expect(fake.injectedSlotKeys).toEqual(["contextMenu.icon", "sidebar.workspaces"])
    const registration = fake.slotRegistrations.find(entry => entry.options.name === "sidebar.workspaces")
    if (registration === undefined) throw new Error("missing registration")
    expect(registration.component).toBe(WorkspaceGroupsBrowser)
    expect(registration.options.priority).toBe(-1)
    expect(registration.options.locale).toBe(NS)
    expect("children" in registration.options).toBe(false)
    const face = faceOf(fake)
    expect(face.hooks.groups.getSnapshot()).toMatchObject({ status: "ready", revision: 2, error: null })
    expect(face.hooks.groups.getSnapshot().state.workspaces["w1"]?.groups[0]?.name).toBe("Work")
    expect(face.hooks.view.getSnapshot().archivedFilter).toBe("default")
    expect(face.hooks.ui.getSnapshot()).toEqual(INITIAL_UI_STATE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/api/workspace-groups/state")
    fake.disposeAll()
  })

  it("wires session, workspace, search, and menu actions to the injected services", async () => {
    const { calls } = setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    const face = faceOf(fake)
    const { actions } = face
    actions.openSession("s-archived", true)
    expect(fake.spies.openSession).not.toHaveBeenCalled()
    actions.openSession("s1", false)
    expect(fake.spies.openSession).toHaveBeenCalledWith("s1")
    actions.startSession("w1")
    expect(fake.spies.startSession).toHaveBeenCalledWith("w1")

    await actions.createSessionInGroup("w1", "g1")
    expect(fake.spies.connectWorkspace).toHaveBeenCalledWith("w1")
    const assign = calls.find(call => call.method === "POST")
    expect(assign?.url).toContain("/api/workspace-groups/commands")
    expect(assign?.body).toEqual({
      command: { type: "session.assign", workspaceId: "w1", sessionId: "session-new", groupId: "g1" } satisfies GroupCommand,
    })
    expect(fake.spies.openSession).toHaveBeenCalledWith("session-new")

    await actions.addWorkspace()
    expect(fake.spies.createWorkspace).not.toHaveBeenCalled()
    fake.spies.pickDirectory.mockResolvedValueOnce("/new/path")
    await actions.addWorkspace()
    expect(fake.spies.createWorkspace).toHaveBeenCalledWith({ path: "/new/path" })

    expect(await actions.renameWorkspace("w1", "   ")).toBe(false)
    expect(await actions.renameWorkspace("w1", "  Beta  ")).toBe(true)
    expect(fake.spies.renameWorkspace).toHaveBeenCalledWith("w1", "Beta")
    expect(await actions.deleteWorkspace("w1")).toBe(true)
    expect(fake.spies.deleteWorkspace).toHaveBeenCalledWith("w1")
    fake.spies.archiveAllSessions.mockResolvedValueOnce(["s1", "s2"])
    await actions.archiveAllSessions("w1")
    expect(fake.spies.archiveAllSessions).toHaveBeenCalledWith("w1")
    vi.mocked(fake.ctx.uiWorkspace.archiveAllSessions).mockRejectedValueOnce(new Error("archive refused"))
    await actions.archiveAllSessions("w1")
    expect(face.hooks.ui.getSnapshot().actionError).toBe("archive refused")
    actions.clearActionError()

    const content = { items: [{ sessionId: "s1", snippet: "hit" }], hasMore: true }
    vi.mocked(fake.ctx.sessions.search).mockResolvedValueOnce({ ok: true, value: content })
    const signal = new AbortController().signal
    expect(await actions.searchSessions("query", signal)).toEqual(content)
    expect(fake.spies.searchSessions).toHaveBeenCalledWith("query", signal)
    vi.mocked(fake.ctx.sessions.search).mockResolvedValueOnce({ ok: false, error: { message: "bad" } })
    await expect(actions.searchSessions("query", signal)).rejects.toMatchObject({ name: "SessionSearchError", message: "bad", code: undefined })
    vi.mocked(fake.ctx.sessions.search).mockResolvedValueOnce({
      ok: false, error: { message: "session search is disabled", code: "SESSION_QUERY_SEARCH_DISABLED" },
    })
    await expect(actions.searchSessions("query", signal)).rejects.toMatchObject({
      name: "SessionSearchError", code: "SESSION_QUERY_SEARCH_DISABLED",
    })

    actions.openSessionMenu("s1", "One", { x: 1, y: 2 })
    actions.openWorkspaceMenu("w1", { x: 3, y: 4 })
    fake.workspaceList.set(workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1"], "/repo/alpha")]))
    actions.openWorkspaceMenu("w1", { x: 3, y: 4 })
    actions.openGroupMenu("w1", "g1", "Work", { x: 5, y: 6 })
    actions.openFilterMenu({ x: 7, y: 8 })
    expect(fake.openedMenus).toEqual([
      { target: { kind: "session", value: { sessionId: "s1", displayTitle: "One" } }, point: { x: 1, y: 2 } },
      { target: { kind: "workspaceGroups.workspace", value: { workspaceId: "w1", path: "/repo/alpha", displayTitle: "Alpha" } }, point: { x: 3, y: 4 } },
      { target: { kind: "workspaceGroups.group", value: { workspaceId: "w1", groupId: "g1", name: "Work" } }, point: { x: 5, y: 6 } },
      { target: { kind: "workspaceGroups.filter", value: { current: "default" } }, point: { x: 7, y: 8 } },
    ])
    fake.disposeAll()
  })

  it("tracks inline editor state, view preferences, action errors and retry", async () => {
    const { fetchMock } = setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    const { actions, hooks } = faceOf(fake)
    actions.requestNewGroup("w1")
    expect(hooks.ui.getSnapshot().pendingNewGroupWorkspaceId).toBe("w1")
    expect(hooks.view.getSnapshot().workspaceExpanded["w1"]).toBe(true)
    actions.requestRenameGroup("w1", "g1", "Work")
    expect(hooks.ui.getSnapshot()).toMatchObject({
      pendingNewGroupWorkspaceId: null,
      pendingRenameGroup: { workspaceId: "w1", groupId: "g1", name: "Work" },
    })
    actions.closeGroupRename()
    expect(hooks.ui.getSnapshot().pendingRenameGroup).toBeNull()
    actions.closeNewGroup()
    expect(hooks.ui.getSnapshot().pendingNewGroupWorkspaceId).toBeNull()
    actions.requestRenameWorkspace("w1")
    expect(hooks.ui.getSnapshot()).toMatchObject({ pendingRenameWorkspaceId: "w1", pendingDeleteWorkspaceId: null })
    actions.requestDeleteWorkspace("w1")
    expect(hooks.ui.getSnapshot()).toMatchObject({ pendingRenameWorkspaceId: null, pendingDeleteWorkspaceId: "w1" })
    actions.closeWorkspaceEditors()
    expect(hooks.ui.getSnapshot()).toMatchObject({ pendingRenameWorkspaceId: null, pendingDeleteWorkspaceId: null })

    actions.toggleWorkspaceExpanded("w1")
    expect(hooks.view.getSnapshot().workspaceExpanded["w1"]).toBe(false)
    actions.toggleGroupCollapsed("g1")
    expect(hooks.view.getSnapshot().groupCollapsed["g1"]).toBe(true)
    actions.toggleUngroupedCollapsed("u:w1")
    expect(hooks.view.getSnapshot().ungroupedCollapsed["u:w1"]).toBe(true)
    actions.setWatermark("g:g1", 10)
    expect(hooks.view.getSnapshot().watermarks["g:g1"]).toBe(10)
    actions.setArchivedFilter("only")
    expect(hooks.view.getSnapshot().archivedFilter).toBe("only")

    vi.mocked(fake.ctx.workspaces.rename).mockRejectedValueOnce(new Error("rename refused"))
    expect(await actions.renameWorkspace("w1", "Beta")).toBe(false)
    expect(hooks.ui.getSnapshot().actionError).toBe("rename refused")
    actions.clearActionError()
    expect(hooks.ui.getSnapshot().actionError).toBeNull()

    const before = fetchMock.mock.calls.length
    actions.retry()
    await flush()
    expect(fetchMock.mock.calls.length).toBe(before + 1)
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("since=2")
    fake.disposeAll()
  })

  it("reports a failed initial load and retries with a full load while not ready", async () => {
    const failing = vi.fn(async () => { throw new Error("offline") })
    vi.stubGlobal("fetch", failing)
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    expect(faceOf(fake).hooks.groups.getSnapshot()).toMatchObject({ status: "error", error: "offline" })
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(jsonResponse({ state }))
    faceOf(fake).actions.retry()
    await flush()
    expect(faceOf(fake).hooks.groups.getSnapshot()).toMatchObject({ status: "ready", error: null })
    fake.disposeAll()
  })
})
