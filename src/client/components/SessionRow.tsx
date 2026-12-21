/** One session row inside a group, the ungrouped bucket, or the stray section. */
import type { DragEvent, ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SessionNode } from "../tree.ts"
import { timeLabel, type Translate } from "../time.ts"
import { IconMore, IconPin } from "../icons.tsx"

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

function statusLabel(node: SessionNode, t: Translate): string | undefined {
  switch (node.pendingInteraction) {
    case "approval": return t("status.approval")
    case "plan-review": return t("status.planReview")
    case "question": return t("status.question")
    case undefined: break
  }
  if (node.running) return t("status.running")
  if (node.failed) return t("status.failed")
  if (node.completed) return t("status.completed")
  if (node.archived) return t("rowArchived")
  return undefined
}

function statusClass(node: SessionNode): string {
  if (node.pendingInteraction !== undefined) return " pending"
  if (node.running) return " running"
  if (node.failed) return " failed"
  if (node.completed) return " completed"
  if (node.archived) return " archived"
  return ""
}

/** Session row: status dot, title, pin marker, relative time and menu button. */
export function SessionRow({ node, now, t, dragging, onOpen, onMenu, onDragStart, onDragEnd }: SessionRowProps): ReactElement {
  const title = node.blank ? t("newSession") : (node.title !== "" ? node.title : t("untitled"))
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
        <span className={`dsh-wg-dot${statusClass(node)}`} title={label} aria-label={label} role={label === undefined ? undefined : "img"} />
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
