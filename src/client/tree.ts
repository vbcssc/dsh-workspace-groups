/**
 * Derives the three-level sidebar tree (Workspace -> group -> Session) from
 * Host group state plus caller-projected Workspace and Session snapshots.
 * Pure and self-contained: no UI framework packages are imported.
 */
import type { GroupState } from "../protocol.ts"
import type { ArchivedFilter, ViewState } from "./view-store.ts"
import type { StatusTone } from "./status.ts"
export type { ArchivedFilter } from "./view-store.ts"

export const SESSION_WATERMARK_BASE = 10
export const SESSION_WATERMARK_AUTO_MAX = 50
/** Finite sentinel persisted instead of Infinity for a fully revealed section. */
export const WATERMARK_SHOW_ALL = 1_000_000_000
export const STRAY_SECTION_KEY = "stray"
export const UNGROUPED_KEY = ""

export type SessionPendingInteraction = "approval" | "plan-review" | "question"

/** Section-level status tone aggregated from its sessions. */
export type SectionStatusTone = Exclude<StatusTone, "pending">

export interface SessionSummaryLike {
  readonly id: string
  readonly title?: string | undefined
  readonly cwd?: string | undefined
  readonly parentId?: string | undefined
  readonly origin?: string | undefined
  readonly running: boolean
  readonly retainedBy?: Readonly<Record<string, number | undefined>> | undefined
  readonly blank: boolean
  readonly updatedAt: number
}

export interface SessionProjectionLike {
  readonly values: { readonly subagentCatalog?: readonly { readonly id: string }[] | undefined }
}

export interface SessionListLike {
  readonly ids: readonly string[]
  readonly byId: Readonly<Record<string, SessionSummaryLike | undefined>>
  readonly projectionsBySession?: Readonly<Record<string, SessionProjectionLike | undefined>> | undefined
}

export interface SessionStatusLike {
  readonly running?: boolean | undefined
  readonly pendingInteraction?: { readonly kind: string } | undefined
  readonly completionUnread?: boolean | undefined
  readonly completionFailed?: boolean | undefined
}

export interface WorkspaceLike {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
  readonly sessionIds: readonly string[]
  readonly createdAt?: string | undefined
  readonly updatedAt?: string | undefined
}

export interface WorkspaceSetLike {
  readonly items: readonly WorkspaceLike[]
  readonly archivedSessionIds: readonly string[]
  readonly pinnedSessionIds: readonly string[]
}

export interface TreeInput {
  readonly list: SessionListLike
  readonly workspaceSet: WorkspaceSetLike
  readonly statuses: ReadonlyMap<string, SessionStatusLike>
  readonly groups: GroupState
  readonly view: ViewState
}

export interface SessionNode {
  readonly id: string
  /** Stored title, or empty; the renderer localizes blank and unnamed row labels. */
  readonly title: string
  readonly blank: boolean
  readonly pendingInteraction?: SessionPendingInteraction | undefined
  readonly running: boolean
  readonly runningSubagentCount: number
  readonly completed: boolean
  readonly failed: boolean
  readonly pinned: boolean
  readonly archived: boolean
  readonly updatedAt: number
  readonly cwd?: string | undefined
  readonly workspaceId: string
  readonly groupId: string | null
  readonly current: boolean
}

export interface SectionNode {
  readonly kind: "group" | "ungrouped" | "stray"
  readonly key: string
  readonly workspaceId: string | null
  readonly groupId: string | null
  readonly name: string
  /** Visible sessions in the section before the watermark trims rows. */
  readonly sessionCount: number
  readonly collapsed: boolean
  readonly containsCurrent: boolean
  /** Rows after the watermark; empty while collapsed. */
  readonly sessions: readonly SessionNode[]
  /** Rows the watermark withholds while the section is expanded. */
  readonly hiddenCount: number
  /** Aggregated status of every visible member, independent of collapse and watermark. */
  readonly status: SectionStatusTone | undefined
  /** Every visible member in display order before the watermark trims rows. */
  readonly memberIds: readonly string[]
  /** Effective watermark: stored reveal raised by the attention baseline. */
  readonly watermark: number
  /** Automatic baseline: base 5 raised to cover attention rows up to the auto cap. */
  readonly baseline: number
  /** Whether the overflow button is shown (the baseline alone would hide rows). */
  readonly canToggleOverflow: boolean
  /** True when every visible row is shown (the overflow button offers Show less). */
  readonly sessionsExpanded: boolean
}

