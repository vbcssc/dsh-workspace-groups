/**
 * Shared wire protocol between the Host store and the browser half: the
 * persisted state document, the command set, strict command validation, and
 * the pure reducer both apply.
 */

export const GROUP_STATE_PATH = "/api/workspace-groups/state"
export const GROUP_COMMANDS_PATH = "/api/workspace-groups/commands"
export const SESSION_RELEASE_PATH = "/api/workspace-groups/sessions/release"
export const GROUP_STATE_VERSION = 1 as const
export const GROUP_NAME_MAX_LENGTH = 80

/** One group inside a Workspace; array order on the workspace is display order. */
export interface GroupRecord {
  readonly id: string
  readonly name: string
  /** Sessions assigned to this group; membership in one group is unique per workspace. */
  readonly sessionIds: readonly string[]
  /** Manual display order of this group's sessions; absent until a drop records one. */
  readonly order?: readonly string[]
  /** Host time (epoch ms) when `order` was last authored; user-message promotions after it lift rows above the saved order. */
  readonly orderAt?: number
}

export interface WorkspaceGroupsState {
  readonly groups: readonly GroupRecord[]
  /** Manual display order of ungrouped sessions; absent until a drop records one. */
  readonly ungroupedOrder?: readonly string[]
  /** Host time (epoch ms) when `ungroupedOrder` was last authored; user-message promotions after it lift rows above the saved order. */
  readonly ungroupedOrderAt?: number
  /** Host times (epoch ms) of user-message promotions not yet superseded by a manual drop. */
  readonly promoted?: Readonly<Record<string, number>>
}

/** The complete persisted document. */
export interface GroupState {
  readonly version: typeof GROUP_STATE_VERSION
  readonly revision: number
  readonly workspaces: Readonly<Record<string, WorkspaceGroupsState>>
}

/** Commands the browser sends; every one is applied atomically by the Host. */
export type GroupCommand =
  | { readonly type: "group.create"; readonly workspaceId: string; readonly name: string }
  | { readonly type: "group.rename"; readonly workspaceId: string; readonly groupId: string; readonly name: string }
  | { readonly type: "group.delete"; readonly workspaceId: string; readonly groupId: string }
  | { readonly type: "group.move"; readonly workspaceId: string; readonly groupId: string; readonly toIndex: number }
  | { readonly type: "session.assign"; readonly workspaceId: string; readonly sessionId: string; readonly groupId: string | null }
  | {
    readonly type: "session.place"
    readonly workspaceId: string
    readonly sessionId: string
    readonly groupId: string | null
    readonly order: readonly string[]
  }
  | { readonly type: "session.promote"; readonly workspaceId: string; readonly sessionId: string }
  | { readonly type: "session.remove"; readonly sessionId: string }

export type GroupErrorCode = "invalid" | "unknown_workspace" | "unknown_group"

/** A refused command with a stable code the route maps to HTTP 400. */
export class GroupError extends Error {
  override readonly name = "GroupError"
  constructor(readonly code: GroupErrorCode, message: string) {
    super(message)
  }
}

/** @returns a fresh empty state document. */
export function emptyState(): GroupState {
  return { version: GROUP_STATE_VERSION, revision: 0, workspaces: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0
}

function parseOrderIds(raw: unknown, allowed?: ReadonlySet<string>): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const ids: string[] = []
  for (const value of raw) {
    if (!isNonEmptyString(value) || seen.has(value)) continue
    if (allowed !== undefined && !allowed.has(value)) continue
    seen.add(value)
    ids.push(value)
  }
  return ids
}

function parseOrderTimestamp(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : undefined
}

function parsePromotions(raw: unknown): Record<string, number> | undefined {
  if (!isRecord(raw)) return undefined
  const promoted: Record<string, number> = {}
  for (const [sessionId, rawTime] of Object.entries(raw)) {
    if (!isNonEmptyString(sessionId)) continue
    const at = parseOrderTimestamp(rawTime)
    if (at !== undefined) promoted[sessionId] = at
  }
  return Object.keys(promoted).length === 0 ? undefined : promoted
}

