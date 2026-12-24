/** Shared fixtures and fakes for client tests. */
import { vi } from "vitest"
import type {
  BrowserActions, ClientContext, LocaleService, MenuActionLike, MenuContributionLike,
  OpenMenuTarget, Point, SlotsService, SnapshotSelectorHook, WorkspaceSnapshotLike,
} from "../src/client/contract.ts"
import type { SnapshotSource } from "../src/client/ui-store.ts"
import { SnapshotStore } from "../src/client/ui-store.ts"
import { DEFAULT_VIEW_STATE, type ViewState } from "../src/client/view-store.ts"
import { en, zh } from "../src/client/locales.ts"
import type { Translate } from "../src/client/time.ts"
import type {
  SessionListLike, SessionStatusLike, SessionSummaryLike, WorkspaceLike,
} from "../src/client/tree.ts"

/** Resolver for a stored menu contribution, decoupled from its generic target type. */
export interface RecordedMenuContribution {
  readonly id: string
  readonly target: string
  readonly order: number
  readonly resolve: (target: unknown, signal?: AbortSignal) => readonly MenuActionLike[] | Promise<readonly MenuActionLike[]>
  readonly observe?: (target: unknown) => readonly SnapshotSource<unknown>[]
}

export interface RecordedSlotRegistration {
  readonly options: {
    readonly name: string
    readonly key?: string
    readonly priority?: number
    readonly locale?: string
    readonly inject?: () => object
  }
  readonly component: unknown
}

export interface FakeContext {
  readonly ctx: ClientContext
  readonly effects: Array<() => void>
  readonly slotRegistrations: RecordedSlotRegistration[]
  readonly injectedSlotKeys: string[]
  readonly menuContributions: RecordedMenuContribution[]
  readonly openedMenus: Array<{ readonly target: OpenMenuTarget; readonly point: Point }>
  readonly registeredLocales: Array<{ readonly ns: string; readonly dictionaries: unknown }>
  readonly workspaceList: SnapshotStore<WorkspaceSnapshotLike>
  readonly sessionsList: SnapshotStore<SessionListLike>
  readonly spies: {
    readonly openSession: ReturnType<typeof vi.fn>
    readonly startSession: ReturnType<typeof vi.fn>
    readonly connectWorkspace: ReturnType<typeof vi.fn>
    readonly archiveSession: ReturnType<typeof vi.fn>
    readonly unarchiveSession: ReturnType<typeof vi.fn>
    readonly pinSession: ReturnType<typeof vi.fn>
    readonly unpinSession: ReturnType<typeof vi.fn>
    readonly forkSession: ReturnType<typeof vi.fn>
    readonly archiveAllSessions: ReturnType<typeof vi.fn>
    readonly pickDirectory: ReturnType<typeof vi.fn>
    readonly createWorkspace: ReturnType<typeof vi.fn>
    readonly renameWorkspace: ReturnType<typeof vi.fn>
    readonly deleteWorkspace: ReturnType<typeof vi.fn>
    readonly searchSessions: ReturnType<typeof vi.fn>
    readonly refreshSessions: ReturnType<typeof vi.fn>
  }
  disposeAll(): void
}

export function translate(lang: "zh" | "en" = "zh"): Translate {
  const dict: Readonly<Record<string, string>> = lang === "en" ? en : zh
  return (key, params) => {
    const template = dict[key] ?? key
    return template.replace(/\{(\w+)\}/g, (_match: string, name: string) => {
      if (params !== undefined && Object.prototype.hasOwnProperty.call(params, name)) return String(params[name])
      return `{${name}}`
    })
  }
}

export function sessionFixture(
  id: string,
  title: string,
  updatedAt: number,
  extra: Partial<SessionSummaryLike> = {},
): SessionSummaryLike {
  return { id, title, running: false, blank: false, updatedAt, ...extra }
}

export function sessionList(...sessions: SessionSummaryLike[]): SessionListLike {
  return {
    ids: sessions.map(session => session.id),
    byId: Object.fromEntries(sessions.map(session => [session.id, session])),
    projectionsBySession: {},
  }
}

export function workspaceFixture(
  workspaceId: string,
  title: string,
  sessionIds: readonly string[],
  path: string = `/repo/${workspaceId}`,
): WorkspaceLike {
  return { workspaceId, path, title, sessionIds }
}

export function workspaceSnapshot(
  items: readonly WorkspaceLike[],
  extra: Partial<WorkspaceSnapshotLike> = {},
): WorkspaceSnapshotLike {
  return { items, archivedSessionIds: [], pinnedSessionIds: [], state: "ready", phase: "ready", error: null, ...extra }
}

export function viewFixture(extra: Partial<ViewState> = {}): ViewState {
  return { ...DEFAULT_VIEW_STATE, ...extra }
}

export function emptyStatuses(): ReadonlyMap<string, SessionStatusLike> {
  return new Map<string, SessionStatusLike>()
}

export function selectorHook<T>(value: T): SnapshotSelectorHook<T> {
  return <S,>(selector: (snapshot: T) => S) => selector(value)
}

