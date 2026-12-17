"use client";

import {CheckAlertActions} from "./check-alert-actions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readPortalJson } from "./portal-status";
import type { PortalPage, PortalRecord } from "./portal-navigation";
import { formatEmployeeName } from "./employee-names";
import { formatMilitaryTime } from "./military-time";
import StaffingRotation, { type NewMember, type StaffingPerson } from "./staffing-rotation";
import { TaskDirectory } from "./portal-wayfinding";
import { operationalStatusLabel, savedTimeLabel } from "./workflow-status";
import { startVisiblePolling } from "./visible-poller";

type Employee = { id: string; name: string; rank: string; phone?: string | null; email?: string | null; driverStatus?: string | null };
type Entry = { employeeId: string; category: string; hours: number };
type DashboardData = { viewer: { isAdmin: boolean; displayName: string; employeeId: string | null }; employees: Employee[]; entries: Entry[]; period: { startDate: string; endDate: string; status: string }; grossPayroll: number; reviewCount: number; employeeGross: number };
type Briefing = { activeCalls?: Array<{callType: string; address: string}>; checksDue?: number | null; nextShift?: {employeeId: string; workDate: string; startTime: string; endTime: string; role: string} | null; asOf: string; currentShift: string; priorShift: string; onDuty: StaffingPerson[]; newMembers: NewMember[]; officerInCharge: string | null; staffing: { filled: number; required: number; complete: boolean }; equipmentIssues: Array<{ id?: string; item: string; status: string; detail: string; recheck?: import("./lib/fleet-projections").Recheck }>; approvals: { logs: number; payroll: number }; previousShift: { officer: string | null; note: string; calls: Array<{ reportNumber: string; timeOut: string; respondingUnits: string; address: string; callType: string }> } };

const displayName = formatEmployeeName;
function shiftLabel(value: string) { return value === "morning" ? "6:00 AM – Noon" : value === "afternoon" ? "Noon – 6:00 PM" : "6:00 PM – 6:00 AM"; }
function money(value: number) { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value); }

