/** Minimal observable snapshot store plus the editor/error state shared with menus. */

export interface SnapshotSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export class SnapshotStore<T> implements SnapshotSource<T> {
  private snapshot: T
  private readonly listeners = new Set<() => void>()

  constructor(initial: T) {
    this.snapshot = initial
  }

  getSnapshot = (): T => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  set(next: T): void {
    if (Object.is(next, this.snapshot)) return
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }

  update(change: (current: T) => T): void {
    this.set(change(this.snapshot))
  }
}

/** Transient browser-owned editor and action-failure state. */
export interface UiState {
  readonly pendingNewGroupWorkspaceId: string | null
  readonly pendingRenameGroup: {
    readonly workspaceId: string
    readonly groupId: string
    readonly name: string
  } | null
  readonly pendingRenameWorkspaceId: string | null
  readonly pendingDeleteWorkspaceId: string | null
  readonly pendingDeleteSession: { readonly sessionId: string; readonly title: string } | null
  readonly actionError: string | null
}

export const INITIAL_UI_STATE: UiState = {
  pendingNewGroupWorkspaceId: null,
  pendingRenameGroup: null,
  pendingRenameWorkspaceId: null,
  pendingDeleteWorkspaceId: null,
  pendingDeleteSession: null,
  actionError: null,
}

/** @param error - thrown value from a browser action. @returns a displayable message. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
