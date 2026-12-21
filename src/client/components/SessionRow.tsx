/** One session row inside a group, the ungrouped bucket, or the stray section. */
import type { DragEvent, ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SessionNode } from "../tree.ts"
import { timeLabel, type Translate } from "../time.ts"
import { statusLabel, statusTone } from "../status.ts"
import { IconMore, IconPin } from "../icons.tsx"
import { StatusIcon } from "./StatusIcon.tsx"

export interface SessionRowProps {
  readonly node: SessionNode
  readonly now: number
  readonly t: Translate
  readonly dragging: boolean
  readonly onOpen: (node: SessionNode) => void
  readonly onMenu: (node: SessionNode, point: Point) => void
  readonly onDragStart: (node: SessionNode, event: DragEvent<HTMLDivElement>) => void
  readonly onDragEnd: () => void
}


/** Session row: status dot, title, pin marker, relative time and menu button. */
export function SessionRow({ node, now, t, dragging, onOpen, onMenu, onDragStart, onDragEnd }: SessionRowProps): ReactElement {
  const title = node.blank ? t("newSession") : (node.title !== "" ? node.title : t("untitled"))
  const tone = statusTone(node)
  const label = statusLabel(node, t)
  const draggable = !node.blank && !node.archived && node.workspaceId !== ""
  const classes = [
    "dsh-wg-row", "dsh-wg-session",
    node.current ? "selected" : "",
    node.archived ? "archived" : "",
    dragging ? "dragging" : "",
  ].filter(Boolean).join(" ")
  return (
    <div
      className={classes}
      role="treeitem"
      aria-selected={node.current}
      aria-current={node.current ? "true" : undefined}
      tabIndex={0}
      draggable={draggable}
      data-session-id={node.id}
      onClick={() => { onOpen(node) }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); onOpen(node) }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(node, { x: event.clientX, y: event.clientY })
      }}
      onDragStart={(event) => { onDragStart(node, event) }}
      onDragEnd={onDragEnd}
    >
      <span className="dsh-wg-slot">
        {tone === undefined || label === undefined ? null : <StatusIcon tone={tone} label={label} />}
      </span>
      <span className="dsh-wg-title">{title}</span>
      {node.pinned ? <span className="dsh-wg-pin" title={t("rowPinned")}><IconPin /></span> : null}
      <span className="dsh-wg-time">{timeLabel(node.updatedAt, now, t)}</span>
      <span className="dsh-wg-actions">
        <button
          type="button"
          className="dsh-wg-rowbtn"
          aria-label={t("actions.session", { name: title })}
          title={t("menu.more")}
          onClick={(event) => {
            event.stopPropagation()
            const rect = event.currentTarget.getBoundingClientRect()
            onMenu(node, { x: rect.right, y: rect.bottom })
          }}
        >
          <IconMore />
        </button>
      </span>
    </div>
  )
}
