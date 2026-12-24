import { describe, expect, it } from "vitest"
import { DEFAULT_VIEW_STATE, type ViewState } from "../src/client/view-store.ts"
import {
  SESSION_WATERMARK_BASE, STRAY_SECTION_KEY, WATERMARK_SHOW_ALL,
  currentRowSessionId, deriveSearchResults, deriveTree, fuzzyScore, groupWatermarkKey, nextWatermark,
  orderByRecency, sessionVisible, ungroupedSectionKey, workspaceLabel,
  type SearchInput, type SessionListLike, type SessionProjectionLike, type SessionStatusLike,
  type SessionSummaryLike, type TreeInput, type WorkspaceLike,
} from "../src/client/tree.ts"
import type { GroupState } from "../src/protocol.ts"
import { agoLabel, relativeTime, timeLabel, type Translate } from "../src/client/time.ts"

const sum = (id: string, overrides: Partial<SessionSummaryLike> = {}): SessionSummaryLike => ({
  id, title: id, running: false, blank: false, updatedAt: 0, ...overrides,
})

const makeList = (summaries: SessionSummaryLike[], projections?: Record<string, SessionProjectionLike>): SessionListLike => ({
  ids: summaries.map(item => item.id),
  byId: Object.fromEntries(summaries.map(item => [item.id, item])),
  ...(projections === undefined ? {} : { projectionsBySession: projections }),
})

const wsLike = (workspaceId: string, sessionIds: string[], overrides: Partial<WorkspaceLike> = {}): WorkspaceLike => ({
  workspaceId, path: `D:/proj/${workspaceId}`, title: workspaceId.toUpperCase(), sessionIds, ...overrides,
})

const groupsOf = (entries: Record<string, { id: string; name: string; sessionIds?: string[] }[]>): GroupState => ({
  version: 1,
  revision: 1,
  workspaces: Object.fromEntries(Object.entries(entries).map(([workspaceId, groups]) => [workspaceId, {
    groups: groups.map(group => ({ id: group.id, name: group.name, sessionIds: group.sessionIds ?? [] })),
  }])),
})

const statusMap = (entries: [string, SessionStatusLike][]): Map<string, SessionStatusLike> => new Map(entries)

const viewOf = (overrides: Partial<ViewState> = {}): ViewState => ({ ...DEFAULT_VIEW_STATE, ...overrides })

const inputOf = (options: {
  summaries: SessionSummaryLike[]
  workspaces: WorkspaceLike[]
  groups?: GroupState
  view?: ViewState
  statuses?: Map<string, SessionStatusLike>
  archived?: string[]
  pinned?: string[]
  projections?: Record<string, SessionProjectionLike>
}): TreeInput => ({
  list: makeList(options.summaries, options.projections),
  workspaceSet: {
    items: options.workspaces,
    archivedSessionIds: options.archived ?? [],
    pinnedSessionIds: options.pinned ?? [],
  },
  statuses: options.statuses ?? new Map(),
  groups: options.groups ?? groupsOf({}),
  view: options.view ?? viewOf(),
})

describe("workspaceLabel", () => {
  it("prefers the title and falls back to the path basename", () => {
    expect(workspaceLabel("  My Project ", "D:/x")).toBe("My Project")
    expect(workspaceLabel("", "D:/a/b/project/")).toBe("project")
    expect(workspaceLabel("   ", "C:\\work\\repo")).toBe("repo")
  })
})

describe("currentRowSessionId", () => {
  it("finds the row retained by mainView and climbs subagent and side parents", () => {
    const list = makeList([
      sum("root", { retainedBy: { mainView: 1 } }),
      sum("side1", { origin: "side", parentId: "root" }),
      sum("sub1", { origin: "subagent", parentId: "side1", retainedBy: { mainView: 2 } }),
    ])
    expect(currentRowSessionId(list)).toBe("root")
  })

  it("stops at a missing parent and breaks lineage cycles", () => {
    const orphan = makeList([sum("sub", { origin: "subagent", parentId: "gone", retainedBy: { mainView: 1 } })])
    expect(currentRowSessionId(orphan)).toBe("sub")
    const cycle = makeList([
      sum("a", { origin: "subagent", parentId: "b", retainedBy: { mainView: 1 } }),
      sum("b", { origin: "side", parentId: "a" }),
    ])
    expect(currentRowSessionId(cycle)).toBe("a")
  })

  it("returns undefined when nothing is retained by mainView", () => {
    expect(currentRowSessionId(makeList([sum("s1", { retainedBy: { background: 1 } })]))).toBeUndefined()
  })
})

describe("sessionVisible", () => {
  const archived = new Set(["arc"])
  it("excludes subagent and side rows and non-current blanks", () => {
    expect(sessionVisible(sum("s", { origin: "subagent" }), undefined, archived, "default")).toBe(false)
    expect(sessionVisible(sum("s", { origin: "side" }), undefined, archived, "default")).toBe(false)
    expect(sessionVisible(sum("b1", { blank: true }), "other", archived, "default")).toBe(false)
    expect(sessionVisible(sum("b1", { blank: true }), "b1", archived, "default")).toBe(true)
  })
  it("applies the archived filter", () => {
    expect(sessionVisible(sum("arc"), "x", archived, "default")).toBe(false)
    expect(sessionVisible(sum("arc"), "x", archived, "show")).toBe(true)
    expect(sessionVisible(sum("s"), "x", archived, "show")).toBe(true)
    expect(sessionVisible(sum("arc"), "x", archived, "only")).toBe(true)
    expect(sessionVisible(sum("s"), "x", archived, "only")).toBe(false)
  })
})

