"use client";

import { useId } from "react";
import { WorkflowPractice } from "./scenario-help";
import { useWorkspaceViewState } from "./workspace-view-state";
import { portalPageLabel, type PortalPage } from "./portal-navigation";
import { portalWorkflows } from "./portal-workflows";
import { useWorkspaceTaskNavigation } from "./workspace-task-navigation";
import { matchesWorkspace } from "./workspace-help";

const workflowUpdates: Partial<Record<PortalPage, string>> = {
  Inventory: "Use View checklist to see the rig, items, air packs and spare bottles before starting a new check.",
  Scheduling: "Choose Availability to enter dates or Offer a trade beside your next shift. Staffing cards explain when nobody meets a seat’s availability, qualifications or conflict rules.",
  "Field Preplans": "Use the building status views, open an unknown field from the review screen, or set aside hydrants to service during this session.",
  Respond: "The incident status shows the latest CAD change received in the selected call.",
  "Fire Inspections": "Open Corrections & follow-ups and choose the action shown next to a finding or visit.",
  "NERIS Reporting": "Open a validation issue to go to the field. The reporting desk labels draft and locally reviewed reports.",
  Training: "Use Training follow-up to find open assignments, credential dates, completed records and records without a linked file.",
  "Daily Duties": "In the duty editor, choose saved wording from another day and shift to fill your draft.",
  EMS: "Search for a blank EMS form by name.",
};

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
    {!search && pages.some(page => workflowUpdates[page]) && <details className="scenario-guide">
      <summary>What changed</summary>
      <ul>{pages.filter(page => workflowUpdates[page]).map(page => <li key={page}><strong>{portalPageLabel(page)}</strong> · {workflowUpdates[page]}</li>)}</ul>
      {pages.includes("Scheduling") && <details><summary>Practice entering availability</summary><WorkflowPractice page="Scheduling"/></details>}
    </details>}
    {!pages.length && <p>No tools match. Try a shorter word or clear the search. Only your permitted tools appear here.</p>}
  </section>;
}
