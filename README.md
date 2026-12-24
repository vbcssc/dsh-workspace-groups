# dsh-workspace-groups

为 DeepSeek Harness（DSH）侧边栏增加「工作区 → 分组 → 会话」三级树的独立插件。分组结构保存在 Host 端状态文件里，桌面端、Web 端与同一 Host 上的多个窗口共享同一份分组数据；浏览器只保存折叠、筛选等界面偏好。

## 功能

- 工作区下显示命名分组；每个分组可折叠、重命名、删除、上移/下移，并通过右键菜单或在工作区菜单中触发。每个工作区行以及分组、未分组和「其他会话」标题的名称前都显示同一套聚合状态图标：其下有任一会话正在运行时显示运行中转圈图标；否则有会话执行失败未读时显示失败图标，否则有完成未读时显示新结果图标。工作区聚合其下全部当前可见的会话（跨所有分组与未分组，遵循当前归档筛选）；工作区、分组折叠或被水位线截断时，状态仍按全部可见成员计算，因此把所有工作区折叠起来后仍能从工作区行看出哪个工作区正在运行、有失败或新结果。
- 未分配到任何分组的会话集中显示在「未分组」区；未加入任何工作区的会话（例如工作区已删除）显示在「其他会话」区。
- 会话归组方式：
  - 把会话行拖到同一工作区的分组区域（分组标题或该分组展开后的会话列表区域，包括「展开其余会话」按钮所在行）或「未分组」区域上可移动分组，放在区域（标题或空白处）时追加到目标分区末尾；拖到某个会话行的上半部或下半部时，在该行前或后插入——同分区内即调整顺序，跨分区时同时移动分组并指定位置，行上会显示插入线；
  - 手动顺序保存在 Host 状态文档里（每个分组的 `order` / `orderAt` 与工作区的 `ungroupedOrder` / `ungroupedOrderAt`）；显示优先级为：当前空白会话 → 已置顶会话（按置顶顺序）→ 最近被用户发消息提升的会话或尚未写入保存顺序的新成员（按提升时间 / 更新时间倒序）→ 保存的手动顺序中的其余会话。Host 监听 DSH 的真实 `session/event`，在最早的准入信号 `agent/inbox/spliced` 上判断：只要这次插入到 Agent 收件队列（立即发送的 steer 或排队的 followup）包含来源为 `user` 直发用户消息（`source.kind === "user"`），就立刻调用 `session.promote` 把该会话的 Host 时间记录到所属工作区的 `promoted[sessionId]`，不等 Agent 进入模型 step 才追加 `user/message`；`user/message` 仍作为没有收件箱事件时的兼容兜底，但同一条消息已由准入事件提升后不会重复写入。模型、工具、重试、目标续跑、运行时上下文等合成消息不会触发。页面可见时每 1 秒轮询一次（切回窗口时另有 focus / visibilitychange 刷新），所以提升通常在提交被 Host 接纳后的约 1 秒内显示到侧边栏。提升时间晚于所在分区手工顺序保存时间（`orderAt` / `ungroupedOrderAt`，Host 的 epoch 毫秒）时，该会话自动排到手工顺序之前，效果等同于用户刚把它拖到前面；单纯运行、更新标题或更新时间变化不会移动已保存位置的会话。之后再次拖拽或通过分组 `+` / 移动菜单分配会用新的 Host 时间写入手工顺序，覆盖此前的提升并重新固定位置；
  - 从会话分叉出的普通新会话自动继承来源所在分区：来源在分组内，新分叉归入同一分组；来源在未分组，新分叉仍留在未分组。新分叉通过 `session.place` 直接写到该分区保存顺序的最前（已置顶会话和当前空白会话仍按原有更高优先级显示），不会因继承的旧更新时间或旧的手工顺序落到分区底部。分叉完成时即使归类写入失败也不会影响新会话本身返回和打开；
  - 或右键会话 → 「移动到分组」子菜单，选择目标分组或「未分组」。