describe("orderByRecency", () => {
  it("sorts newest first with id tie-break and drops unknown members", () => {
    const list = makeList([
      sum("b", { updatedAt: 10 }),
      sum("a", { updatedAt: 10 }),
      sum("c", { updatedAt: 20 }),
    ])
    expect(orderByRecency(["b", "missing", "a", "c"], list.byId)).toEqual(["c", "a", "b"])
  })
})

describe("deriveTree structure", () => {
  it("builds workspace -> ordered groups -> sessions plus an ungrouped bucket", () => {
    const input = inputOf({
      summaries: [
        sum("s1", { title: "One", updatedAt: 10 }),
        sum("s2", { title: "Two", updatedAt: 20 }),
        sum("s3", { title: "Three", updatedAt: 30 }),
        sum("s4", { title: "Four", updatedAt: 40 }),
        sum("s5", { title: "Five", updatedAt: 50 }),
      ],
      workspaces: [wsLike("w1", ["s1", "s2", "s3", "s4"]), wsLike("w2", ["s5"])],
      groups: groupsOf({
        w1: [{ id: "gA", name: "Alpha", sessionIds: ["s1", "s2"] }, { id: "gB", name: "Beta" }],
      }),
    })
    const result = deriveTree(input)
    expect(result.stray).toBeNull()
    expect(result.workspaces.map(node => node.workspaceId)).toEqual(["w1", "w2"])
    const w1 = result.workspaces[0]!
    expect(w1).toMatchObject({ label: "W1", expanded: true, sessionCount: 4, containsCurrent: false })
    expect(w1.sections.map(section => section.name)).toEqual(["Alpha", "Beta"])
    const alpha = w1.sections[0]!
    expect(alpha).toMatchObject({
      kind: "group", key: "g:gA", workspaceId: "w1", groupId: "gA", name: "Alpha",
      sessionCount: 2, collapsed: false, hiddenCount: 0, watermark: 10, baseline: 10,
      canToggleOverflow: false, sessionsExpanded: true,
    })
    expect(alpha.sessions.map(session => session.id)).toEqual(["s2", "s1"])
    expect(alpha.sessions[0]).toMatchObject({ title: "Two", workspaceId: "w1", groupId: "gA", pinned: false, archived: false })
    const beta = w1.sections[1]!
    expect(beta).toMatchObject({ sessionCount: 0, sessions: [] })
    expect(w1.ungrouped).toMatchObject({
      kind: "ungrouped", key: "u:w1", workspaceId: "w1", groupId: null, name: "",
      sessionCount: 2, collapsed: false,
    })
    expect(w1.ungrouped!.sessions.map(session => session.id)).toEqual(["s4", "s3"])
    expect(w1.ungrouped!.sessions.map(session => session.groupId)).toEqual([null, null])
    const w2 = result.workspaces[1]!
    expect(w2.sections).toEqual([])
    expect(w2.ungrouped!.sessions.map(session => session.id)).toEqual(["s5"])
  })

  it("assigns a session to the first group listing it and ignores stale assignments", () => {
    const input = inputOf({
      summaries: [sum("s1"), sum("s2"), sum("ghost")],
      workspaces: [wsLike("w1", ["s1", "s2"])],
      groups: groupsOf({
        w1: [
          { id: "g1", name: "First", sessionIds: ["s1", "s2", "outsider"] },
          { id: "g2", name: "Second", sessionIds: ["s1"] },
        ],
        wGhost: [{ id: "gX", name: "Ghost", sessionIds: ["s1"] }],
      }),
    })
    const result = deriveTree(input)
    const w1 = result.workspaces[0]!
    expect(w1.sections[0]!.sessions.map(session => session.id)).toEqual(["s1", "s2"])
    expect(w1.sections[1]!.sessions).toEqual([])
    expect(w1.ungrouped!.sessions).toEqual([])
    expect(result.stray!.sessions.map(session => session.id)).toEqual(["ghost"])
  })

  it("keeps only the current blank session and sorts it first", () => {
    const input = inputOf({
      summaries: [
        sum("s1", { updatedAt: 100 }),
        sum("blankOther", { blank: true, title: "ignored", updatedAt: 500 }),
        sum("blankCurrent", { blank: true, title: "ignored", updatedAt: 1, retainedBy: { mainView: 1 } }),
      ],
      workspaces: [wsLike("w1", ["s1", "blankOther", "blankCurrent"])],
      groups: groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: ["s1", "blankCurrent"] }] }),
    })
    const result = deriveTree(input)
    const section = result.workspaces[0]!.sections[0]!
    expect(section.sessions.map(session => session.id)).toEqual(["blankCurrent", "s1"])
    expect(section.sessions[0]).toMatchObject({ blank: true, title: "", current: true })
    expect(section.containsCurrent).toBe(true)
    expect(result.workspaces[0]!.containsCurrent).toBe(true)
    expect(result.workspaces[0]!.ungrouped!.sessions).toEqual([])
  })

  it("excludes subagent and side rows from the tree", () => {
    const input = inputOf({
      summaries: [
        sum("s1"),
        sum("sub", { origin: "subagent", parentId: "s1" }),
        sum("side", { origin: "side", parentId: "s1" }),
      ],
      workspaces: [wsLike("w1", ["s1", "sub", "side"])],
    })
    const result = deriveTree(input)
    expect(result.workspaces[0]!.ungrouped!.sessions.map(session => session.id)).toEqual(["s1"])
  })

  it("climbs subagent lineage for containsCurrent", () => {
    const input = inputOf({
      summaries: [
        sum("root"),
        sum("sub", { origin: "subagent", parentId: "root", retainedBy: { mainView: 1 } }),
      ],
      workspaces: [wsLike("w1", ["root"])],
    })
    const result = deriveTree(input)
    expect(result.currentSessionId).toBe("root")
    expect(result.workspaces[0]!.containsCurrent).toBe(true)
    expect(result.workspaces[0]!.ungrouped!.sessions[0]!.current).toBe(true)
  })
})

