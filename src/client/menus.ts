/** Context-menu contributions: session move-to-group, group actions, workspace actions, archived filter. */
import type {
  BrowserActions, ClientContext, FilterMenuTargetValue, GroupMenuTargetValue, MenuActionLike,
  SessionMenuTargetValue, WorkspaceMenuTargetValue, WorkspaceSnapshotLike,
} from "./contract.ts"
import type { GroupController } from "./controller.ts"
import type { ArchivedFilter } from "./view-store.ts"
import type { SnapshotStore, SnapshotSource, UiState } from "./ui-store.ts"
import type { Translate } from "./time.ts"
import { MENU_ICON_COMPONENTS } from "./icons.tsx"

export interface MenuDeps {
  readonly controller: GroupController
  readonly workspaces: SnapshotSource<WorkspaceSnapshotLike>
  readonly uiStore: SnapshotStore<UiState>
  readonly actions: BrowserActions
  readonly t: Translate
}

const FILTERS: readonly ArchivedFilter[] = ["default", "show", "only"]

/**
 * Register the icon set and every menu contribution owned by this plugin.
 * @param ctx - client context owning menus and slots.
 * @param deps - shared controller, workspace source, editor store, actions, and translator.
 */
export function registerMenus(ctx: ClientContext, deps: MenuDeps): void {
  ctx.slots.inject("contextMenu.icon", function* () {
    for (const [key, Icon] of Object.entries(MENU_ICON_COMPONENTS)) {
      yield ctx.slots.register({ name: "contextMenu.icon", key }, Icon)
    }
  })

  ctx.effect(() => ctx.contextMenus.register<SessionMenuTargetValue>({
    id: "workspaceGroups.moveTo",
    target: "session",
    order: 350,
    observe: () => [deps.controller, deps.workspaces],
    resolve: (target) => {
      const workspace = deps.workspaces.getSnapshot().items
        .find(item => item.sessionIds.includes(target.sessionId))
      if (workspace === undefined) return []
      const groups = deps.controller.getSnapshot().state.workspaces[workspace.workspaceId]?.groups ?? []
      if (groups.length === 0) return []
      const currentGroup = groups.find(group => group.sessionIds.includes(target.sessionId))?.id ?? null
      const children: MenuActionLike[] = groups.map(group => ({
        id: `group:${group.id}`,
        label: group.name,
        icon: { key: "workspaceGroup.moveTo" },
        disabled: group.id === currentGroup,
        run: () => { void deps.controller.assignSession(workspace.workspaceId, target.sessionId, group.id) },
      }))
      if (currentGroup !== null) {
        children.push({
          id: "ungrouped",
          label: deps.t("ungrouped"),
          icon: { key: "workspaceGroup.moveTo" },
          run: () => { void deps.controller.assignSession(workspace.workspaceId, target.sessionId, null) },
        })
      }
      return [{ id: "moveTo", label: deps.t("moveTo"), icon: { key: "workspaceGroup.moveTo" }, children }]
    },
  }), "workspace-groups: session move-to-group menu")

  ctx.effect(() => ctx.contextMenus.register<SessionMenuTargetValue>({
    id: "workspaceGroups.deleteSession",
    target: "session",
    order: 700,
    resolve: (target) => [{
      id: "deleteSession",
      label: deps.t("deleteSession"),
      icon: { key: "workspaceGroup.deleteSession" },
      danger: true,
      afterContent: true,
      run: () => { deps.actions.requestDeleteSession(target.sessionId, target.displayTitle) },
    }],
  }), "workspace-groups: session delete menu")

  const groupsOf = (target: GroupMenuTargetValue) =>
    deps.controller.getSnapshot().state.workspaces[target.workspaceId]?.groups ?? []

  ctx.effect(() => ctx.contextMenus.register<GroupMenuTargetValue>({
    id: "workspaceGroups.group.rename",
    target: "workspaceGroups.group",
    order: 100,
    observe: () => [deps.controller],
    resolve: (target) => [{
      id: "rename",
      label: deps.t("rename"),
      icon: { key: "workspaceGroup.rename" },
      run: () => { deps.actions.requestRenameGroup(target.workspaceId, target.groupId, target.name) },
    }],
  }), "workspace-groups: group rename menu")

  ctx.effect(() => ctx.contextMenus.register<GroupMenuTargetValue>({
    id: "workspaceGroups.group.moveUp",
    target: "workspaceGroups.group",
    order: 200,
    observe: () => [deps.controller],
    resolve: (target) => {
      const index = groupsOf(target).findIndex(group => group.id === target.groupId)
      return [{
        id: "moveUp",
        label: deps.t("moveUp"),
        icon: { key: "workspaceGroup.moveUp" },
        disabled: index <= 0,
        run: () => { void deps.controller.moveGroup(target.workspaceId, target.groupId, index - 1) },
      }]
    },
  }), "workspace-groups: group move-up menu")

  ctx.effect(() => ctx.contextMenus.register<GroupMenuTargetValue>({
    id: "workspaceGroups.group.moveDown",
    target: "workspaceGroups.group",
    order: 250,
    observe: () => [deps.controller],
    resolve: (target) => {
      const groups = groupsOf(target)
      const index = groups.findIndex(group => group.id === target.groupId)
      return [{
        id: "moveDown",
        label: deps.t("moveDown"),
        icon: { key: "workspaceGroup.moveDown" },
        disabled: index === -1 || index >= groups.length - 1,
        run: () => { void deps.controller.moveGroup(target.workspaceId, target.groupId, index + 1) },
      }]
    },
  }), "workspace-groups: group move-down menu")

  ctx.effect(() => ctx.contextMenus.register<GroupMenuTargetValue>({
    id: "workspaceGroups.group.newSession",
    target: "workspaceGroups.group",
    order: 300,
    resolve: (target) => [{
      id: "newSessionInGroup",
      label: deps.t("newSessionInGroup"),
      icon: { key: "workspaceGroup.newSession" },
      run: () => deps.actions.createSessionInGroup(target.workspaceId, target.groupId),
    }],
  }), "workspace-groups: group new-session menu")

  ctx.effect(() => ctx.contextMenus.register<GroupMenuTargetValue>({
    id: "workspaceGroups.group.delete",
    target: "workspaceGroups.group",
    order: 400,
    observe: () => [deps.controller],
    resolve: (target) => [{
      id: "delete",
      label: deps.t("delete"),
      icon: { key: "workspaceGroup.delete" },
      danger: true,
      separatorBefore: true,
      run: () => { void deps.controller.deleteGroup(target.workspaceId, target.groupId) },
    }],
  }), "workspace-groups: group delete menu")

  ctx.effect(() => ctx.contextMenus.register<WorkspaceMenuTargetValue>({
    id: "workspaceGroups.workspace.menu",
    target: "workspaceGroups.workspace",
    order: 150,
    observe: () => [deps.workspaces],
    resolve: (target) => [
      {
        id: "newGroup", label: deps.t("newGroup"), icon: { key: "workspaceGroup.newGroup" },
        run: () => { deps.actions.requestNewGroup(target.workspaceId) },
      },
      {
        id: "newSession", label: deps.t("newSession"), icon: { key: "workspaceGroup.newSession" },
        run: () => { deps.actions.startSession(target.workspaceId) },
      },
      {
        id: "rename", label: deps.t("rename"), icon: { key: "workspaceGroup.rename" },
        run: () => { deps.actions.requestRenameWorkspace(target.workspaceId) },
      },
      {
        id: "archiveAll", label: deps.t("archiveAllSessions"), icon: { key: "workspaceGroup.archiveAll" },
        run: () => { void deps.actions.archiveAllSessions(target.workspaceId) },
      },
      {
        id: "delete", label: deps.t("deleteWorkspace"), icon: { key: "workspaceGroup.delete" },
        danger: true, separatorBefore: true,
        run: () => { deps.actions.requestDeleteWorkspace(target.workspaceId) },
      },
    ],
  }), "workspace-groups: workspace menu")

  ctx.effect(() => ctx.contextMenus.register<FilterMenuTargetValue>({
    id: "workspaceGroups.filter",
    target: "workspaceGroups.filter",
    order: 100,
    resolve: (target) => FILTERS.map(filter => ({
      id: filter,
      label: deps.t(`archivedFilter.${filter}`),
      disabled: target.current === filter,
      run: () => { deps.actions.setArchivedFilter(filter) },
    })),
  }), "workspace-groups: archived filter menu")
}