- 搜索匹配会话标题、工作区名和会话 ID 等本地信息；若部署开启了 Host 的会话内容索引（`session-query-sqlite` 的 `openAt` 设为 `first-search` 或 `startup`），还会合并消息内容命中并显示片段。默认部署禁用全文索引（`openAt: never`）时，插件自动退回本地匹配并在结果下方提示「内容搜索未启用」，不会显示错误。
- 分组内新建会话：分组标题悬停的 `+` 按钮或分组右键菜单「在此分组新建会话」；先连接工作区创建空白会话，归入分组后再打开。「未分组」标题悬停同样提供 `+` 按钮，点击直接在该工作区新建会话（新会话默认归入未分组）。
- 工作区行悬停 `+` 新建会话；工作区右键菜单提供新建分组、新建会话、重命名、归档全部会话、删除工作区（删除前显示行内确认）；工具栏提供添加工作区、搜索会话、归档会话筛选（隐藏归档 / 显示全部 / 仅归档），以及最右侧的「折叠全部 / 展开全部」切换按钮：折叠全部会收起所有工作区、分组、未分组区和其他会话区，只保留工作区行（没有可折叠内容时按钮置灰），并清空各分区的已展开会话数量；展开全部会恢复整个树的展开状态并保留归档筛选，各分区重新从默认显示数量开始。配合 dsh-remote-ssh 的「添加远程工作区」地球按钮使用时，地球按钮会插在「添加工作区」与折叠按钮之间，因此折叠按钮显示在地球按钮右侧。
- 分组标题和「未分组」标题都带有展开其余会话按钮：默认只显示前 10 条（运行中、有运行中子代理、等待交互、有新结果、当前会话等注意力会话会自动露出，自动上限 50 条），展开按钮每次多显示 10 条，剩余不足 10 条时直接全部显示；全部显示后按钮变为「收起」。折叠工作区、分组或未分组区标题后再展开，以及点「收起」、折叠全部后再展开，该分区都会回到默认的前 10 条；展开状态只在当前页面内保留，刷新页面后也会恢复默认的前 10 条。
- 会话右键菜单末尾（「归档会话」下方）提供红色的「删除会话」：点击后在侧边栏顶部出现行内确认条，确认后通过 `dsh-session-archive` 的删除路由物理删除该会话及其子代理会话（不可恢复），并清理本插件的分组引用后刷新会话列表。如果删除路由报告 `attached`（会话打开过、空闲但仍驻留在 DSH 进程内存里），只要客户端能确定当前查看的会话且目标不是它，插件就会请求 Host 先释放该空闲会话的内存占用，再自动重试删除，不需要重启 DSH。正在运行的会话、正在收尾或仍被其他活动引用（例如仍在内存中的子代理会话）的会话不会被释放，当前正在查看的会话也不会被删除，这些情况都会在侧边栏显示原因。删除功能依赖已启用 `dsh-session-archive`（通常随 `dsh-web-all` 一起安装），未启用时会提示删除服务不可用。
- 会话行悬停时在「更多」按钮左侧提供归档按钮，在归档按钮左侧提供置顶/取消置顶按钮：未置顶会话悬停时点击置顶（调用 DSH 的会话置顶接口，成功后行移到所在分区顶部）；已置顶会话的置顶按钮常显为高亮实心图钉，同时作为置顶状态标记和取消置顶按钮（不再单独显示置顶状态图标），悬停时才露出归档和更多按钮；已归档会话不显示置顶按钮，置顶失败时在侧边栏错误条显示原因。归档按钮：普通会话显示归档图标，点击直接归档，不展开菜单；已归档行（归档筛选为「全部对话」或「仅显示已归档」时）显示取消归档图标，点击恢复。归档复用 DSH 内置的会话归档逻辑：保留会话日志与分组位置，归档当前正在查看的会话会清空主视图；正在运行的会话不能直接归档，会在侧边栏错误条提示（可改用右键菜单的「归档会话」停止并归档）；归档或取消归档失败也会显示原因。
- 会话行保留状态图标（仅在有状态时显示，空闲与已归档会话不显示）、置顶标记、相对时间和内置会话右键菜单（重命名、固定、归档、分叉、复制 ID 等由 DSH 内置贡献提供）。状态图标：运行中是蓝色旋转圆环，等待审批/计划审核/回答是蓝色时钟，有未查看的新结果（`completionUnread`，含手动标记未读）是绿色圆点，上次执行失败是红色感叹号（失败优先于完成未读）；搜索结果显示同一套状态图标。
- 侧边栏收起为窄栏时显示一个展开按钮。