function dedupeOrder(order: readonly string[] | undefined): string[] | undefined {
  if (order === undefined) return undefined
  const seen = new Set<string>()
  const ids: string[] = []
  for (const id of order) {
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** Drop promotion entries that no longer apply; returns the same map when every entry stays. */
function filterPromotions(
  promoted: Readonly<Record<string, number>> | undefined,
  keep: (sessionId: string) => boolean,
): Readonly<Record<string, number>> | undefined {
  if (promoted === undefined) return undefined
  const entries = Object.entries(promoted).filter(([sessionId]) => keep(sessionId))
  if (entries.length === Object.keys(promoted).length) return promoted
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

/**
 * Trim and validate a user-entered group name.
 * @param raw - the submitted name.
 * @returns the normalized name.
 * @throws {GroupError} code 'invalid' when empty or too long.
 */
export function normalizeGroupName(raw: string): string {
  const name = raw.trim()
  if (name.length === 0) throw new GroupError("invalid", "group name must not be empty")
  if (name.length > GROUP_NAME_MAX_LENGTH) {
    throw new GroupError("invalid", `group name must be at most ${GROUP_NAME_MAX_LENGTH} characters`)
  }
  return name
}

/**
 * Validate a persisted document. Malformed groups are dropped individually so
 * one damaged row does not cost the whole file; a malformed root returns null.
 * @param raw - parsed JSON of unknown provenance.
 * @returns the normalized state, or null when the root is unusable.
 */
export function parseState(raw: unknown): GroupState | null {
  if (!isRecord(raw)) return null
  if (raw["version"] !== GROUP_STATE_VERSION) return null
  const revision = raw["revision"]
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null
  if (!isRecord(raw["workspaces"])) return null
  const workspaces: Record<string, WorkspaceGroupsState> = {}
  for (const [workspaceId, workspaceRaw] of Object.entries(raw["workspaces"])) {
    if (workspaceId === "" || !isRecord(workspaceRaw)) return null
    const groupsRaw = workspaceRaw["groups"]
    if (!Array.isArray(groupsRaw)) return null
    const seenGroupIds = new Set<string>()
    const seenSessions = new Set<string>()
    const groups: GroupRecord[] = []
    for (const groupRaw of groupsRaw) {
      if (!isRecord(groupRaw)) continue
      const id = groupRaw["id"]
      const name = groupRaw["name"]
      const sessionIdsRaw = groupRaw["sessionIds"]
      if (!isNonEmptyString(id) || typeof name !== "string" || !Array.isArray(sessionIdsRaw)) continue
      const trimmed = name.trim().slice(0, GROUP_NAME_MAX_LENGTH)
      if (trimmed.length === 0 || seenGroupIds.has(id)) continue
      seenGroupIds.add(id)
      const sessionIds: string[] = []
      for (const sessionId of sessionIdsRaw) {
        if (!isNonEmptyString(sessionId) || seenSessions.has(sessionId)) continue
        seenSessions.add(sessionId)
        sessionIds.push(sessionId)
      }
      const order = parseOrderIds(groupRaw["order"], new Set(sessionIds))
      const orderAt = order === undefined ? undefined : parseOrderTimestamp(groupRaw["orderAt"])
      groups.push({
        id, name: trimmed, sessionIds,
        ...(order === undefined ? {} : { order }),
        ...(orderAt === undefined ? {} : { orderAt }),
      })
    }
    const ungroupedOrder = parseOrderIds(workspaceRaw["ungroupedOrder"])
    const ungroupedOrderAt = ungroupedOrder === undefined ? undefined : parseOrderTimestamp(workspaceRaw["ungroupedOrderAt"])
    const promoted = parsePromotions(workspaceRaw["promoted"])
    workspaces[workspaceId] = {
      groups,
      ...(ungroupedOrder === undefined ? {} : { ungroupedOrder }),
      ...(ungroupedOrderAt === undefined ? {} : { ungroupedOrderAt }),
      ...(promoted === undefined ? {} : { promoted }),
    }
  }
  return { version: GROUP_STATE_VERSION, revision, workspaces }
}

function requireField(record: Record<string, unknown>, field: string): string {
  const value = record[field]
  if (!isNonEmptyString(value)) throw new GroupError("invalid", `command.${field} must be a non-empty string`)
  return value
}

/**
 * Validate one command object from the wire.
 * @param raw - parsed JSON command.
 * @returns the typed command.
 * @throws {GroupError} code 'invalid' for any shape mismatch.
 */
export function parseCommand(raw: unknown): GroupCommand {
  if (!isRecord(raw)) throw new GroupError("invalid", "command must be an object")
  const type = raw["type"]
  switch (type) {
    case "group.create": {
      const workspaceId = requireField(raw, "workspaceId")
      if (typeof raw["name"] !== "string") throw new GroupError("invalid", "command.name must be a string")
      return { type, workspaceId, name: raw["name"] }
    }
    case "group.rename": {
      const workspaceId = requireField(raw, "workspaceId")
      const groupId = requireField(raw, "groupId")
      if (typeof raw["name"] !== "string") throw new GroupError("invalid", "command.name must be a string")
      return { type, workspaceId, groupId, name: raw["name"] }
    }
    case "group.delete": {
      const workspaceId = requireField(raw, "workspaceId")
      const groupId = requireField(raw, "groupId")
      return { type, workspaceId, groupId }
    }
    case "group.move": {
      const workspaceId = requireField(raw, "workspaceId")
      const groupId = requireField(raw, "groupId")
      const toIndex = raw["toIndex"]
      if (typeof toIndex !== "number" || !Number.isInteger(toIndex)) {
        throw new GroupError("invalid", "command.toIndex must be an integer")
      }
      return { type, workspaceId, groupId, toIndex }
    }
    case "session.assign": {
      const workspaceId = requireField(raw, "workspaceId")
      const sessionId = requireField(raw, "sessionId")
      const groupIdRaw = raw["groupId"]
      if (groupIdRaw !== null && !isNonEmptyString(groupIdRaw)) {
        throw new GroupError("invalid", "command.groupId must be null or a non-empty string")
      }
      return { type, workspaceId, sessionId, groupId: groupIdRaw }
    }
    case "session.place": {
      const workspaceId = requireField(raw, "workspaceId")
      const sessionId = requireField(raw, "sessionId")
      const groupIdRaw = raw["groupId"]
      if (groupIdRaw !== null && !isNonEmptyString(groupIdRaw)) {
        throw new GroupError("invalid", "command.groupId must be null or a non-empty string")
      }
      const orderRaw = raw["order"]
      if (!Array.isArray(orderRaw)) throw new GroupError("invalid", "command.order must be an array of strings")
      const order: string[] = []
      for (const entry of orderRaw) {
        if (!isNonEmptyString(entry)) throw new GroupError("invalid", "command.order must contain non-empty strings")
        order.push(entry)
      }
      return { type, workspaceId, sessionId, groupId: groupIdRaw, order }
    }
    case "session.promote": {
      const workspaceId = requireField(raw, "workspaceId")
      const sessionId = requireField(raw, "sessionId")
      return { type, workspaceId, sessionId }
    }
    case "session.remove": {
      const sessionId = requireField(raw, "sessionId")
      return { type, sessionId }
    }
    default:
      throw new GroupError("invalid", `unknown command type: ${String(type)}`)
  }
}

/**
 * Validate a POST body of the shape `{ command }`.
 * @param raw - parsed JSON body.
 * @returns the typed command.
 */
export function parseCommandRequest(raw: unknown): GroupCommand {
  if (!isRecord(raw)) throw new GroupError("invalid", "body must be an object")
  return parseCommand(raw["command"])
}

/**
 * Apply one command to a state snapshot and return the next state.
 * @param state - current state; never mutated.
 * @param command - validated command.
 * @param newGroupId - id factory for group.create.
 * @param now - clock used when saving or prepending a manual order.
 * @returns the next state with revision incremented.
 * @throws {GroupError} with semantic refusal codes.
 */
export function reduce(state: GroupState, command: GroupCommand, newGroupId: () => string, now: () => number = Date.now): GroupState {
  const workspaces: Record<string, WorkspaceGroupsState> = { ...state.workspaces }
  const workspaceOf = (workspaceId: string): WorkspaceGroupsState => {
    const workspace = workspaces[workspaceId]
    if (workspace === undefined) throw new GroupError("unknown_workspace", `unknown workspace: ${workspaceId}`)
    return workspace
  }
  const indexOfGroup = (groups: readonly GroupRecord[], groupId: string): number => {
    const index = groups.findIndex(group => group.id === groupId)
    if (index === -1) throw new GroupError("unknown_group", `unknown group: ${groupId}`)
    return index
  }

  switch (command.type) {
    case "group.create": {
      const name = normalizeGroupName(command.name)
      const workspace = workspaces[command.workspaceId] ?? { groups: [] }
      workspaces[command.workspaceId] = {
        ...workspace,
        groups: [...workspace.groups, { id: newGroupId(), name, sessionIds: [] }],
      }
      break
    }
    case "group.rename": {
      const name = normalizeGroupName(command.name)
      const workspace = workspaceOf(command.workspaceId)
      const index = indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.map((group, i) => (i === index ? { ...group, name } : group))
      workspaces[command.workspaceId] = { ...workspace, groups }
      break
    }
    case "group.delete": {
      const workspace = workspaceOf(command.workspaceId)
      const index = indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.filter((_, i) => i !== index)
      if (groups.length === 0) delete workspaces[command.workspaceId]
      else workspaces[command.workspaceId] = { ...workspace, groups }
      break
    }
    case "group.move": {
      const workspace = workspaceOf(command.workspaceId)
      if (!Number.isInteger(command.toIndex)) throw new GroupError("invalid", "command.toIndex must be an integer")
      const index = indexOfGroup(workspace.groups, command.groupId)
      const moved = workspace.groups[index]
      if (moved === undefined) throw new GroupError("unknown_group", `unknown group: ${command.groupId}`)
      const rest = workspace.groups.filter((_, i) => i !== index)
      const to = Math.min(Math.max(command.toIndex, 0), rest.length)
      rest.splice(to, 0, moved)
      workspaces[command.workspaceId] = { ...workspace, groups: rest }
      break
    }
    case "session.assign": {
      const workspace = workspaceOf(command.workspaceId)
      if (command.groupId !== null) indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.map(group => {
        const sessionIds = group.sessionIds.filter(id => id !== command.sessionId)
        const order = group.order?.filter(id => id !== command.sessionId)
        return { ...group, sessionIds, ...(order === undefined ? {} : { order }) }
      })
      let promoted = filterPromotions(workspace.promoted, id => id !== command.sessionId)
      if (command.groupId !== null) {
        const target = groups.find(group => group.id === command.groupId)
        if (target === undefined) throw new GroupError("unknown_group", `unknown group: ${command.groupId}`)
        target.sessionIds = [...target.sessionIds, command.sessionId]
        // A newly assigned session is a fresh arrival: lead the saved order so it is not buried under older manual positions.
        if (target.order !== undefined) {
          target.order = [command.sessionId, ...target.order]
          target.orderAt = now()
          const members = new Set(target.sessionIds)
          promoted = filterPromotions(promoted, id => !members.has(id))
        }
      }
      const filteredUngroupedOrder = workspace.ungroupedOrder?.filter(id => id !== command.sessionId)
      const ungroupedOrder = filteredUngroupedOrder === undefined
        ? undefined
        : command.groupId === null ? [command.sessionId, ...filteredUngroupedOrder] : filteredUngroupedOrder
      let ungroupedOrderAt = ungroupedOrder === undefined ? undefined : workspace.ungroupedOrderAt
      if (ungroupedOrder !== undefined && command.groupId === null) {
        ungroupedOrderAt = now()
        const grouped = new Set(groups.flatMap(group => group.sessionIds))
        promoted = filterPromotions(promoted, id => grouped.has(id))
      }
      workspaces[command.workspaceId] = {
        groups,
        ...(ungroupedOrder === undefined ? {} : { ungroupedOrder }),
        ...(ungroupedOrderAt === undefined ? {} : { ungroupedOrderAt }),
        ...(promoted === undefined ? {} : { promoted }),
      }
      break
    }
    case "session.place": {
      const workspace = workspaceOf(command.workspaceId)
      if (command.groupId !== null) indexOfGroup(workspace.groups, command.groupId)
      const placedAt = now()
      const deduped = dedupeOrder(command.order) ?? []
      const requested = deduped.includes(command.sessionId) ? deduped : [...deduped, command.sessionId]
      const groups = workspace.groups.map(group => {
        const sessionIds = group.sessionIds.includes(command.sessionId)
          ? group.sessionIds.filter(id => id !== command.sessionId)
          : group.sessionIds
        if (command.groupId === group.id) {
          const nextSessionIds = [...sessionIds, command.sessionId]
          const members = new Set(nextSessionIds)
          const accepted = requested.filter(id => members.has(id))
          const order = [...accepted, ...nextSessionIds.filter(id => !accepted.includes(id))]
          return { ...group, sessionIds: nextSessionIds, order, orderAt: placedAt }
        }
        const order = group.order?.filter(id => id !== command.sessionId)
        return {
          ...group,
          sessionIds,
          ...(order === undefined ? {} : { order }),
        }
      })
      const ungroupedOrder = command.groupId === null
        ? requested
        : workspace.ungroupedOrder?.filter(id => id !== command.sessionId)
      const ungroupedOrderAt = ungroupedOrder === undefined
        ? undefined
        : command.groupId === null ? placedAt : workspace.ungroupedOrderAt
      let promoted = filterPromotions(workspace.promoted, id => id !== command.sessionId)
      if (command.groupId !== null) {
        // The drop saved the target section's current display order, including any rows a user message had lifted.
        const placedGroup = groups.find(group => group.id === command.groupId)
        const members = new Set(placedGroup?.sessionIds ?? [])
        promoted = filterPromotions(promoted, id => !members.has(id))
      } else {
        const grouped = new Set(groups.flatMap(group => group.sessionIds))
        promoted = filterPromotions(promoted, id => grouped.has(id))
      }
      workspaces[command.workspaceId] = {
        groups,
        ...(ungroupedOrder === undefined ? {} : { ungroupedOrder }),
        ...(ungroupedOrderAt === undefined ? {} : { ungroupedOrderAt }),
        ...(promoted === undefined ? {} : { promoted }),
      }
      break
    }
    case "session.promote": {
      const workspace = workspaceOf(command.workspaceId)
      const at = now()
      workspaces[command.workspaceId] = {
        ...workspace,
        promoted: { ...workspace.promoted, [command.sessionId]: at },
      }
      break
    }
    case "session.remove": {
      for (const [workspaceId, workspace] of Object.entries(workspaces)) {
        let changed = false
        const groups = workspace.groups.map(group => {
          const hasSession = group.sessionIds.includes(command.sessionId)
          const hasOrder = group.order?.includes(command.sessionId) === true
          if (!hasSession && !hasOrder) return group
          changed = true
          const order = group.order?.filter(id => id !== command.sessionId)
          return {
            ...group,
            sessionIds: hasSession ? group.sessionIds.filter(id => id !== command.sessionId) : group.sessionIds,
            ...(order === undefined ? {} : { order }),
          }
        })
        const ungroupedOrder = workspace.ungroupedOrder?.filter(id => id !== command.sessionId)
        if (ungroupedOrder !== undefined && ungroupedOrder.length !== workspace.ungroupedOrder?.length) changed = true
        let promoted = workspace.promoted
        if (promoted !== undefined && Object.prototype.hasOwnProperty.call(promoted, command.sessionId)) {
          changed = true
          const remaining = Object.entries(promoted).filter(([id]) => id !== command.sessionId)
          promoted = remaining.length === 0 ? undefined : Object.fromEntries(remaining)
        }
        if (!changed) continue
        workspaces[workspaceId] = {
          groups,
          ...(ungroupedOrder === undefined ? {} : { ungroupedOrder }),
          ...(workspace.ungroupedOrderAt === undefined ? {} : { ungroupedOrderAt: workspace.ungroupedOrderAt }),
          ...(promoted === undefined ? {} : { promoted }),
        }
      }
      break
    }
    default: {
      const unreachable: never = command
      throw new GroupError("invalid", `unknown command: ${JSON.stringify(unreachable)}`)
    }
  }
  return { version: GROUP_STATE_VERSION, revision: state.revision + 1, workspaces }
}
