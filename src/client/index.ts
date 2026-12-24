/** Client entry: locale, stylesheet, controller/view stores, context menus, and the sidebar.workspaces override. */
import { GroupController } from "./controller.ts"
import { ViewStore, type ArchivedFilter } from "./view-store.ts"
import { INITIAL_UI_STATE, SnapshotStore, errorMessage, type UiState } from "./ui-store.ts"
import { NS, dictionaries } from "./locales.ts"
import { STRAY_SECTION_KEY, groupWatermarkKey, ungroupedSectionKey } from "./tree.ts"
import { STYLE_ID, STYLES } from "./styles.ts"
import { registerMenus } from "./menus.ts"
import { SessionSearchError } from "./search.ts"
import { currentMainSessionId, deleteSessionWithRelease, SessionDeleteUnavailableError } from "./session-delete.ts"
import type { Translate } from "./time.ts"
import { WorkspaceGroupsBrowser } from "./components/Browser.tsx"
import { installForkInheritance, planForkPlacement } from "./fork-inherit.ts"
import type { BrowserActions, ClientContext } from "./contract.ts"

/** Cordis services this client plugin waits for. */
export const inject = ["slots", "locale", "uiWorkspace", "contextMenus", "workspaces", "sessions"]

const POLL_INTERVAL_MS = 1_000

function archiveFailureMessage(error: unknown, t: Translate): string {
  if (error instanceof Error && error.name === "WorkspaceArchiveError") {
    const rpcError = (error as Error & { readonly rpcError?: { readonly code?: unknown } }).rpcError
    if (rpcError?.code === "workspace/session-active") return t("archiveSessionBlocked.running")
    if (rpcError?.code === "session/not-found") return t("archiveSessionBlocked.notFound")
  }
  return t("archiveSessionFailed", { detail: errorMessage(error) })
}

function deleteBlockedMessage(outcome: { readonly reason: string; readonly detail: string | undefined }, t: Translate): string {
  switch (outcome.reason) {
    case "running": return t("deleteSessionBlocked.running")
    case "attached": return t("deleteSessionBlocked.attached")
    case "current": return t("deleteSessionBlocked.current")
    case "in-flight": return t("deleteSessionBlocked.inFlight")
    case "family-protected": return t("deleteSessionBlocked.familyProtected")
    case "missing-seam": return t("deleteSessionBlocked.missingSeam")
    case "busy": return t("deleteSessionBlocked.busy")
    case "unreadable": return t("deleteSessionBlocked.unreadable")
    case "not-found": return t("deleteSessionBlocked.notFound")
    case "settling": return t("deleteSessionBlocked.settling")
    case "in-use": return t("deleteSessionBlocked.inUse")
    case "release-unavailable": return t("deleteSessionBlocked.releaseUnavailable")
    case "release-failed": return t("deleteSessionBlocked.releaseFailed", { detail: outcome.detail !== undefined && outcome.detail !== "" ? outcome.detail : outcome.reason })
    default: return t("deleteSessionFailed", { detail: outcome.detail !== undefined && outcome.detail !== "" ? outcome.detail : outcome.reason })
  }
}