describe("deriveTree pinning and archived filter", () => {
  it("orders pinned sessions in pin order ahead of recency order inside their group", () => {
    const input = inputOf({
      summaries: [
        sum("s1", { updatedAt: 300 }),
        sum("s2", { updatedAt: 200 }),
        sum("s3", { updatedAt: 100 }),
        sum("s4", { updatedAt: 400 }),
      ],
      workspaces: [wsLike("w1", ["s1", "s2", "s3", "s4"])],
      groups: groupsOf({
        w1: [{ id: "g1", name: "G1", sessionIds: ["s1", "s2", "s3"] }, { id: "g2", name: "G2", sessionIds: ["s4"] }],
      }),
      pinned: ["s3", "s1", "s4"],
    })
    const result = deriveTree(input)
    const w1 = result.workspaces[0]!
    expect(w1.sections[0]!.sessions.map(session => session.id)).toEqual(["s3", "s1", "s2"])
    expect(w1.sections[0]!.sessions.map(session => session.pinned)).toEqual([true, true, false])
    expect(w1.sections[1]!.sessions.map(session => session.id)).toEqual(["s4"])
  })

  it("keeps archived pinned rows out of the pinned lead when shown", () => {
    const input = inputOf({
      summaries: [sum("s1", { updatedAt: 10 }), sum("s2", { updatedAt: 20 }), sum("s3", { updatedAt: 30 })],
      workspaces: [wsLike("w1", ["s1", "s2", "s3"])],
      groups: groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: ["s1", "s2", "s3"] }] }),
      pinned: ["s1", "s3"],
      archived: ["s1"],
      view: viewOf({ archivedFilter: "show" }),
    })
    const section = deriveTree(input).workspaces[0]!.sections[0]!
    expect(section.sessions.map(session => session.id)).toEqual(["s3", "s2", "s1"])
    expect(section.sessions[2]).toMatchObject({ id: "s1", pinned: false, archived: true })
  })

  it("applies the three archived filters across workspaces and ungrouped", () => {
    const summaries = [sum("live", { updatedAt: 10 }), sum("arc", { updatedAt: 20 })]
    const workspaces = [wsLike("w1", ["live"]), wsLike("w2", ["arc"])]
    const hidden = deriveTree(inputOf({ summaries, workspaces, archived: ["arc"] }))
    expect(hidden.workspaces.map(node => node.workspaceId)).toEqual(["w1", "w2"])
    expect(hidden.workspaces[1]!.ungrouped!.sessions).toEqual([])
    const shown = deriveTree(inputOf({ summaries, workspaces, archived: ["arc"], view: viewOf({ archivedFilter: "show" }) }))
    expect(shown.workspaces[1]!.ungrouped!.sessions.map(session => session.id)).toEqual(["arc"])
    expect(shown.workspaces[1]!.ungrouped!.sessions[0]!.archived).toBe(true)
    const only = deriveTree(inputOf({ summaries, workspaces, archived: ["arc"], view: viewOf({ archivedFilter: "only" }) }))
    expect(only.workspaces.map(node => node.workspaceId)).toEqual(["w2"])
    expect(only.workspaces[0]!.ungrouped!.sessions.map(session => session.id)).toEqual(["arc"])
  })
})

