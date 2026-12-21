/** Flat search result list with workspace and group labels. */
import type { ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SearchResultNode, SearchResultSet } from "../tree.ts"
import type { Translate } from "../time.ts"

export interface SearchResultsProps {
  readonly pending: boolean
  readonly error: string | null
  readonly results: SearchResultSet | null
  readonly limit: number
  readonly t: Translate
  readonly onOpen: (item: SearchResultNode) => void
  readonly onMenu: (item: SearchResultNode, point: Point) => void
}

function resultDot(item: SearchResultNode): string {
  if (item.pendingInteraction !== undefined) return " pending"
  if (item.running) return " running"
  if (item.failed) return " failed"
  if (item.completed) return " completed"
  if (item.archived) return " archived"
  return ""
}

/** Renders loading, failure, empty, or merged result rows with a refine hint. */
export function SearchResults({ pending, error, results, limit, t, onOpen, onMenu }: SearchResultsProps): ReactElement {
  if (error !== null) {
    return <div className="dsh-wg-error" role="alert"><span className="dsh-wg-error-text">{error}</span></div>
  }
  if (results === null) {
    return <div className="dsh-wg-empty">{pending ? t("searchPending") : t("searchNoResults")}</div>
  }
  if (results.items.length === 0) {
    return <div className="dsh-wg-empty">{pending ? t("searchPending") : t("searchNoResults")}</div>
  }
  return (
    <>
      {results.items.map((item) => {
        const title = item.title !== "" ? item.title : t("untitled")
        const classes = ["dsh-wg-searchresult", item.archived ? "archived" : ""].filter(Boolean).join(" ")
        return (
          <button
            key={item.id}
            type="button"
            className={classes}
            data-session-id={item.id}
            onClick={() => { onOpen(item) }}
            onContextMenu={(event) => {
              event.preventDefault()
              onMenu(item, { x: event.clientX, y: event.clientY })
            }}
          >
            <span className="dsh-wg-result-heading">
              <span className={`dsh-wg-dot${resultDot(item)}`} />
              <span className="dsh-wg-result-title">{title}</span>
            </span>
            <span className="dsh-wg-result-meta">
              <span className="dsh-wg-result-ws">{item.workspaceLabel}</span>
              {item.groupLabel === null ? null : <span className="dsh-wg-result-group">{item.groupLabel}</span>}
              {item.snippet === undefined ? null : <span className="dsh-wg-result-snippet">{item.snippet}</span>}
            </span>
          </button>
        )
      })}
      {results.hasMore ? <div className="dsh-wg-more">{t("searchHasMore", { n: limit })}</div> : null}
      {pending ? <div className="dsh-wg-more">{t("searchPending")}</div> : null}
    </>
  )
}