## 数据存储

### Host 状态文件（分组结构）

默认路径：`~/.dsh/plugin-data/dsh-workspace-groups/state.json`（遵循 `DSH_HOME` 环境变量；`DSH_HOME` 未设置时为 `~/.dsh`）。

文件格式（version 1）：

```json
{
  "version": 1,
  "revision": 12,
  "workspaces": {
    "<workspaceId>": {
      "ungroupedOrder": ["<sessionId>"],
      "ungroupedOrderAt": 1760000000000,
      "promoted": { "<sessionId>": 1760000005000 },
      "groups": [
        {
          "id": "g_0123456789ab",
          "name": "分组名",
          "sessionIds": ["<sessionId>"],
          "order": ["<sessionId>"],
          "orderAt": 1760000000000
        }
      ]
    }
  }
}
```

写入行为：临时文件 + rename 原子替换；命令在进程内串行执行；每次应用命令前比较文件 `mtimeMs:size`，检测到外部修改会先重新读取再归约；读到损坏 JSON 或不兼容的 version 时，把文件重命名为 `state.json.corrupt-<时间戳>` 后以空状态启动。

Host 通过现有 Fetch 通道注册三条路由（同源校验，跨源 POST 返回 403）：

- `GET /api/workspace-groups/state`：返回 `{ "state": ... }`；带 `?since=<revision>` 且与当前 revision 相同时返回 `{ "revision": n, "unchanged": true }`。
- `POST /api/workspace-groups/commands`：请求体 `{ "command": { "type": "...", ... } }`，成功返回 `{ "state": ... }`，失败返回 `{ "error": "...", "code": "invalid" | "unknown_workspace" | "unknown_group" }`。
- `POST /api/workspace-groups/sessions/release`：请求体 `{ "sessionId": "...", "currentSessionId"?: "..." }`，在删除会话前释放仍被本进程空闲持有的会话。成功返回 `{ "status": "released" }`；拒绝时返回 `{ "status": "refused", "reason": "current" | "running" | "settling" | "in-use" | "release-unavailable" | "release-failed", "detail"?: "..." }`。该路由只释放处于空闲、无其他活动引用的普通会话，不中断正在运行或正在收尾的会话，也不修改分组文档。

支持的命令：`group.create`、`group.rename`、`group.delete`、`group.move`（`toIndex` 越界会被夹到合法范围）、`session.assign`（`groupId` 为 `null` 时移出分组；目标分组或未分组已有保存顺序时把新分配的会话插到该顺序最前）、`session.place`（移动或换组的同时把目标分区的完整显示顺序写入其 `order` / `ungroupedOrder`；服务端会去重、过滤不属于目标分组的 id 并补全缺失成员）、`session.promote`（记录某会话刚被用户发消息提升到所属分区前部，Host 的消息监听在内部调用它，也接受符合同源规则的同形状命令）。`order` 与 `ungroupedOrder` 是可选字段，旧状态文件没有它们时按更新时间排序，读取时忽略其中失效的 id。`orderAt` 与 `ungroupedOrderAt` 记录对应手工顺序最近一次写入的 Host 时间，`promoted` 记录尚未被更新手工顺序覆盖的用户消息提升时间；旧状态文件没有这些字段时保持原状，不推测历史活动。`session.place` 和会改写手工顺序的 `session.assign` 会清除目标分区内已被新顺序覆盖的提升记录，`session.remove` 会清除被删会话的成员关系和提升记录。删除分组只删除分组及其成员关系，不会删除会话；删除工作区下最后一个分组时该工作区记录随之移除。