describe("deriveTree watersmarks, collapse and stray", () => {
  const many = (count: number, start = 1000): SessionSummaryLike[] =>
    Array.from({ length: count }, (_, i) => sum(`s${String(i + 1).padStart(2, "0")}`, { updatedAt: start - i }))

  it("shows the base ten non-blank rows and reports the hidden remainder", () => {
    const summaries = many(15)
    const input = inputOf({
      summaries,
      workspaces: [wsLike("w1", summaries.map(item => item.id))],
      groups: groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: summaries.map(item => item.id) }] }),
    })
    const section = deriveTree(input).workspaces[0]!.sections[0]!
    expect(section.sessionCount).toBe(15)
    expect(section.sessions).toHaveLength(SESSION_WATERMARK_BASE)
    expect(section.sessions.map(session => session.id)).toEqual(["s01", "s02", "s03", "s04", "s05", "s06", "s07", "s08", "s09", "s10"])
    expect(section.hiddenCount).toBe(5)
    expect(section).toMatchObject({ watermark: 10, baseline: 10, canToggleOverflow: true, sessionsExpanded: false })
    expect(nextWatermark(section.hiddenCount, section.watermark)).toBe(WATERMARK_SHOW_ALL)
  })

  it("steps a large section by ten before revealing all", () => {
    const summaries = many(25)
    const input = inputOf({
      summaries,
      workspaces: [wsLike("w1", summaries.map(item => item.id))],
    })
    const section = deriveTree(input).workspaces[0]!.ungrouped!
    expect(section.hiddenCount).toBe(15)
    expect(nextWatermark(section.hiddenCount, section.watermark)).toBe(20)
    expect(nextWatermark(5, 20)).toBe(WATERMARK_SHOW_ALL)
  })

  it("raises the baseline to cover attention rows up to the automatic cap", () => {
    const summaries = many(15)
    const cases: [string, Map<string, SessionStatusLike>, Partial<SessionSummaryLike>[]][] = [
      ["running", statusMap([["s12", { running: true }]]), []],
      ["pending approval", statusMap([["s12", { pendingInteraction: { kind: "approval" } }]]), []],
      ["pending plan-review", statusMap([["s12", { pendingInteraction: { kind: "plan-review" } }]]), []],
      ["pending question", statusMap([["s12", { pendingInteraction: { kind: "question" } }]]), []],
      ["unknown pending kind ignored", statusMap([["s12", { pendingInteraction: { kind: "other" } }]]), []],
      ["completed", statusMap([["s12", { completionUnread: true }]]), []],
      ["failed alone does not raise", statusMap([["s12", { completionFailed: true }]]), []],
    ]
    for (const [label, statuses] of cases) {
      const ws = wsLike("w1", summaries.map(item => item.id))
      const section = deriveTree(inputOf({ summaries, workspaces: [ws], statuses })).workspaces[0]!.ungrouped!
      if (label === "failed alone does not raise" || label === "unknown pending kind ignored") {
        expect(section.baseline, label).toBe(10)
        expect(section.sessions).toHaveLength(10)
      } else {
        expect(section.baseline, label).toBe(12)
        expect(section.watermark, label).toBe(12)
        expect(section.sessions, label).toHaveLength(12)
        expect(section.hiddenCount, label).toBe(3)
      }
    }
  })

  it("raises for running subagent children and the current row", () => {
    const summaries = many(15)
    const withChild = summaries.map(item => item.id === "s12" ? sum(item.id, { updatedAt: item.updatedAt }) : item)
    const projections: Record<string, SessionProjectionLike> = {
      s12: { values: { subagentCatalog: [{ id: "childA" }, { id: "childB" }] } },
    }
    const ws = wsLike("w1", withChild.map(item => item.id))
    const withRunningChild = deriveTree(inputOf({
      summaries: withChild, workspaces: [ws], projections,
      statuses: statusMap([["childA", { running: true }], ["childB", { running: false }]]),
    })).workspaces[0]!.ungrouped!
    expect(withRunningChild.baseline).toBe(12)
    expect(withRunningChild.sessions[11]).toMatchObject({ id: "s12", runningSubagentCount: 1 })
    const currentSummaries = summaries.map(item => item.id === "s13" ? sum(item.id, { updatedAt: item.updatedAt, retainedBy: { mainView: 1 } }) : item)
    const withCurrent = deriveTree(inputOf({
      summaries: currentSummaries, workspaces: [wsLike("w1", currentSummaries.map(item => item.id))],
    })).workspaces[0]!.ungrouped!
    expect(withCurrent.baseline).toBe(13)
    expect(withCurrent.sessions[12]).toMatchObject({ id: "s13", current: true })
  })

  it("caps automatic attention at the auto max", () => {
    const summaries = many(52)
    const nonBlank = summaries.filter(item => !item.blank)
    const statuses = statusMap([["s50", { completionUnread: true }], ["s52", { running: true }]])
    const section = deriveTree(inputOf({
      summaries, workspaces: [wsLike("w1", summaries.map(item => item.id))], statuses,
    })).workspaces[0]!.ungrouped!
    expect(nonBlank).toHaveLength(52)
    expect(section.baseline).toBe(50)
    expect(section.watermark).toBe(50)
    expect(section.sessions).toHaveLength(50)
    expect(section.hiddenCount).toBe(2)
    expect(section.canToggleOverflow).toBe(true)
  })

  it("keeps blank rows visible past the watermark", () => {
    const ordinary = many(12)
    const summaries = [sum("blank", { blank: true, retainedBy: { mainView: 1 }, updatedAt: 9999 }), ...ordinary]
    const ws = wsLike("w1", summaries.map(item => item.id))
    const section = deriveTree(inputOf({ summaries, workspaces: [ws], groups: groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: summaries.map(item => item.id) }] }) })).workspaces[0]!.sections[0]!
    expect(section.sessions).toHaveLength(11)
    expect(section.sessions[0]).toMatchObject({ id: "blank", blank: true })
    expect(section.hiddenCount).toBe(2)
  })

  it("honors a stored watermark and the show-all sentinel", () => {
    const summaries = many(15)
    const ws = wsLike("w1", summaries.map(item => item.id))
    const groups = groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: summaries.map(item => item.id) }] })
    const raised = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ watermarks: { "g:g1": 13 } }) })).workspaces[0]!.sections[0]!
    expect(raised).toMatchObject({ watermark: 13, baseline: 10, hiddenCount: 2, sessionsExpanded: false, canToggleOverflow: true })
    expect(raised.sessions).toHaveLength(13)
    const tooLow = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ watermarks: { "g:g1": 2 } }) })).workspaces[0]!.sections[0]!
    expect(tooLow.watermark).toBe(10)
    const all = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ watermarks: { "g:g1": WATERMARK_SHOW_ALL } }) })).workspaces[0]!.sections[0]!
    expect(all).toMatchObject({ hiddenCount: 0, sessionsExpanded: true, canToggleOverflow: true })
    expect(all.sessions).toHaveLength(15)
    expect(groupWatermarkKey("g1")).toBe("g:g1")
    expect(ungroupedSectionKey("w1")).toBe("u:w1")
  })

  it("collapses workspace, group and ungrouped sections independently", () => {
    const summaries = many(16)
    const ws = wsLike("w1", summaries.map(item => item.id))
    const groups = groupsOf({ w1: [{ id: "g1", name: "G", sessionIds: summaries.slice(0, 12).map(item => item.id) }] })
    const groupCollapsed = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ groupCollapsed: { g1: true } }) })).workspaces[0]!
    expect(groupCollapsed.sections[0]).toMatchObject({ collapsed: true, sessions: [], sessionCount: 12, hiddenCount: 2 })
    expect(groupCollapsed.ungrouped!.sessions).toHaveLength(4)
    const ungroupedCollapsed = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ ungroupedCollapsed: { "u:w1": true } }) })).workspaces[0]!
    expect(ungroupedCollapsed.ungrouped).toMatchObject({ collapsed: true, sessions: [], sessionCount: 4 })
    const wsCollapsed = deriveTree(inputOf({ summaries, workspaces: [ws], groups, view: viewOf({ workspaceExpanded: { w1: false } }) })).workspaces[0]!
    expect(wsCollapsed).toMatchObject({ expanded: false, sessionCount: 16, sections: [], ungrouped: null })
  })

  it("derives stray sessions outside every workspace", () => {
    const summaries = [
      sum("inWs", { updatedAt: 10 }),
      sum("hiddenArc", { updatedAt: 15 }),
      sum("strayA", { updatedAt: 20, cwd: "D:/x" }),
      sum("strayB", { updatedAt: 30 }),
    ]
    const result = deriveTree(inputOf({
      summaries,
      workspaces: [wsLike("w1", ["inWs", "hiddenArc"])],
      archived: ["hiddenArc"],
    }))
    expect(result.workspaces[0]!.ungrouped!.sessions.map(session => session.id)).toEqual(["inWs"])
    expect(result.stray).toMatchObject({
      kind: "stray", key: STRAY_SECTION_KEY, workspaceId: null, groupId: null, name: "",
      sessionCount: 2, collapsed: false,
    })
    expect(result.stray!.sessions.map(session => session.id)).toEqual(["strayB", "strayA"])
    expect(result.stray!.sessions[0]!.workspaceId).toBe("")
    const collapsed = deriveTree(inputOf({
      summaries, workspaces: [wsLike("w1", ["inWs", "hiddenArc"])], archived: ["hiddenArc"],
      view: viewOf({ ungroupedCollapsed: { [STRAY_SECTION_KEY]: true } }),
    }))
    expect(collapsed.stray).toMatchObject({ collapsed: true, sessions: [] })
    expect(deriveTree(inputOf({ summaries: [sum("inWs")], workspaces: [wsLike("w1", ["inWs"])] })).stray).toBeNull()
  })
})

