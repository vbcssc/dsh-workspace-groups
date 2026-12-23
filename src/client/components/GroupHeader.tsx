/** Header row shared by group, ungrouped and stray sections, including drop targets. */
import type { DragEvent, ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SectionNode, SectionStatusTone } from "../tree.ts"
import type { Translate } from "../time.ts"
import { IconChevronRight, IconLayers, IconMore, IconPlus } from "../icons.tsx"
import { StatusIcon } from "./StatusIcon.tsx"

const SECTION_STATUS_KEYS: Record<SectionStatusTone, string> = {
  running: "status.groupRunning",
  failed: "status.groupFailed",
  completed: "status.groupCompleted",
}

export interface GroupHeaderProps {
  readonly section: SectionNode
  readonly t: Translate
  readonly dropActive: boolean
  readonly onToggle: () => void
  readonly onMenu?: (point: Point) => void
  readonly onNewSession?: () => void
  readonly onContextMenu?: (point: Point) => void
  readonly onDragOver?: (event: DragEvent<HTMLDivElement>) => void
  readonly onDragLeave?: (event: DragEvent<HTMLDivElement>) => void
  readonly onDrop?: (event: DragEvent<HTMLDivElement>) => void
}

/** Section header: chevron, optional bucket glyph, title, count and hover actions. */
export function GroupHeader(props: GroupHeaderProps): ReactElement {
  const { section, t, dropActive, onToggle, onMenu, onNewSession, onContextMenu } = props
  const isGroup = section.kind === "group"
  const title = isGroup ? section.name : section.kind === "ungrouped" ? t("ungrouped") : t("stray")
  const classes = [
    "dsh-wg-row", isGroup ? "dsh-wg-grouprow" : "dsh-wg-ungroupedrow",
    section.collapsed ? "" : "open",
    dropActive ? "dsh-wg-drop" : "",
  ].filter(Boolean).join(" ")
  const hasActions = onMenu !== undefined || onNewSession !== undefined
  const newSessionLabel = section.kind === "group" ? t("newSessionInGroup") : t("newSessionInUngrouped")
  return (
    <div
      className={classes}
      role="treeitem"
      aria-expanded={!section.collapsed}
      tabIndex={0}
      data-section-key={section.key}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle() }
      }}
      onContextMenu={onContextMenu === undefined ? undefined : (event) => {
        event.preventDefault()
        onContextMenu({ x: event.clientX, y: event.clientY })
      }}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
    >
      <span className={`dsh-wg-chevron${section.collapsed ? "" : " open"}`}><IconChevronRight /></span>
      {isGroup ? null : <span className="dsh-wg-leading"><IconLayers /></span>}
      {section.status === undefined
        ? null
        : <StatusIcon tone={section.status} label={t(SECTION_STATUS_KEYS[section.status])} />}
      <span className="dsh-wg-title">{title}</span>
      <span className="dsh-wg-count">{section.sessionCount}</span>
      {hasActions ? (
        <span className="dsh-wg-actions">
          {onNewSession === undefined ? null : (
            <button
              type="button"
              className="dsh-wg-rowbtn"
              aria-label={newSessionLabel}
              title={newSessionLabel}
              onClick={(event) => { event.stopPropagation(); onNewSession() }}
            >
              <IconPlus />
            </button>
          )}
          {onMenu === undefined ? null : (
            <button
              type="button"
              className="dsh-wg-rowbtn"
              aria-label={isGroup ? t("actions.group", { name: section.name }) : t("menu.more")}
              title={t("menu.more")}
              onClick={(event) => {
                event.stopPropagation()
                const rect = event.currentTarget.getBoundingClientRect()
                onMenu({ x: rect.right, y: rect.bottom })
              }}
            >
              <IconMore />
            </button>
          )}
        </span>
      ) : null}
    </div>
  )
}
