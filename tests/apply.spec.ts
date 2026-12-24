import { afterEach, describe, expect, it, vi } from "vitest"
import { apply } from "../src/client/index.ts"
import { WorkspaceGroupsBrowser } from "../src/client/components/Browser.tsx"
import { NS } from "../src/client/locales.ts"
import { INITIAL_UI_STATE, type UiState } from "../src/client/ui-store.ts"
import type { ViewState } from "../src/client/view-store.ts"
import type { GroupControllerSnapshot } from "../src/client/controller.ts"
import type { GroupCommand, GroupState } from "../src/protocol.ts"
import { createFakeContext, sessionFixture, sessionList, translate, workspaceFixture, workspaceSnapshot, type FakeContext } from "./helpers.ts"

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
    expect(fake.menuContributions).toHaveLength(9)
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
    await actions.archiveSession("s1")
    expect(fake.spies.archiveSession).toHaveBeenCalledWith("s1")
    expect(face.hooks.ui.getSnapshot().actionError).toBeNull()
    await actions.unarchiveSession("s1")
    expect(fake.spies.unarchiveSession).toHaveBeenCalledWith("s1")
    await actions.pinSession("s1")
    expect(fake.spies.pinSession).toHaveBeenCalledWith("s1")
    await actions.unpinSession("s1")
    expect(fake.spies.unpinSession).toHaveBeenCalledWith("s1")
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

  it("maps session archive failures to localized messages and clears the error on success", async () => {
    setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    const { actions, hooks } = faceOf(fake)
    const archiveFailure = (code: string): Error => Object.assign(new Error("refused"), {
      name: "WorkspaceArchiveError",
      rpcError: { code },
    })
    vi.mocked(fake.ctx.uiWorkspace.archiveSession).mockRejectedValueOnce(archiveFailure("workspace/session-active"))
    await actions.archiveSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("archiveSessionBlocked.running"))
    vi.mocked(fake.ctx.uiWorkspace.archiveSession).mockRejectedValueOnce(archiveFailure("session/not-found"))
    await actions.archiveSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("archiveSessionBlocked.notFound"))
    vi.mocked(fake.ctx.uiWorkspace.archiveSession).mockRejectedValueOnce(new Error("boom"))
    await actions.archiveSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("archiveSessionFailed", { detail: "boom" }))
    vi.mocked(fake.ctx.uiWorkspace.unarchiveSession).mockRejectedValueOnce(new Error("nope"))
    await actions.unarchiveSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("unarchiveSessionFailed", { detail: "nope" }))
    await actions.archiveSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBeNull()
    fake.disposeAll()
  })

  it("resets revealed rows when a workspace or section header collapses", async () => {
    setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    const { actions, hooks } = faceOf(fake)
    const watermarks = () => hooks.view.getSnapshot().watermarks

    actions.setWatermark("g:g1", 30)
    actions.toggleGroupCollapsed("g1")
    expect(hooks.view.getSnapshot().groupCollapsed["g1"]).toBe(true)
    expect(watermarks()).not.toHaveProperty(["g:g1"])
    actions.toggleGroupCollapsed("g1")
    expect(hooks.view.getSnapshot().groupCollapsed["g1"]).toBe(false)
    expect(watermarks()).not.toHaveProperty(["g:g1"])

    actions.setWatermark("g:g1", 30)
    actions.setWatermark("u:w1", 20)
    actions.toggleWorkspaceExpanded("w1")
    expect(hooks.view.getSnapshot().workspaceExpanded["w1"]).toBe(false)
    expect(watermarks()).toEqual({})
    actions.toggleWorkspaceExpanded("w1")
    expect(watermarks()).toEqual({})

    actions.setWatermark("u:w1", 20)
    actions.toggleUngroupedCollapsed("u:w1")
    expect(watermarks()).toEqual({})
    actions.setWatermark("stray", 20)
    actions.toggleUngroupedCollapsed("stray")
    expect(watermarks()).toEqual({})

    actions.setWatermark("g:g1", 30)
    actions.setWatermark("u:w1", 20)
    actions.setAllExpanded(false)
    expect(watermarks()).toEqual({})
    actions.setAllExpanded(true)
    expect(watermarks()).toEqual({})
    fake.disposeAll()
  })

  it("maps pin and unpin failures to localized messages and clears the error on success", async () => {
    setupFetch()
    const fake = createFakeContext()
    apply(fake.ctx)
    await flush()
    const { actions, hooks } = faceOf(fake)
    vi.mocked(fake.ctx.uiWorkspace.pinSession).mockRejectedValueOnce(new Error("pin refused"))
    await actions.pinSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("pinSessionFailed", { detail: "pin refused" }))
    vi.mocked(fake.ctx.uiWorkspace.unpinSession).mockRejectedValueOnce(new Error("unpin refused"))
    await actions.unpinSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBe(translate()("unpinSessionFailed", { detail: "unpin refused" }))
    await actions.pinSession("s1")
    expect(hooks.ui.getSnapshot().actionError).toBeNull()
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
    fake.workspaceList.set(workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1"], "/repo/alpha")]))
    actions.setAllExpanded(false)
    expect(hooks.view.getSnapshot().workspaceExpanded).toEqual({ w1: false })
    expect(hooks.view.getSnapshot().groupCollapsed).toEqual({ g1: true })
    expect(hooks.view.getSnapshot().ungroupedCollapsed).toEqual({ "u:w1": true, stray: true })
    actions.setAllExpanded(true)
    expect(hooks.view.getSnapshot().workspaceExpanded).toEqual({})
    expect(hooks.view.getSnapshot().groupCollapsed).toEqual({})
    expect(hooks.view.getSnapshot().ungroupedCollapsed).toEqual({})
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

  it("deletes a session through the archive route and cleans grouping and the session list", async () => {
    const deleteState: GroupState = {
      version: 1,
      revision: 3,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1"] }] } },
    }
    const calls: Array<{ readonly url: string; readonly method: string; readonly body: unknown }> = []
    const headers = { "content-type": "application/json" }
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body: unknown = method === "POST" && typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      calls.push({ url: input, method, body })
      if (input.includes("/api/dsh-session-archive/delete")) {
        return new Response(JSON.stringify({ results: [{ id: "s1", status: "ok" }], freedBytes: 9 }), { status: 200, headers })
      }
      return new Response(JSON.stringify({ state: deleteState }), { status: 200, headers })
    })
    vi.stubGlobal("fetch", fetchMock)
    const fake = createFakeContext()
    fake.workspaceList.set(workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1"], "/repo/alpha")]))
    fake.sessionsList.set(sessionList(
      sessionFixture("s1", "One", 1000, { retainedBy: { mainView: 1 } }),
      sessionFixture("s2", "Two", 900),
    ))
    apply(fake.ctx)
    await flush()
    const face = faceOf(fake)
    face.actions.requestDeleteSession("s1", "One")
    expect(face.hooks.ui.getSnapshot().pendingDeleteSession).toEqual({ sessionId: "s1", title: "One" })
    await face.actions.confirmDeleteSession()
    expect(face.hooks.ui.getSnapshot().pendingDeleteSession).toBeNull()
    expect(face.hooks.ui.getSnapshot().actionError).toBeNull()
    const deletion = calls.find(call => call.url.includes("/api/dsh-session-archive/delete"))
    expect(deletion?.url).toContain("/api/dsh-session-archive/delete")
    expect(deletion?.body).toEqual({ ids: ["s1"], currentSessionId: "s1" })
    const cleanup = calls.find(call => call.url.includes("/api/workspace-groups/commands"))
    expect(cleanup?.body).toEqual({ command: { type: "session.remove", sessionId: "s1" } })
    expect(fake.spies.refreshSessions).toHaveBeenCalledTimes(1)
    await face.actions.confirmDeleteSession()
    expect(calls.filter(call => call.url.includes("/api/dsh-session-archive/delete"))).toHaveLength(1)
    face.actions.requestDeleteSession("s1", "One")
    face.actions.closeDeleteSession()
    expect(face.hooks.ui.getSnapshot().pendingDeleteSession).toBeNull()
    fake.disposeAll()
  })

  it("releases an attached idle session, retries deletion, then cleans grouping and refreshes", async () => {
    const deleteState: GroupState = {
      version: 1,
      revision: 3,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1"] }] } },
    }
    const calls: Array<{ readonly url: string; readonly method: string; readonly body: unknown }> = []
    const headers = { "content-type": "application/json" }
    let deletions = 0
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body: unknown = method === "POST" && typeof init?.body === "string" ? JSON.parse(init.body) : undefined
      calls.push({ url: input, method, body })
      if (input.includes("/api/dsh-session-archive/delete")) {
        deletions += 1
        const result = deletions === 1
          ? { id: "s1", status: "skipped", reason: "attached", detail: "held open" }
          : { id: "s1", status: "ok" }
        return new Response(JSON.stringify({ results: [result], freedBytes: deletions === 1 ? 0 : 9 }), { status: 200, headers })
      }
      if (input.includes("/api/workspace-groups/sessions/release")) {
        return new Response(JSON.stringify({ status: "released" }), { status: 200, headers })
      }
      return new Response(JSON.stringify({ state: deleteState }), { status: 200, headers })
    })
    vi.stubGlobal("fetch", fetchMock)
    const fake = createFakeContext()
    fake.workspaceList.set(workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1"], "/repo/alpha")]))
    fake.sessionsList.set(sessionList(
      sessionFixture("s1", "One", 1000),
      sessionFixture("s2", "Two", 900, { retainedBy: { mainView: 1 } }),
    ))
    apply(fake.ctx)
    await flush()
    const face = faceOf(fake)
    face.actions.requestDeleteSession("s1", "One")
    await face.actions.confirmDeleteSession()
    expect(face.hooks.ui.getSnapshot().pendingDeleteSession).toBeNull()
    expect(face.hooks.ui.getSnapshot().actionError).toBeNull()
    const postUrls = calls.filter(call => call.method === "POST").map(call => {
      if (call.url.includes("/api/dsh-session-archive/delete")) return "delete"
      if (call.url.includes("/api/workspace-groups/sessions/release")) return "release"
      if (call.url.includes("/api/workspace-groups/commands")) return "command"
      return call.url
    })
    expect(postUrls).toEqual(["delete", "release", "delete", "command"])
    const release = calls.find(call => call.url.includes("/api/workspace-groups/sessions/release"))
    expect(release?.body).toEqual({ sessionId: "s1", currentSessionId: "s2" })
    const cleanup = calls.find(call => call.url.includes("/api/workspace-groups/commands"))
    expect(cleanup?.body).toEqual({ command: { type: "session.remove", sessionId: "s1" } })
    expect(fake.spies.refreshSessions).toHaveBeenCalledTimes(1)
    fake.disposeAll()
  })

  it("shows localized notices for release refusals and failures", async () => {
    const headers = { "content-type": "application/json" }
    let reply: () => Response = () => new Response(JSON.stringify({ status: "refused", reason: "running" }), { status: 200, headers })
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("/api/dsh-session-archive/delete")) {
        return new Response(JSON.stringify({ results: [{ id: "s1", status: "skipped", reason: "attached" }], freedBytes: 0 }), { status: 200, headers })
      }
      if (input.includes("/api/workspace-groups/sessions/release")) return reply()
      return new Response(JSON.stringify({ state }), { status: 200, headers })
    })
    vi.stubGlobal("fetch", fetchMock)
    const fake = createFakeContext()
    fake.sessionsList.set(sessionList(
      sessionFixture("s1", "One", 1000),
      sessionFixture("s2", "Two", 900, { retainedBy: { mainView: 1 } }),
    ))
    apply(fake.ctx)
    await flush()
    const face = faceOf(fake)
    const t = translate()
    const cases: Array<{ readonly reply: () => Response; readonly message: string }> = [
      { reply: () => new Response(JSON.stringify({ status: "refused", reason: "running" }), { status: 200, headers }), message: t("deleteSessionBlocked.running") },
      { reply: () => new Response(JSON.stringify({ status: "refused", reason: "settling" }), { status: 200, headers }), message: t("deleteSessionBlocked.settling") },
      { reply: () => new Response(JSON.stringify({ status: "refused", reason: "in-use" }), { status: 200, headers }), message: t("deleteSessionBlocked.inUse") },
      { reply: () => new Response(JSON.stringify({ status: "refused", reason: "release-unavailable", detail: "missing" }), { status: 200, headers }), message: t("deleteSessionBlocked.releaseUnavailable") },
      { reply: () => new Response(JSON.stringify({ status: "refused", reason: "release-failed", detail: "writer busy" }), { status: 200, headers }), message: t("deleteSessionBlocked.releaseFailed", { detail: "writer busy" }) },
      { reply: () => new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers }), message: t("deleteSessionBlocked.releaseFailed", { detail: "internal error" }) },
    ]
    for (const entry of cases) {
      reply = entry.reply
      face.actions.requestDeleteSession("s1", "One")
      await face.actions.confirmDeleteSession()
      expect(face.hooks.ui.getSnapshot().actionError).toBe(entry.message)
    }
    expect(fake.spies.refreshSessions).not.toHaveBeenCalled()
    fake.disposeAll()
  })

  it("reports blocked, unavailable and failed deletions with localized messages", async () => {
    type Mode = "attached" | "unavailable" | "failed"
    let mode: Mode = "attached"
    const headers = { "content-type": "application/json" }
    const fetchMock = vi.fn(async (input: string) => {
      if (input.includes("/api/dsh-session-archive/delete")) {
        if (mode === "attached") {
          return new Response(JSON.stringify({ results: [{ id: "s1", status: "skipped", reason: "attached" }], freedBytes: 0 }), { status: 200, headers })
        }
        if (mode === "unavailable") return new Response("missing", { status: 404 })
        return new Response(JSON.stringify({ ok: false, error: "delete exploded" }), { status: 500, headers })
      }
      if (input.includes("/api/workspace-groups/sessions/release")) {
        return new Response("missing", { status: 404 })
      }
      return new Response(JSON.stringify({ state }), { status: 200, headers })
    })
    vi.stubGlobal("fetch", fetchMock)
    const fake = createFakeContext()
    fake.sessionsList.set(sessionList(
      sessionFixture("s1", "One", 1000),
      sessionFixture("s2", "Two", 900, { retainedBy: { mainView: 1 } }),
    ))
    apply(fake.ctx)
    await flush()
    const face = faceOf(fake)
    face.actions.requestDeleteSession("s1", "One")
    await face.actions.confirmDeleteSession()
    expect(face.hooks.ui.getSnapshot().actionError).toBe(translate()("deleteSessionBlocked.releaseUnavailable"))
    expect(fake.spies.refreshSessions).not.toHaveBeenCalled()
    mode = "unavailable"
    face.actions.requestDeleteSession("s1", "One")
    await face.actions.confirmDeleteSession()
    expect(face.hooks.ui.getSnapshot().actionError).toBe(translate()("deleteSessionUnavailable"))
    mode = "failed"
    face.actions.requestDeleteSession("s1", "One")
    await face.actions.confirmDeleteSession()
    expect(face.hooks.ui.getSnapshot().actionError).toBe("delete exploded")
    expect(fake.spies.refreshSessions).not.toHaveBeenCalled()
    fake.disposeAll()
  })
})
