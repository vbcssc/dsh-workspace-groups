/** Structural client interfaces: the runtime Cordis context, injected face and slot props. */
import type { SnapshotSource, UiState } from "./ui-store.ts"
import type { ArchivedFilter, ViewState } from "./view-store.ts"
import type { GroupControllerSnapshot } from "./controller.ts"
import type { Translate } from "./time.ts"
import type {
  SearchContent, SessionListLike, SessionStatusLike, WorkspaceSetLike,
} from "./tree.ts"

export type SnapshotSelectorHook<T> = <S>(selector: (snapshot: T) => S, equal?: (left: S, right: S) => boolean) => S

export interface Point {
  readonly x: number
  readonly y: number
}

export interface WorkspaceSnapshotLike extends WorkspaceSetLike {
  readonly state: string
  readonly phase: string
  readonly error: unknown
}

export interface SessionSearchResult {
  readonly ok: boolean
  readonly value?: SearchContent
  readonly error?: { readonly message: string; readonly code?: string }
}

export interface SessionsService {
  readonly searchResultLimit: number
  readonly list?: SnapshotSource<SessionListLike> | undefined
  search(query: string, signal: AbortSignal): Promise<SessionSearchResult>
  refresh?(): Promise<void>
}

export interface WorkspacesService {
  readonly list: SnapshotSource<WorkspaceSnapshotLike>
  create(input: { readonly path: string }): Promise<unknown>
  rename(workspaceId: string, title: string): Promise<unknown>
  delete(workspaceId: string): Promise<void>
}

export interface UiWorkspaceService {
  openSession(target: string): void
  startSession(workspaceId?: string): void
  connectWorkspace(workspaceId: string): Promise<string>
  archiveSession(sessionId: string, options?: { readonly stopActivity?: boolean }): Promise<void>
  unarchiveSession(sessionId: string): Promise<void>
  pinSession(sessionId: string): Promise<void>
  unpinSession(sessionId: string): Promise<void>
  /** Present on current DSH clients; absent on older injectors. */
  forkSession?(sessionId: string, onCreated?: (childId: string) => void, options?: { readonly allowMigration?: boolean; readonly atSeq?: number }): Promise<string>
  archiveAllSessions(workspaceId: string): Promise<readonly string[]>
  pickDirectory(): Promise<string | null>
}

export interface SessionMenuTargetValue {
  readonly sessionId: string
  readonly displayTitle: string
}

export interface WorkspaceMenuTargetValue {
  readonly workspaceId: string
  readonly path: string
  readonly displayTitle: string
}

export interface GroupMenuTargetValue {
  readonly workspaceId: string
  readonly groupId: string
  readonly name: string
}

export interface FilterMenuTargetValue {
  readonly current: ArchivedFilter
}

export type OpenMenuTarget =
  | { readonly kind: "session"; readonly value: SessionMenuTargetValue }
  | { readonly kind: "workspaceGroups.workspace"; readonly value: WorkspaceMenuTargetValue }
  | { readonly kind: "workspaceGroups.group"; readonly value: GroupMenuTargetValue }
  | { readonly kind: "workspaceGroups.filter"; readonly value: FilterMenuTargetValue }

export interface MenuActionLike {
  readonly id: string
  readonly label: string
  readonly icon?: { readonly key: string }
  readonly disabled?: boolean
  readonly danger?: boolean
  readonly separatorBefore?: boolean
  readonly afterContent?: boolean
  readonly children?: readonly MenuActionLike[]
  readonly run?: () => void | Promise<void>
}

export interface MenuContributionLike<T> {
  readonly id: string
  readonly target: string
  readonly order: number
  readonly observe?: (target: T) => readonly SnapshotSource<unknown>[]
  readonly resolve: (target: T, signal: AbortSignal) => readonly MenuActionLike[] | Promise<readonly MenuActionLike[]>
}

export interface ContextMenusService {
  register<T>(contribution: MenuContributionLike<T>): () => void
  open(target: OpenMenuTarget, point: Point): void
  notify(text: string, success?: boolean): void
}