describe("deriveSearchResults", () => {
  const summaries = [
    sum("s1", { title: "Fix login bug", updatedAt: 100 }),
    sum("s2", { title: "Write docs", updatedAt: 150 }),
    sum("s3", { title: "Old login", updatedAt: 300 }),
    sum("s4", { title: "Login refactor", updatedAt: 200 }),
    sum("s5", { title: "login stray", cwd: "D:/proj/stray-proj", updatedAt: 250 }),
    sum("blank", { blank: true, retainedBy: { mainView: 1 } }),
    sum("ss-42", { title: "Unrelated", updatedAt: 50 }),
  ]
  const workspaces = [wsLike("w1", ["s1", "s2", "s3"]), wsLike("w2", ["s4"])]
  const groups = groupsOf({
    w1: [{ id: "gA", name: "Alpha", sessionIds: ["s1"] }, { id: "gB", name: "Beta", sessionIds: ["s3"] }],
    w2: [{ id: "gC", name: "Gamma", sessionIds: [] }],
  })
  const searchInput = (archived: string[] = [], archivedFilter: SearchInput["archivedFilter"] = "default"): SearchInput => ({
    list: makeList(summaries),
    workspaces,
    groups,
    archivedSessionIds: archived,
    archivedFilter,
    statuses: statusMap([["s1", { running: true, pendingInteraction: { kind: "question" }, completionUnread: true }]]),
  })

  it("returns nothing for an empty or whitespace query", () => {
    expect(deriveSearchResults(searchInput(), "   ", { items: [], hasMore: false }, 10)).toEqual({ items: [], hasMore: false })
  })

  it("ranks local matches and attaches workspace and group labels", () => {
    const result = deriveSearchResults(searchInput(), "login", { items: [], hasMore: false }, 10)
    expect(result.hasMore).toBe(false)
    expect(result.items.map(item => item.id)).toEqual(["s5", "s4", "s3", "s1"])
    const s1 = result.items[3]!
    expect(s1).toMatchObject({
      title: "Fix login bug", workspaceLabel: "W1", groupLabel: "Alpha", workspaceId: "w1",
      running: true, pendingInteraction: "question", completed: true, archived: false, runningSubagentCount: 0, failed: false,
    })
    expect(result.items[1]).toMatchObject({ id: "s4", workspaceLabel: "W2", groupLabel: null, workspaceId: "w2" })
    expect(result.items[2]).toMatchObject({ id: "s3", workspaceLabel: "W1", groupLabel: "Beta", workspaceId: "w1" })
    expect(result.items[0]).toMatchObject({ id: "s5", workspaceLabel: "stray-proj", groupLabel: null, workspaceId: null })
  })

  it("excludes archives by default and follows the archived filter", () => {
    expect(deriveSearchResults(searchInput(["s3"]), "login", { items: [], hasMore: false }, 10).items.map(i => i.id)).toEqual(["s5", "s4", "s1"])
    const shown = deriveSearchResults(searchInput(["s3"], "show"), "login", { items: [], hasMore: false }, 10)
    expect(shown.items.map(item => item.id)).toEqual(["s5", "s4", "s3", "s1"])
    expect(shown.items.find(item => item.id === "s3")).toMatchObject({ archived: true, groupLabel: "Beta" })
    const only = deriveSearchResults(searchInput(["s3"], "only"), "login", { items: [], hasMore: false }, 10)
    expect(only.items.map(item => item.id)).toEqual(["s3"])
  })

  it("merges content matches after local rows and deduplicates with snippets", () => {
    const content = {
      items: [
        { sessionId: "s2", snippet: "uses login flow" },
        { sessionId: "s1", snippet: "login snippet" },
        { sessionId: "missing", snippet: "x" },
        { sessionId: "blank", snippet: "ignored" },
      ],
      hasMore: false,
    }
    const result = deriveSearchResults(searchInput(), "login", content, 10)
    expect(result.items.map(item => item.id)).toEqual(["s5", "s4", "s3", "s1", "s2"])
    expect(result.items.find(item => item.id === "s1")!.snippet).toBe("login snippet")
    expect(result.items.find(item => item.id === "s2")).toMatchObject({ workspaceLabel: "W1", groupLabel: null, snippet: "uses login flow" })
    expect(result.hasMore).toBe(false)
  })

  it("caps the merged list and reports more results", () => {
    const capped = deriveSearchResults(searchInput(), "login", { items: [], hasMore: false }, 2)
    expect(capped.items.map(item => item.id)).toEqual(["s5", "s4"])
    expect(capped.hasMore).toBe(true)
    const backendMore = deriveSearchResults(searchInput(), "login", { items: [], hasMore: true }, 10)
    expect(backendMore.hasMore).toBe(true)
  })

  it("supports fuzzy subsequence and session id substring matches", () => {
    expect(fuzzyScore("fxlb", "Fix login bug")).not.toBeNull()
    expect(fuzzyScore("zzz", "Fix login bug")).toBeNull()
    expect(fuzzyScore("", "anything")).toBeNull()
    expect(fuzzyScore("fix", "Fix login bug")).toBe(1000)
    const byId = deriveSearchResults(searchInput(), "ss-42", { items: [], hasMore: false }, 10)
    expect(byId.items.map(item => item.id)).toEqual(["ss-42"])
  })

  it("includes running child counts and failed flags from statuses", () => {
    const list = makeList(summaries, { s2: { values: { subagentCatalog: [{ id: "c1" }] } } })
    const input: SearchInput = {
      list, workspaces, groups, archivedSessionIds: [], archivedFilter: "default",
      statuses: statusMap([["s2", { completionFailed: true }], ["c1", { running: true }]]),
    }
    const item = deriveSearchResults(input, "write", { items: [], hasMore: false }, 10).items[0]!
    expect(item).toMatchObject({ id: "s2", failed: true, runningSubagentCount: 1 })
  })
})

