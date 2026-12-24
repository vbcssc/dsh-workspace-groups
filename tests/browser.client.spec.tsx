// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { WorkspaceGroupsBrowser } from "../src/client/components/Browser.tsx"
import { SearchResults } from "../src/client/components/SearchResults.tsx"
import { STYLES } from "../src/client/styles.ts"
import { SessionSearchError, isSearchDisabledError } from "../src/client/search.ts"
import type { BrowserActions, BrowserProps, WorkspaceSnapshotLike } from "../src/client/contract.ts"
import type { GroupControllerSnapshot } from "../src/client/controller.ts"
import type { GroupState } from "../src/protocol.ts"
import { INITIAL_UI_STATE, type UiState } from "../src/client/ui-store.ts"
import type { ViewState } from "../src/client/view-store.ts"
import type { SearchResultNode, SessionListLike, SessionStatusLike } from "../src/client/tree.ts"
import { WATERMARK_SHOW_ALL, groupWatermarkKey } from "../src/client/tree.ts"
import {
  createActions, emptyStatuses, selectorHook, sessionFixture, sessionList, translate,
  viewFixture, workspaceFixture, workspaceSnapshot,
} from "./helpers.ts"

const t = translate()

const baseState: GroupState = {
  version: 1,
  revision: 1,
  workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1"] }] } },
}

interface RenderOptions {
  readonly wide?: boolean
  readonly expandSidebar?: () => void
  readonly sessions?: SessionListLike
  readonly statuses?: ReadonlyMap<string, SessionStatusLike>
  readonly workspaceSet?: WorkspaceSnapshotLike
  readonly view?: ViewState
  readonly ui?: UiState
  readonly controller?: GroupControllerSnapshot
  readonly actions?: BrowserActions
}

function renderBrowser(options: RenderOptions = {}) {
  const actions = options.actions ?? createActions()
  const sessions = options.sessions ?? sessionList(
    sessionFixture("s1", "First session", 1000),
    sessionFixture("s2", "Second session", 2000),
    sessionFixture("s3", "Archived one", 300),
  )
  const workspaceSet = options.workspaceSet ?? workspaceSnapshot(
    [workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])],
    { archivedSessionIds: ["s3"] },
  )
  const view = options.view ?? viewFixture()
  const ui = options.ui ?? INITIAL_UI_STATE
  const controller = options.controller ?? { status: "ready", state: baseState, revision: 1, error: null }
  const props: BrowserProps = {
    wide: options.wide ?? true,
    expandSidebar: options.expandSidebar ?? (() => {}),
    useSectionScroller: () => ({ bindScrollerRef: (_element: HTMLElement | null) => {} }),
    useSessions: selectorHook(sessions),
    useSessionStatus: selectorHook(options.statuses ?? emptyStatuses()),
    useWorkspaces: selectorHook(workspaceSet),
    t,
    actions,
    useGroups: selectorHook(controller),
    useView: selectorHook(view),
    useUi: selectorHook(ui),
  }
  const result = render(<WorkspaceGroupsBrowser {...props} />)
  return { ...result, actions, controller, view, ui, sessions, workspaceSet }
}

function mustQuery<T extends Element>(container: HTMLElement, selector: string): T {
  const found = container.querySelector<T>(selector)
  if (found === null) throw new Error(`missing element: ${selector}`)
  return found
}

function dragData() {
  const store = new Map<string, string>()
  return {
    effectAllowed: "none",
    dropEffect: "none",
    setData(type: string, value: string) { store.set(type, value) },
    getData(type: string) { return store.get(type) ?? "" },
  }
}

function fireDragAt(target: Element, type: "dragover" | "drop", dataTransfer: ReturnType<typeof dragData>, clientY: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer, clientY })
  fireEvent(target, event)
}

afterEach(() => {
  cleanup()
})

