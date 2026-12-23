/** Stylesheet injected once per document by the client entry, scoped under .dsh-wg. */

export const STYLE_ID = "dsh-workspace-groups"

export const STYLES = `
.dsh-wg {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
}
.dsh-wg:not(.dsh-wg-rail) {
  flex: none;
  max-height: 100cqh;
}
.dsh-wg-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding-left: var(--dsh-sidebar-row-padding);
  margin-bottom: 0;
  box-sizing: border-box;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-heading {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  line-height: 20px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-wg-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0;
  height: 32px;
  padding: 0 4px 0 0;
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-search .dsh-wg-iconbtn {
  width: 28px;
  height: 31px;
}
.dsh-wg-search-input {
  flex: 1;
  width: 0;
  min-width: 0;
  margin-left: -2px;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13px;
  line-height: 18px;
  color: var(--dsw-alias-label-primary);
}
.dsh-wg-search-input::placeholder {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-iconbtn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  padding: 0;
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wg-iconbtn:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-wg-iconbtn > svg {
  width: 16px;
  height: 16px;
}
.dsh-wg-rowbtn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin: -4px;
  border: none;
  border-radius: var(--dsw-radius-xs);
  padding: 0;
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-rowbtn > svg {
  width: 14px;
  height: 14px;
}
@media (hover: hover) {
  .dsh-wg-iconbtn:not(:disabled):hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dsh-wg-rowbtn:hover {
    color: var(--dsw-alias-label-primary);
  }
}
.dsh-wg-iconbtn:focus-visible,
.dsh-wg-rowbtn:focus-visible,
.dsh-wg-row:focus-visible,
.dsh-wg-overflow:focus-visible,
.dsh-wg-searchresult:focus-visible,
.dsh-wg-railbtn:focus-visible,
.dsh-wg-linkbtn:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dsh-wg-list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  padding-bottom: 8px;
}
.dsh-wg-workspace,
.dsh-wg-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-wg-row {
  display: flex;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap);
  box-sizing: border-box;
  border-radius: var(--dsw-radius-md);
  border-inline: var(--dsh-sidebar-paint-inset) solid transparent;
  background-clip: padding-box;
  padding: 0 8px;
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
  color: var(--dsw-alias-label-primary);
}
.dsh-wg-wsrow {
  height: 32px;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));
}
.dsh-wg-grouprow {
  height: 28px;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 12px);
  color: var(--dsw-alias-label-secondary);
}
.dsh-wg-ungroupedrow {
  height: 28px;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 12px);
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-session {
  height: 32px;
  gap: 0;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 24px);
}
@media (hover: hover) {
  .dsh-wg-row:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-wg-row.selected,
.dsh-wg-row.menu-open {
  background-color: var(--dsw-alias-interactive-bg-hover);
}
.dsh-wg-wsrow.current .dsh-wg-leading {
  color: var(--dsw-alias-state-business-primary);
}
.dsh-wg-chevron {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 20px;
  color: var(--dsw-alias-label-caption);
  transition: transform 150ms var(--ds-ease-in-out);
}
.dsh-wg-chevron > svg {
  width: 10px;
  height: 10px;
}
.dsh-wg-chevron.open {
  transform: rotate(90deg);
}
.dsh-wg-leading,
.dsh-wg-slot {
  flex: none;
  width: 16px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-leading > svg {
  width: 16px;
  height: 16px;
}
.dsh-wg-iconbtn.dsh-wg-active {
  color: var(--dsw-alias-state-business-primary);
}
.dsh-wg-rowbtn.dsh-wg-pinbtn-active {
  color: var(--dsw-alias-label-primary);
}
.dsh-wg-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 20px;
}
.dsh-wg-grouprow .dsh-wg-title {
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wg-ungroupedrow .dsh-wg-title {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-session .dsh-wg-title {
  margin: 0 12px 0 var(--dsh-sidebar-label-gap);
}
.dsh-wg-session.archived .dsh-wg-title {
  color: var(--dsw-alias-label-caption);
}
.dsh-wg-count {
  flex: none;
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-time {
  flex: none;
  font-size: 10px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  margin-inline-end: -1px;
}
.dsh-wg-ind {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 20px;
}
.dsh-wg-ind > svg {
  display: block;
  width: 14px;
  height: 14px;
  transform-origin: center;
}
.dsh-wg-ind.pending,
.dsh-wg-ind.running {
  color: var(--dsw-alias-state-business-primary);
}
.dsh-wg-ind.completed {
  color: var(--dsw-alias-state-success-primary);
}
.dsh-wg-ind.failed {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-wg-ind.running > svg {
  animation: dsh-wg-spin 0.9s linear infinite;
}
@keyframes dsh-wg-spin {
  to {
    transform: rotate(360deg);
  }
}
.dsh-wg-actions {
  flex: none;
  display: none;
  align-items: center;
  gap: 12px;
  margin-left: 1px;
}
.dsh-wg-session .dsh-wg-actions {
  gap: 4px;
}
.dsh-wg-grouprow .dsh-wg-actions,
.dsh-wg-ungroupedrow .dsh-wg-actions {
  gap: 4px;
  margin-left: 0;
}
@media (hover: hover) {
  .dsh-wg-row:hover .dsh-wg-actions,
  .dsh-wg-row:focus-within .dsh-wg-actions,
  .dsh-wg-row.menu-open .dsh-wg-actions,
  .dsh-wg-row.pinned .dsh-wg-actions {
    display: inline-flex;
  }
  .dsh-wg-row.pinned:not(:hover):not(:focus-within):not(.menu-open) .dsh-wg-actions > .dsh-wg-rowbtn:not(.dsh-wg-pinbtn) {
    display: none;
  }
  .dsh-wg-session:hover .dsh-wg-title,
  .dsh-wg-session.menu-open .dsh-wg-title {
    text-overflow: clip;
  }
}
@media (hover: none) {
  .dsh-wg-actions {
    display: inline-flex;
  }
  .dsh-wg-session .dsh-wg-time {
    display: none;
  }
}
.dsh-wg-deletebar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0 8px 6px;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l4);
  background: var(--dsw-alias-button-elevated-fill);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 17px;
}
.dsh-wg-deletebar-text {
  word-break: break-word;
}
.dsh-wg-deletebar-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.dsh-wg-deletebar-btn {
  height: 24px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
}
.dsh-wg-deletebar-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-wg-deletebar-btn.danger {
  border-color: transparent;
  background: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-label-primary-inverted);
}
.dsh-wg-deletebar-btn.danger:hover {
  background: var(--dsw-alias-state-error-primary);
  filter: brightness(1.08);
}
.dsh-wg-inline {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 0 8px;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 12px);
  box-sizing: border-box;
}
.dsh-wg-inline-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 0.5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-button-elevated-fill);
  color: inherit;
  font-size: 13px;
  line-height: 18px;
  outline: none;
}
.dsh-wg-inline-input:focus {
  border-color: var(--dsw-alias-state-business-primary);
}
.dsh-wg-overflow {
  display: flex;
  align-items: center;
  height: 28px;
  box-sizing: border-box;
  border: none;
  border-radius: var(--dsw-radius-md);
  padding: 0 8px;
  padding-inline-start: calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + 24px);
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
  text-align: left;
}
@media (hover: hover) {
  .dsh-wg-overflow:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
}
.dsh-wg-row.dsh-wg-drop,
.dsh-wg-overflow.dsh-wg-drop {
  background-color: var(--dsw-alias-interactive-bg-hover);
  outline: 1px dashed var(--dsw-alias-state-business-primary);
  outline-offset: -1px;
}
.dsh-wg-session.drop-before,
.dsh-wg-session.drop-after {
  position: relative;
}
.dsh-wg-session.drop-before::before,
.dsh-wg-session.drop-after::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  border-radius: 1px;
  background: var(--dsw-alias-state-business-primary);
  pointer-events: none;
}
.dsh-wg-session.drop-before::before {
  top: -2px;
}
.dsh-wg-session.drop-after::after {
  bottom: -2px;
}
.dsh-wg-searchresult {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: 100%;
  min-height: 48px;
  box-sizing: border-box;
  border: none;
  border-radius: var(--dsw-radius-lg);
  padding: 4px calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));
  border-inline: var(--dsh-sidebar-paint-inset) solid transparent;
  background: transparent;
  background-clip: padding-box;
  cursor: pointer;
  text-align: left;
  color: var(--dsw-alias-label-primary);
}
@media (hover: hover) {
  .dsh-wg-searchresult:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-wg-result-heading {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-wg-result-dotslot {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 20px;
}
.dsh-wg-result-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 20px;
}
.dsh-wg-result-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: calc(16px + var(--dsh-sidebar-label-gap));
}
.dsh-wg-result-ws,
.dsh-wg-result-group,
.dsh-wg-result-snippet {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 17px;
}
.dsh-wg-result-ws {
  flex: none;
  max-width: 40%;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-result-group {
  flex: none;
  max-width: 30%;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-result-snippet {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-secondary);
}
.dsh-wg-searchresult.archived .dsh-wg-result-title,
.dsh-wg-searchresult.archived .dsh-wg-result-ws,
.dsh-wg-searchresult.archived .dsh-wg-result-group,
.dsh-wg-searchresult.archived .dsh-wg-result-snippet {
  color: var(--dsw-alias-label-caption);
}
.dsh-wg-error {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 8px 0;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 16px;
}
.dsh-wg-error-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dsh-wg-linkbtn {
  flex: none;
  border: none;
  border-radius: var(--dsw-radius-xs);
  padding: 2px 6px;
  background: transparent;
  color: var(--dsw-alias-state-business-primary);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
}
.dsh-wg-empty {
  padding: 12px 8px;
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  text-align: center;
}
.dsh-wg-more {
  margin: 4px 8px 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-wg-rail {
  flex: 1;
  align-items: flex-start;
  padding-left: var(--dsh-sidebar-inline-padding);
}
.dsh-wg-railbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: none;
  border-radius: var(--dsw-radius-md);
  padding: 0;
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-primary);
}
@media (hover: hover) {
  .dsh-wg-railbtn:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-wg-railbtn > svg {
  width: 16px;
  height: 16px;
}
.dsh-wg-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-wg-chevron {
    transition: none;
  }
  .dsh-wg-ind.running > svg {
    animation: none;
  }
}
`