describe("saved manual order", () => {
  const summaries = [
    sum("s1", { updatedAt: 1 }),
    sum("s2", { updatedAt: 3 }),
    sum("s3", { updatedAt: 2 }),
  ]
  const workspaces = [wsLike("w1", ["s1", "s2", "s3"])]

  it("respects a complete stored group order after pinned rows", () => {
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2", "s3"], order: ["s1", "s3", "s2"] }] } },
    }
    const tree = deriveTree(inputOf({ summaries, workspaces, groups, pinned: ["s2"] }))
    expect(tree.workspaces[0]!.sections[0]!.memberIds).toEqual(["s2", "s1", "s3"])
  })

  it("puts newly created members missing from the saved order above it by recency", () => {
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [], ungroupedOrder: ["s1"] } },
    }
    const withRunningNewcomer = [...summaries, sum("s4", { updatedAt: 4 })]
    const tree = deriveTree(inputOf({
      summaries: withRunningNewcomer,
      workspaces: [wsLike("w1", ["s1", "s2", "s3", "s4"])],
      groups,
      statuses: statusMap([["s4", { running: true }]]),
    }))
    expect(tree.workspaces[0]!.ungrouped!.memberIds).toEqual(["s4", "s2", "s3", "s1"])
  })

  it("puts unpinned newcomers above the saved group order while pinned rows still lead", () => {
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ["s1", "s2", "s3", "s4"], order: ["s1", "s3", "s2"] }] } },
    }
    const withRunningNewcomer = [...summaries, sum("s4", { updatedAt: 4 })]
    const tree = deriveTree(inputOf({
      summaries: withRunningNewcomer,
      workspaces: [wsLike("w1", ["s1", "s2", "s3", "s4"])],
      groups,
      pinned: ["s2"],
      statuses: statusMap([["s4", { running: true }]]),
    }))
    expect(tree.workspaces[0]!.sections[0]!.memberIds).toEqual(["s2", "s4", "s1", "s3"])
  })

  it("lifts a saved ungrouped row only after a user-message promotion, then settles into a newer manual order", () => {
    const updated = [
      sum("s1", { updatedAt: 1 }),
      sum("s2", { updatedAt: 99 }),
      sum("s3", { updatedAt: 2 }),
      sum("s4", { updatedAt: 12 }),
    ]
    const saved = ["s1", "s3", "s2", "s4"]
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [], ungroupedOrder: saved, ungroupedOrderAt: 10 } },
    }
    const input = inputOf({
      summaries: updated,
      workspaces: [wsLike("w1", ["s1", "s2", "s3", "s4"])],
      groups,
      statuses: statusMap([["s2", { running: true, completionUnread: true }]]),
    })
    // Activity alone changes neither the saved position nor the ordering of older rows.
    expect(deriveTree(input).workspaces[0]!.ungrouped!.memberIds).toEqual(["s1", "s3", "s2", "s4"])
    const promoted: GroupState = {
      version: 1, revision: 2,
      workspaces: { w1: { groups: [], ungroupedOrder: saved, ungroupedOrderAt: 10, promoted: { s2: 30 } } },
    }
    expect(deriveTree({ ...input, groups: promoted }).workspaces[0]!.ungrouped!.memberIds)
      .toEqual(["s2", "s1", "s3", "s4"])
    const reordered: GroupState = {
      version: 1, revision: 3,
      workspaces: { w1: { groups: [], ungroupedOrder: ["s1", "s4", "s3", "s2"], ungroupedOrderAt: 40, promoted: { s2: 30 } } },
    }
    expect(deriveTree({ ...input, groups: reordered }).workspaces[0]!.ungrouped!.memberIds)
      .toEqual(["s1", "s4", "s3", "s2"])
  })

  it("lifts promoted group members by promotion time while pins still lead and a newer manual drop holds", () => {
    const measured = [
      sum("s1", { updatedAt: 1 }),
      sum("s2", { updatedAt: 3 }),
      sum("s3", { updatedAt: 2 }),
      sum("s4", { updatedAt: 90 }),
      sum("s5", { updatedAt: 15 }),
    ]
    const ids = ["s1", "s2", "s3", "s4", "s5"]
    const saved = ["s1", "s3", "s2", "s5", "s4"]
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ids, order: saved, orderAt: 10 }] } },
    }
    const input = inputOf({ summaries: measured, workspaces: [wsLike("w1", ids)], groups, pinned: ["s3"] })
    expect(deriveTree(input).workspaces[0]!.sections[0]!.memberIds).toEqual(["s3", "s1", "s2", "s5", "s4"])
    const promoted: GroupState = {
      version: 1, revision: 2,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ids, order: saved, orderAt: 10 }], promoted: { s4: 20, s5: 30 } } },
    }
    expect(deriveTree({ ...input, groups: promoted }).workspaces[0]!.sections[0]!.memberIds)
      .toEqual(["s3", "s5", "s4", "s1", "s2"])
    const reordered: GroupState = {
      version: 1, revision: 3,
      workspaces: { w1: { groups: [{ id: "g1", name: "A", sessionIds: ids, order: saved, orderAt: 40 }], promoted: { s4: 20, s5: 30 } } },
    }
    expect(deriveTree({ ...input, groups: reordered }).workspaces[0]!.sections[0]!.memberIds)
      .toEqual(["s3", "s1", "s2", "s5", "s4"])
  })

  it("keeps memberIds independent of the watermark and collapse", () => {
    const many = Array.from({ length: 7 }, (_value, index) => sum(`m${index + 1}`, { updatedAt: index }))
    const groups: GroupState = {
      version: 1, revision: 1,
      workspaces: {
        w1: { groups: [{ id: "g1", name: "A", sessionIds: many.map(item => item.id), order: ["m7", "m1"] }] },
      },
    }
    const tree = deriveTree(inputOf({
      summaries: many,
      workspaces: [wsLike("w1", many.map(item => item.id))],
      groups,
      view: viewOf({ groupCollapsed: { g1: true } }),
    }))
    const section = tree.workspaces[0]!.sections[0]!
    expect(section.sessions).toEqual([])
    expect(section.memberIds).toEqual(["m6", "m5", "m4", "m3", "m2", "m7", "m1"])
    expect(section.memberIds).toHaveLength(7)
  })
})

