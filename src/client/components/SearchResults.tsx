/** Flat search result list with workspace and group labels. */
import type { ReactElement } from "react"
import type { Point } from "../contract.ts"
import type { SearchResultNode, SearchResultSet } from "../tree.ts"
import type { Translate } from "../time.ts"
import { statusLabel, statusTone } from "../status.ts"
import { StatusIcon } from "./StatusIcon.tsx"

export interface SearchResultsProps {
  readonly pending: boolean
  readonly error: string | null
  readonly results: SearchResultSet | null
  readonly limit: number
  readonly contentSearchDisabled: boolean
  readonly t: Translate
  readonly onOpen: (item: SearchResultNode) => void
  readonly onMenu: (item: SearchResultNode, point: Point) => void
}


/** Renders local matches, an optional search failure, and status hints below the rows. */
export function SearchResults({
  pending, error, results, limit, contentSearchDisabled, t, onOpen, onMenu,
}: SearchResultsProps): ReactElement {
  const emptyLabel = pending ? t("searchPending") : t("searchNoResults")
  return (
    <>
      {error === null ? null : (
        <div className="dsh-wg-error" role="alert"><span className="dsh-wg-error-text">{error}</span></div>
      )}
      {results === null || results.items.length === 0 ? (
        <div className="dsh-wg-empty">{emptyLabel}</div>
      ) : results.items.map((item) => {
        const title = item.title !== "" ? item.title : t("untitled")
        const classes = ["dsh-wg-searchresult", item.archived ? "archived" : ""].filter(Boolean).join(" ")
        const tone = statusTone(item)
        const label = statusLabel(item, t)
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
              <span className="dsh-wg-result-dotslot">
                {tone === undefined || label === undefined ? null : <StatusIcon tone={tone} label={label} />}
              </span>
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
      {results !== null && results.items.length > 0 && results.hasMore
        ? <div className="dsh-wg-more">{t("searchHasMore", { n: limit })}</div>
        : null}
      {pending && results !== null && results.items.length > 0
        ? <div className="dsh-wg-more">{t("searchPending")}</div>
        : null}
      {contentSearchDisabled ? <div className="dsh-wg-more">{t("searchContentDisabled")}</div> : null}
    </>
  )
}
