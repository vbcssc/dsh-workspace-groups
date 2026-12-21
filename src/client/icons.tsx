/** Self-drawn 16px stroke icons shared by rows, toolbar and context-menu actions. */
import type { ReactElement } from "react"

const stroke = {
  width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor",
  strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
} as const

export function IconChevronRight(): ReactElement {
  return <svg {...stroke} width={10} height={10}><path d="M6 3.5 10.5 8 6 12.5" /></svg>
}

export function IconFolder(): ReactElement {
  return <svg {...stroke}><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" /></svg>
}

export function IconLayers(): ReactElement {
  return <svg {...stroke}><path d="m8 2 6 3.2-6 3.2-6-3.2z" /><path d="m2 8.2 6 3.2 6-3.2" /><path d="m2 11.2 6 3.2 6-3.2" /></svg>
}

export function IconFolderPlus(): ReactElement {
  return <svg {...stroke}><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" /><path d="M8 7.2v3.6M6.2 9h3.6" /></svg>
}

export function IconPlus(): ReactElement {
  return <svg {...stroke}><path d="M8 3.2v9.6M3.2 8h9.6" /></svg>
}

export function IconPlusCircle(): ReactElement {
  return <svg {...stroke}><circle cx="8" cy="8" r="5.5" /><path d="M8 5.4v5.2M5.4 8h5.2" /></svg>
}

export function IconMore(): ReactElement {
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" />
    </svg>
  )
}

export function IconSearch(): ReactElement {
  return <svg {...stroke}><circle cx="7" cy="7" r="4.2" /><path d="m10.3 10.3 3.2 3.2" /></svg>
}

export function IconClose(): ReactElement {
  return <svg {...stroke}><path d="m4 4 8 8M12 4l-8 8" /></svg>
}

export function IconFilter(): ReactElement {
  return <svg {...stroke}><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
}

export function IconPin(): ReactElement {
  return <svg {...stroke}><path d="M9.4 2.6 13.4 6.6 12 8l-1.5-.5-2.3 2.3.4 1.7-1.2 1.2-2.1-2.1-3.1 3.1-.8-.8 3.1-3.1-2.1-2.1 1.2-1.2 1.7.4L7.6 5l-.5-1.5z" /></svg>
}

export function IconSidebarExpand(): ReactElement {
  return <svg {...stroke}><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M6.5 2.5v11M9.5 6.2 11.8 8l-2.3 1.8" /></svg>
}

export function IconRename(): ReactElement {
  return <svg {...stroke}><path d="m10.8 2.8 2.4 2.4-7.4 7.4-3 .6.6-3z" /><path d="m9.2 4.4 2.4 2.4" /></svg>
}

export function IconTrash(): ReactElement {
  return <svg {...stroke}><path d="M2.8 4.5h10.4M6 4.5V3.2h4v1.3M4.2 4.5l.6 8.3h6.4l.6-8.3M6.6 7v3.6M9.4 7v3.6" /></svg>
}

export function IconArrowUp(): ReactElement {
  return <svg {...stroke}><path d="M8 12.5v-9M4.2 7.2 8 3.5l3.8 3.7" /></svg>
}

export function IconArrowDown(): ReactElement {
  return <svg {...stroke}><path d="M8 3.5v9M4.2 8.8 8 12.5l3.8-3.7" /></svg>
}

export function IconMoveTo(): ReactElement {
  return <svg {...stroke}><path d="M2 12.5V5a1.5 1.5 0 0 1 1.5-1.5h1.7L6.5 5h3A1.5 1.5 0 0 1 11 6.5v1" /><path d="M9.5 10.5h4M11.8 8.7l1.8 1.8-1.8 1.8" /></svg>
}

export function IconCollapseAll(): ReactElement {
  return <svg {...stroke}><path d="m4 7.5 4-3.8 4 3.8" /><path d="m4 12.5 4-3.8 4 3.8" /></svg>
}

export function IconExpandAll(): ReactElement {
  return <svg {...stroke}><path d="m4 3.5 4 3.8 4-3.8" /><path d="m4 8.5 4 3.8 4-3.8" /></svg>
}

export function IconArchive(): ReactElement {
  return <svg {...stroke}><rect x="2.5" y="3" width="11" height="3" rx="0.8" /><path d="M3.5 6v6.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6M6.5 8.8h3" /></svg>
}

/** Menu icon components by context-menu icon key. */
export const MENU_ICON_COMPONENTS: Readonly<Record<string, () => ReactElement>> = {
  "workspaceGroup.newGroup": IconFolderPlus,
  "workspaceGroup.rename": IconRename,
  "workspaceGroup.delete": IconTrash,
  "workspaceGroup.deleteSession": IconTrash,
  "workspaceGroup.moveUp": IconArrowUp,
  "workspaceGroup.moveDown": IconArrowDown,
  "workspaceGroup.newSession": IconPlusCircle,
  "workspaceGroup.moveTo": IconMoveTo,
  "workspaceGroup.archiveAll": IconArchive,
}
