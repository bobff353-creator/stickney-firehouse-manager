"use client";

import { useId } from "react";
import { useWorkspaceViewState } from "./workspace-view-state";
import { portalPageLabel, type PortalPage } from "./portal-navigation";
import { portalWorkflows } from "./portal-workflows";
import { useWorkspaceTaskNavigation } from "./workspace-task-navigation";
import { matchesWorkspace } from "./workspace-help";

/** The persistent menu handles screen navigation. Preserve only a real return from a task or record. */
export function WorkspaceReturn({ page, returnLabel, onReturn }: {
  page: PortalPage;
  returnLabel?: string;
  onReturn?: () => void;
}) {
  const task = useWorkspaceTaskNavigation(page);
  const label = task?.label || returnLabel;
  const action = task?.onBack || onReturn;
  if (!label || !action) return null;
  return <nav aria-label="Return to previous work" className="workspace-context-return no-print" data-test-safe>
    <button type="button" className="quiet-button" disabled={task?.disabled} onClick={action}>← Back to {label}</button>
  </nav>;
}

export function TaskDirectory({ allowedPages, onNavigate }: { allowedPages: readonly PortalPage[]; onNavigate: (page: PortalPage) => void }) {
  const headingId = useId();
  const [search, setSearch] = useWorkspaceViewState("task-directory-search", "");
  const pages = allowedPages.filter(page => page !== "Dashboard" && matchesWorkspace(page, search));
  const groupOrder = ["Live operations", "Checks & duties", "Schedule & hours", "Field reference", "People", "Documents", "Administration"];
  const groups = [...new Set(pages.map(page => portalWorkflows[page].group))].sort((a,b) => groupOrder.indexOf(a)-groupOrder.indexOf(b));
  return <section className="portal-task-directory" aria-labelledby={headingId} data-test-safe>
    <header><div><h2 id={headingId}>What do you need to do?</h2><p>Search the tools available to your account.</p></div><label><span>Find a task</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Try schedule, equipment, hours…" /></label></header>
    {!search && <div className="workspace-task-shortcuts">{([["Inventory","Start a vehicle check"],["Scheduling","Calendar & trades"],["Field Preplans","Preplans & hydrants"],["Daily Log","Record my shift"],["Daily Duties","Station duties"],["Policies","Find a policy"]] as [PortalPage,string][]).filter(([page])=>allowedPages.includes(page)).map(([page,label])=><button type="button" key={page} onClick={()=>onNavigate(page)}>{label} →</button>)}</div>}
    {search && <p role="status">{pages.length} matching tools <button type="button" onClick={() => setSearch("")}>Clear search</button></p>}
    <div className="portal-task-groups">{groups.map(group => <details key={group} open={search ? true : undefined}><summary>{group}<span>{pages.filter(page => portalWorkflows[page].group === group).length} tools</span></summary><div>{pages.filter(page => portalWorkflows[page].group === group).map(page => <button type="button" key={page} onClick={() => onNavigate(page)}><strong>{portalPageLabel(page)} <span aria-hidden="true">→</span></strong><small>{portalWorkflows[page].purpose}</small></button>)}</div></details>)}</div>
    {!pages.length && <p>No tools match. Try a shorter word or clear the search. Only your permitted tools appear here.</p>}
  </section>;
}