export interface SlotsService {
  inject(key: string, callback: () => (() => void) | Iterable<() => void>): () => void
  register(options: {
    readonly name: string
    readonly key?: string
    readonly priority?: number
    readonly locale?: string
    readonly inject?: () => object
  }, component: unknown): () => void
}

export interface LocaleService {
  register(ns: string, dictionaries: Readonly<Record<string, Readonly<Record<string, string>>>>): () => void
  bind(ns: string): Translate
}

export interface ClientContext {
  effect(callback: () => (() => void) | void, label?: string): () => void
  readonly slots: SlotsService
  readonly locale: LocaleService
  readonly uiWorkspace: UiWorkspaceService
  readonly contextMenus: ContextMenusService
  readonly workspaces: WorkspacesService
  readonly sessions: SessionsService
}

/** Imperative browser actions injected into the slot component. */
export interface BrowserActions {
  createGroup(workspaceId: string, name: string): Promise<boolean>
  renameGroup(workspaceId: string, groupId: string, name: string): Promise<boolean>
  deleteGroup(workspaceId: string, groupId: string): Promise<boolean>
  moveGroup(workspaceId: string, groupId: string, toIndex: number): Promise<boolean>
  assignSession(workspaceId: string, sessionId: string, groupId: string | null): Promise<boolean>
  placeSession(workspaceId: string, sessionId: string, groupId: string | null, order: readonly string[]): Promise<boolean>
  retry(): void
  openSession(sessionId: string, archived: boolean): void
  startSession(workspaceId: string): void
  createSessionInGroup(workspaceId: string, groupId: string): Promise<void>
  addWorkspace(): Promise<void>
  renameWorkspace(workspaceId: string, name: string): Promise<boolean>
  deleteWorkspace(workspaceId: string): Promise<boolean>
  archiveSession(sessionId: string): Promise<void>
  unarchiveSession(sessionId: string): Promise<void>
  pinSession(sessionId: string): Promise<void>
  unpinSession(sessionId: string): Promise<void>
  archiveAllSessions(workspaceId: string): Promise<void>
  requestDeleteSession(sessionId: string, title: string): void
  closeDeleteSession(): void
  confirmDeleteSession(): Promise<void>
  searchSessions(query: string, signal: AbortSignal): Promise<SearchContent>
  readonly searchResultLimit: number
  openSessionMenu(sessionId: string, displayTitle: string, point: Point): void
  openWorkspaceMenu(workspaceId: string, point: Point): void
  openGroupMenu(workspaceId: string, groupId: string, name: string, point: Point): void
  openFilterMenu(point: Point): void
  requestNewGroup(workspaceId: string): void
  requestRenameGroup(workspaceId: string, groupId: string, name: string): void
  closeNewGroup(): void
  closeGroupRename(): void
  requestRenameWorkspace(workspaceId: string): void
  requestDeleteWorkspace(workspaceId: string): void
  closeWorkspaceEditors(): void
  clearActionError(): void
  toggleWorkspaceExpanded(workspaceId: string): void
  toggleGroupCollapsed(groupId: string): void
  toggleUngroupedCollapsed(sectionKey: string): void
  setWatermark(sectionKey: string, value: number): void
  setArchivedFilter(filter: ArchivedFilter): void
  setAllExpanded(expanded: boolean): void
}

/** Composed props the renderer hands the `sidebar.workspaces` occupant. */
export interface BrowserProps {
  readonly wide: boolean
  readonly expandSidebar: () => void
  readonly useSectionScroller: () => { readonly bindScrollerRef: (element: HTMLElement | null) => void }
  readonly useSessions: SnapshotSelectorHook<SessionListLike>
  readonly useSessionStatus: SnapshotSelectorHook<ReadonlyMap<string, SessionStatusLike>>
  readonly useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshotLike>
  readonly t: Translate
  readonly actions: BrowserActions
  readonly useGroups: SnapshotSelectorHook<GroupControllerSnapshot>
  readonly useView: SnapshotSelectorHook<ViewState>
  readonly useUi: SnapshotSelectorHook<UiState>
}