/**
 * Install the plugin: dictionaries, stylesheet, controller and view stores, menus,
 * and the higher-priority `sidebar.workspaces` registration with no children.
 * @param ctx - client root context carrying the required services.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, dictionaries), "workspace-groups: locale")
  ctx.effect(() => injectStyles(), "workspace-groups: styles")

  const controller = new GroupController()
  const viewStore = new ViewStore()
  const uiStore = new SnapshotStore<UiState>(INITIAL_UI_STATE)
  const t = ctx.locale.bind(NS)

  const setActionError = (error: unknown): void => {
    uiStore.update(state => ({ ...state, actionError: errorMessage(error) }))
  }
  const clearActionError = (): void => {
    uiStore.update(state => state.actionError === null ? state : { ...state, actionError: null })
  }

  const actions: BrowserActions = {
    createGroup: (workspaceId, name) => controller.createGroup(workspaceId, name),
    renameGroup: (workspaceId, groupId, name) => controller.renameGroup(workspaceId, groupId, name),
    deleteGroup: (workspaceId, groupId) => controller.deleteGroup(workspaceId, groupId),
    moveGroup: (workspaceId, groupId, toIndex) => controller.moveGroup(workspaceId, groupId, toIndex),
    assignSession: (workspaceId, sessionId, groupId) => controller.assignSession(workspaceId, sessionId, groupId),
    placeSession: (workspaceId, sessionId, groupId, order) => controller.placeSession(workspaceId, sessionId, groupId, order),
    retry: () => {
      clearActionError()
      if (controller.getSnapshot().status === "ready") void controller.refresh()
      else void controller.load()
    },
    openSession: (sessionId, archived) => {
      if (archived) return
      ctx.uiWorkspace.openSession(sessionId)
    },
    startSession: (workspaceId) => { ctx.uiWorkspace.startSession(workspaceId) },
    createSessionInGroup: async (workspaceId, groupId) => {
      try {
        const sessionId = await ctx.uiWorkspace.connectWorkspace(workspaceId)
        const assigned = await controller.assignSession(workspaceId, sessionId, groupId)
        if (assigned) ctx.uiWorkspace.openSession(sessionId)
      } catch (error) {
        setActionError(error)
      }
    },
    addWorkspace: async () => {
      try {
        const path = await ctx.uiWorkspace.pickDirectory()
        if (path === null || path === "") return
        await ctx.workspaces.create({ path })
        clearActionError()
      } catch (error) {
        setActionError(error)
      }
    },
    renameWorkspace: async (workspaceId, name) => {
      const title = name.trim()
      if (title === "") return false
      try {
        await ctx.workspaces.rename(workspaceId, title)
        clearActionError()
        return true
      } catch (error) {
        setActionError(error)
        return false
      }
    },
    deleteWorkspace: async (workspaceId) => {
      try {
        await ctx.workspaces.delete(workspaceId)
        clearActionError()
        return true
      } catch (error) {
        setActionError(error)
        return false
      }
    },
    archiveSession: async (sessionId) => {
      try {
        await ctx.uiWorkspace.archiveSession(sessionId)
        clearActionError()
      } catch (error) {
        setActionError(archiveFailureMessage(error, t))
      }
    },
    unarchiveSession: async (sessionId) => {
      try {
        await ctx.uiWorkspace.unarchiveSession(sessionId)
        clearActionError()
      } catch (error) {
        setActionError(t("unarchiveSessionFailed", { detail: errorMessage(error) }))
      }
    },
    pinSession: async (sessionId) => {
      try {
        await ctx.uiWorkspace.pinSession(sessionId)
        clearActionError()
      } catch (error) {
        setActionError(t("pinSessionFailed", { detail: errorMessage(error) }))
      }
    },
    unpinSession: async (sessionId) => {
      try {
        await ctx.uiWorkspace.unpinSession(sessionId)
        clearActionError()
      } catch (error) {
        setActionError(t("unpinSessionFailed", { detail: errorMessage(error) }))
      }
    },
    archiveAllSessions: async (workspaceId) => {
      try {
        await ctx.uiWorkspace.archiveAllSessions(workspaceId)
        clearActionError()
      } catch (error) {
        setActionError(error)
      }
    },
    searchSessions: async (query, signal) => {
      const result = await ctx.sessions.search(query, signal)
      if (!result.ok || result.value === undefined) {
        throw new SessionSearchError(result.error?.message ?? "search failed", result.error?.code)
      }
      return result.value
    },
    searchResultLimit: ctx.sessions.searchResultLimit,
    openSessionMenu: (sessionId, displayTitle, point) => {
      ctx.contextMenus.open({ kind: "session", value: { sessionId, displayTitle } }, point)
    },
    openWorkspaceMenu: (workspaceId, point) => {
      const workspace = ctx.workspaces.list.getSnapshot().items.find(item => item.workspaceId === workspaceId)
      if (workspace === undefined) return
      ctx.contextMenus.open({
        kind: "workspaceGroups.workspace",
        value: { workspaceId, path: workspace.path, displayTitle: workspace.title },
      }, point)
    },
    openGroupMenu: (workspaceId, groupId, name, point) => {
      ctx.contextMenus.open({ kind: "workspaceGroups.group", value: { workspaceId, groupId, name } }, point)
    },
    openFilterMenu: (point) => {
      ctx.contextMenus.open({
        kind: "workspaceGroups.filter",
        value: { current: viewStore.getSnapshot().archivedFilter },
      }, point)
    },
    requestNewGroup: (workspaceId) => {
      viewStore.setWorkspaceExpanded(workspaceId, true)
      uiStore.update(state => ({
        ...state,
        pendingNewGroupWorkspaceId: workspaceId,
        pendingRenameGroup: null,
        pendingRenameWorkspaceId: null,
        pendingDeleteWorkspaceId: null,
      }))
    },
    requestRenameGroup: (workspaceId, groupId, name) => {
      uiStore.update(state => ({
        ...state,
        pendingRenameGroup: { workspaceId, groupId, name },
        pendingNewGroupWorkspaceId: null,
      }))
    },
    closeNewGroup: () => {
      uiStore.update(state => state.pendingNewGroupWorkspaceId === null
        ? state
        : { ...state, pendingNewGroupWorkspaceId: null })
    },
    closeGroupRename: () => {
      uiStore.update(state => state.pendingRenameGroup === null
        ? state
        : { ...state, pendingRenameGroup: null })
    },
    requestRenameWorkspace: (workspaceId) => {
      uiStore.update(state => ({
        ...state,
        pendingRenameWorkspaceId: workspaceId,
        pendingDeleteWorkspaceId: null,
        pendingNewGroupWorkspaceId: null,
      }))
    },
    requestDeleteWorkspace: (workspaceId) => {
      uiStore.update(state => ({
        ...state,
        pendingDeleteWorkspaceId: workspaceId,
        pendingRenameWorkspaceId: null,
      }))
    },
    requestDeleteSession: (sessionId, title) => {
      uiStore.update(state => ({ ...state, pendingDeleteSession: { sessionId, title } }))
    },
    closeDeleteSession: () => {
      uiStore.update(state => state.pendingDeleteSession === null ? state : { ...state, pendingDeleteSession: null })
    },
    confirmDeleteSession: async () => {
      const pending = uiStore.getSnapshot().pendingDeleteSession
      if (pending === null) return
      uiStore.update(state => state.pendingDeleteSession === null ? state : { ...state, pendingDeleteSession: null })
      const sessionList = ctx.sessions.list?.getSnapshot()
      try {
        const outcome = await deleteSessionWithRelease(pending.sessionId, {
          currentSessionId: currentMainSessionId(sessionList),
        })
        if (outcome.status === "blocked") {
          setActionError(deleteBlockedMessage(outcome, t))
          return
        }
        clearActionError()
      } catch (error) {
        if (error instanceof SessionDeleteUnavailableError) setActionError(t("deleteSessionUnavailable"))
        else setActionError(error)
        return
      }
      const grouped = Object.values(controller.getSnapshot().state.workspaces)
        .some(workspace => workspace.groups.some(group => group.sessionIds.includes(pending.sessionId)))
      if (grouped) {
        try {
          await controller.removeSession(pending.sessionId)
        } catch (error) {
          console.warn("workspace-groups: failed to remove deleted session from groups", error)
        }
      }
      try {
        await ctx.sessions.refresh?.()
      } catch (error) {
        console.warn("workspace-groups: failed to refresh sessions after deletion", error)
      }
    },
    closeWorkspaceEditors: () => {
      uiStore.update(state => state.pendingRenameWorkspaceId === null && state.pendingDeleteWorkspaceId === null
        ? state
        : { ...state, pendingRenameWorkspaceId: null, pendingDeleteWorkspaceId: null })
    },
    clearActionError,
    toggleWorkspaceExpanded: (workspaceId) => {
      if (viewStore.getSnapshot().workspaceExpanded[workspaceId] ?? true) {
        const groups = controller.getSnapshot().state.workspaces[workspaceId]?.groups ?? []
        viewStore.clearWatermarks([...groups.map(group => groupWatermarkKey(group.id)), ungroupedSectionKey(workspaceId)])
      }
      viewStore.toggleWorkspaceExpanded(workspaceId)
    },
    toggleGroupCollapsed: (groupId) => {
      if (!(viewStore.getSnapshot().groupCollapsed[groupId] ?? false)) viewStore.clearWatermarks([groupWatermarkKey(groupId)])
      viewStore.toggleGroupCollapsed(groupId)
    },
    toggleUngroupedCollapsed: (sectionKey) => {
      if (!(viewStore.getSnapshot().ungroupedCollapsed[sectionKey] ?? false)) viewStore.clearWatermarks([sectionKey])
      viewStore.toggleUngroupedCollapsed(sectionKey)
    },
    setWatermark: (sectionKey, value) => { viewStore.setWatermark(sectionKey, value) },
    setArchivedFilter: (filter: ArchivedFilter) => { viewStore.setArchivedFilter(filter) },
    setAllExpanded: (expanded) => {
      if (expanded) {
        viewStore.expandAll()
        return
      }
      const workspaceIds = ctx.workspaces.list.getSnapshot().items.map(item => item.workspaceId)
      const groups = Object.values(controller.getSnapshot().state.workspaces).flatMap(workspace => workspace.groups)
      const sectionKeys = [...workspaceIds.map(ungroupedSectionKey), STRAY_SECTION_KEY]
      viewStore.collapseAll(workspaceIds, groups.map(group => group.id), sectionKeys)
    },
  }

  registerMenus(ctx, {
    controller,
    workspaces: ctx.workspaces.list,
    uiStore,
    actions,
    t,
  })

  ctx.effect(() => {
    void controller.load()
    const stopPolling = controller.startPolling(POLL_INTERVAL_MS)
    return () => {
      stopPolling()
      controller.dispose()
    }
  }, "workspace-groups: controller lifetime")

  ctx.effect(() => installForkInheritance(
    ctx.uiWorkspace,
    async (sourceSessionId, childSessionId) => {
      await controller.load()
      if (controller.getSnapshot().status !== "ready") return
      const list = ctx.sessions.list?.getSnapshot()
      if (list === undefined) return
      const placement = planForkPlacement({
        sourceSessionId,
        childSessionId,
        list,
        workspaceSet: ctx.workspaces.list.getSnapshot(),
        groups: controller.getSnapshot().state,
        view: viewStore.getSnapshot(),
      })
      if (placement === null) return
      const placed = await controller.placeSession(
        placement.workspaceId, childSessionId, placement.groupId, placement.order,
      )
      if (!placed) console.warn("workspace-groups: failed to inherit fork placement", childSessionId)
    },
    (error) => { console.warn("workspace-groups: failed to inherit fork placement", error) },
  ), "workspace-groups: fork inheritance")

  const face = {
    actions,
    hooks: { groups: controller, view: viewStore, ui: uiStore },
  }
  ctx.slots.inject("sidebar.workspaces", () => ctx.slots.register({
    name: "sidebar.workspaces",
    priority: -1,
    locale: NS,
    inject: () => face,
  }, WorkspaceGroupsBrowser))
}

function injectStyles(): () => void {
  if (typeof document === "undefined") return () => {}
  const existing = document.querySelector(`style[data-${STYLE_ID}]`)
  let style: HTMLStyleElement
  let created = false
  if (existing instanceof HTMLStyleElement) {
    style = existing
  } else {
    style = document.createElement("style")
    style.setAttribute(`data-${STYLE_ID}`, "")
    document.head.append(style)
    created = true
  }
  if (style.textContent !== STYLES) style.textContent = STYLES
  return () => {
    if (created) style.remove()
  }
}