export interface WorkspaceTreeNode {
  readonly workspaceId: string
  readonly label: string
  readonly title: string
  readonly path: string
  readonly expanded: boolean
  /** Visible sessions across every group and the ungrouped bucket. */
  readonly sessionCount: number
  readonly containsCurrent: boolean
  /** Aggregated status of every visible workspace session, independent of workspace collapse. */
  readonly status: SectionStatusTone | undefined
  /** Group sections in Host state order; empty while the workspace is collapsed. */
  readonly sections: readonly SectionNode[]
  /** The ungrouped bucket, always present while the workspace is expanded. */
  readonly ungrouped: SectionNode | null
}

export interface TreeResult {
  readonly currentSessionId: string | undefined
  readonly workspaces: readonly WorkspaceTreeNode[]
  readonly stray: SectionNode | null
}

export interface SearchItemLike {
  readonly sessionId: string
  readonly snippet?: string | undefined
}

export interface SearchContent {
  readonly items: readonly SearchItemLike[]
  readonly hasMore: boolean
}

export interface SearchResultNode {
  readonly id: string
  readonly title: string
  readonly workspaceLabel: string
  readonly groupLabel: string | null
  readonly workspaceId: string | null
  readonly pendingInteraction?: SessionPendingInteraction | undefined
  readonly running: boolean
  readonly runningSubagentCount: number
  readonly completed: boolean
  readonly failed: boolean
  readonly archived: boolean
  readonly snippet?: string | undefined
}

export interface SearchResultSet {
  readonly items: readonly SearchResultNode[]
  readonly hasMore: boolean
}

export interface SearchInput {
  readonly list: SessionListLike
  readonly workspaces: readonly WorkspaceLike[]
  readonly archivedSessionIds: readonly string[]
  readonly archivedFilter: ArchivedFilter
  readonly statuses: ReadonlyMap<string, SessionStatusLike>
  readonly groups: GroupState
}

/** @param groupId - Host group id. @returns watermark key of that group section. */
export function groupWatermarkKey(groupId: string): string {
  return `g:${groupId}`
}

/** @param workspaceId - Workspace id. @returns section key of its ungrouped bucket. */
export function ungroupedSectionKey(workspaceId: string): string {
  return `u:${workspaceId}`
}

function hasBasename(path: string): boolean {
  const trimmed = path.replace(/[\\/]+$/u, "")
  return trimmed.length > 0
}

function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, "")
  if (trimmed === "") return ""
  const parts = trimmed.split(/[\\/]/u)
  return parts[parts.length - 1] ?? trimmed
}

/**
 * Display label of a Workspace: its title, else the basename of its path.
 * @param title - stored workspace title.
 * @param path - workspace directory path.
 * @returns the display label, or an empty string when neither yields one.
 */
export function workspaceLabel(title: string, path: string): string {
  const trimmed = title.trim()
  if (trimmed !== "") return trimmed
  return hasBasename(path) ? basename(path) : path
}

function sessionTitle(summary: SessionSummaryLike): string {
  return summary.blank ? "" : (summary.title?.trim() ?? "")
}

/**
 * Resolve the browser row that represents the main view session, climbing out
 * of subagent and side origins through their parents.
 * @param list - sessions list snapshot.
 * @returns the viewed session id, or undefined when nothing is retained.
 */
export function currentRowSessionId(list: SessionListLike): string | undefined {
  let session: SessionSummaryLike | undefined = Object.values(list.byId)
    .find(row => row !== undefined && (row.retainedBy?.["mainView"] ?? 0) > 0)
  const seen = new Set<string>()
  while (session !== undefined && (session.origin === "subagent" || session.origin === "side")
    && session.parentId !== undefined && !seen.has(session.id)) {
    seen.add(session.id)
    const parent = list.byId[session.parentId]
    if (parent === undefined) break
    session = parent
  }
  return session?.id
}

