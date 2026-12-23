/** One session row inside a group, the ungrouped bucket, or the stray section. */
import type { DragEvent, ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SessionNode } from "../tree.ts"
import { timeLabel, type Translate } from "../time.ts"
import { statusLabel, statusTone } from "../status.ts"
import { IconArchive, IconMore, IconPin, IconPinOutline, IconUnarchive } from "../icons.tsx"
import { StatusIcon } from "./StatusIcon.tsx"

export interface SessionRowProps {
  readonly node: SessionNode
  readonly now: number
  readonly t: Translate
  readonly dragging: boolean
  readonly dropPosition?: "before" | "after" | null
  readonly onOpen: (node: SessionNode) => void
  readonly onArchive: (node: SessionNode) => void
  readonly onUnarchive: (node: SessionNode) => void
  readonly onPin: (node: SessionNode) => void
  readonly onUnpin: (node: SessionNode) => void
  readonly onMenu: (node: SessionNode, point: Point) => void
  readonly onDragStart: (node: SessionNode, event: DragEvent<HTMLDivElement>) => void
  readonly onDragEnd: () => void
}


/** Session row: status dot, title, pin marker, relative time, pin toggle, archive toggle and menu button. */
export function SessionRow({ node, now, t, dragging, dropPosition = null, onOpen, onArchive, onUnarchive, onPin, onUnpin, onMenu, onDragStart, onDragEnd }: SessionRowProps): ReactElement {
  const title = node.blank ? t("newSession") : (node.title !== "" ? node.title : t("untitled"))
  const tone = statusTone(node)
  const label = statusLabel(node, t)
  const draggable = !node.blank && !node.archived && node.workspaceId !== ""
  const classes = [
    "dsh-wg-row", "dsh-wg-session",
    node.current ? "selected" : "",
    node.archived ? "archived" : "",
    node.pinned ? "pinned" : "",
    dragging ? "dragging" : "",
    dropPosition === null ? "" : `drop-${dropPosition}`,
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
      <span className="dsh-wg-time">{timeLabel(node.updatedAt, now, t)}</span>
      <span className="dsh-wg-actions">
        {node.archived ? null : (
          <button
            type="button"
            className={`dsh-wg-rowbtn dsh-wg-pinbtn${node.pinned ? " dsh-wg-pinbtn-active" : ""}`}
            aria-label={t(node.pinned ? "actions.unpinSession" : "actions.pinSession", { name: title })}
            aria-pressed={node.pinned}
            title={t(node.pinned ? "unpinSession" : "pinSession")}
            onClick={(event) => {
              event.stopPropagation()
              if (node.pinned) onUnpin(node)
              else onPin(node)
            }}
          >
            {node.pinned ? <IconPin /> : <IconPinOutline />}
          </button>
        )}
        <button
          type="button"
          className="dsh-wg-rowbtn"
          aria-label={t(node.archived ? "actions.unarchiveSession" : "actions.archiveSession", { name: title })}
          title={t(node.archived ? "unarchiveSession" : "archiveSession")}
          onClick={(event) => {
            event.stopPropagation()
            if (node.archived) onUnarchive(node)
            else onArchive(node)
          }}
        >
          {node.archived ? <IconUnarchive /> : <IconArchive />}
        </button>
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
