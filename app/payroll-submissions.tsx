"use client";
import TableViewport from "./table-viewport";
import { useCallback, useEffect, useRef, useState } from "react";
import { addPayDays, extrasLabel, payDates, previousPayPeriod, type ExtrasReminder, type SavedSubmission, type PayAdjustment, type SubmissionDocument } from "./payroll-submission";
import { payrollCsv, submittedExportRows } from "./payroll-submission-export";
import "./payroll-submissions.css";

export type SubmissionState = { submission: SavedSubmission | null; incoming: PayAdjustment[]; priorPeriods: string[]; reminder?: ExtrasReminder | null };
const cutoffDate = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(date + "T12:00:00Z"));
type Preview = { document: SubmissionDocument; blockers: string[]; fingerprint: string; carryReview?: Reconciliation & { sourcePeriod: string } };
type Reconciliation = { candidates: PayAdjustment[]; blockers: string[] };
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const savedTime = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
async function fetchSubmissionState(period: string, signal: AbortSignal) {
  const response = await fetch(`/api/payroll-submissions?period=${period}`, { cache: "no-store", signal });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || "Unable to load submitted payroll.");
  return data as SubmissionState;
}
export function downloadPayrollRows(rows: Array<Array<string | number>>, filename: string) {
  const url = URL.createObjectURL(new Blob([payrollCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}
export default function PayrollSubmissions({ period, end, disabled, finalized, onSaved }: { period: string; end: string; disabled: boolean; finalized: boolean; onSaved: (period: string, state: SubmissionState) => void }) {
  const [state, setState] = useState<SubmissionState | null>(null);
  const [staffingThrough, setStaffingThrough] = useState("");
  const [extrasFrom, setExtrasFrom] = useState("");
  const [extrasThrough, setExtrasThrough] = useState("");
  const [sourcePeriod, setSourcePeriod] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const load = useCallback(async () => {
    const data = await fetchSubmissionState(period, AbortSignal.timeout(20000));
    setState(data); onSaved(period, data);
  }, [period, onSaved]);
  useEffect(() => {
    const controller = new AbortController();
    void fetchSubmissionState(period, AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]))
      .then(data => { if (!controller.signal.aborted) { setState(data); onSaved(period, data); } })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [period, onSaved]);
  const from = extrasFrom || period;
  const deferred = extrasThrough === "defer";
  const reversed = !deferred && from > (extrasThrough || end);
  const previous = previousPayPeriod(period);
  const reminder = state?.reminder;
  const suggested = reminder?.suggestedStart;
  const dates = [...payDates(previous), ...payDates(period)];
  function clearPreview() {
    setPreview(null);
    setConfirmed(false);
    setError("");
    setMessage("");
  }
  async function post(action: string, extra: Record<string, unknown> = {}) {
    const body = { action, period, staffingThrough, extrasFrom: from, extrasThrough, sourcePeriod, ...extra };
    const response = await fetch("/api/payroll-submissions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(25000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Payroll save was not confirmed.");
    return data;
  }
  async function run(action: string, extra: Record<string, unknown> = {}) {
    if (inFlight.current || disabled) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      if (action === "reload" || action === "preview") clearPreview();
      if (action === "reload") { setReconciliation(null); await load(); return; }
      const data = await post(action, extra);
      if (action === "preview") { setPreview(data); setConfirmed(false); }
      if (action === "reconcile") setReconciliation(data);
      if (action === "submit" || action === "approve") {
        setMessage(data.alreadySaved ? "Already saved — no duplicate created." : action === "submit" ? "Submitted copy saved to server. Download it below and send it to the Village separately." : "Adjustment approved and saved once to this receiving period.");
        setPreview(null);
        setConfirmed(false);
        setReconciliation(null);
        await load();
        if (action === "approve" && extra.extrasOnly) setPreview(await post("preview"));
      }
    } catch (e) { setError(e instanceof Error && e.name === "TimeoutError" ? "Save not confirmed. Reload saved records before retrying. Repeating the same submission or approval cannot create a duplicate." : e instanceof Error ? e.message : "Save not confirmed. Reload and retry."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function review(reconciliation: Reconciliation, original: string, extrasOnly = false) {
    return <>
      {reconciliation.blockers.length > 0 && <details className="submission-error">
        <summary>{reconciliation.blockers.length} unresolved source checks</summary>
        <ul>{reconciliation.blockers.map(b => <li key={b}>{b}</li>)}</ul>
      </details>}
      {!reconciliation.blockers.length && !reconciliation.candidates.length && <p>No new difference from the submitted copy and already approved adjustments.</p>}
      {reconciliation.candidates.map(a => <article className="adjustment-review" key={a.id}>
      <h3>{a.employeeName} · {money(a.deltaCents)}</h3>
      <p>Previously accounted for: {money(a.beforeCents)} → after these changes: {money(a.actualCents)}. Recalculated using the original period’s saved rates and overtime threshold.</p>
      <ul>{a.changes.map(c => <li key={`${c.workDate}-${c.category}`}>{c.workDate} · {c.category === "workDetail" ? "Work detail" : c.category}: {c.submittedHours} → {c.actualHours} hours</li>)}</ul>
      <label>Approval reason / supporting record<input value={notes[a.id] ?? ""} maxLength={1500} onChange={e => setNotes(n => ({ ...n, [a.id]: e.target.value }))} disabled={busy} />
      </label>
      <button type="button" disabled={busy || disabled || reconciliation.blockers.length > 0 || !notes[a.id]?.trim()} onClick={() => void run("approve", { candidateId: a.id, sourcePeriod: original, extrasOnly, confirm: true, note: notes[a.id] })}>Approve {money(a.deltaCents)} into {period}</button>
      </article>)}
    </>;
  }
  const document = state?.submission?.document ?? preview?.document;
  return <section className="payroll-submission-card" aria-labelledby="submission-title" aria-busy={busy}>
    <header><div><p className="eyebrow">Payroll delivery & corrections</p><h2 id="submission-title">Early submission & carry-forward</h2></div><button type="button" disabled={busy || disabled} onClick={() => void run("reload")}>Reload saved records</button></header>
    <p>Save a fixed copy for the Village, then keep recording actual work. This does not send payroll or mark wages paid. Ordinary timesheets below remain working records.</p>
    {disabled && <p role="status">Save or resolve pending timesheet edits before using this review.</p>}
    {error && <p className="submission-error" role="alert">{error}</p>}
    {message && <p className="submission-success" role="status">{message}</p>}
    {!state && !error && <p role="status">Loading saved submissions and approved adjustments…</p>}
    {state?.submission && <div className="submission-saved"><strong>Fixed submitted copy · {money(state.submission.document.grossCents)}</strong><p>Saved {savedTime(state.submission.createdAt)} Central by {state.submission.createdBy}. Later attendance changes do not change this copy.</p><button type="button" onClick={() => downloadPayrollRows(submittedExportRows(state.submission!.document), `Stickney-Submitted-Payroll-${period}.csv`)}>Download submitted copy</button></div>}
    {state && !state.submission && !finalized && <details><summary>1. Prepare and review a submitted copy</summary>
      <p>Leave the dates as shown for the full pay period. For early payroll, choose the last fully recorded staffing day. Later shifts use schedule estimates, including overnight hours.</p>
      <label>Staffing recorded through
        <select value={staffingThrough} disabled={busy} onChange={e => { setStaffingThrough(e.target.value); clearPreview(); }}>
          <option value="">Full period · through {end}</option>
          <option value={addPayDays(period, -1)}>None — estimate this entire period</option>
          {payDates(period).map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
      {reminder ? <div className="submission-cutoff">
        <div>
          <strong>{reminder.deferred
            ? `The copy starting ${cutoffDate(reminder.period)} deferred all callbacks and work details.`
            : `Your last saved cutoff for callbacks and work details was ${cutoffDate(reminder.through)}.`}</strong>
          <div role="status">{!suggested ? "Review prior-period adjustments below before choosing a start date."
            : deferred ? "You’ve chosen to defer callbacks and work details for this period."
            : from === suggested ? `Start date set to ${cutoffDate(suggested)}.`
            : "Pick up the next day or keep your selected dates."}</div>
        </div>
        {suggested && !deferred && from !== suggested && <button type="button" disabled={busy}
          onClick={() => { setExtrasFrom(suggested); clearPreview(); }}>Start on {cutoffDate(suggested)}</button>}
      </div> : state.priorPeriods.length > 0 && <p className="submission-warning">The last saved cutoff couldn’t be verified. Reload saved records or check the previous fixed copy.</p>}
      <div className="submission-fields">
        <label>Callbacks / work details from
          <select value={extrasFrom} disabled={busy || deferred} onChange={e => { setExtrasFrom(e.target.value); clearPreview(); }}>
            <option value="">Period start · {period}</option>
            {dates.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label>Callbacks / work details through
          <select value={extrasThrough} disabled={busy} onChange={e => { setExtrasThrough(e.target.value); clearPreview(); }}>
            <option value="">Period end · {end}</option>
            <option value="defer">None — defer all callbacks and work details</option>
            {dates.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      {reversed && <p className="submission-error" role="alert">Choose an end date on or after the start date.</p>}
      <p>{deferred ? "No new callbacks or work details will be included." : "Both dates count. Only recorded hours qualify. Choose an earlier start to review changes since the previous submission."} Recorded drills and approved adjustments stay included.</p>
      {!deferred && from < period && !reversed && <p className="submission-warning">Hours before {period} require the previous fixed copy and officer handoffs. Review each difference before approving it at the original pay rates.</p>}
      <button type="button" disabled={busy || disabled || reversed} onClick={() => void run("preview")}>{busy ? "Working…" : "Build preview — no payroll changes"}</button>
    </details>}
    {finalized && !state?.submission && <p>This legacy finalized period has no submitted snapshot. Its original Village submission cannot be guessed or rebuilt automatically.</p>}
    {document && <p><strong>{extrasLabel(document)}</strong> · Staffing recorded through {document.staffingThrough}</p>}
    {preview && <><h3>Preview only · {money(preview.document.grossCents)}</h3>{preview.blockers.length > 0 && <div className="submission-error"><strong>Resolve before saving</strong><ul>{preview.blockers.map(b => <li key={b}>{b}</li>)}</ul></div>}
      {preview.carryReview && <section>
        <h3>Previous callbacks and work details</h3>
        {!!preview.carryReview.candidates.length && <p>The preview total excludes changes awaiting approval. Approving saves the adjustment and refreshes the preview.</p>}
        {review(preview.carryReview, preview.carryReview.sourcePeriod, true)}
      </section>}
      <label className="submission-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />I reviewed the source detail, excluded records, rates and estimates. Save this exact copy for submission.</label><button type="button" disabled={!confirmed || busy || disabled || preview.blockers.length > 0} onClick={() => void run("submit", { fingerprint: preview.fingerprint, confirm: true })}>Save fixed submitted copy</button></>}
    {document && <details><summary>Hours, sources & frozen pay rules ({document.entries.length} rows)</summary>{document.warnings.map(w => <p key={w} className="submission-warning">{w}</p>)}<p>Original-period overtime threshold: {document.settings.overtimeThreshold} hours. DPW multiplier: {document.settings.dpwMultiplier}. These rules are frozen with the copy.</p><TableViewport className="submission-table" label="Saved payroll source comparison"><table><thead><tr><th>Employee</th><th>Work date</th><th>Category</th><th>Hours</th><th>Source</th></tr></thead><tbody>{document.entries.map(e => <tr key={`${e.employeeId}-${e.workDate}-${e.category}`}><td>{document.employees.find(p => p.id === e.employeeId)?.name ?? e.employeeId}</td><td>{e.workDate}</td><td>{e.category}</td><td>{e.hours.toFixed(2)}</td><td>{e.basis === "schedule-estimate" ? "ESTIMATED · saved schedule" : "Recorded payroll"}<small>{e.sourceIds.join(", ")}</small></td></tr>)}</tbody></table></TableViewport><details><summary>Configured pay rates used</summary><ul>{document.employees.map(e => <li key={e.id}>{e.name}: regular {money(Math.round(e.regularRate * 100))}, overtime {money(Math.round(e.overtimeRate * 100))}, holiday {money(Math.round(e.holidayRate * 100))}</li>)}</ul></details></details>}
    {state && <details open={state.incoming.length > 0}><summary>2. Prior-period adjustments for this payroll ({state.incoming.length} approved)</summary><p>Original work dates and original-period pay rules are retained. Adjustments do not increase this period’s hours or count toward its overtime threshold.</p>
      {!!state.incoming.length && <><strong>Approved carry-forward total: {money(state.incoming.reduce((s, a) => s + a.deltaCents, 0))}</strong><ul>{state.incoming.map(a => <li key={a.id}>{a.employeeName}: {money(a.deltaCents)} from {a.sourcePeriod} · {a.note}</li>)}</ul></>}
      {!state.incoming.length && <p>No adjustments have been approved into this period.</p>}
      {!finalized && !state.submission && <><label>Original submitted period<select value={sourcePeriod} onChange={e => { setSourcePeriod(e.target.value); setReconciliation(null); }} disabled={busy}><option value="">Choose a submitted period</option>{state.priorPeriods.map(p => <option key={p} value={p}>{p}</option>)}</select></label><button type="button" disabled={!sourcePeriod || busy || disabled} onClick={() => void run("reconcile")}>Compare actuals with submitted payroll</button></>}
      {state.priorPeriods.length === 0 && <p>No earlier submitted copies exist yet. Previously sent payroll will not be reconstructed from today’s schedule.</p>}
      {reconciliation && <><div className="submission-warning">All three shift handoffs for each original-period day must be complete before approval. Missing hours are not treated as proof someone did not work.</div>{review(reconciliation, sourcePeriod)}</>}
    </details>}
  </section>;
}
