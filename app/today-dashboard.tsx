"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PortalPage, PortalRecord } from "./portal-navigation";
import { readPortalJson } from "./portal-status";
import { startVisiblePolling } from "./visible-poller";
import { formatEmployeeName } from "./employee-names";
import { savedTimeLabel } from "./workflow-status";
import { shiftTimeLabel } from "./scheduler-member-view";
import { scheduleDayLabel } from "./scheduler-workspace-model";
import { shiftOverview, shiftPacketStale, type ShiftPacket } from "./shift-overview";
import "./today-dashboard.css";

const periodLabels: Record<string, string> = { morning: "0600–1200", afternoon: "1200–1800", overnight: "1800–0600" };
const checkLabels: Record<string, string> = { daily: "Daily check", weekly: "Weekly mechanical check", inventory: "Inventory check", air_pack: "Air packs & bottles", drug: "Drug inventory" };

export default function TodayDashboard({ departmentName, allowedPages, onNavigate, showPersonalShift = true, adminTools, renderIcon }: {
  departmentName: string; allowedPages: readonly PortalPage[];
  showPersonalShift?: boolean;
  adminTools?: ReactNode;
  renderIcon?: (page: PortalPage) => ReactNode;
  onNavigate: (page: PortalPage, record?: PortalRecord) => void;
}) {
  const [packet, setPacket] = useState<ShiftPacket | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [clock, setClock] = useState(0);
  const [severity, setSeverity] = useState("all");
  const [online, setOnline] = useState(true);
  const inFlight = useRef<AbortSignal | null>(null);
  const connectionRevision = useRef(0);
  const can = (page: PortalPage) => allowedPages.includes(page);
  const load = useCallback(async (signal: AbortSignal) => {
    if (inFlight.current && !inFlight.current.aborted) return;
    inFlight.current = signal;
    const startedConnection = connectionRevision.current;
    setRefreshing(true);
    setClock(Date.now());
    try {
      const value = await readPortalJson<ShiftPacket>("/api/dashboard?scope=today", "Today’s shift could not load", signal);
      if (!signal.aborted && navigator.onLine && connectionRevision.current === startedConnection) { setPacket(value); setClock(Date.now()); setError(""); }
    } catch {
      if (!signal.aborted) setError("Today could not refresh. Displayed records may be out of date. Reconnect and retry before relying on readiness.");
    } finally {
      if (inFlight.current === signal) inFlight.current = null;
      if (!signal.aborted) setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    const connection = () => {
      setOnline(navigator.onLine);
      if (!navigator.onLine) {
        connectionRevision.current += 1;
        setRefreshing(false);
        setError("Connection lost. Displayed records are unverified. Reconnect and refresh before relying on readiness.");
      }
    };
    const initialConnection = window.setTimeout(connection, 0);
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    const poller = startVisiblePolling(load, 60_000);
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => { poller.stop(); window.clearInterval(timer); window.clearTimeout(initialConnection); window.removeEventListener("online", connection); window.removeEventListener("offline", connection); };
  }, [load]);
  const overview = packet ? shiftOverview(packet, allowedPages) : null;
  const stale = !online || shiftPacketStale(packet, clock, Boolean(error));
  const attention = overview?.items.filter(item => severity === "all" || item.severity === severity) ?? [];
  const partial = overview?.parts.some(part => part.state === "unknown") || !can("Inventory") || !can("Daily Log");
  const nextShift = showPersonalShift ? packet?.nextShift : null;
  const scheduleDetail = nextShift
    ? `${stale ? "Last received" : "Next shift"} · ${scheduleDayLabel(nextShift.workDate)} · ${shiftTimeLabel(nextShift.startTime, nextShift.endTime)} · ${nextShift.role}`
    : "My shifts, availability and trades";

  const tasks = ([
    ["Daily Log", "Daily Log", "Crew, calls and officer sign-out"],
    ["Inventory", "Apparatus & checks", "Start or resume a rig check"],
    ["Respond", "Response", "Calls, maps and preplans"],
    ["Daily Duties", "Daily duties", "Station jobs for this shift"],
    ["Scheduling", "Schedule", scheduleDetail],
    ["My Timesheet", "My timesheet", "Hours and corrections"],
    ["Task Queue", "Department follow-ups", "Overdue, upcoming, missing dates and my tasks"],
  ] as Array<[PortalPage, string, string]>).filter(([page]) => can(page));

  return <section className="today-workspace" data-test-safe aria-labelledby="today-title">
    <header className="today-heading">
      <div>
        <h1 id="today-title">Shift overview</h1>
        <p>{packet ? `${scheduleDayLabel(packet.date)} · ${periodLabels[packet.currentShift] || packet.currentShift}` : departmentName}</p>
      </div>
      <div className="today-received" role="status">
        <strong>{!online ? "Offline · last received records" : error || (packet && stale) ? "Update unavailable" : packet ? refreshing ? "Refreshing" : "Latest shift briefing" : "Loading shift"}</strong>
        <span>{packet ? `Last received ${savedTimeLabel(packet.asOf)}` : "Status not yet verified"}</span>
        <button type="button" disabled={refreshing || !online} onClick={() => void load(new AbortController().signal)}>{refreshing ? "Refreshing…" : error ? "Retry" : "Refresh"}</button>
      </div>
      {adminTools}
    </header>
    {error && <div className="error-banner" role="alert">{error}{packet ? " Showing the last received briefing." : ""}</div>}
    {tasks.length > 0 && <section className="today-start" aria-label="Shift tools">
      <nav className="today-actions" aria-label="Start shift work">
        {tasks.map(([page, label, detail]) => <button type="button" key={page} data-tool={page} onClick={() => onNavigate(page)}>
          {renderIcon?.(page)}
          <span><strong>{label}</strong><small>{detail}</small></span>
          <span aria-hidden="true">›</span>
        </button>)}
      </nav>
      {nextShift && can("Scheduling") && <p className="today-next-shift">{scheduleDetail}</p>}
    </section>}
    {!packet ? <div className="today-empty" role="status">{error ? "The shift briefing is unavailable. Use the task buttons to open your permitted tools." : "Loading the saved crew, checks and issues…"} No readiness all-clear is shown until records arrive.</div> : <>
      {(can("Inventory") || can("Daily Log")) && <section className="today-panel today-handoff" aria-labelledby="today-handoff-title">
        <h2 id="today-handoff-title">Shift handoff</h2>
        <p className="today-source">{stale ? "Current status unverified · last received" : "Last confirmed"} {savedTimeLabel(packet.asOf)}</p>
        <div className="today-handoff-grid">
          {can("Inventory") && <>
            <section>
              {Boolean(packet.meterChecks?.length) && <><h3>Gas meter checks</h3>
                <ul>{packet.meterChecks?.map(meter => <li key={meter.apparatusId + meter.type + meter.endTime}>
                  <a href={`/inventory?${new URLSearchParams({ apparatus: meter.apparatusId, check: meter.type })}`}>{meter.unit} · {meter.label}</a>
                  <small>{meter.type === "weekly" ? "Weekly" : "Daily"} check · by {meter.endTime}</small>
                </li>)}</ul></>}
              <h3>Unfinished checks</h3>{packet.unfinishedChecks?.length ? <ul>{packet.unfinishedChecks.map(check => <li key={check.id}>
              <a href={`/inventory?${new URLSearchParams({ apparatus: check.apparatusId, check: check.type, resume: check.id })}`}>{packet.fleet?.find(unit => unit.id === check.apparatusId)?.name || "Apparatus"} · {checkLabels[check.type] || "Inspection"}</a>
              <small>Started {savedTimeLabel(check.startedAt)}</small>
            </li>)}</ul> : <p>{packet.unfinishedChecks == null ? "Unfinished checks could not be verified." : "No unfinished checks in the received records."}</p>}{packet.unfinishedChecks?.length === 5 && <a href="/inventory">See all apparatus checks</a>}</section>
            <section><h3>Open rig repairs</h3>{packet.openRepairs?.length ? <ul>{packet.openRepairs.map(repair => <li key={repair.id}>
              <a href={`/inventory?workOrder=${encodeURIComponent(repair.id)}`}>{packet.fleet?.find(unit => unit.id === repair.apparatusId)?.name || "Apparatus"} · {repair.summary || "Repair record"}</a>
              <small>{repair.status.replaceAll("_", " ")} · opened {savedTimeLabel(repair.openedAt)}</small>
            </li>)}</ul> : <p>{packet.openRepairs == null ? "Open repairs could not be verified." : "No open repairs in the received records."}</p>}{packet.openRepairs?.length === 5 && <a href="/inventory?view=service">See all repairs</a>}</section>
          </>}
          {packet.previousShift && can("Daily Log") && <section><h3>Previous shift note</h3>
            {packet.previousShift.officer && <small>{formatEmployeeName(packet.previousShift.officer)}{packet.previousShift.recordedAt ? ` · ${savedTimeLabel(packet.previousShift.recordedAt)}` : ""}</small>}
            <p>{packet.previousShift.note}</p>
            {packet.previousShift.date && packet.previousShift.shift ? <a href={`/?${new URLSearchParams({ display: "portal", page: "daily-log", logDate: packet.previousShift.date, logShift: packet.previousShift.shift })}`}>Open previous shift log</a> : null}
          </section>}
        </div>
      </section>}
      <div className="today-main-grid">
        <article className="today-panel today-crew"><header><div><p className="eyebrow">Who is working</p><h2>Current crew <span>{packet.onDuty.length}</span></h2></div></header><p className="today-source">{packet.staffingSource === "department_schedule" ? "From the department schedule" : "From saved Daily Log staffing"}{stale ? " · Last received records" : ""}</p>
          {packet.onDuty.length ? <ul>{packet.onDuty.map(person => <li key={person.employeeId}><span className="today-person-mark" aria-hidden="true">{formatEmployeeName(person.name).split(/\s+/).slice(0, 2).map(word => word[0]).join("")}</span><div><strong>{formatEmployeeName(person.name)}</strong><small>{person.rank}{person.actingOfficer ? " · Acting officer" : ""}</small></div><span>{person.timeIn || "—"}–{person.timeOut || "—"}</span></li>)}</ul> : <p className="today-empty">No crew recorded for this Daily Log period. Review the schedule or staffing log.</p>}
          <p className="today-source">Apparatus assignments are not included in this briefing.</p>
          {can("Daily Log") && <div className="today-officer"><span>Officer in charge</span><strong>{packet.officerInCharge ? formatEmployeeName(packet.officerInCharge) : "Not signed in"}</strong></div>}
        </article>
        <article className="today-panel today-readiness"><header><div><p className="eyebrow">Operational readiness</p><h2>{stale ? "Current status unverified" : overview?.state === "attention" ? "Needs attention" : overview?.state === "unknown" ? "Verification incomplete" : "Loaded checks clear"}</h2></div></header><p className="today-source">Based on the saved records below. Training, certifications and supply expiration are not assessed here.</p>
          <ul>{overview?.parts.map(part => <li key={part.id}><span className={`today-status ${stale ? "unknown" : part.state}`}>{stale ? "Unverified" : part.state === "ready" ? "✓ Recorded" : part.state === "attention" ? "! Attention" : "? Unknown"}</span><div><strong>{part.label}{!stale && part.percent !== undefined ? ` · ${part.percent}%` : ""}</strong><small>{part.detail}</small></div></li>)}</ul>
          {can("Inventory") && <details className="today-fleet"><summary>Apparatus service records</summary>{packet.fleet === null ? <p>Fleet status unavailable.</p> : packet.fleet.length ? <ul>{packet.fleet.map(unit => <li key={unit.id}><strong>{unit.name}</strong><span>{unit.status === "in_service" ? "In service" : unit.status === "out_of_service" ? "Out of service" : unit.status === "deployed" ? "Deployed" : "Status unverified"}{stale ? " · last received" : ""}</span></li>)}</ul> : <p>No apparatus records available.</p>}</details>}
        </article>
      </div>
      <section className="today-panel today-inbox" aria-labelledby="today-inbox-title"><header><div><p className="eyebrow">Firehouse Inbox</p><h2 id="today-inbox-title">Needs attention <span>{overview?.items.length ?? 0}</span></h2></div><label>Priority <select value={severity} onChange={event => setSeverity(event.target.value)}><option value="all">All priorities</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="normal">Normal</option></select></label></header><p className="today-source">{stale ? "Last received items; current status is unverified." : "Checks, reported defects, staffing and permitted approval actions."}</p>
        {attention.length ? <ul>{attention.map(item => <li key={item.id}><span className={`today-priority ${item.severity}`}>{item.severity}</span><div><small>{item.category}</small><strong>{item.title}</strong><p>{item.detail}</p></div><button type="button" aria-label={`Open ${item.title}`} onClick={() => onNavigate(item.page, item.record)}>{item.page === "Inventory" ? item.record?.adminTask === "service" ? "Repairs" : "Checks" : item.page === "Scheduling" ? "Schedule" : item.page} →</button></li>)}</ul> : <p className="today-empty">{stale ? "Current attention items could not be verified." : severity !== "all" ? "No items match this priority." : partial ? "No attention items in the available records. Some readiness sources are unverified." : "No attention items in the loaded shift briefing."}{severity !== "all" && <button type="button" onClick={() => setSeverity("all")}>Show all priorities</button>}</p>}
      </section>
      {can("Respond") && packet.activeCalls && <section className={`today-panel today-calls${packet.activeCalls.length ? " has-calls" : ""}`}><header><div><p className="eyebrow">Response</p><h2>{packet.activeCalls.length} saved open call{packet.activeCalls.length === 1 ? "" : "s"}{stale ? " · last received" : ""}</h2></div></header><p className="today-source">Saved call records; upstream CAD delivery is not independently verified. Open Response for the last incident receipt time.</p>{packet.activeCalls.slice(0, 3).map((call, index) => <p key={`${call.reportNumber}-${index}`}><strong>{call.callType}</strong> · {call.address || "Address not reported"}</p>)}</section>}
    </>}
  </section>;
}
