/**
 * Shared wire protocol between the Host store and the browser half: the
 * persisted state document, the command set, strict command validation, and
 * the pure reducer both apply.
 */

export const GROUP_STATE_PATH = "/api/workspace-groups/state"
export const GROUP_COMMANDS_PATH = "/api/workspace-groups/commands"
export const GROUP_STATE_VERSION = 1 as const
export const GROUP_NAME_MAX_LENGTH = 80

/** One group inside a Workspace; array order on the workspace is display order. */
export interface GroupRecord {
  readonly id: string
  readonly name: string
  /** Sessions assigned to this group; membership in one group is unique per workspace. */
  readonly sessionIds: readonly string[]
}

export interface WorkspaceGroupsState {
  readonly groups: readonly GroupRecord[]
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
      groups.push({ id, name: trimmed, sessionIds })
    }
    workspaces[workspaceId] = { groups }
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
 * @returns the next state with revision incremented.
 * @throws {GroupError} with semantic refusal codes.
 */
export function reduce(state: GroupState, command: GroupCommand, newGroupId: () => string): GroupState {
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
        groups: [...workspace.groups, { id: newGroupId(), name, sessionIds: [] }],
      }
      break
    }
    case "group.rename": {
      const name = normalizeGroupName(command.name)
      const workspace = workspaceOf(command.workspaceId)
      const index = indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.map((group, i) => (i === index ? { ...group, name } : group))
      workspaces[command.workspaceId] = { groups }
      break
    }
    case "group.delete": {
      const workspace = workspaceOf(command.workspaceId)
      const index = indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.filter((_, i) => i !== index)
      if (groups.length === 0) delete workspaces[command.workspaceId]
      else workspaces[command.workspaceId] = { groups }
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
      workspaces[command.workspaceId] = { groups: rest }
      break
    }
    case "session.assign": {
      const workspace = workspaceOf(command.workspaceId)
      if (command.groupId !== null) indexOfGroup(workspace.groups, command.groupId)
      const groups = workspace.groups.map(group => ({
        ...group,
        sessionIds: group.sessionIds.filter(id => id !== command.sessionId),
      }))
      if (command.groupId !== null) {
        const target = groups.find(group => group.id === command.groupId)
        if (target === undefined) throw new GroupError("unknown_group", `unknown group: ${command.groupId}`)
        target.sessionIds = [...target.sessionIds, command.sessionId]
      }
      workspaces[command.workspaceId] = { groups }
      break
    }
    case "session.remove": {
      for (const [workspaceId, workspace] of Object.entries(workspaces)) {
        let changed = false
        const groups = workspace.groups.map(group => {
          if (!group.sessionIds.includes(command.sessionId)) return group
          changed = true
          return { ...group, sessionIds: group.sessionIds.filter(id => id !== command.sessionId) }
        })
        if (changed) workspaces[workspaceId] = { groups }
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