export default function RoleDashboard({ data, onNavigate, allowedPages }: { data: DashboardData; onNavigate: (page: PortalPage, record?: PortalRecord) => void; allowedPages: readonly PortalPage[] }) {
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [briefingError, setBriefingError] = useState("");
  const [resourceCounts, setResourceCounts] = useState<{ policies: number | null; boxCards: number | null }>({ policies: null, boxCards: null });
  const [refreshing, setRefreshing] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const requestInFlight = useRef<{ signal?: AbortSignal } | null>(null);
  const toolsDialog = useRef<HTMLDialogElement>(null);
  const ownEmployee = data.employees.find((employee) => employee.id === data.viewer.employeeId);
  const rank = ownEmployee?.rank.toLowerCase() ?? "";
  const isOfficer = !data.viewer.isAdmin && ["chief", "captain", "lieutenant"].some((title) => rank.includes(title));

  const load = useCallback(async (signal?: AbortSignal) => {
    if (requestInFlight.current && !requestInFlight.current.signal?.aborted) return;
    const request = { signal };
    requestInFlight.current = request;
    setRefreshing(true);
    try {
      const value = await readPortalJson<Briefing>("/api/dashboard", "Operational briefing unavailable", signal);
      if (!signal?.aborted) { setBriefing(value); setBriefingError(""); }
    } catch {
      if (!signal?.aborted) setBriefingError("The department briefing could not refresh. Do not rely on this screen for current readiness until it reconnects.");
    } finally {
      if (requestInFlight.current === request) requestInFlight.current = null;
      if (!signal?.aborted) setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener("firehouse:check-repair",refresh);
    return () => window.removeEventListener("firehouse:check-repair",refresh);
  },[load]);
  useEffect(() => {
    const poller = startVisiblePolling(load, 60_000);
    return () => poller.stop();
  }, [load]);
  useEffect(() => {
    if (!briefingOpen) return;
    const poller = startVisiblePolling(async signal => {
      await Promise.all(([
        ["policies", "policy"], ["boxCards", "boxCard"],
      ] as const).map(async ([key, type]) => {
        try {
          const value = await readPortalJson<{ count: number }>(`/api/resources?type=${type}&summary=1`, "Document count unavailable", signal);
          if (!signal.aborted) setResourceCounts(current => ({ ...current, [key]: value.count }));
        } catch {
          if (!signal.aborted) setResourceCounts(current => ({ ...current, [key]: null }));
        }
      }));
    }, 15 * 60_000);
    return () => poller.stop();
  }, [briefingOpen]);

  const ownHours = useMemo(() => data.entries.filter((entry) => entry.employeeId === ownEmployee?.id && entry.category !== "actingOfficer").reduce((sum, entry) => sum + entry.hours, 0), [data.entries, ownEmployee?.id]);
  const pending = (briefing?.approvals.logs ?? 0) + (data.viewer.isAdmin ? briefing?.approvals.payroll ?? 0 : 0);
  const nextShift = briefing?.nextShift?.employeeId === data.viewer.employeeId ? briefing.nextShift : null;
  const currentWork = [
    { page: "Respond" as PortalPage, title: briefing?.activeCalls ? `${briefing.activeCalls.length} saved open calls` : "Call status unverified", detail: briefing?.activeCalls?.[0] ? `${briefing.activeCalls[0].callType} · ${briefing.activeCalls[0].address}` : briefing ? "Open response information" : "Waiting for verified briefing" },
    ...(!data.viewer.isAdmin && !isOfficer ? [{ page: "Scheduling" as PortalPage, title: "Your next shift", detail: nextShift ? `${nextShift.workDate} · ${nextShift.startTime}–${nextShift.endTime} · ${nextShift.role}` : data.viewer.employeeId ? (!briefing ? "Waiting for verified schedule" : briefingError ? "Schedule refresh unavailable" : "No upcoming assignment in the loaded schedule") : "Link your account to an employee to show your next shift" }] : []),
    { page: "Daily Log" as PortalPage, title: briefing?.officerInCharge ? "Open shift log" : "Officer sign-in", detail: briefing?.officerInCharge ? `OIC: ${displayName(briefing.officerInCharge)}` : "Review staffing and sign in for this shift" },
    { page: "Inventory" as PortalPage, title: briefing?.checksDue == null ? "Check what is due" : `${briefing.checksDue} checks to complete`, detail: "Choose a vehicle and open its due checks" },
    ...(data.viewer.isAdmin || isOfficer ? [{ page: "Daily Log" as PortalPage, title: "Review & hand off", detail: `${briefing?.approvals.logs ?? "—"} shift handoff actions outstanding` }] : []),
    ...(data.viewer.isAdmin ? [{ page: "Payroll" as PortalPage, title: "Review payroll", detail: `${briefing?.approvals.payroll ?? "—"} periods awaiting review or finalization` }] : []),
    ...(data.viewer.isAdmin || isOfficer ? [{ page: "Scheduling" as PortalPage, title: "Your next shift", detail: nextShift ? `${nextShift.workDate} · ${nextShift.startTime}–${nextShift.endTime}` : data.viewer.employeeId ? (!briefing ? "Waiting for verified schedule" : briefingError ? "Schedule refresh unavailable" : "No upcoming assignment in the loaded schedule") : "Account is not linked to an employee" }] : []),
  ].filter(task => allowedPages.includes(task.page));

  return <section className="role-dashboard home-clear-start">
    <div className="dashboard-welcome"><div><p className="eyebrow">Stickney Fire Department</p><h1>Firehouse Manager</h1><p>Schedules, vehicle checks, calls and records. One place.</p></div></div>
    <section className="home-task-start" aria-labelledby="home-task-title"><h2 id="home-task-title">What do you need to do?</h2><div className="chief-quick-access" aria-label="Start a common task" data-test-safe>{([
      ["Daily Log", "Daily Log", "Record staffing, calls & handoff"],
      ["Inventory", "Vehicle Checks", "Start a check or find equipment"],
      ["Scheduling", "Schedule", "View shifts, availability & trades"],
      ["Respond", "Respond", "Open calls & response information"],
      ["Field Preplans", "Preplans", "Find a building or hydrant"],
    ] as Array<[PortalPage,string,string]>).filter(([page]) => allowedPages.includes(page)).map(([page,label,detail]) => <button key={page} onClick={() => onNavigate(page)}><strong>{label}<span aria-hidden="true">→</span></strong><small>{detail}</small></button>)}
      <button type="button" className="home-more-tools" onClick={() => toolsDialog.current?.showModal()}><strong>All tools<span aria-hidden="true">→</span></strong><small>Search everything available to you</small></button>
    </div></section>
    <dialog ref={toolsDialog} className="workspace-tools-dialog" aria-labelledby="home-tools-title" onClick={event => { if (event.target === toolsDialog.current) toolsDialog.current?.close(); }} data-test-safe><header><div><h2 id="home-tools-title">Find your next task</h2><p>Choose a tool to open it.</p></div><button type="button" autoFocus onClick={() => toolsDialog.current?.close()}>Back to Home</button></header><TaskDirectory allowedPages={allowedPages} onNavigate={page => { toolsDialog.current?.close(); onNavigate(page); }} /></dialog>
    <section className="home-current-work" aria-labelledby="current-work-title"><header><h2 id="current-work-title">Today at a glance</h2><div className={`home-briefing-status${briefingError ? " stale" : ""}`} role="status"><strong>{briefingError ? "Update unavailable" : !briefing ? "Loading briefing" : refreshing ? "Refreshing briefing" : "Latest briefing"}</strong><span>{briefing ? `Last received ${savedTimeLabel(briefing.asOf)}` : "Status not yet verified"}</span></div></header>
    {briefingError && <div className="error-banner" role="alert"><span>{briefingError}{briefing ? " Showing the last received briefing below." : ""}</span><button disabled={refreshing} onClick={() => void load()}>{refreshing ? "Retrying…" : "Retry briefing"}</button></div>}
    <div>{currentWork.map(task => <button key={task.title} type="button" aria-label={task.title} onClick={() => onNavigate(task.page)}><strong>{!briefing && !briefingError ? <span className="home-skeleton" aria-hidden="true" /> : `${task.title} →`}</strong><span>{!briefing && !briefingError ? <><span className="home-skeleton" aria-hidden="true" /><span className="home-skeleton" aria-hidden="true" /></> : task.detail}</span></button>)}</div></section>
    {!briefing && <div className="briefing-unavailable" role="status">{briefingError ? "Staffing, equipment, and approval status are unavailable." : "Checking staffing, equipment, and approvals…"} No all-clear is shown until records arrive.</div>}

    <details className="home-briefing-details" onToggle={event => setBriefingOpen(event.currentTarget.open)}><summary>More detail · staffing, handoff & totals</summary>
    {briefing && <section className="command-status-grid" aria-label={briefingError ? "Last received department status — not current" : "Current department status"}>
      {briefingOpen && <StaffingRotation mode="dashboard" onDuty={briefing?.onDuty ?? []} newMembers={briefing?.newMembers ?? []} onOpenDailyLog={allowedPages.includes("Daily Log") ? () => onNavigate("Daily Log") : undefined} />}
      <article className="command-card oic"><header><span className="command-icon">★</span><div><small>Officer in charge</small><h2>{briefing?.officerInCharge ? displayName(briefing.officerInCharge) : "Not signed in"}</h2></div></header><p>{briefing ? shiftLabel(briefing.currentShift) : "Current shift"}</p>{!briefing?.officerInCharge && <strong className="command-warning">Officer sign-in required</strong>}{allowedPages.includes("Daily Log") && <button className="command-next-action" onClick={() => onNavigate("Daily Log")}>{briefing.officerInCharge ? "Open shift log →" : "Open officer sign-in →"}</button>}</article>
      <article className={`command-card readiness ${briefing?.staffing.complete ? "is-clear" : "needs-attention"}`}><header><span className="command-icon">{briefing?.staffing.complete ? "✓" : "!"}</span><div><small>Staffing readiness</small><h2>{briefing?.staffing.complete ? "Complete" : "Needs attention"}</h2></div></header><div className="staffing-meter"><i style={{ width: `${Math.min(100, ((briefing?.staffing.filled ?? 0) / (briefing?.staffing.required || 4)) * 100)}%` }}/></div><p>{briefing?.staffing.filled ?? 0} of {briefing?.staffing.required ?? 4} positions filled{briefing?.officerInCharge ? " · OIC confirmed" : " · OIC missing"}</p>{allowedPages.includes("Scheduling") && <button className="command-next-action" onClick={() => onNavigate("Scheduling", { adminTask: "calendar" })}>View staffing calendar →</button>}</article>
      <article className={`command-card equipment ${briefing?.equipmentIssues.length ? "needs-attention" : "is-clear"}`}><header><span className="command-icon">{briefing?.equipmentIssues.length ? "!" : "✓"}</span><div><small>Equipment status</small><h2>{briefing?.equipmentIssues.length ? `${briefing.equipmentIssues.length} issue${briefing.equipmentIssues.length === 1 ? "" : "s"}` : "No issues reported"}</h2></div></header>{briefing?.equipmentIssues.length ? <ul>{briefing.equipmentIssues.map((issue) => <li key={issue.id || issue.item}><strong>{issue.item}</strong> · {operationalStatusLabel(issue.status)}{issue.detail ? ` — ${issue.detail}` : ""}<CheckAlertActions issue={issue} compact/></li>)}</ul> : <p>No equipment issues listed in the loaded briefing.</p>}{allowedPages.includes("Inventory") && <button className="command-next-action" onClick={() => onNavigate("Inventory", { adminTask: "service" })}>Open equipment & repairs →</button>}</article>
      <article className={`command-card approvals ${pending ? "needs-attention" : "is-clear"}`}><header><span className="command-icon">{pending || "✓"}</span><div><small>Awaiting approval</small><h2>{pending ? `${pending} open item${pending === 1 ? "" : "s"}` : "All caught up"}</h2></div></header><div className="approval-lines">{allowedPages.includes("Daily Log") ? <button onClick={() => onNavigate("Daily Log")}><span>Log handoffs</span><strong>{briefing?.approvals.logs ?? 0}</strong></button> : <p>Log handoffs: {briefing?.approvals.logs ?? 0} · Review requires Daily Log access.</p>}{allowedPages.includes("Payroll") && <button onClick={() => onNavigate("Payroll")}><span>Payroll periods</span><strong>{briefing?.approvals.payroll ?? 0}</strong></button>}</div></article>
      <article className="command-card previous-shift"><header><span className="command-icon">↶</span><div><small>Previous shift</small><h2>{briefing ? shiftLabel(briefing.priorShift ?? "") : "Handoff summary"}</h2></div></header><blockquote>{briefing?.previousShift.note || "No previous-shift handoff note recorded."}</blockquote><div><span>{briefing?.previousShift.calls.length ?? 0} calls recorded</span>{briefing?.previousShift.officer && <span>OIC: {displayName(briefing.previousShift.officer)}</span>}</div>{briefing?.previousShift.calls.slice(0, 2).map((call, index) => <p className="previous-call" key={`${call.reportNumber}-${index}`}><strong>{call.callType}</strong> {call.timeOut ? formatMilitaryTime(call.timeOut) : "Time not entered"} · {call.respondingUnits || "Units not entered"}{call.address ? ` · ${call.address}` : ""}</p>)}</article>
    </section>}

    <div className="dashboard-metrics employee-metrics"><article><span>{data.viewer.isAdmin ? "Payroll status" : "Pay period hours"}</span><strong>{data.viewer.isAdmin ? data.period.status : ownHours.toFixed(1)}</strong><small>{data.period.startDate} – {data.period.endDate}</small></article><article><span>{data.viewer.isAdmin ? "Calculated gross" : "Calculated pay"}</span><strong>{money(data.viewer.isAdmin ? data.grossPayroll : data.employeeGross)}</strong><small>Current period</small></article><article><span>Policies</span><strong>{resourceCounts.policies ?? "—"}</strong><small>Available to review</small></article><article><span>Box Cards</span><strong>{resourceCounts.boxCards ?? "—"}</strong><small>Available to search</small></article></div>
    </details>
  </section>;
}
