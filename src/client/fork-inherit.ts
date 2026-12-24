/**
 * Fork inheritance: a forked conversation joins the section that holds its
 * source. The Host persists the placement through the ordinary session.place
 * command once the fork resolves, because an ordinary fork carries no source
 * id in its own session header.
 */
import type { GroupState } from "../protocol.ts"
import { deriveTree, type SessionListLike, type SessionStatusLike, type WorkspaceSetLike } from "./tree.ts"
import type { ViewState } from "./view-store.ts"
import type { UiWorkspaceService } from "./contract.ts"

/** Where a freshly forked session belongs once its fork resolves. */
export interface ForkPlacement {
  readonly workspaceId: string
  readonly groupId: string | null
  /** Child first, then the destination section in its current display order. */
  readonly order: readonly string[]
}

export interface ForkPlacementInput {
  readonly sourceSessionId: string
  readonly childSessionId: string
  readonly list: SessionListLike
  readonly workspaceSet: WorkspaceSetLike
  readonly groups: GroupState
  readonly view: ViewState
  readonly statuses?: ReadonlyMap<string, SessionStatusLike> | undefined
}

/**
 * Plan the placement of a fork child in its source section, at the front.
 * A grouped source names the destination group; an ungrouped source targets
 * that workspace's ungrouped bucket. The source workspace is the one whose
 * listed sessions or stored group membership contain the source.
 * @param input - fork ids plus the current Host and browser snapshots.
 * @returns the destination and its display order with the child first, or null when the source has no place to inherit.
 */
export function planForkPlacement(input: ForkPlacementInput): ForkPlacement | null {
  const { sourceSessionId, childSessionId, list, workspaceSet, groups, view } = input
  if (sourceSessionId === childSessionId) return null
  const listedWorkspace = workspaceSet.items.find(workspace => workspace.sessionIds.includes(sourceSessionId))
  const storedWorkspaceId = Object.keys(groups.workspaces)
    .find(workspaceId => groups.workspaces[workspaceId]?.groups.some(group => group.sessionIds.includes(sourceSessionId)))
  const workspaceId = listedWorkspace?.workspaceId ?? storedWorkspaceId
  if (workspaceId === undefined) return null
  const storedWorkspace = groups.workspaces[workspaceId]
  const group = storedWorkspace?.groups.find(candidate => candidate.sessionIds.includes(sourceSessionId))
  const groupId = group?.id ?? null
  const expandedView: ViewState = {
    ...view,
    workspaceExpanded: { ...view.workspaceExpanded, [workspaceId]: true },
    archivedFilter: "show",
  }
  const tree = deriveTree({
    list, workspaceSet, statuses: input.statuses ?? new Map(), groups, view: expandedView,
  })
  const node = tree.workspaces.find(workspace => workspace.workspaceId === workspaceId)
  if (node === undefined) return null
  const section = groupId === null
    ? node.ungrouped
    : node.sections.find(candidate => candidate.groupId === groupId) ?? null
  if (section === null) return null
  const members = section.memberIds.filter(id => id !== childSessionId)
  return { workspaceId, groupId, order: [childSessionId, ...members] }
}

/**
 * Wrap uiWorkspace.forkSession so a successful fork reports its source and
 * child while the caller still receives the original child id and errors.
 * The wrapper never rejects because inheritance failed.
 * @param ui - injected uiWorkspace service; its forkSession is shadowed until cleanup.
 * @param onForked - receives the source and child ids after the fork resolved.
 * @param onError - reports an inheritance failure or an unavailable wrapper.
 * @returns restore function that removes the wrapper.
 */
export function installForkInheritance(
  ui: UiWorkspaceService,
  onForked: (sourceSessionId: string, childSessionId: string) => Promise<void>,
  onError?: (error: unknown) => void,
): () => void {
  const original = ui.forkSession
  if (typeof original !== "function") return () => {}
  const hadOwn = Object.prototype.hasOwnProperty.call(ui, "forkSession")
  const wrapped = async (
    sessionId: string,
    onCreated?: (childId: string) => void,
    options?: { readonly allowMigration?: boolean; readonly atSeq?: number },
  ): Promise<string> => {
    const childId = await original.call(ui, sessionId, onCreated, options)
    try {
      await onForked(sessionId, childId)
    } catch (error) {
      onError?.(error)
    }
    return childId
  }
  try {
    ui.forkSession = wrapped
  } catch (error) {
    onError?.(error)
    return () => {}
  }
  return () => {
    if (hadOwn) ui.forkSession = original
    else delete ui.forkSession
  }
}