describe("section status aggregation", () => {
  const summaries = [sum("s1"), sum("s2"), sum("s3")]
  const workspaces = [wsLike("w1", ["s1", "s2", "s3"])]
  const groups = groupsOf({ w1: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] })

  it("prefers running over failed and completed, and failed over completed", () => {
    const running = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([
        ["s1", { completionFailed: true, completionUnread: true }],
        ["s2", { running: true }],
      ]),
    }))
    expect(running.workspaces[0]!.sections[0]!.status).toBe("running")

    const failed = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([
        ["s1", { completionUnread: true }],
        ["s2", { completionFailed: true }],
      ]),
    }))
    expect(failed.workspaces[0]!.sections[0]!.status).toBe("failed")
  })

  it("reports completed, leaves idle sections undefined, and ignores collapse and the watermark", () => {
    const completed = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s2", { completionUnread: true }]]),
    }))
    expect(completed.workspaces[0]!.sections[0]!.status).toBe("completed")
    expect(completed.workspaces[0]!.ungrouped!.status).toBeUndefined()

    const collapsed = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s1", { running: true }]]),
      view: viewOf({ groupCollapsed: { g1: true } }),
    }))
    expect(collapsed.workspaces[0]!.sections[0]!.sessions).toEqual([])
    expect(collapsed.workspaces[0]!.sections[0]!.status).toBe("running")

    const many = Array.from({ length: 13 }, (_value, index) => sum(`m${index + 1}`, { updatedAt: 1000 - index }))
    const trimmed = deriveTree(inputOf({
      summaries: many,
      workspaces: [wsLike("w1", many.map(item => item.id))],
      groups: groupsOf({ w1: [{ id: "g1", name: "Work", sessionIds: many.map(item => item.id) }] }),
      statuses: statusMap([["m13", { completionFailed: true }]]),
    }))
    const section = trimmed.workspaces[0]!.sections[0]!
    expect(section.sessions.some(node => node.id === "m13")).toBe(false)
    expect(section.status).toBe("failed")
  })
})

