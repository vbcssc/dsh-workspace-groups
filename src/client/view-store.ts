/**
 * Presentation preferences. Group membership never lives here. Expansion,
 * collapse, and the archived filter persist in browser storage; session-row
 * watermarks stay in memory so a reload starts from the default view.
 */

export type ArchivedFilter = "default" | "show" | "only"

export interface ViewState {
  readonly workspaceExpanded: Readonly<Record<string, boolean>>
  readonly groupCollapsed: Readonly<Record<string, boolean>>
  readonly ungroupedCollapsed: Readonly<Record<string, boolean>>
  readonly archivedFilter: ArchivedFilter
  readonly watermarks: Readonly<Record<string, number>>
}

export const VIEW_STORAGE_KEY = "dsh.workspaceGroups.view.v1"

export const DEFAULT_VIEW_STATE: ViewState = {
  workspaceExpanded: {},
  groupCollapsed: {},
  ungroupedCollapsed: {},
  archivedFilter: "default",
  watermarks: {},
}

/** Minimal storage face; localStorage satisfies it. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function booleanMap(value: unknown): Record<string, boolean> {
  const result: Record<string, boolean> = {}
  if (!isRecord(value)) return result
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "boolean" && key !== "") result[key] = entry
  }
  return result
}

/**
 * Turn a stored string into usable preferences, dropping invalid fields
 * individually so one stale value does not discard the rest.
 * @param raw - storage contents or null.
 * @returns normalized preferences.
 */
export function parseViewState(raw: string | null): ViewState {
  if (raw === null) return DEFAULT_VIEW_STATE
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return DEFAULT_VIEW_STATE
  }
  if (!isRecord(value)) return DEFAULT_VIEW_STATE
  const archived = value["archivedFilter"]
  return {
    workspaceExpanded: booleanMap(value["workspaceExpanded"]),
    groupCollapsed: booleanMap(value["groupCollapsed"]),
    ungroupedCollapsed: booleanMap(value["ungroupedCollapsed"]),
    archivedFilter: archived === "show" || archived === "only" || archived === "default" ? archived : "default",
    watermarks: {},
  }
}

function defaultStorage(): StorageLike | undefined {
  return typeof localStorage === "undefined" ? undefined : localStorage
}

export class ViewStore {
  private readonly storage: StorageLike | undefined
  private readonly key: string
  private readonly listeners = new Set<() => void>()
  private snapshot: ViewState

  constructor(storage?: StorageLike | null, key: string = VIEW_STORAGE_KEY) {
    this.storage = storage === undefined ? defaultStorage() : storage ?? undefined
    this.key = key
    this.snapshot = this.read()
  }

  getSnapshot = (): ViewState => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private read(): ViewState {
    if (this.storage === undefined) return DEFAULT_VIEW_STATE
    try {
      return parseViewState(this.storage.getItem(this.key))
    } catch {
      // Storage can be disabled or refuse reads; defaults still work.
      return DEFAULT_VIEW_STATE
    }
  }

  private write(next: ViewState): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
    if (this.storage === undefined) return
    try {
      const persisted = {
        workspaceExpanded: next.workspaceExpanded,
        groupCollapsed: next.groupCollapsed,
        ungroupedCollapsed: next.ungroupedCollapsed,
        archivedFilter: next.archivedFilter,
      }
      this.storage.setItem(this.key, JSON.stringify(persisted))
    } catch {
      // A full or disabled store costs persistence, not the live view.
    }
  }

  setWorkspaceExpanded(workspaceId: string, expanded: boolean): void {
    this.write({ ...this.snapshot, workspaceExpanded: { ...this.snapshot.workspaceExpanded, [workspaceId]: expanded } })
  }

  toggleWorkspaceExpanded(workspaceId: string): void {
    this.setWorkspaceExpanded(workspaceId, !(this.snapshot.workspaceExpanded[workspaceId] ?? true))
  }

  setGroupCollapsed(groupId: string, collapsed: boolean): void {
    this.write({ ...this.snapshot, groupCollapsed: { ...this.snapshot.groupCollapsed, [groupId]: collapsed } })
  }

  toggleGroupCollapsed(groupId: string): void {
    this.setGroupCollapsed(groupId, !(this.snapshot.groupCollapsed[groupId] ?? false))
  }

  setUngroupedCollapsed(sectionKey: string, collapsed: boolean): void {
    this.write({ ...this.snapshot, ungroupedCollapsed: { ...this.snapshot.ungroupedCollapsed, [sectionKey]: collapsed } })
  }

  toggleUngroupedCollapsed(sectionKey: string): void {
    this.setUngroupedCollapsed(sectionKey, !(this.snapshot.ungroupedCollapsed[sectionKey] ?? false))
  }

  setArchivedFilter(filter: ArchivedFilter): void {
    if (this.snapshot.archivedFilter === filter) return
    this.write({ ...this.snapshot, archivedFilter: filter })
  }

  /** Drop the revealed-row counts of the named sections so they reopen at their default size. */
  clearWatermarks(sectionKeys: readonly string[]): void {
    if (sectionKeys.length === 0) return
    const drop = new Set(sectionKeys)
    let changed = false
    const watermarks: Record<string, number> = {}
    for (const [key, value] of Object.entries(this.snapshot.watermarks)) {
      if (drop.has(key)) changed = true
      else watermarks[key] = value
    }
    if (!changed) return
    this.write({ ...this.snapshot, watermarks })
  }

  /** Collapse every listed workspace, group, ungrouped section, and the stray section; revealed rows reset. */
  collapseAll(
    workspaceIds: readonly string[],
    groupIds: readonly string[],
    ungroupedSectionKeys: readonly string[],
  ): void {
    const collapsed = (keys: readonly string[], value: boolean): Record<string, boolean> => {
      const map: Record<string, boolean> = {}
      for (const key of keys) if (key !== "") map[key] = value
      return map
    }
    this.write({
      ...this.snapshot,
      workspaceExpanded: collapsed(workspaceIds, false),
      groupCollapsed: collapsed(groupIds, true),
      ungroupedCollapsed: collapsed(ungroupedSectionKeys, true),
      watermarks: {},
    })
  }

  /** Expand every workspace, group, ungrouped section, and stray section by restoring defaults. */
  expandAll(): void {
    const { workspaceExpanded, groupCollapsed, ungroupedCollapsed } = this.snapshot
    if (Object.keys(workspaceExpanded).length === 0
      && Object.keys(groupCollapsed).length === 0
      && Object.keys(ungroupedCollapsed).length === 0) return
    this.write({ ...this.snapshot, workspaceExpanded: {}, groupCollapsed: {}, ungroupedCollapsed: {} })
  }

  setWatermark(sectionKey: string, extra: number): void {
    const value = Number.isFinite(extra) ? Math.max(0, Math.floor(extra)) : 0
    this.write({ ...this.snapshot, watermarks: { ...this.snapshot.watermarks, [sectionKey]: value } })
  }
}