describe("WorkspaceGroupsBrowser", () => {
  it("renders only a rail expand button when narrow", () => {
    const expandSidebar = vi.fn()
    const { container } = renderBrowser({ wide: false, expandSidebar })
    expect(container.querySelector(".dsh-wg-rail")).not.toBeNull()
    expect(container.querySelector(".dsh-wg-wsrow")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: t("expandSidebar") }))
    expect(expandSidebar).toHaveBeenCalledTimes(1)
  })

  it("renders the workspace -> group -> session tree with ungrouped sessions", () => {
    const { container, actions } = renderBrowser()
    const workspaceRow = mustQuery<HTMLDivElement>(container, '.dsh-wg-wsrow[data-workspace-id="w1"]')
    expect(workspaceRow.textContent).toContain("Alpha")
    expect(workspaceRow.getAttribute("aria-expanded")).toBe("true")
    const group = mustQuery<HTMLDivElement>(container, '.dsh-wg-section[data-group-id="g1"]')
    expect(group.querySelector(".dsh-wg-grouprow")?.textContent).toContain("Work")
    expect(group.querySelector('[data-session-id="s1"]')?.textContent).toContain("First session")
    const ungrouped = mustQuery<HTMLDivElement>(container, ".dsh-wg-ungroupedrow")
    expect(ungrouped.textContent).toContain(t("ungrouped"))
    expect(container.querySelector('[data-session-id="s2"]')?.textContent).toContain("Second session")
    expect(container.querySelector('[data-session-id="s3"]')).toBeNull()
    fireEvent.click(mustQuery<HTMLElement>(container, '[data-session-id="s1"]'))
    expect(actions.openSession).toHaveBeenCalledWith("s1", false)
    fireEvent.click(ungrouped)
    expect(actions.toggleUngroupedCollapsed).toHaveBeenCalled()
    fireEvent.click(mustQuery<HTMLElement>(container, '.dsh-wg-grouprow'))
    expect(actions.toggleGroupCollapsed).toHaveBeenCalledWith("g1")
    fireEvent.click(workspaceRow)
    expect(actions.toggleWorkspaceExpanded).toHaveBeenCalledWith("w1")
  })

  it("collapses and expands the whole tree from the toolbar", () => {
    const actions = createActions()
    const first = renderBrowser({ actions })
    const collapse = screen.getByRole("button", { name: t("collapseAll") })
    expect((collapse as HTMLButtonElement).disabled).toBe(false)
    const toolbarButtons = first.container.querySelectorAll(".dsh-wg-toolbar button")
    expect(toolbarButtons[toolbarButtons.length - 1]).toBe(collapse)
    fireEvent.click(collapse)
    expect(actions.setAllExpanded).toHaveBeenCalledWith(false)
    first.unmount()

    const expandActions = createActions()
    renderBrowser({
      actions: expandActions,
      view: viewFixture({
        workspaceExpanded: { w1: false },
        groupCollapsed: { g1: true },
        ungroupedCollapsed: { "u:w1": true, stray: true },
      }),
    })
    expect(screen.queryByText("First session")).toBeNull()
    const expand = screen.getByRole("button", { name: t("expandAll") })
    fireEvent.click(expand)
    expect(expandActions.setAllExpanded).toHaveBeenCalledWith(true)
  })

  it("disables the collapse-all control when there is nothing to collapse", () => {
    renderBrowser({ sessions: sessionList(), workspaceSet: workspaceSnapshot([]) })
    const button = screen.getByRole("button", { name: t("collapseAll") }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it("renders status glyphs for unread completion, failure, running and pending, and none for idle rows", () => {
    const statuses = new Map<string, SessionStatusLike>([
      ["s1", { completionUnread: true, completionFailed: false }],
      ["s2", { completionUnread: true, completionFailed: true }],
      ["s4", { running: true }],
      ["s5", { pendingInteraction: { kind: "question" } }],
    ])
    const sessions = sessionList(
      sessionFixture("s1", "First session", 1000),
      sessionFixture("s2", "Second session", 2000),
      sessionFixture("s3", "Archived one", 300),
      sessionFixture("s4", "Running session", 400),
      sessionFixture("s5", "Waiting session", 500),
      sessionFixture("s6", "Idle session", 600),
    )
    const workspaceSet = workspaceSnapshot(
      [workspaceFixture("w1", "Alpha", ["s1", "s2", "s3", "s4", "s5", "s6"])],
      { archivedSessionIds: ["s3"] },
    )
    const { container } = renderBrowser({ statuses, sessions, workspaceSet })
    const ind = (id: string): HTMLElement => mustQuery<HTMLElement>(container, `[data-session-id="${id}"] .dsh-wg-ind`)
    expect(ind("s1").className).toContain("completed")
    expect(ind("s1").getAttribute("title")).toBe(t("status.completed"))
    expect(ind("s2").className).toContain("failed")
    expect(ind("s2").getAttribute("title")).toBe(t("status.failed"))
    expect(ind("s4").className).toContain("running")
    expect(ind("s4").getAttribute("title")).toBe(t("status.running"))
    expect(ind("s4").querySelector("svg.dsh-wg-spinner")).not.toBeNull()
    expect(ind("s5").className).toContain("pending")
    expect(ind("s5").getAttribute("title")).toBe(t("status.question"))
    const idle = mustQuery<HTMLElement>(container, '[data-session-id="s6"]')
    expect(idle.querySelector(".dsh-wg-ind")).toBeNull()
    expect(idle.querySelector(".dsh-wg-slot")).not.toBeNull()
    expect(STYLES).toContain(".dsh-wg-ind.running > svg {\n  animation: dsh-wg-spin 0.9s linear infinite;\n}")
    expect(STYLES).toContain("@keyframes dsh-wg-spin")
    expect(STYLES).toContain(".dsh-wg-ind.completed {\n  color: var(--dsw-alias-state-success-primary);\n}")
    expect(STYLES).toContain(".dsh-wg-ind.failed {\n  color: var(--dsw-alias-state-error-primary);\n}")
    expect(STYLES).not.toContain(".dsh-wg-dot")
  })

  it("shows one aggregated status icon before each group name", () => {
    const sessions = sessionList(
      sessionFixture("s1", "First session", 1000),
      sessionFixture("s2", "Second session", 2000),
      sessionFixture("s3", "Third session", 3000),
    )
    const workspaceSet = workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])])
    const runsState: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] } },
    }
    const controller: GroupControllerSnapshot = { status: "ready", state: runsState, revision: 1, error: null }
    const iconOf = (container: HTMLElement): HTMLElement | null =>
      container.querySelector('.dsh-wg-section[data-group-id="g1"] .dsh-wg-grouprow .dsh-wg-ind')

    const running = renderBrowser({
      sessions, workspaceSet, controller,
      statuses: new Map([["s1", { running: true }], ["s2", { completionUnread: true }]]),
    })
    const runningIcon = iconOf(running.container)
    if (runningIcon === null) throw new Error("missing group running icon")
    expect(runningIcon.className).toContain("running")
    expect(runningIcon.getAttribute("title")).toBe(t("status.groupRunning"))
    expect(runningIcon.querySelector("svg.dsh-wg-spinner")).not.toBeNull()
    running.unmount()

    const failed = renderBrowser({
      sessions, workspaceSet, controller,
      statuses: new Map([["s2", { completionFailed: true }]]),
    })
    const failedIcon = iconOf(failed.container)
    if (failedIcon === null) throw new Error("missing group failed icon")
    expect(failedIcon.className).toContain("failed")
    expect(failedIcon.getAttribute("title")).toBe(t("status.groupFailed"))
    failed.unmount()

    const completed = renderBrowser({
      sessions, workspaceSet, controller,
      statuses: new Map([["s2", { completionUnread: true }]]),
    })
    const completedIcon = iconOf(completed.container)
    if (completedIcon === null) throw new Error("missing group completed icon")
    expect(completedIcon.className).toContain("completed")
    expect(completedIcon.getAttribute("title")).toBe(t("status.groupCompleted"))
    completed.unmount()

    const collapsed = renderBrowser({
      sessions, workspaceSet, controller,
      statuses: new Map([["s2", { running: true }]]),
      view: viewFixture({ groupCollapsed: { g1: true } }),
    })
    expect(iconOf(collapsed.container)?.className).toContain("running")
    collapsed.unmount()

    const ungrouped = renderBrowser({
      sessions, workspaceSet, controller,
      statuses: new Map([["s3", { running: true }]]),
    })
    const ungroupedIcon = mustQuery<HTMLElement>(ungrouped.container, ".dsh-wg-ungroupedrow .dsh-wg-ind")
    expect(ungroupedIcon.className).toContain("running")
    expect(ungroupedIcon.getAttribute("title")).toBe(t("status.groupRunning"))
    ungrouped.unmount()

    const idle = renderBrowser({ sessions, workspaceSet, controller })
    expect(iconOf(idle.container)).toBeNull()
    expect(idle.container.querySelector(".dsh-wg-ungroupedrow .dsh-wg-ind")).toBeNull()
  })

  it("shows one aggregated status icon on each workspace row even when every workspace is collapsed", () => {
    const sessions = sessionList(
      sessionFixture("run", "Running session", 1000),
      sessionFixture("done2", "Another result", 1100),
      sessionFixture("fail", "Failed session", 1200),
      sessionFixture("done", "Completed session", 1300),
      sessionFixture("idle", "Idle session", 1400),
    )
    const workspaceSet = workspaceSnapshot([
      workspaceFixture("w-run", "Running project", ["run", "done2"]),
      workspaceFixture("w-fail", "Failed project", ["fail"]),
      workspaceFixture("w-done", "Done project", ["done"]),
      workspaceFixture("w-idle", "Idle project", ["idle"]),
    ])
    const statuses = new Map<string, SessionStatusLike>([
      ["run", { running: true }],
      ["done2", { completionUnread: true }],
      ["fail", { completionFailed: true, completionUnread: true }],
      ["done", { completionUnread: true }],
    ])
    const controller: GroupControllerSnapshot = {
      status: "ready", state: { version: 1, revision: 0, workspaces: {} }, revision: 0, error: null,
    }
    const view = viewFixture({
      workspaceExpanded: { "w-run": false, "w-fail": false, "w-done": false, "w-idle": false },
    })
    const { container } = renderBrowser({ sessions, workspaceSet, statuses, controller, view })
    expect(container.querySelectorAll(".dsh-wg-section")).toHaveLength(0)
    expect(container.querySelectorAll(".dsh-wg-session")).toHaveLength(0)
    const rowOf = (id: string): HTMLElement => mustQuery<HTMLElement>(container, `.dsh-wg-wsrow[data-workspace-id="${id}"]`)
    const iconOf = (id: string): HTMLElement => mustQuery<HTMLElement>(rowOf(id), ".dsh-wg-ind")

    const runningRow = rowOf("w-run")
    const runningIcon = iconOf("w-run")
    expect(runningRow.querySelectorAll(".dsh-wg-ind")).toHaveLength(1)
    expect(runningIcon.className).toBe("dsh-wg-ind running")
    expect(runningIcon.getAttribute("title")).toBe(t("status.workspaceRunning"))
    expect(runningIcon.querySelector("svg.dsh-wg-spinner")).not.toBeNull()
    const title = mustQuery<HTMLElement>(runningRow, ".dsh-wg-title")
    expect(runningIcon.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(runningRow.querySelector(".dsh-wg-leading")).not.toBeNull()

    const failedIcon = iconOf("w-fail")
    expect(failedIcon.className).toBe("dsh-wg-ind failed")
    expect(failedIcon.getAttribute("title")).toBe(t("status.workspaceFailed"))
    const completedIcon = iconOf("w-done")
    expect(completedIcon.className).toBe("dsh-wg-ind completed")
    expect(completedIcon.getAttribute("title")).toBe(t("status.workspaceCompleted"))
    expect(rowOf("w-idle").querySelector(".dsh-wg-ind")).toBeNull()
  })

  it("renders matching status glyphs in search results and hides idle ones", () => {
    const item = (id: string, state: "idle" | "completed" | "failed" | "running" | "pending"): SearchResultNode => ({
      id, title: id, workspaceLabel: "Alpha", groupLabel: null, workspaceId: "w1",
      running: state === "running", runningSubagentCount: 0,
      completed: state === "completed", failed: state === "failed", archived: false,
      pendingInteraction: state === "pending" ? "question" : undefined,
    })
    const view = render(
      <SearchResults
        pending={false}
        error={null}
        results={{
          items: [
            item("idle", "idle"), item("ok", "completed"), item("bad", "failed"),
            item("live", "running"), item("waiting", "pending"),
          ],
          hasMore: false,
        }}
        limit={20}
        contentSearchDisabled={false}
        t={t}
        onOpen={() => {}}
        onMenu={() => {}}
      />,
    )
    const rows = view.container.querySelectorAll(".dsh-wg-searchresult")
    expect(rows[0]?.querySelector(".dsh-wg-result-dotslot")).not.toBeNull()
    expect(rows[0]?.querySelector(".dsh-wg-ind")).toBeNull()
    expect(rows[1]?.querySelector(".dsh-wg-ind")?.className).toBe("dsh-wg-ind completed")
    expect(rows[2]?.querySelector(".dsh-wg-ind")?.className).toBe("dsh-wg-ind failed")
    expect(rows[3]?.querySelector(".dsh-wg-ind")?.className).toBe("dsh-wg-ind running")
    expect(rows[4]?.querySelector(".dsh-wg-ind")?.className).toBe("dsh-wg-ind pending")
    expect(rows[4]?.querySelector(".dsh-wg-ind")?.getAttribute("title")).toBe(t("status.question"))
  })

  it("shows archived sessions when filtered and passes the archived flag on open", () => {
    const { container, actions } = renderBrowser({ view: viewFixture({ archivedFilter: "show" }) })
    const archivedRow = mustQuery<HTMLElement>(container, '[data-session-id="s3"]')
    expect(archivedRow.className).toContain("archived")
    expect(archivedRow.querySelector(".dsh-wg-ind")).toBeNull()
    fireEvent.click(archivedRow)
    expect(actions.openSession).toHaveBeenCalledWith("s3", true)
    const filterButton = screen.getByRole("button", { name: t("archivedFilter.label") })
    expect(filterButton.className).toContain("dsh-wg-active")
  })

  it("asks for inline confirmation before deleting a session", () => {
    const actions = createActions()
    const ui: UiState = { ...INITIAL_UI_STATE, pendingDeleteSession: { sessionId: "s1", title: "First session" } }
    const { container } = renderBrowser({ actions, ui })
    const bar = mustQuery<HTMLElement>(container, ".dsh-wg-deletebar")
    expect(bar.textContent).toContain(t("deleteSessionConfirm", { title: "First session" }))
    expect(bar.getAttribute("aria-label")).toBe(t("deleteSession"))
    fireEvent.click(screen.getByRole("button", { name: t("cancel") }))
    expect(actions.closeDeleteSession).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: t("deleteSession") }))
    expect(actions.confirmDeleteSession).toHaveBeenCalledTimes(1)
    expect(actions.toggleWorkspaceExpanded).not.toHaveBeenCalled()
  })

  it("offers a new-session button on the ungrouped header", () => {
    const { container, actions } = renderBrowser()
    const header = mustQuery<HTMLElement>(container, ".dsh-wg-ungroupedrow")
    const plus = header.querySelector('button[aria-label="' + t("newSessionInUngrouped") + '"]')
    if (plus === null) throw new Error("missing ungrouped new session button")
    fireEvent.click(plus)
    expect(actions.startSession).toHaveBeenCalledWith("w1")
    expect(actions.toggleUngroupedCollapsed).not.toHaveBeenCalled()
  })

  it("wires toolbar, row hover actions and context-menu openings", async () => {
    const { container, actions } = renderBrowser()
    const workspaceRow = mustQuery<HTMLElement>(container, '.dsh-wg-wsrow[data-workspace-id="w1"]')
    const newSessionButton = workspaceRow.querySelector('button[aria-label="' + t("newSession") + '"]')
    if (newSessionButton === null) throw new Error("missing new session button")
    fireEvent.click(newSessionButton)
    expect(actions.startSession).toHaveBeenCalledWith("w1")
    expect(actions.toggleWorkspaceExpanded).not.toHaveBeenCalled()
    const workspaceMore = workspaceRow.querySelector('button[aria-label="' + t("actions.workspace", { name: "Alpha" }) + '"]')
    if (workspaceMore === null) throw new Error("missing workspace menu button")
    fireEvent.click(workspaceMore)
    expect(actions.openWorkspaceMenu).toHaveBeenCalledWith("w1", expect.any(Object))
    fireEvent.contextMenu(workspaceRow, { clientX: 11, clientY: 22 })
    expect(actions.openWorkspaceMenu).toHaveBeenLastCalledWith("w1", { x: 11, y: 22 })

    const group = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-group-id="g1"]')
    const groupNew = group.querySelector('button[aria-label="' + t("newSessionInGroup") + '"]')
    if (groupNew === null) throw new Error("missing group new session button")
    fireEvent.click(groupNew)
    expect(actions.createSessionInGroup).toHaveBeenCalledWith("w1", "g1")
    const groupMore = group.querySelector('button[aria-label="' + t("actions.group", { name: "Work" }) + '"]')
    if (groupMore === null) throw new Error("missing group menu button")
    fireEvent.click(groupMore)
    expect(actions.openGroupMenu).toHaveBeenCalledWith("w1", "g1", "Work", expect.any(Object))
    fireEvent.contextMenu(mustQuery<HTMLElement>(container, ".dsh-wg-grouprow"), { clientX: 31, clientY: 32 })
    expect(actions.openGroupMenu).toHaveBeenLastCalledWith("w1", "g1", "Work", { x: 31, y: 32 })

    const row = mustQuery<HTMLElement>(container, '[data-session-id="s1"]')
    fireEvent.contextMenu(row, { clientX: 41, clientY: 42 })
    expect(actions.openSessionMenu).toHaveBeenLastCalledWith("s1", "First session", { x: 41, y: 42 })
    const sessionMore = row.querySelector('button[aria-label="' + t("actions.session", { name: "First session" }) + '"]')
    if (sessionMore === null) throw new Error("missing session menu button")
    fireEvent.click(sessionMore)
    expect(actions.openSessionMenu).toHaveBeenCalledWith("s1", "First session", expect.any(Object))

    fireEvent.click(screen.getByRole("button", { name: t("archivedFilter.label") }))
    expect(actions.openFilterMenu).toHaveBeenCalledWith(expect.any(Object))
    fireEvent.click(screen.getByRole("button", { name: t("addWorkspace") }))
    await waitFor(() => { expect(actions.addWorkspace).toHaveBeenCalled() })
  })

  it("archives a session from the row action without opening it", () => {
    const actions = createActions()
    const { container } = renderBrowser({ actions })
    const row = mustQuery<HTMLElement>(container, '[data-session-id="s1"]')
    const archive = row.querySelector('button[aria-label="' + t("actions.archiveSession", { name: "First session" }) + '"]')
    if (archive === null) throw new Error("missing archive button")
    expect(archive.getAttribute("title")).toBe(t("archiveSession"))
    fireEvent.click(archive)
    expect(actions.archiveSession).toHaveBeenCalledWith("s1")
    expect(actions.openSession).not.toHaveBeenCalled()
    expect(actions.openSessionMenu).not.toHaveBeenCalled()
  })

  it("pins and unpins a session from the row button left of archive without opening it", () => {
    const actions = createActions()
    const { container } = renderBrowser({ actions })
    const row = mustQuery<HTMLElement>(container, '[data-session-id="s1"]')
    const buttons = [...row.querySelectorAll(".dsh-wg-actions button")]
    const pin = buttons[0]
    const archive = buttons[1]
    if (pin === undefined || archive === undefined) throw new Error("missing row action buttons")
    expect(pin.getAttribute("aria-label")).toBe(t("actions.pinSession", { name: "First session" }))
    expect(pin.getAttribute("title")).toBe(t("pinSession"))
    expect(pin.getAttribute("aria-pressed")).toBe("false")
    expect(pin.className).not.toContain("dsh-wg-pinbtn-active")
    expect(archive.getAttribute("aria-label")).toBe(t("actions.archiveSession", { name: "First session" }))
    fireEvent.click(pin)
    expect(actions.pinSession).toHaveBeenCalledWith("s1")
    expect(actions.unpinSession).not.toHaveBeenCalled()
    expect(actions.openSession).not.toHaveBeenCalled()
    expect(actions.openSessionMenu).not.toHaveBeenCalled()
  })

  it("shows an active unpin button on pinned rows and omits the pin button on archived rows", () => {
    const actions = createActions()
    const { container } = renderBrowser({
      actions,
      view: viewFixture({ archivedFilter: "show" }),
      workspaceSet: workspaceSnapshot(
        [workspaceFixture("w1", "Alpha", ["s1", "s2", "s3"])],
        { archivedSessionIds: ["s3"], pinnedSessionIds: ["s1"] },
      ),
    })
    const pinnedRow = mustQuery<HTMLElement>(container, '[data-session-id="s1"]')
    expect(pinnedRow.className).toContain("pinned")
    expect(pinnedRow.querySelector(".dsh-wg-pin")).toBeNull()
    const plainRow = mustQuery<HTMLElement>(container, '[data-session-id="s2"]')
    expect(plainRow.className).not.toContain("pinned")
    const unpin = pinnedRow.querySelector('button[aria-label="' + t("actions.unpinSession", { name: "First session" }) + '"]')
    if (unpin === null) throw new Error("missing unpin button")
    expect(unpin.getAttribute("aria-pressed")).toBe("true")
    expect(unpin.getAttribute("title")).toBe(t("unpinSession"))
    expect(unpin.className).toContain("dsh-wg-pinbtn-active")
    fireEvent.click(unpin)
    expect(actions.unpinSession).toHaveBeenCalledWith("s1")
    expect(actions.pinSession).not.toHaveBeenCalled()

    const archivedRow = mustQuery<HTMLElement>(container, '[data-session-id="s3"]')
    expect(archivedRow.querySelector('button[aria-label="' + t("actions.pinSession", { name: "Archived one" }) + '"]')).toBeNull()
    expect(archivedRow.querySelector('button[aria-label="' + t("actions.unpinSession", { name: "Archived one" }) + '"]')).toBeNull()
    expect(archivedRow.querySelector('button[aria-label="' + t("actions.unarchiveSession", { name: "Archived one" }) + '"]')).not.toBeNull()
    expect(STYLES).toContain(".dsh-wg-rowbtn.dsh-wg-pinbtn-active")
    expect(STYLES).toContain(".dsh-wg-row.pinned .dsh-wg-actions")
    expect(STYLES).not.toContain(".dsh-wg-pin {")
  })

  it("offers unarchive on archived rows shown by the filter", () => {
    const actions = createActions()
    const { container } = renderBrowser({ actions, view: viewFixture({ archivedFilter: "show" }) })
    const row = mustQuery<HTMLElement>(container, '[data-session-id="s3"]')
    const unarchive = row.querySelector('button[aria-label="' + t("actions.unarchiveSession", { name: "Archived one" }) + '"]')
    if (unarchive === null) throw new Error("missing unarchive button")
    expect(unarchive.getAttribute("title")).toBe(t("unarchiveSession"))
    fireEvent.click(unarchive)
    expect(actions.unarchiveSession).toHaveBeenCalledWith("s3")
    expect(actions.archiveSession).not.toHaveBeenCalled()
    expect(actions.openSession).not.toHaveBeenCalled()
  })

  it("submits an inline new group on Enter and cancels on Escape", async () => {
    const actions = createActions()
    vi.mocked(actions.createGroup).mockResolvedValueOnce(true)
    const ui: UiState = { ...INITIAL_UI_STATE, pendingNewGroupWorkspaceId: "w1" }
    const first = renderBrowser({ actions, ui })
    const input = screen.getByLabelText(t("groupNamePlaceholder"))
    fireEvent.change(input, { target: { value: "Beta" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => { expect(actions.createGroup).toHaveBeenCalledWith("w1", "Beta") })
    await waitFor(() => { expect(actions.closeNewGroup).toHaveBeenCalled() })
    first.unmount()

    const secondActions = createActions()
    renderBrowser({ actions: secondActions, ui })
    fireEvent.keyDown(screen.getByLabelText(t("groupNamePlaceholder")), { key: "Escape" })
    expect(secondActions.closeNewGroup).toHaveBeenCalled()
    expect(secondActions.createGroup).not.toHaveBeenCalled()
  })

  it("renames a group inline", async () => {
    const actions = createActions()
    vi.mocked(actions.renameGroup).mockResolvedValueOnce(true)
    const ui: UiState = {
      ...INITIAL_UI_STATE,
      pendingRenameGroup: { workspaceId: "w1", groupId: "g1", name: "Work" },
    }
    renderBrowser({ actions, ui })
    const input = screen.getByLabelText(t("groupNamePlaceholder"))
    expect((input as HTMLInputElement).value).toBe("Work")
    fireEvent.change(input, { target: { value: "Renamed" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => { expect(actions.renameGroup).toHaveBeenCalledWith("w1", "g1", "Renamed") })
    await waitFor(() => { expect(actions.closeGroupRename).toHaveBeenCalled() })
  })

  it("edits a workspace title and confirms deletion inline", async () => {
    const actions = createActions()
    vi.mocked(actions.renameWorkspace).mockResolvedValueOnce(true)
    const renameUi: UiState = { ...INITIAL_UI_STATE, pendingRenameWorkspaceId: "w1" }
    const first = renderBrowser({ actions, ui: renameUi })
    const input = screen.getByLabelText(t("workspaceNamePlaceholder"))
    expect((input as HTMLInputElement).value).toBe("Alpha")
    fireEvent.change(input, { target: { value: "Gamma" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => { expect(actions.renameWorkspace).toHaveBeenCalledWith("w1", "Gamma") })
    await waitFor(() => { expect(actions.closeWorkspaceEditors).toHaveBeenCalled() })
    first.unmount()

    const deleteActions = createActions()
    vi.mocked(deleteActions.deleteWorkspace).mockResolvedValueOnce(true)
    const deleteUi: UiState = { ...INITIAL_UI_STATE, pendingDeleteWorkspaceId: "w1" }
    renderBrowser({ actions: deleteActions, ui: deleteUi })
    expect(screen.getByText(t("deleteWorkspaceDesc", { name: "Alpha" }))).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: t("deleteWorkspace") }))
    await waitFor(() => { expect(deleteActions.deleteWorkspace).toHaveBeenCalledWith("w1") })
    await waitFor(() => { expect(deleteActions.closeWorkspaceEditors).toHaveBeenCalled() })
  })

  it("shows ten rows by default; overflow reveals all and collapse resets to the baseline", () => {
    const many = Array.from({ length: 12 }, (_value, index) => {
      const id = `m${index + 1}`
      return sessionFixture(id, `Many ${index + 1}`, 1000 + index)
    })
    const ws = workspaceFixture("w1", "Alpha", many.map(session => session.id))
    const snapshot = workspaceSnapshot([ws], {})
    const state: GroupState = {
      version: 1,
      revision: 1,
      workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: many.map(s => s.id) }] } },
    }
    const actions = createActions()
    const first = renderBrowser({
      actions, sessions: sessionList(...many), workspaceSet: snapshot,
      controller: { status: "ready", state, revision: 1, error: null },
    })
    const section = mustQuery<HTMLElement>(first.container, '.dsh-wg-section[data-group-id="g1"]')
    expect(section.querySelectorAll("[data-session-id]")).toHaveLength(10)
    const overflow = section.querySelector(".dsh-wg-overflow")
    if (overflow === null) throw new Error("missing overflow button")
    expect(overflow.textContent).toBe(t("overflowButton", { n: 2 }))
    expect(overflow.getAttribute("data-overflow-key")).toBe(groupWatermarkKey("g1"))
    fireEvent.click(overflow)
    expect(actions.setWatermark).toHaveBeenCalledWith(groupWatermarkKey("g1"), WATERMARK_SHOW_ALL)
    first.unmount()

    const secondActions = createActions()
    const second = renderBrowser({
      actions: secondActions, sessions: sessionList(...many), workspaceSet: snapshot,
      controller: { status: "ready", state, revision: 1, error: null },
      view: viewFixture({ watermarks: { [groupWatermarkKey("g1")]: WATERMARK_SHOW_ALL } }),
    })
    const expandedSection = mustQuery<HTMLElement>(second.container, '.dsh-wg-section[data-group-id="g1"]')
    expect(expandedSection.querySelectorAll("[data-session-id]")).toHaveLength(12)
    const collapse = expandedSection.querySelector(".dsh-wg-overflow")
    if (collapse === null) throw new Error("missing collapse button")
    expect(collapse.textContent).toBe(t("overflowCollapse"))
    expect(collapse.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(collapse)
    expect(secondActions.setWatermark).toHaveBeenCalledWith(groupWatermarkKey("g1"), 0)
  })

  it("searches after the debounce, merges labels and snippets, and closes on open", async () => {
    const actions = createActions()
    vi.mocked(actions.searchSessions).mockResolvedValueOnce({
      items: [{ sessionId: "s1", snippet: "matched snippet" }],
      hasMore: false,
    })
    const { container } = renderBrowser({ actions })
    fireEvent.click(screen.getByRole("button", { name: t("searchAria") }))
    const input = screen.getByPlaceholderText(t("searchPlaceholder"))
    fireEvent.change(input, { target: { value: "First" } })
    await waitFor(() => {
      expect(actions.searchSessions).toHaveBeenCalledWith("First", expect.any(AbortSignal))
    }, { timeout: 2000 })
    await waitFor(() => {
      expect(container.querySelector('.dsh-wg-searchresult[data-session-id="s1"]')).not.toBeNull()
    })
    const result = mustQuery<HTMLButtonElement>(container, '.dsh-wg-searchresult[data-session-id="s1"]')
    expect(result.textContent).toContain("First session")
    expect(result.textContent).toContain("Alpha")
    expect(result.textContent).toContain("Work")
    expect(result.textContent).toContain("matched snippet")
    fireEvent.click(result)
    expect(actions.openSession).toHaveBeenCalledWith("s1", false)
    expect(container.querySelector(".dsh-wg-search-input")).toBeNull()
    expect(container.querySelector(".dsh-wg-wsrow")).not.toBeNull()
  })

  it("shows a search failure beside local matches and reopens the tree when the query is cleared", async () => {
    const actions = createActions()
    vi.mocked(actions.searchSessions).mockRejectedValueOnce(new Error("search down"))
    const { container } = renderBrowser({ actions })
    fireEvent.click(screen.getByRole("button", { name: t("searchAria") }))
    fireEvent.change(screen.getByPlaceholderText(t("searchPlaceholder")), { target: { value: "First" } })
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("search down")
    }, { timeout: 2000 })
    expect(container.querySelector('.dsh-wg-searchresult[data-session-id="s1"]')).not.toBeNull()
    expect(screen.queryByText(t("searchContentDisabled"))).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: t("searchClear") }))
    expect(container.querySelector(".dsh-wg-search-input")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("falls back to local matches when the deployment disables content search", async () => {
    const actions = createActions()
    const disabled = new SessionSearchError(
      'session search failed: SessionQueryError: session search is disabled: this deployment configures the session-query index with openAt "never"',
      "SESSION_QUERY_SEARCH_DISABLED",
    )
    vi.mocked(actions.searchSessions).mockRejectedValueOnce(disabled)
    const { container } = renderBrowser({ actions })
    fireEvent.click(screen.getByRole("button", { name: t("searchAria") }))
    const input = screen.getByPlaceholderText(t("searchPlaceholder"))
    fireEvent.change(input, { target: { value: "First" } })
    await waitFor(() => {
      expect(actions.searchSessions).toHaveBeenCalledTimes(1)
      expect(container.querySelector('.dsh-wg-searchresult[data-session-id="s1"]')).not.toBeNull()
    }, { timeout: 2000 })
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByText(t("searchContentDisabled"))).toBeTruthy()
    fireEvent.change(input, { target: { value: "Second" } })
    await waitFor(() => {
      expect(container.querySelector('.dsh-wg-searchresult[data-session-id="s2"]')).not.toBeNull()
    })
    expect(actions.searchSessions).toHaveBeenCalledTimes(1)
  })

  it("recognizes search-disabled failures from message text alone", () => {
    expect(isSearchDisabledError(new Error("session search is disabled: openAt never"))).toBe(true)
    expect(isSearchDisabledError({ code: "SESSION_QUERY_SEARCH_DISABLED" })).toBe(true)
    expect(isSearchDisabledError(new Error("network down"))).toBe(false)
    expect(isSearchDisabledError("SESSION_QUERY_SEARCH_DISABLED")).toBe(true)
  })

  it("drops sessions on group and ungrouped headers within their workspace, appending to the section order", async () => {
    const { container, actions } = renderBrowser()
    const groupHeader = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-group-id="g1"] .dsh-wg-grouprow')
    const ungroupedHeader = mustQuery<HTMLElement>(container, ".dsh-wg-ungroupedrow")
    const dataTransfer = dragData()
    fireEvent.dragStart(mustQuery<HTMLElement>(container, '[data-session-id="s2"]'), { dataTransfer })
    fireEvent.dragOver(groupHeader, { dataTransfer })
    expect(groupHeader.className).toContain("dsh-wg-drop")
    fireEvent.drop(groupHeader, { dataTransfer })
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenCalledWith("w1", "s2", "g1", ["s1", "s2"])
    })
    const ungroupedTransfer = dragData()
    fireEvent.dragStart(mustQuery<HTMLElement>(container, '[data-session-id="s1"]'), { dataTransfer: ungroupedTransfer })
    fireEvent.dragOver(ungroupedHeader, { dataTransfer: ungroupedTransfer })
    fireEvent.drop(ungroupedHeader, { dataTransfer: ungroupedTransfer })
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenCalledWith("w1", "s1", null, ["s2", "s1"])
    })
  })

  it("places a session before or after a row and appends on section drops", async () => {
    const actions = createActions()
    const { container } = renderBrowser({ actions })
    const section = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-group-id="g1"]')
    const groupHeader = mustQuery<HTMLElement>(section, ".dsh-wg-grouprow")
    const targetRow = mustQuery<HTMLElement>(section, '[data-session-id="s1"]')
    targetRow.getBoundingClientRect = () => ({ top: 100, bottom: 132, height: 32, left: 0, right: 200, width: 200, x: 0, y: 100, toJSON: () => ({}) })
    const source = mustQuery<HTMLElement>(container, '[data-session-id="s2"]')

    const afterTransfer = dragData()
    fireEvent.dragStart(source, { dataTransfer: afterTransfer })
    fireDragAt(targetRow, "dragover", afterTransfer, 125)
    expect(targetRow.className).toContain("drop-after")
    expect(groupHeader.className).not.toContain("dsh-wg-drop")
    fireDragAt(targetRow, "drop", afterTransfer, 125)
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenCalledWith("w1", "s2", "g1", ["s1", "s2"])
    })

    const beforeTransfer = dragData()
    fireEvent.dragStart(source, { dataTransfer: beforeTransfer })
    fireDragAt(targetRow, "dragover", beforeTransfer, 105)
    expect(targetRow.className).toContain("drop-before")
    fireDragAt(targetRow, "drop", beforeTransfer, 105)
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenLastCalledWith("w1", "s2", "g1", ["s2", "s1"])
    })

    const sectionTransfer = dragData()
    fireEvent.dragStart(source, { dataTransfer: sectionTransfer })
    fireEvent.dragOver(section, { dataTransfer: sectionTransfer })
    expect(groupHeader.className).toContain("dsh-wg-drop")
    fireEvent.drop(section, { dataTransfer: sectionTransfer })
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenLastCalledWith("w1", "s2", "g1", ["s1", "s2"])
    })

    const ungroupedSection = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-section-key="u:w1"]')
    const ungroupedTransfer = dragData()
    fireEvent.dragStart(mustQuery<HTMLElement>(container, '[data-session-id="s1"]'), { dataTransfer: ungroupedTransfer })
    fireEvent.dragOver(ungroupedSection, { dataTransfer: ungroupedTransfer })
    expect(mustQuery<HTMLElement>(ungroupedSection, ".dsh-wg-ungroupedrow").className).toContain("dsh-wg-drop")
    fireEvent.drop(ungroupedSection, { dataTransfer: ungroupedTransfer })
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenLastCalledWith("w1", "s1", null, ["s2", "s1"])
    })
    expect(actions.openSession).not.toHaveBeenCalled()
  })

  it("reorders sessions inside the same group and skips no-op or self drops", async () => {
    const actions = createActions()
    const sessions = sessionList(
      sessionFixture("s1", "First session", 1000),
      sessionFixture("s2", "Second session", 2000),
    )
    const { container } = renderBrowser({
      actions,
      sessions,
      workspaceSet: workspaceSnapshot([workspaceFixture("w1", "Alpha", ["s1", "s2"])]),
      controller: {
        status: "ready",
        state: { version: 1, revision: 1, workspaces: { w1: { groups: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] } } },
        revision: 1,
        error: null,
      },
    })
    const section = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-group-id="g1"]')
    const s1Row = mustQuery<HTMLElement>(section, '[data-session-id="s1"]')
    const s2Row = mustQuery<HTMLElement>(section, '[data-session-id="s2"]')
    const rowRect = () => ({ top: 100, bottom: 132, height: 32, left: 0, right: 200, width: 200, x: 0, y: 100, toJSON: () => ({}) })
    s1Row.getBoundingClientRect = rowRect
    s2Row.getBoundingClientRect = rowRect
    const transfer = dragData()
    fireEvent.dragStart(s1Row, { dataTransfer: transfer })
    fireDragAt(s2Row, "dragover", transfer, 105)
    expect(s2Row.className).toContain("drop-before")
    fireDragAt(s2Row, "drop", transfer, 105)
    await waitFor(() => {
      expect(actions.placeSession).toHaveBeenCalledWith("w1", "s1", "g1", ["s1", "s2"])
    })

    const selfTransfer = dragData()
    fireEvent.dragStart(s1Row, { dataTransfer: selfTransfer })
    fireDragAt(s1Row, "drop", selfTransfer, 105)
    const noopTransfer = dragData()
    fireEvent.dragStart(s2Row, { dataTransfer: noopTransfer })
    fireDragAt(s1Row, "dragover", noopTransfer, 105)
    fireDragAt(s1Row, "drop", noopTransfer, 105)
    await Promise.resolve()
    expect(actions.placeSession).toHaveBeenCalledTimes(1)
  })

  it("ignores drops from another workspace and malformed drag payloads", async () => {
    const actions = createActions()
    const { container } = renderBrowser({
      actions,
      workspaceSet: workspaceSnapshot([
        workspaceFixture("w1", "Alpha", ["s1", "s2"]),
        workspaceFixture("w2", "Beta", []),
      ]),
    })
    const row = mustQuery<HTMLElement>(container, '[data-session-id="s1"]')
    const dataTransfer = dragData()
    fireEvent.dragStart(row, { dataTransfer })
    const foreignTarget = mustQuery<HTMLElement>(container, ".dsh-wg-workspace:nth-child(2) .dsh-wg-ungroupedrow")
    fireEvent.dragOver(foreignTarget, { dataTransfer })
    expect(foreignTarget.className).not.toContain("dsh-wg-drop")
    fireEvent.drop(foreignTarget, { dataTransfer })
    await Promise.resolve()
    expect(actions.placeSession).not.toHaveBeenCalled()

    const malformed = {
      effectAllowed: "none", dropEffect: "none",
      setData: () => {},
      getData: (type: string) => type === "application/x-dsh-session" ? "{not-json" : "",
    }
    const target = mustQuery<HTMLElement>(container, '.dsh-wg-section[data-group-id="g1"] .dsh-wg-grouprow')
    fireEvent.drop(target, { dataTransfer: malformed })
    await Promise.resolve()
    expect(actions.placeSession).not.toHaveBeenCalled()
  })

  it("refuses an ungrouped drop when the workspace has no groups in Host state", async () => {
    const actions = createActions()
    const { container } = renderBrowser({
      actions,
      sessions: sessionList(sessionFixture("s9", "Orphan", 500)),
      workspaceSet: workspaceSnapshot([workspaceFixture("w2", "Beta", ["s9"])]),
      controller: { status: "ready", state: { version: 1, revision: 1, workspaces: {} }, revision: 1, error: null },
    })
    const row = mustQuery<HTMLElement>(container, '[data-session-id="s9"]')
    const header = mustQuery<HTMLElement>(container, ".dsh-wg-ungroupedrow")
    const dataTransfer = dragData()
    fireEvent.dragStart(row, { dataTransfer })
    fireEvent.dragOver(header, { dataTransfer })
    expect(header.className).toContain("dsh-wg-drop")
    fireEvent.drop(header, { dataTransfer })
    await Promise.resolve()
    expect(actions.placeSession).not.toHaveBeenCalled()
  })

  it("shows sync and action errors with retry, plus loading and empty states", () => {
    const actions = createActions()
    const first = renderBrowser({
      actions,
      controller: { status: "error", state: baseState, revision: 0, error: "offline" },
    })
    expect(screen.getByRole("alert").textContent).toContain(t("syncFailed", { message: "offline" }))
    fireEvent.click(screen.getByRole("button", { name: t("retry") }))
    expect(actions.clearActionError).toHaveBeenCalled()
    expect(actions.retry).toHaveBeenCalled()
    first.unmount()

    const second = renderBrowser({
      actions: createActions(),
      ui: { ...INITIAL_UI_STATE, actionError: "bad" },
    })
    expect(screen.getByRole("alert").textContent).toContain(t("groupActionFailed", { message: "bad" }))
    second.unmount()

    const loading = renderBrowser({
      controller: { status: "loading", state: { version: 1, revision: 0, workspaces: {} }, revision: 0, error: null },
      sessions: sessionList(),
      workspaceSet: workspaceSnapshot([]),
    })
    expect(loading.container.textContent).toContain(t("loading"))
    loading.unmount()

    const empty = renderBrowser({
      controller: { status: "ready", state: baseState, revision: 1, error: null },
      sessions: sessionList(),
      workspaceSet: workspaceSnapshot([]),
    })
    expect(empty.container.textContent).toContain(t("emptyWorkspace"))
  })
})