describe("workspace status aggregation", () => {
  const summaries = [sum("s1"), sum("s2"), sum("s3"), sum("s4")]
  const workspaces = [wsLike("w1", ["s1", "s2", "s3"]), wsLike("w2", ["s4"])]
  const groups = groupsOf({ w1: [{ id: "g1", name: "Work", sessionIds: ["s1", "s2"] }] })
  const workspaceStatus = (tree: ReturnType<typeof deriveTree>, id: string) =>
    tree.workspaces.find(workspace => workspace.workspaceId === id)?.status

  it("aggregates groups and ungrouped sessions even when the workspace is fully collapsed", () => {
    const tree = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([
        ["s1", { completionFailed: true }],
        ["s2", { completionUnread: true }],
        ["s3", { running: true }],
      ]),
      view: viewOf({
        workspaceExpanded: { w1: false },
        groupCollapsed: { g1: true },
        ungroupedCollapsed: { [ungroupedSectionKey("w1")]: true },
      }),
    }))
    const collapsed = tree.workspaces.find(workspace => workspace.workspaceId === "w1")!
    expect(collapsed.expanded).toBe(false)
    expect(collapsed.sections).toEqual([])
    expect(collapsed.ungrouped).toBeNull()
    expect(collapsed.sessionCount).toBe(3)
    expect(collapsed.status).toBe("running")
    expect(tree.workspaces.find(workspace => workspace.workspaceId === "w2")!.status).toBeUndefined()
  })

  it("prefers running over failed over completed across sections and keeps workspaces independent", () => {
    const failedAndCompleted = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([
        ["s1", { completionUnread: true }],
        ["s2", { completionFailed: true, completionUnread: true }],
        ["s4", { completionUnread: true }],
      ]),
      view: viewOf({ workspaceExpanded: { w1: false } }),
    }))
    expect(workspaceStatus(failedAndCompleted, "w1")).toBe("failed")
    expect(failedAndCompleted.workspaces[0]!.sections[0]?.status).toBeUndefined()
    expect(workspaceStatus(failedAndCompleted, "w2")).toBe("completed")

    const runningBeatsFailed = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([
        ["s1", { completionFailed: true }],
        ["s3", { running: true }],
      ]),
      view: viewOf({ workspaceExpanded: { w1: false } }),
    }))
    expect(workspaceStatus(runningBeatsFailed, "w1")).toBe("running")
  })

  it("reports completed for unread results, ignores idle rows, and counts members hidden by the watermark", () => {
    const completed = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s3", { completionUnread: true }]]),
    }))
    expect(workspaceStatus(completed, "w1")).toBe("completed")
    expect(workspaceStatus(completed, "w2")).toBeUndefined()

    const many = Array.from({ length: 13 }, (_value, index) => sum(`m${index + 1}`, { updatedAt: 1000 - index }))
    const trimmed = deriveTree(inputOf({
      summaries: many,
      workspaces: [wsLike("w1", many.map(item => item.id))],
      groups: groupsOf({ w1: [{ id: "g1", name: "Work", sessionIds: many.map(item => item.id) }] }),
      statuses: statusMap([["m13", { completionFailed: true }]]),
    }))
    const workspace = trimmed.workspaces[0]!
    expect(workspace.sections[0]!.sessions.some(node => node.id === "m13")).toBe(false)
    expect(workspace.status).toBe("failed")
  })

  it("aggregates only sessions visible under the current archive filter", () => {
    const hidden = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s1", { running: true }], ["s4", { completionUnread: true }]]),
      archived: ["s1", "s4"],
    }))
    expect(workspaceStatus(hidden, "w1")).toBeUndefined()
    expect(workspaceStatus(hidden, "w2")).toBeUndefined()

    const shown = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s1", { running: true }], ["s4", { completionUnread: true }]]),
      archived: ["s1", "s4"],
      view: viewOf({ archivedFilter: "show" }),
    }))
    expect(workspaceStatus(shown, "w1")).toBe("running")
    expect(workspaceStatus(shown, "w2")).toBe("completed")

    const onlyArchived = deriveTree(inputOf({
      summaries, workspaces, groups,
      statuses: statusMap([["s1", { completionUnread: true }], ["s4", { running: true }]]),
      archived: ["s1", "s4"],
      view: viewOf({ archivedFilter: "only" }),
    }))
    expect(workspaceStatus(onlyArchived, "w1")).toBe("completed")
    expect(workspaceStatus(onlyArchived, "w2")).toBe("running")
  })
})

describe("time helpers", () => {
  const t: Translate = (key, params) => params === undefined ? `<${key}>` : `<${key}:${String(params["n"] ?? params["t"])}>`
  it("buckets relative time", () => {
    const now = 10_000_000_000
    expect(relativeTime(now - 10_000, now)).toEqual({ unit: "now", n: 0 })
    expect(relativeTime(now - 5 * 60_000, now)).toEqual({ unit: "minutes", n: 5 })
    expect(relativeTime(now - 3 * 3_600_000, now)).toEqual({ unit: "hours", n: 3 })
    expect(relativeTime(now - 2 * 86_400_000, now)).toEqual({ unit: "days", n: 2 })
    expect(relativeTime(now - 65 * 86_400_000, now)).toEqual({ unit: "months", n: 2 })
    expect(relativeTime(now - 800 * 86_400_000, now)).toEqual({ unit: "years", n: 2 })
    expect(relativeTime(now + 500_000, now)).toEqual({ unit: "now", n: 0 })
  })
  it("formats labels through the dictionary", () => {
    const now = 10_000_000_000
    expect(timeLabel(now - 10_000, now, t)).toBe("<time.now>")
    expect(timeLabel(now - 5 * 60_000, now, t)).toBe("<time.minutes:5>")
    expect(agoLabel(now - 2 * 3_600_000, now, t)).toBe("<time.ago:<time.hours:2>>")
    expect(agoLabel(now, now, t)).toBe("<time.now>")
  })
})