### 浏览器界面偏好（localStorage）

键名：`dsh.workspaceGroups.view.v1`。内容仅包括 `workspaceExpanded`、`groupCollapsed`、`ungroupedCollapsed` 和 `archivedFilter`（`default` / `show` / `only`）；读取时逐字段校验，损坏或超出配额的写入不会影响界面运行。各分区展开的会话数量（`watermarks`）只在内存中保留，不写入存储；旧版本写入的 `watermarks` 在读取时被忽略，因此升级后首次加载恢复默认显示。

## 配置

Host 插件接受可选配置 `path` 覆盖状态文件路径（在 profile 的 cordis 配置里覆盖 `workspace-groups` 行的 `config.path`）。不配置时使用上一节的默认路径。

## 目录结构

- `src/protocol.ts`：Host 与 Client 共享的状态/命令类型、校验、错误码与归约函数。
- `src/store.ts`：Host 状态文件读写（原子写、串行队列、外部修改重读、损坏隔离）。
- `src/index.ts`：Host Cordis 插件入口，注册三条 Fetch 路由与同源校验。
- `src/session-release.ts`：Host 端释放空闲但已附着到当前 DSH 进程的会话；检查忙碌、收尾与子代理引用，执行 agent-loop 为该会话登记的销毁 effect。
- `src/session-promotion.ts`：Host 端监听 `session/event`，在 Agent 收件箱接纳真实用户消息（`agent/inbox/spliced`）或追加直发 `user/message` 时把会话的提升时间持久化到所属工作区。
- `src/client/index.ts`：Client 插件入口（语言字典、样式表、控制器、菜单贡献与 `sidebar.workspaces` 槽覆盖）。
- `src/client/controller.ts`：拉取状态、提交命令、可见时 1 秒轮询与 focus/visibilitychange 刷新、错误状态。
- `src/client/tree.ts`：三级树派生（可见性、归档筛选、置顶、排序、watermark、搜索合并）。
- `src/client/fork-inherit.ts`：分叉归属规划（复用树派生得到来源分区与显示顺序）及对 `uiWorkspace.forkSession` 的可恢复包装。
- `src/client/session-delete.ts`：调用 `dsh-session-archive` 的单会话删除路由并解析跳过/失败原因；遇到 `attached` 时调用本插件的释放路由，成功后只重试一次删除。
- `src/client/components/*.tsx`：侧边栏面板、工作区/分组/会话行、搜索列表、行内输入与错误条。
- `lib/index.js`、`lib/client.js`：构建产物（不提交到版本库，由 `pnpm build` 生成）。

## 开发与校验

在 `dsh-workspace-groups` 目录执行：

```sh
pnpm install --offline
pnpm typecheck
pnpm test
pnpm build
pnpm check
```

`pnpm check` 会在 `vm` 中加载 `lib/client.js`，校验模块 id 为 `dsh-workspace-groups`、`apply`/`inject` 导出存在，且 `require` 只使用基线白名单（`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/dsh-client-ui-primitives`）。

## 安装到 desktop profile

