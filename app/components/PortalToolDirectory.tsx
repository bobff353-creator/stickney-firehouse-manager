"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import type { PortalToolGroup, PortalToolItem } from "../portal-menu-items";
import { matchesWorkspace } from "../workspace-help";
import type { PortalPage } from "../portal-navigation";
import "./portal-tool-directory.css";

export default function PortalToolDirectory({ groups, shortcuts, currentPage, renderLink, onNavigate, renderIcon }: {
  groups: PortalToolGroup[];
  shortcuts: readonly PortalToolItem[];
  currentPage: PortalPage;
  renderLink?: (item: PortalToolItem) => ReactNode;
  onNavigate?: (page: PortalPage) => void;
  renderIcon?: (page: PortalPage) => ReactNode;
}) {
  const id = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = terms.length ? [
    ...shortcuts.map(item => ({ item, category: "" })),
    ...groups.flatMap(group => group.items.map(item => ({ item, category: group.label }))),
  ].filter(({ item, category }) => terms.every(term =>
    `${item.label} ${category}`.toLowerCase().includes(term) || matchesWorkspace(item.page, term)
  )) : [];
  function renderItem(item: PortalToolItem) {
    if (renderLink) return renderLink(item);
    return <button key={item.page} type="button" aria-current={currentPage === item.page ? "page" : undefined} onClick={() => onNavigate?.(item.page)}>
      {renderIcon?.(item.page)}<span>{item.label}</span>
    </button>;
  }

  return <div className="portal-tool-directory">
    <h2 className="portal-tool-directory-title">Browse tools</h2>
    <label className="portal-tool-filter">
      <span className="portal-tool-sr-only">Find a tool</span>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
      <input ref={search} type="search" placeholder="Try drug check, trade…" maxLength={80} value={query} onChange={event => setQuery(event.target.value)}/>
    </label>
    {terms.length ? <>
      <p className="portal-tool-result-count" role="status">{results.length ? `${results.length} ${results.length === 1 ? "tool" : "tools"} found` : "No matching tools"}</p>
      <button className="portal-clear-filter" type="button" onClick={() => { setQuery(""); search.current?.focus(); }}>Clear search</button>
      <div className="portal-tool-items">{results.map(({ item }) => renderItem(item))}</div>
    </> : <div className="portal-tool-groups">
      {groups.map(group => <details key={group.label} name={id} open={group.items.some(item => item.page === currentPage)}>
        <summary><span>{group.label}</span><span className="portal-tool-chevron" aria-hidden="true"/></summary>
        <div className="portal-tool-items">{group.items.map(renderItem)}</div>
      </details>)}
    </div>}
  </div>;
}