export function createActions(): BrowserActions {
  return {
    createGroup: vi.fn(async () => false),
    renameGroup: vi.fn(async () => false),
    deleteGroup: vi.fn(async () => false),
    moveGroup: vi.fn(async () => false),
    assignSession: vi.fn(async () => false),
    placeSession: vi.fn(async () => false),
    retry: vi.fn(),
    openSession: vi.fn(),
    startSession: vi.fn(),
    createSessionInGroup: vi.fn(async () => {}),
    addWorkspace: vi.fn(async () => {}),
    renameWorkspace: vi.fn(async () => false),
    deleteWorkspace: vi.fn(async () => false),
    archiveSession: vi.fn(async () => {}),
    unarchiveSession: vi.fn(async () => {}),
    pinSession: vi.fn(async () => {}),
    unpinSession: vi.fn(async () => {}),
    archiveAllSessions: vi.fn(async () => {}),
    requestDeleteSession: vi.fn(),
    closeDeleteSession: vi.fn(),
    confirmDeleteSession: vi.fn(async () => {}),
    searchSessions: vi.fn(async () => ({ items: [], hasMore: false })),
    searchResultLimit: 20,
    openSessionMenu: vi.fn(),
    openWorkspaceMenu: vi.fn(),
    openGroupMenu: vi.fn(),
    openFilterMenu: vi.fn(),
    requestNewGroup: vi.fn(),
    requestRenameGroup: vi.fn(),
    closeNewGroup: vi.fn(),
    closeGroupRename: vi.fn(),
    requestRenameWorkspace: vi.fn(),
    requestDeleteWorkspace: vi.fn(),
    closeWorkspaceEditors: vi.fn(),
    clearActionError: vi.fn(),
    toggleWorkspaceExpanded: vi.fn(),
    toggleGroupCollapsed: vi.fn(),
    toggleUngroupedCollapsed: vi.fn(),
    setWatermark: vi.fn(),
    setArchivedFilter: vi.fn(),
    setAllExpanded: vi.fn(),
  }
}

export function createFakeContext(): FakeContext {
  const effects: Array<() => void> = []
  const slotRegistrations: RecordedSlotRegistration[] = []
  const injectedSlotKeys: string[] = []
  const menuContributions: RecordedMenuContribution[] = []
  const openedMenus: Array<{ readonly target: OpenMenuTarget; readonly point: Point }> = []
  const registeredLocales: Array<{ readonly ns: string; readonly dictionaries: unknown }> = []
  const openSession = vi.fn()
  const startSession = vi.fn()
  const connectWorkspace = vi.fn(async () => "session-new")
  const archiveSession = vi.fn(async () => {})
  const unarchiveSession = vi.fn(async () => {})
  const pinSession = vi.fn(async () => {})
  const unpinSession = vi.fn(async () => {})
  const forkSession = vi.fn(async (_sessionId: string, onCreated?: (childId: string) => void) => {
    const childId = "session-fork"
    onCreated?.(childId)
    return childId
  })
  const archiveAllSessions = vi.fn(async () => [] as readonly string[])
  const pickDirectory = vi.fn(async () => null as string | null)
  const createWorkspace = vi.fn(async () => undefined)
  const renameWorkspace = vi.fn(async () => undefined)
  const deleteWorkspace = vi.fn(async () => undefined)
  const searchSessions = vi.fn(async () => ({ ok: true, value: { items: [], hasMore: false } }))
  const refreshSessions = vi.fn(async () => {})
  const sessionsList = new SnapshotStore<SessionListLike>({ ids: [], byId: {} })
  const list = new SnapshotStore<WorkspaceSnapshotLike>(workspaceSnapshot([]))
  const t = translate()
  const locale: LocaleService = {
    register(ns, dictionaries) {
      registeredLocales.push({ ns, dictionaries })
      return () => {}
    },
    bind(_ns) { return t },
  }
  const slots: SlotsService = {
    inject(key, callback) {
      injectedSlotKeys.push(key)
      const result = callback()
      if (typeof result === "function") effects.push(result)
      else for (const dispose of result) effects.push(dispose)
      return () => {}
    },
    register(options, component) {
      slotRegistrations.push({ options, component })
      return () => {}
    },
  }
  const ctx: ClientContext = {
    effect(callback, _label) {
      const cleanup = callback()
      if (typeof cleanup === "function") effects.push(cleanup)
      return () => { if (typeof cleanup === "function") cleanup() }
    },
    slots,
    locale,
    uiWorkspace: {
      openSession,
      startSession,
      connectWorkspace,
      archiveSession,
      unarchiveSession,
      pinSession,
      unpinSession,
      forkSession,
      archiveAllSessions,
      pickDirectory,
    },
    contextMenus: {
      register<T>(contribution: MenuContributionLike<T>): () => void {
        menuContributions.push({
          id: contribution.id,
          target: contribution.target,
          order: contribution.order,
          resolve: (target, signal) => contribution.resolve(target as T, signal ?? new AbortController().signal),
          ...(contribution.observe === undefined ? {} : {
            observe: (target: unknown) => contribution.observe!(target as T),
          }),
        })
        return () => {}
      },
      open(target, point) { openedMenus.push({ target, point }) },
      notify: vi.fn(),
    },
    workspaces: {
      list,
      create: createWorkspace,
      rename: renameWorkspace,
      delete: deleteWorkspace,
    },
    sessions: {
      searchResultLimit: 20,
      list: sessionsList,
      search: searchSessions,
      refresh: refreshSessions,
    },
  }
  return {
    ctx, effects, slotRegistrations, injectedSlotKeys, menuContributions, openedMenus, registeredLocales, workspaceList: list, sessionsList,
    spies: {
      openSession, startSession, connectWorkspace, archiveSession, unarchiveSession, pinSession, unpinSession, forkSession, archiveAllSessions, pickDirectory,
      createWorkspace, renameWorkspace, deleteWorkspace, searchSessions, refreshSessions,
    },
    disposeAll() {
      for (const cleanup of [...effects].reverse()) cleanup()
      effects.length = 0
    },
  }
}