/**
 * Order visible membership newest first with session id as deterministic tie-break.
 * @param ids - member session ids.
 * @param byId - current session summaries; members without one are omitted.
 * @returns ids in recency order.
 */
export function orderByRecency(ids: readonly string[], byId: Readonly<Record<string, SessionSummaryLike | undefined>>): string[] {
  return ids.flatMap((id) => {
    const summary = byId[id]
    return summary === undefined ? [] : [{ id, rank: summary.updatedAt }]
  }).sort((a, b) => {
    if (a.rank !== b.rank) return b.rank - a.rank
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }).map(member => member.id)
}

/**
 * Ordinary sessions are visible; among blank sessions only the current one is
 * visible; subagent and side rows stay out of the tree; archived rows follow
 * the archived filter.
 * @param summary - candidate session.
 * @param current - current row session id.
 * @param archived - archive set.
 * @param filter - archived visibility choice.
 * @returns whether the session may appear.
 */
export function sessionVisible(
  summary: SessionSummaryLike,
  current: string | undefined,
  archived: ReadonlySet<string>,
  filter: ArchivedFilter,
): boolean {
  if (summary.origin === "subagent" || summary.origin === "side") return false
  if (summary.blank && summary.id !== current) return false
  switch (filter) {
    case "default": return !archived.has(summary.id)
    case "show": return true
    case "only": return archived.has(summary.id)
  }
}

function visiblePendingKind(kind: string | undefined): SessionPendingInteraction | undefined {
  switch (kind) {
    case "approval":
    case "plan-review":
    case "question":
      return kind
    default:
      return undefined
  }
}

function runningChildCount(list: SessionListLike, parentId: string, statuses: ReadonlyMap<string, SessionStatusLike>): number {
  const catalog = list.projectionsBySession?.[parentId]?.values.subagentCatalog
  if (catalog === undefined) return 0
  let count = 0
  for (const child of catalog) {
    if ((statuses.get(child.id)?.running ?? list.byId[child.id]?.running) === true) count += 1
  }
  return count
}

function sessionNode(
  summary: SessionSummaryLike,
  list: SessionListLike,
  statuses: ReadonlyMap<string, SessionStatusLike>,
  pinned: ReadonlySet<string>,
  archived: ReadonlySet<string>,
  current: string | undefined,
  workspaceId: string,
  groupId: string | null,
): SessionNode {
  const status = statuses.get(summary.id)
  const pendingInteraction = visiblePendingKind(status?.pendingInteraction?.kind)
  const cwd = summary.cwd
  return {
    id: summary.id,
    title: sessionTitle(summary),
    blank: summary.blank,
    running: status?.running ?? summary.running,
    runningSubagentCount: runningChildCount(list, summary.id, statuses),
    completed: status?.completionUnread === true,
    failed: status?.completionFailed === true,
    pinned: !archived.has(summary.id) && pinned.has(summary.id),
    archived: archived.has(summary.id),
    updatedAt: summary.updatedAt,
    ...(cwd === undefined || cwd === "" ? {} : { cwd }),
    ...(pendingInteraction === undefined ? {} : { pendingInteraction }),
    workspaceId,
    groupId,
    current: summary.id === current,
  }
}

/**
 * Order section members: current blank first, then pinned non-archived rows in
 * pin order, then recent rows by recency, then the rest of the saved manual
 * order. Recent rows are members missing from the saved order (new arrivals)
 * and members the user promoted by sending a message after the manual order
 * was authored. A manual drop later than a promotion restores saved order.
 */