1. 先构建：`cd "D:/docker_and_big_models/开源仓库-分析区/dsh-workspace-groups" && pnpm build`。
2. 备份 `~/.dsh/profiles/desktop/package.json`（例如复制为 `package.json.bak-dsh-workspace-groups`）。
3. 在该文件 `dependencies` 中加入：`"dsh-workspace-groups": "link:D:/docker_and_big_models/开源仓库-分析区/dsh-workspace-groups"`。
4. 在 `dsh.profile.bundles` 数组末尾加入 `"dsh-workspace-groups"`（没有该数组时创建）。
5. 在 `~/.dsh/profiles/desktop` 目录执行 `pnpm install --offline`。
6. 校验 `~/.dsh/profiles/desktop/node_modules/dsh-workspace-groups/lib/index.js` 与 `lib/client.js` 存在，且 Node 能导入 Host 模块并导出 `apply` 函数。
7. 完全退出并重新启动 DSH（桌面端），侧边栏应显示分组工具栏；首次创建分组或移动会话时生成 `~/.dsh/plugin-data/dsh-workspace-groups/state.json`。

### 回滚

1. 从 `~/.dsh/profiles/desktop/package.json` 的 `dependencies` 删除 `dsh-workspace-groups` 条目，并从 `dsh.profile.bundles` 删除 `dsh-workspace-groups`（或直接用备份覆盖）。
2. 在 `~/.dsh/profiles/desktop` 执行 `pnpm install --offline`。
3. 重启 DSH。状态文件如需保留可留在 `~/.dsh/plugin-data/dsh-workspace-groups/state.json`，卸载插件不会删除它。

## 已知限制与风险

- 本插件以更高优先级覆盖 `sidebar.workspaces` 单槽，且不渲染内置面板声明的子槽。内置面板内的一些附属能力不会出现在本插件中：搜索快捷键联动、会话悬停卡片、会话行内固定按钮、第三方通过 `sidebar.session.row.*` 等子槽提供的贡献，以及其他插件注册在内置 `workspace` 右键菜单目标上的贡献（例如「在应用中打开」）。
- 只提供三级分组视图，没有内置的多视图切换（平铺 / 原工作区树）、不支持拖拽排序工作区、不支持嵌套分组、不支持跨工作区拖拽会话。
- 分组允许重名；删除分组立即生效，没有确认框也没有撤销（会话本身不会被删除，只会回到「未分组」）。
- 普通分叉的会话头不记录来源会话 ID，继承只能在分叉完成时由客户端观察。插件加载后经 DSH `uiWorkspace.forkSession` 发起的普通分叉才会自动归位；安装或刷新此版本之前已经产生的分叉、绕过客户端直接由 Host 创建的分叉，以及来源工作区已不存在的分叉不会追溯归属，仍可在侧边栏手动拖动到目标分组。隐藏的子代理与侧边对话（`origin` 为 `subagent` / `side`）不参与继承。
- 客户端不依赖官方客户端包的运行时模块，而是按当前版本的结构接口直接读取 `useWorkspaces`/`useSessions`/`useSessionStatus`、`ctx.uiWorkspace`、`ctx.workspaces`、`ctx.sessions`、`ctx.contextMenus` 与槽协议。DSH 升级后这些内部接口可能变化，升级后需要复核插件是否仍能加载和渲染。
- 分组状态文件由同一 Host 上的多个窗口/端共享，插件使用文件戳重读、原子替换与进程内串行队列避免常见竞争；如果多个进程同时写入同一状态文件，仍可能发生后写覆盖先写的丢失更新。
- 「删除会话」不是 DSH 核心自带能力，而是复用 `dsh-session-archive` 插件暴露的 `POST /api/dsh-session-archive/delete` 路由；如果该插件未安装或被禁用，插件会显示「未找到会话删除服务」。删除会级联删除子代理会话。打开过且空闲的会话由本插件的 Host 端先执行 DSH agent-loop 注册的 `agentLoop.lifecycle(<会话 ID>)` effect 来解除进程占用，再交给归档路由删除；这依赖 DSH 的内部生命周期实现，升级后若该 effect 不可用，删除会提示无法自动释放而不会强行删除仍被占用的会话。正在运行、正在收尾、仍被其他活动引用或当前查看的会话会被拒绝并显示原因；归档管理插件其余的保护规则和忙碌状态仍然生效。
- 本次仅部署到 desktop profile；Web profile 需要按同样步骤另行添加。

