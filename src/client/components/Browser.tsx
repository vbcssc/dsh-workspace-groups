/** The custom `sidebar.workspaces` occupant: three-level Workspace -> group -> Session tree. */
import { useEffect, useMemo, useState, type DragEvent, type ReactElement } from "react"
import type { BrowserProps, Point } from "../contract.ts"
import { errorMessage } from "../ui-store.ts"
import {
  deriveSearchResults, deriveTree,
  type SearchContent, type SearchResultNode, type SectionNode, type SectionStatusTone, type SessionNode, type WorkspaceTreeNode,
} from "../tree.ts"
import { SEARCH_DEBOUNCE_MS, isSearchDisabledError, sanitizeSearchQuery } from "../search.ts"
import { GROUP_NAME_MAX_LENGTH } from "../../protocol.ts"
import { IconChevronRight, IconClose, IconCollapseAll, IconExpandAll, IconFilter, IconFolder, IconFolderPlus, IconMore, IconPlus, IconSearch, IconSidebarExpand } from "../icons.tsx"
import { ErrorBanner, InlineInput, OverflowButton } from "./parts.tsx"
import { SessionRow } from "./SessionRow.tsx"
import { GroupHeader } from "./GroupHeader.tsx"
import { SearchResults } from "./SearchResults.tsx"
import { StatusIcon } from "./StatusIcon.tsx"

const WORKSPACE_STATUS_KEYS: Record<SectionStatusTone, string> = {
  running: "status.workspaceRunning",
  failed: "status.workspaceFailed",
  completed: "status.workspaceCompleted",
}

interface DragPayload {
  readonly sessionId: string
  readonly workspaceId: string
}

type DropPosition = "before" | "after"

interface DropTargetState {
  readonly sectionKey: string
  readonly rowId: string | null
  readonly position: DropPosition
}

const CLOCK_TICK_MS = 60_000

function sessionRowOf(target: EventTarget | null, container: Element): { readonly id: string; readonly element: HTMLElement } | null {
  if (!(target instanceof Element)) return null
  const row = target.closest("[data-session-id]")
  if (!(row instanceof HTMLElement) || !container.contains(row)) return null
  const id = row.dataset.sessionId
  return id === undefined || id === "" ? null : { id, element: row }
}

function dropPositionOf(event: DragEvent<HTMLDivElement>, row: HTMLElement): DropPosition {
  const rect = row.getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? "before" : "after"
}

function placementOrder(
  section: SectionNode,
  sessionId: string,
  anchor: { readonly id: string; readonly position: DropPosition } | null,
): string[] {
  const base = section.memberIds.filter(id => id !== sessionId)
  let index = base.length
  if (anchor !== null) {
    const at = base.indexOf(anchor.id)
    if (at !== -1) index = anchor.position === "before" ? at : at + 1
  }
  return [...base.slice(0, index), sessionId, ...base.slice(index)]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseDragPayload(raw: string): DragPayload | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const sessionId = parsed["sessionId"]
  const workspaceId = parsed["workspaceId"]
  if (typeof sessionId !== "string" || sessionId === "") return null
  if (typeof workspaceId !== "string" || workspaceId === "") return null
  return { sessionId, workspaceId }
}