function orderSectionMembers(
  members: readonly SessionSummaryLike[],
  pinnedOrder: readonly string[],
  pinnedSet: ReadonlySet<string>,
  savedOrder: readonly string[] | undefined,
  savedOrderAt: number | undefined,
  promoted: Readonly<Record<string, number>> | undefined,
  archived: ReadonlySet<string>,
): SessionSummaryLike[] {
  const placeholders: SessionSummaryLike[] = []
  const leading: SessionSummaryLike[] = []
  const recent: SessionSummaryLike[] = []
  const held: SessionSummaryLike[] = []
  const byId = new Map(members.map(member => [member.id, member]))
  const used = new Set<string>()
  for (const member of members) {
    if (member.blank) {
      placeholders.push(member)
      used.add(member.id)
    }
  }
  for (const id of pinnedOrder) {
    const member = byId.get(id)
    if (member === undefined || used.has(id) || !pinnedSet.has(id) || archived.has(id)) continue
    leading.push(member)
    used.add(id)
  }
  const savedIds = new Set(savedOrder ?? [])
  const activePromotion = (member: SessionSummaryLike): number | undefined => {
    const at = promoted?.[member.id]
    if (at === undefined) return undefined
    return savedOrderAt === undefined || at > savedOrderAt ? at : undefined
  }
  for (const member of members) {
    if (used.has(member.id)) continue
    if (!savedIds.has(member.id) || activePromotion(member) !== undefined) recent.push(member)
  }
  const recentIds = new Set(recent.map(member => member.id))
  for (const id of savedOrder ?? []) {
    const member = byId.get(id)
    if (member === undefined || used.has(id) || recentIds.has(id)) continue
    held.push(member)
  }
  const recency = (member: SessionSummaryLike): number => activePromotion(member) ?? member.updatedAt
  recent.sort((a, b) => {
    const left = recency(a)
    const right = recency(b)
    if (left !== right) return right - left
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return [...placeholders, ...leading, ...recent, ...held]
}

/**
 * Show the blank row plus the first `watermark` non-blank rows in list order.
 * @param sessions - ordered section rows.
 * @param watermark - non-blank rows allowed.
 * @returns shown rows and how many rows stay hidden.
 */
export function watermarkRows(sessions: readonly SessionNode[], watermark: number): {
  rows: readonly SessionNode[]
  hiddenCount: number
} {
  let count = 0
  const rows = sessions.filter((session) => {
    if (session.blank) return true
    count += 1
    return count <= watermark
  })
  return { rows, hiddenCount: sessions.length - rows.length }
}

/**
 * Smallest watermark within the automatic maximum covering every attention row
 * (running, running child, pending interaction, unread completion, or current).
 * @param sessions - ordered section rows.
 * @param current - current row session id.
 * @returns required watermark; 0 when no row needs attention.
 */
export function requiredWatermark(sessions: readonly SessionNode[], current: string | undefined): number {
  let index = 0
  let required = 0
  for (const session of sessions) {
    if (session.blank) continue
    index += 1
    const attention = index <= SESSION_WATERMARK_AUTO_MAX && (
      session.running || session.runningSubagentCount > 0 || session.pendingInteraction !== undefined
      || session.completed || session.id === current
    )
    if (attention) required = index
  }
  return required
}

/**
 * Next stored watermark after pressing the overflow button.
 * @param hiddenCount - rows the current watermark withholds.
 * @param watermark - current effective watermark.
 * @returns the fully-revealing sentinel when at most a base step remains, else the next step.
 */
export function nextWatermark(hiddenCount: number, watermark: number): number {
  return hiddenCount <= SESSION_WATERMARK_BASE ? WATERMARK_SHOW_ALL : watermark + SESSION_WATERMARK_BASE
}

interface SectionArgs {
  readonly kind: SectionNode["kind"]
  readonly key: string
  readonly workspaceId: string | null
  readonly groupId: string | null
  readonly name: string
  readonly members: readonly SessionSummaryLike[]
  readonly collapsed: boolean
  readonly current: string | undefined
  readonly pinnedOrder: readonly string[]
  readonly pinnedSet: ReadonlySet<string>
  readonly savedOrder?: readonly string[] | undefined
  readonly savedOrderAt?: number | undefined
  readonly promoted?: Readonly<Record<string, number>> | undefined
  readonly archived: ReadonlySet<string>
  readonly list: SessionListLike
  readonly statuses: ReadonlyMap<string, SessionStatusLike>
  readonly watermarks: Readonly<Record<string, number>>
}

function sectionStatus(nodes: readonly SessionNode[]): SectionStatusTone | undefined {
  let completed = false
  let failed = false
  for (const node of nodes) {
    if (node.running) return "running"
    if (node.failed) failed = true
    else if (node.completed) completed = true
  }
  if (failed) return "failed"
  if (completed) return "completed"
  return undefined
}

function buildSection(args: SectionArgs): SectionNode {
  const ordered = orderSectionMembers(
    args.members, args.pinnedOrder, args.pinnedSet, args.savedOrder, args.savedOrderAt, args.promoted, args.archived,
  )
  const nodes = ordered.map(member => sessionNode(
    member, args.list, args.statuses, args.pinnedSet, args.archived, args.current,
    args.workspaceId ?? "", args.kind === "group" ? args.groupId : null,
  ))
  const baseline = Math.max(SESSION_WATERMARK_BASE, requiredWatermark(nodes, args.current))
  const watermark = Math.max(baseline, args.watermarks[args.key] ?? SESSION_WATERMARK_BASE)
  const baselineRows = watermarkRows(nodes, baseline)
  const visible = watermarkRows(nodes, watermark)
  return {
    kind: args.kind,
    key: args.key,
    workspaceId: args.workspaceId,
    groupId: args.groupId,
    name: args.name,
    sessionCount: nodes.length,
    collapsed: args.collapsed,
    containsCurrent: args.current !== undefined && nodes.some(node => node.id === args.current),
    sessions: args.collapsed ? [] : visible.rows,
    hiddenCount: visible.hiddenCount,
    status: sectionStatus(nodes),
    memberIds: nodes.map(node => node.id),
    watermark,
    baseline,
    canToggleOverflow: baselineRows.hiddenCount > 0,
    sessionsExpanded: visible.hiddenCount === 0,
  }
}

/**
 * Derive the workspace -> group -> session tree.
 * @param input - session and workspace snapshots, statuses, group state, and view preferences.
 * @returns workspace nodes in Host order plus the stray section.
 */
export function deriveTree(input: TreeInput): TreeResult {
  const { list, workspaceSet, statuses, groups, view } = input
  const archived = new Set(workspaceSet.archivedSessionIds)
  const pinnedSet = new Set(workspaceSet.pinnedSessionIds)
  const pinnedOrder = workspaceSet.pinnedSessionIds
  const current = currentRowSessionId(list)
  const accounted = new Set<string>()
  const nodes: WorkspaceTreeNode[] = []
  for (const workspace of workspaceSet.items) {
    const visible: SessionSummaryLike[] = []
    for (const id of workspace.sessionIds) {
      const summary = list.byId[id]
      if (summary === undefined) continue
      accounted.add(id)
      if (!sessionVisible(summary, current, archived, view.archivedFilter)) continue
      visible.push(summary)
    }
    if (view.archivedFilter === "only" && visible.length === 0) continue
    const expanded = view.workspaceExpanded[workspace.workspaceId] ?? true
    const visibleIds = new Set(visible.map(summary => summary.id))
    const storedWorkspace = groups.workspaces[workspace.workspaceId]
    const wsGroups = storedWorkspace?.groups ?? []
    const assignment = new Map<string, string>()
    for (const group of wsGroups) {
      for (const sessionId of group.sessionIds) {
        if (visibleIds.has(sessionId) && !assignment.has(sessionId)) assignment.set(sessionId, group.id)
      }
    }
    let sections: SectionNode[] = []
    let ungrouped: SectionNode | null = null
    if (expanded) {
      const shared = {
        current, pinnedOrder, pinnedSet, archived, list, statuses, watermarks: view.watermarks,
        promoted: storedWorkspace?.promoted,
      }
      sections = wsGroups.map(group => buildSection({
        ...shared,
        kind: "group",
        key: groupWatermarkKey(group.id),
        workspaceId: workspace.workspaceId,
        groupId: group.id,
        name: group.name,
        members: visible.filter(summary => assignment.get(summary.id) === group.id),
        collapsed: view.groupCollapsed[group.id] ?? false,
        savedOrder: group.order,
        savedOrderAt: group.orderAt,
      }))
      const ungroupedKey = ungroupedSectionKey(workspace.workspaceId)
      ungrouped = buildSection({
        ...shared,
        kind: "ungrouped",
        key: ungroupedKey,
        workspaceId: workspace.workspaceId,
        groupId: null,
        name: "",
        members: visible.filter(summary => !assignment.has(summary.id)),
        collapsed: view.ungroupedCollapsed[ungroupedKey] ?? false,
        savedOrder: storedWorkspace?.ungroupedOrder,
        savedOrderAt: storedWorkspace?.ungroupedOrderAt,
      })
    }
    const status = sectionStatus(visible.map(summary => sessionNode(
      summary, list, statuses, pinnedSet, archived, current, workspace.workspaceId, null,
    )))
    nodes.push({
      workspaceId: workspace.workspaceId,
      label: workspaceLabel(workspace.title, workspace.path),
      title: workspace.title,
      path: workspace.path,
      expanded,
      sessionCount: visible.length,
      containsCurrent: current !== undefined && workspace.sessionIds.includes(current),
      status,
      sections,
      ungrouped,
    })
  }
  const strayMembers = list.ids.flatMap((id) => {
    const summary = list.byId[id]
    if (summary === undefined || accounted.has(id)) return []
    if (!sessionVisible(summary, current, archived, view.archivedFilter)) return []
    return [summary]
  })
  const stray = strayMembers.length === 0 ? null : buildSection({
    kind: "stray",
    key: STRAY_SECTION_KEY,
    workspaceId: null,
    groupId: null,
    name: "",
    members: strayMembers,
    collapsed: view.ungroupedCollapsed[STRAY_SECTION_KEY] ?? false,
    current, pinnedOrder, pinnedSet, archived, list, statuses, watermarks: view.watermarks,
  })
  return { currentSessionId: current, workspaces: nodes, stray }
}

/**
 * Score one query against one target: prefix and substring matches outrank
 * subsequence (fuzzy) matches. Case-insensitive.
 * @param query - user query; surrounding whitespace ignored.
 * @param text - candidate text.
 * @returns score, or null when the query does not match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase()
  if (q === "") return null
  const target = text.toLowerCase()
  if (target === "") return null
  const index = target.indexOf(q)
  if (index === 0) return 1000
  if (index > 0) return 900 - Math.min(index, 100)
  let from = 0
  let first = -1
  let previous = -2
  let consecutive = 0
  let best = 0
  for (const character of q) {
    const at = target.indexOf(character, from)
    if (at === -1) return null
    if (first === -1) first = at
    consecutive = at === previous + 1 ? consecutive + 1 : 0
    if (consecutive > best) best = consecutive
    previous = at
    from = at + 1
  }
  return Math.max(100, 500 + best * 10 - Math.min(first, 50))
}

function searchResultNode(
  summary: SessionSummaryLike,
  list: SessionListLike,
  statuses: ReadonlyMap<string, SessionStatusLike>,
  archived: ReadonlySet<string>,
  workspaceLabelText: string,
  groupLabel: string | null,
  workspaceId: string | null,
  snippet: string | undefined,
): SearchResultNode {
  const status = statuses.get(summary.id)
  const pendingInteraction = visiblePendingKind(status?.pendingInteraction?.kind)
  return {
    id: summary.id,
    title: sessionTitle(summary),
    workspaceLabel: workspaceLabelText,
    groupLabel,
    workspaceId,
    running: status?.running ?? summary.running,
    runningSubagentCount: runningChildCount(list, summary.id, statuses),
    completed: status?.completionUnread === true,
    failed: status?.completionFailed === true,
    archived: archived.has(summary.id),
    ...(pendingInteraction === undefined ? {} : { pendingInteraction }),
    ...(snippet === undefined ? {} : { snippet }),
  }
}

/**
 * Merge local title/workspace/id matches with Host content-search matches.
 * @param input - metadata, membership, group state, and archive choice.
 * @param query - user query text.
 * @param content - ranked Host content matches.
 * @param limit - maximum merged row count.
 * @returns bounded flat rows and a refine-query hint bit.
 */
export function deriveSearchResults(
  input: SearchInput,
  query: string,
  content: SearchContent,
  limit: number,
): SearchResultSet {
  const q = query.trim()
  if (q === "") return { items: [], hasMore: false }
  const { list, workspaces, statuses, groups } = input
  const archived = new Set(input.archivedSessionIds)
  const current = currentRowSessionId(list)
  const workspaceBySession = new Map<string, WorkspaceLike>()
  const groupBySession = new Map<string, { readonly groupName: string; readonly workspaceId: string }>()
  for (const workspace of workspaces) {
    for (const sessionId of workspace.sessionIds) {
      if (!workspaceBySession.has(sessionId)) workspaceBySession.set(sessionId, workspace)
    }
    for (const group of groups.workspaces[workspace.workspaceId]?.groups ?? []) {
      for (const sessionId of group.sessionIds) {
        if (!groupBySession.has(sessionId)) {
          groupBySession.set(sessionId, { groupName: group.name, workspaceId: workspace.workspaceId })
        }
      }
    }
  }
  const labelOf = (summary: SessionSummaryLike): { text: string; workspaceId: string | null } => {
    const workspace = workspaceBySession.get(summary.id)
    if (workspace !== undefined) return { text: workspaceLabel(workspace.title, workspace.path), workspaceId: workspace.workspaceId }
    return { text: workspaceLabel("", summary.cwd ?? ""), workspaceId: null }
  }
  const contentBySession = new Map<string, SearchItemLike>()
  for (const item of content.items) {
    if (!contentBySession.has(item.sessionId)) contentBySession.set(item.sessionId, item)
  }
  const local: { readonly summary: SessionSummaryLike; readonly score: number }[] = []
  for (const id of list.ids) {
    const summary = list.byId[id]
    if (summary === undefined || summary.blank) continue
    if (!sessionVisible(summary, current, archived, input.archivedFilter)) continue
    const label = labelOf(summary)
    const titleScore = fuzzyScore(q, sessionTitle(summary))
    const labelScore = fuzzyScore(q, label.text)
    const idIndex = summary.id.toLowerCase().indexOf(q.toLowerCase())
    const idScore = idIndex === -1 ? null : idIndex === 0 ? 980 : 880 - Math.min(idIndex, 100)
    const score = Math.max(titleScore ?? -1, labelScore ?? -1, idScore ?? -1)
    if (score >= 0) local.push({ summary, score })
  }
  local.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score
    if (a.summary.updatedAt !== b.summary.updatedAt) return b.summary.updatedAt - a.summary.updatedAt
    return a.summary.id < b.summary.id ? -1 : a.summary.id > b.summary.id ? 1 : 0
  })
  const ordered: { readonly summary: SessionSummaryLike; readonly snippet: string | undefined }[] = []
  const included = new Set<string>()
  const include = (summary: SessionSummaryLike, snippet: string | undefined): void => {
    if (included.has(summary.id)) return
    included.add(summary.id)
    const match = contentBySession.get(summary.id)
    ordered.push({ summary, snippet: snippet ?? match?.snippet })
  }
  for (const match of local) include(match.summary, undefined)
  for (const item of content.items) {
    const summary = list.byId[item.sessionId]
    if (summary === undefined || summary.blank) continue
    if (!sessionVisible(summary, current, archived, input.archivedFilter)) continue
    include(summary, item.snippet)
  }
  const items = ordered.slice(0, limit).map(({ summary, snippet }) => {
    const label = labelOf(summary)
    const group = groupBySession.get(summary.id)
    const groupLabel = group !== undefined && group.workspaceId === label.workspaceId ? group.groupName : null
    return searchResultNode(summary, list, statuses, archived, label.text, groupLabel, label.workspaceId, snippet)
  })
  return { items, hasMore: content.hasMore || ordered.length > limit }
}