/** Sidebar occupant rendering the toolbar, search mode, and the grouped workspace tree. */
export function WorkspaceGroupsBrowser(props: BrowserProps): ReactElement {
  const {
    wide, expandSidebar, useSectionScroller, useSessions, useSessionStatus, useWorkspaces,
    useGroups, useView, useUi, actions, t,
  } = props
  const view = useView(s => s)
  const controller = useGroups(s => s)
  const ui = useUi(s => s)
  const sessions = useSessions(s => s)
  const statuses = useSessionStatus(s => s)
  const workspaceSnapshot = useWorkspaces(s => s)
  const { bindScrollerRef } = useSectionScroller()
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [searchPending, setSearchPending] = useState(false)
  const [searchContent, setSearchContent] = useState<SearchContent | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searchDisabled, setSearchDisabled] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [dragging, setDragging] = useState<DragPayload | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null)
  const trimmedQuery = query.trim()
  const searchSessions = actions.searchSessions

  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, CLOCK_TICK_MS)
    return () => { clearInterval(timer) }
  }, [])

  useEffect(() => {
    if (!searchOpen || trimmedQuery === "") {
      setSearchPending(false)
      setSearchContent(null)
      setSearchError(null)
      return
    }
    if (searchDisabled) {
      setSearchPending(false)
      setSearchContent(null)
      setSearchError(null)
      return
    }
    const abort = new AbortController()
    setSearchPending(true)
    const timer = setTimeout(() => {
      searchSessions(trimmedQuery, abort.signal).then((value) => {
        if (abort.signal.aborted) return
        setSearchContent(value)
        setSearchPending(false)
        setSearchError(null)
      }).catch((error: unknown) => {
        if (abort.signal.aborted) return
        setSearchPending(false)
        if (isSearchDisabledError(error)) {
          setSearchDisabled(true)
          setSearchContent(null)
          setSearchError(null)
        } else {
          setSearchError(errorMessage(error))
        }
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [searchOpen, trimmedQuery, searchSessions, searchDisabled])

  const tree = useMemo(() => deriveTree({
    list: sessions, workspaceSet: workspaceSnapshot, statuses, groups: controller.state, view,
  }), [sessions, workspaceSnapshot, statuses, controller.state, view])

  const searchResults = useMemo(() => {
    if (trimmedQuery === "") return null
    return deriveSearchResults({
      list: sessions,
      workspaces: workspaceSnapshot.items,
      archivedSessionIds: workspaceSnapshot.archivedSessionIds,
      archivedFilter: view.archivedFilter,
      statuses,
      groups: controller.state,
    }, trimmedQuery, searchContent ?? { items: [], hasMore: false }, actions.searchResultLimit)
  }, [trimmedQuery, sessions, workspaceSnapshot, view.archivedFilter, statuses, controller.state, searchContent, actions.searchResultLimit])

  if (!wide) {
    return (
      <div className="dsh-wg dsh-wg-rail">
        <button
          type="button"
          className="dsh-wg-railbtn"
          aria-label={t("expandSidebar")}
          title={t("expandSidebar")}
          onClick={expandSidebar}
        >
          <IconSidebarExpand />
        </button>
      </div>
    )
  }

  const openNode = (node: SessionNode): void => {
    actions.openSession(node.id, node.archived)
  }

  const openNodeMenu = (node: SessionNode, point: Point): void => {
    const title = node.title !== "" ? node.title : (node.blank ? t("newSession") : node.id)
    actions.openSessionMenu(node.id, title, point)
  }

  const archiveNode = (node: SessionNode): void => {
    void actions.archiveSession(node.id)
  }

  const unarchiveNode = (node: SessionNode): void => {
    void actions.unarchiveSession(node.id)
  }

  const pinNode = (node: SessionNode): void => {
    void actions.pinSession(node.id)
  }

  const unpinNode = (node: SessionNode): void => {
    void actions.unpinSession(node.id)
  }

  const openResult = (item: SearchResultNode): void => {
    if (item.archived) return
    actions.openSession(item.id, false)
    setSearchOpen(false)
    setQuery("")
    setSearchContent(null)
    setSearchError(null)
  }

  const openResultMenu = (item: SearchResultNode, point: Point): void => {
    actions.openSessionMenu(item.id, item.title !== "" ? item.title : item.id, point)
  }

  const handleDragStart = (node: SessionNode, event: DragEvent<HTMLDivElement>): void => {
    const payload: DragPayload = { sessionId: node.id, workspaceId: node.workspaceId }
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("application/x-dsh-session", JSON.stringify(payload))
    event.dataTransfer.setData("text/plain", node.id)
    setDragging(payload)
    setDropTarget(null)
  }

  const handleDragEnd = (): void => {
    setDragging(null)
    setDropTarget(null)
  }

  const readDragPayload = (event: DragEvent<HTMLDivElement>): DragPayload | null => {
    if (dragging !== null) return dragging
    return parseDragPayload(event.dataTransfer.getData("application/x-dsh-session"))
  }

  const dragHandlers = (section: SectionNode, assignGroupId: string | null) => ({
    onDragOver: (event: DragEvent<HTMLDivElement>): void => {
      if (dragging === null || dragging.workspaceId !== section.workspaceId) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "move"
      const row = sessionRowOf(event.target, event.currentTarget)
      setDropTarget(row === null
        ? { sectionKey: section.key, rowId: null, position: "after" }
        : { sectionKey: section.key, rowId: row.id, position: dropPositionOf(event, row.element) })
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>): void => {
      const next = event.relatedTarget
      if (next instanceof Node && event.currentTarget.contains(next)) return
      setDropTarget(current => current !== null && current.sectionKey === section.key ? null : current)
    },
    onDrop: (event: DragEvent<HTMLDivElement>): void => {
      const payload = readDragPayload(event)
      setDropTarget(null)
      setDragging(null)
      const workspaceId = section.workspaceId
      if (payload === null || workspaceId === null || payload.workspaceId !== workspaceId) return
      if (assignGroupId === null && (controller.state.workspaces[workspaceId]?.groups.length ?? 0) === 0) return
      const row = sessionRowOf(event.target, event.currentTarget)
      if (row !== null && row.id === payload.sessionId) return
      event.preventDefault()
      const anchor = row === null ? null : { id: row.id, position: dropPositionOf(event, row.element) }
      const order = placementOrder(section, payload.sessionId, anchor)
      if (order.length === section.memberIds.length && order.every((id, index) => id === section.memberIds[index])) return
      void actions.placeSession(workspaceId, payload.sessionId, assignGroupId, order)
    },
  })

  const renderSessionRows = (section: SectionNode): ReactElement[] => section.sessions.map(session => (
    <SessionRow
      key={session.id}
      node={session}
      now={now}
      t={t}
      dragging={dragging !== null && dragging.sessionId === session.id}
      dropPosition={dropTarget !== null && dropTarget.sectionKey === section.key && dropTarget.rowId === session.id
        ? dropTarget.position
        : null}
      onOpen={openNode}
      onArchive={archiveNode}
      onUnarchive={unarchiveNode}
      onPin={pinNode}
      onUnpin={unpinNode}
      onMenu={openNodeMenu}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    />
  ))

  const renderWorkspace = (node: WorkspaceTreeNode): ReactElement => {
    const workspaceId = node.workspaceId
    const stored = workspaceSnapshot.items.find(item => item.workspaceId === workspaceId)
    const storedTitle = stored?.title ?? node.label
    const openMenu = (point: Point): void => { actions.openWorkspaceMenu(workspaceId, point) }
    const inlineRename = ui.pendingRenameWorkspaceId === workspaceId
    const inlineDelete = ui.pendingDeleteWorkspaceId === workspaceId
    const inlineNewGroup = ui.pendingNewGroupWorkspaceId === workspaceId
    const classes = ["dsh-wg-row", "dsh-wg-wsrow", node.containsCurrent ? "current" : ""].filter(Boolean).join(" ")
    const confirmDelete = async (): Promise<void> => {
      const removed = await actions.deleteWorkspace(workspaceId)
      if (removed) actions.closeWorkspaceEditors()
    }
    const renderGroupSection = (section: SectionNode): ReactElement | null => {
      if (section.groupId === null) return null
      const groupId = section.groupId
      const pendingRename = ui.pendingRenameGroup
      const renaming = pendingRename !== null && pendingRename.workspaceId === workspaceId && pendingRename.groupId === groupId
      return (
        <div className="dsh-wg-section" key={section.key} data-group-id={groupId} {...dragHandlers(section, groupId)}>
          <GroupHeader
            section={section}
            t={t}
            dropActive={dropTarget !== null && dropTarget.sectionKey === section.key && dropTarget.rowId === null}
            onToggle={() => { actions.toggleGroupCollapsed(groupId) }}
            onMenu={(point) => { actions.openGroupMenu(workspaceId, groupId, section.name, point) }}
            onNewSession={() => { void actions.createSessionInGroup(workspaceId, groupId) }}
            onContextMenu={(point) => { actions.openGroupMenu(workspaceId, groupId, section.name, point) }}
          />
          {renaming ? (
            <InlineInput
              initial={pendingRename.name}
              placeholder={t("groupNamePlaceholder")}
              ariaLabel={t("groupNamePlaceholder")}
              maxLength={GROUP_NAME_MAX_LENGTH}
              onSubmit={async (value) => {
                const ok = await actions.renameGroup(workspaceId, groupId, value)
                if (ok) actions.closeGroupRename()
                return ok
              }}
              onCancel={() => { actions.closeGroupRename() }}
            />
          ) : null}
          {section.collapsed ? null : renderSessionRows(section)}
          {section.collapsed ? null : <OverflowButton section={section} t={t} onSetWatermark={actions.setWatermark} />}
        </div>
      )
    }
    const renderUngrouped = (section: SectionNode): ReactElement => (
      <div className="dsh-wg-section" key={section.key} data-section-key={section.key} {...dragHandlers(section, null)}>
        <GroupHeader
          section={section}
          t={t}
          dropActive={dropTarget !== null && dropTarget.sectionKey === section.key && dropTarget.rowId === null}
          onToggle={() => { actions.toggleUngroupedCollapsed(section.key) }}
          onNewSession={() => { actions.startSession(workspaceId) }}
        />
        {section.collapsed ? null : renderSessionRows(section)}
        {section.collapsed ? null : <OverflowButton section={section} t={t} onSetWatermark={actions.setWatermark} />}
      </div>
    )
    return (
      <div className="dsh-wg-workspace" key={workspaceId}>
        <div
          className={classes}
          role="treeitem"
          aria-expanded={node.expanded}
          aria-current={node.containsCurrent ? "true" : undefined}
          tabIndex={0}
          data-workspace-id={workspaceId}
          onClick={() => { actions.toggleWorkspaceExpanded(workspaceId) }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              actions.toggleWorkspaceExpanded(workspaceId)
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault()
            openMenu({ x: event.clientX, y: event.clientY })
          }}
        >
          <span className={`dsh-wg-chevron${node.expanded ? " open" : ""}`}><IconChevronRight /></span>
          <span className="dsh-wg-leading"><IconFolder /></span>
          {node.status === undefined
            ? null
            : <StatusIcon tone={node.status} label={t(WORKSPACE_STATUS_KEYS[node.status])} />}
          <span className="dsh-wg-title">{node.label}</span>
          <span className="dsh-wg-count">{node.sessionCount}</span>
          <span className="dsh-wg-actions">
            <button
              type="button"
              className="dsh-wg-rowbtn"
              aria-label={t("newSession")}
              title={t("newSession")}
              onClick={(event) => { event.stopPropagation(); actions.startSession(workspaceId) }}
            >
              <IconPlus />
            </button>
            <button
              type="button"
              className="dsh-wg-rowbtn"
              aria-label={t("actions.workspace", { name: node.label })}
              title={t("menu.more")}
              onClick={(event) => {
                event.stopPropagation()
                const rect = event.currentTarget.getBoundingClientRect()
                openMenu({ x: rect.right, y: rect.bottom })
              }}
            >
              <IconMore />
            </button>
          </span>
        </div>
        {inlineRename ? (
          <InlineInput
            initial={storedTitle}
            placeholder={t("workspaceNamePlaceholder")}
            ariaLabel={t("workspaceNamePlaceholder")}
            onSubmit={async (value) => {
              const ok = await actions.renameWorkspace(workspaceId, value)
              if (ok) actions.closeWorkspaceEditors()
              return ok
            }}
            onCancel={() => { actions.closeWorkspaceEditors() }}
          />
        ) : null}
        {inlineDelete ? (
          <div className="dsh-wg-inline" role="group" aria-label={t("deleteWorkspace")}>
            <span className="dsh-wg-error-text">{t("deleteWorkspaceDesc", { name: node.label })}</span>
            <button type="button" className="dsh-wg-linkbtn" onClick={() => { void confirmDelete() }}>{t("deleteWorkspace")}</button>
            <button type="button" className="dsh-wg-linkbtn" onClick={() => { actions.closeWorkspaceEditors() }}>{t("cancel")}</button>
          </div>
        ) : null}
        {inlineNewGroup ? (
          <InlineInput
            initial=""
            placeholder={t("groupNamePlaceholder")}
            ariaLabel={t("groupNamePlaceholder")}
            maxLength={GROUP_NAME_MAX_LENGTH}
            onSubmit={async (value) => {
              const ok = await actions.createGroup(workspaceId, value)
              if (ok) actions.closeNewGroup()
              return ok
            }}
            onCancel={() => { actions.closeNewGroup() }}
          />
        ) : null}
        {node.expanded ? node.sections.map(renderGroupSection) : null}
        {node.expanded && node.ungrouped !== null ? renderUngrouped(node.ungrouped) : null}
      </div>
    )
  }

  const renderStray = (section: SectionNode): ReactElement => (
    <div className="dsh-wg-section" key={section.key}>
      <GroupHeader
        section={section}
        t={t}
        dropActive={false}
        onToggle={() => { actions.toggleUngroupedCollapsed(section.key) }}
      />
      {section.collapsed ? null : renderSessionRows(section)}
      {section.collapsed ? null : <OverflowButton section={section} t={t} onSetWatermark={actions.setWatermark} />}
    </div>
  )

  const controllerError = controller.error
  const bannerMessage = controllerError !== null
    ? t("syncFailed", { message: controllerError })
    : ui.actionError !== null ? t("groupActionFailed", { message: ui.actionError }) : null
  const hasContent = tree.workspaces.length > 0 || tree.stray !== null
  const showLoading = !hasContent && (controller.status === "idle" || controller.status === "loading")
  const showEmpty = !hasContent && !showLoading
  const allCollapsed = hasContent
    && tree.workspaces.every(node => !node.expanded)
    && (tree.stray === null || tree.stray.collapsed)
  const allToggleLabel = allCollapsed ? t("expandAll") : t("collapseAll")
  const searching = searchOpen && trimmedQuery !== ""

  return (
    <div className="dsh-wg">
      <div className="dsh-wg-toolbar">
        {searchOpen ? (
          <div className="dsh-wg-search">
            <span className="dsh-wg-iconbtn" aria-hidden="true"><IconSearch /></span>
            <input
              className="dsh-wg-search-input"
              autoFocus
              value={query}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchAria")}
              onChange={(event) => { setQuery(sanitizeSearchQuery(event.target.value)) }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault()
                  setQuery("")
                  setSearchOpen(false)
                }
              }}
            />
            <button
              type="button"
              className="dsh-wg-iconbtn"
              aria-label={t("searchClear")}
              title={t("searchClear")}
              onClick={() => { setQuery(""); setSearchOpen(false) }}
            >
              <IconClose />
            </button>
          </div>
        ) : (
          <>
            <h3 className="dsh-wg-heading">{t("section.workspaces")}</h3>
            <button
              type="button"
              className="dsh-wg-iconbtn"
              aria-label={t("searchAria")}
              title={t("searchAria")}
              onClick={() => { setSearchOpen(true) }}
            >
              <IconSearch />
            </button>
            <button
              type="button"
              className={`dsh-wg-iconbtn${view.archivedFilter !== "default" ? " dsh-wg-active" : ""}`}
              aria-label={t("archivedFilter.label")}
              title={t("archivedFilter.label")}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect()
                actions.openFilterMenu({ x: rect.right, y: rect.bottom })
              }}
            >
              <IconFilter />
            </button>
            <button
              type="button"
              className="dsh-wg-iconbtn"
              aria-label={t("addWorkspace")}
              title={t("addWorkspace")}
              onClick={() => { void actions.addWorkspace() }}
            >
              <IconFolderPlus />
            </button>
            <button
              type="button"
              className="dsh-wg-iconbtn"
              aria-label={allToggleLabel}
              title={allToggleLabel}
              disabled={!hasContent}
              onClick={() => { actions.setAllExpanded(allCollapsed) }}
            >
              {allCollapsed ? <IconExpandAll /> : <IconCollapseAll />}
            </button>
          </>
        )}
      </div>
      {bannerMessage === null ? null : (
        <ErrorBanner
          message={bannerMessage}
          retryLabel={t("retry")}
          onRetry={() => { actions.clearActionError(); actions.retry() }}
        />
      )}
      {ui.pendingDeleteSession === null ? null : (
        <div className="dsh-wg-deletebar" role="group" aria-label={t("deleteSession")}>
          <div className="dsh-wg-deletebar-text">
            {t("deleteSessionConfirm", { title: ui.pendingDeleteSession.title })}
          </div>
          <div className="dsh-wg-deletebar-actions">
            <button
              type="button"
              className="dsh-wg-deletebar-btn"
              onClick={() => { actions.closeDeleteSession() }}
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              className="dsh-wg-deletebar-btn danger"
              onClick={() => { void actions.confirmDeleteSession() }}
            >
              {t("deleteSession")}
            </button>
          </div>
        </div>
      )}
      {searching ? (
        <div className="dsh-wg-list" role="tree" aria-label={t("searchResultsAria")} ref={bindScrollerRef}>
          <SearchResults
            pending={searchPending}
            error={searchError}
            results={searchResults}
            limit={actions.searchResultLimit}
            contentSearchDisabled={searchDisabled}
            t={t}
            onOpen={openResult}
            onMenu={openResultMenu}
          />
        </div>
      ) : (
        <div className="dsh-wg-list" role="tree" aria-label={t("section.workspaces")} ref={bindScrollerRef}>
          {showLoading ? <div className="dsh-wg-empty">{t("loading")}</div> : null}
          {showEmpty ? <div className="dsh-wg-empty">{t("emptyWorkspace")}</div> : null}
          {tree.workspaces.map(renderWorkspace)}
          {tree.stray === null ? null : renderStray(tree.stray)}
        </div>
      )}
    </div>
  )
}
