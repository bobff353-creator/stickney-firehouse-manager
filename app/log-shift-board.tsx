"use client";
import { useEffect, useRef, useState } from "react";
import {
  CalendarPlus,
  Check,
  ChevronRight,
  ClipboardCheck,
  Flag,
  LogIn,
  LogOut,
  Moon,
  NotebookPen,
  RefreshCw,
  Siren,
  Sun,
  Sunrise,
  Users,
  Wrench,
} from "lucide-react";
import { chicagoOperationalContext } from "./operational-day";
import {
  dutyKey,
  eventTimes,
  shiftEvents,
  shiftRoster,
  type ShiftPlan,
} from "./log-shift-plan";
import {
  callIsComplete,
  currentLogShift,
  readLogNotes,
  type LogNoteCategory,
} from "./daily-log-workflow";
import { formatMilitaryTime } from "./military-time";
import { useUnsavedWork } from "./use-unsaved-work";

export const shiftSections = [
  {
    key: "morning",
    label: "Morning",
    title: "6:00 AM – Noon",
    defaultIn: "06:00",
    defaultOut: "12:00",
    icon: Sunrise,
  },
  {
    key: "afternoon",
    label: "Afternoon",
    title: "Noon – 6:00 PM",
    defaultIn: "12:00",
    defaultOut: "18:00",
    icon: Sun,
  },
  {
    key: "overnight",
    label: "Overnight",
    title: "6:00 PM – 6:00 AM",
    defaultIn: "18:00",
    defaultOut: "06:00",
    icon: Moon,
  },
];
export type Pane = "home" | "staffing" | "calls" | "checks" | "notes";
export function useLogPlan(date: string) {
  const [version, refresh] = useState(0);
  const [loaded, setLoaded] = useState<{
    version: number;
    date: string;
    plan: ShiftPlan | null;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      let plan: ShiftPlan | null = null;
      try {
        const res = await fetch(
          "/api/logbook?shiftPlan=1&date=" + encodeURIComponent(date),
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(20000),
            ]),
          },
        );
        if (res.ok) {
          const data = await res.json();
          if (data.date === date) plan = data;
        }
      } catch {
        /* Surface unavailability separately from an empty schedule. */
      }
      if (!controller.signal.aborted) setLoaded({ version, date, plan });
    }
    void load();
    return () => controller.abort();
  }, [date, version]);
  return {
    plan:
      loaded?.date === date && loaded.version === version
        ? loaded.plan
        : undefined,
    reload: () => refresh((n) => n + 1),
  };
}

type Crew = {
  id: string;
  employeeId: string;
  shiftKey: string;
  timeIn: string;
  timeOut: string;
  actingOfficer: boolean;
};
type Approval = {
  shiftKey: string;
  signInAt?: string;
  signOutAt?: string;
  signInOfficerId?: string;
  signOutOfficerId?: string;
  signOutNote?: string;
  signInNote?: string;
};
type Call = {
  id: string;
  timeOut: string;
  timeIn: string;
  reportNumber: string;
  callType: string;
  address: string;
};
type Props = {
  date: string;
  selected: string;
  pick: (s: string) => void;
  staffing: Crew[];
  calls: Call[];
  notes: string;
  approvals: Approval[];
  plan: ShiftPlan | null | undefined;
  refresh: () => void;
  employee: (id: string) => string;
  pending: number | null;
  readOnly: boolean;
  ready: boolean;
  open: (pane: Pane, entry?: LogNoteCategory) => void;
  newCall: () => void;
  approve: (mode: "in" | "out") => void;
};
const eventLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function NewEvent({
  date,
  shift,
  done,
}: {
  date: string;
  shift: (typeof shiftSections)[number];
  done: (saved: boolean) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const [id] = useState(() => crypto.randomUUID());
  useUnsavedWork(dirty, busy);
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function cancel() {
    if (!busy && (!dirty || confirm("Discard this event draft?"))) done(false);
  }
  return (
    <dialog
      className="sl-event"
      aria-labelledby="event-heading"
      ref={modal}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <form
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError("");
          setBusy(true);
          const form = new FormData(e.currentTarget);
          try {
            const times = eventTimes(
              date,
              shift.key,
              String(form.get("from")),
              String(form.get("to")),
            );
            for (const [key, value] of Object.entries({
              ...times,
              itemType: "event",
              channel: "daily-log",
              requestId: id,
            }))
              form.set(key, value);
            const res = await fetch("/api/chief-board", {
              method: "POST",
              body: form,
              signal: AbortSignal.timeout(30000),
            });
            const data = await res.json();
            if (!res.ok || !data.ok || data.id !== id)
              throw Error(
                data.error ||
                  "Posting was not confirmed. Retry with the same details.",
              );
            done(true);
          } catch (err) {
            setError(
              err instanceof Error
                ? err.message
                : "Could not confirm posting. Retry.",
            );
            setBusy(false);
          }
        }}
      >
        <h2 id="event-heading">Add shift event</h2>
        <p>
          {date} · {shift.label} · {shift.title} Central
        </p>
        <label>
          Event
          <input autoFocus required name="title" disabled={busy} />
        </label>
        <label>
          Location or details
          <textarea required name="body" rows={2} disabled={busy} />
        </label>
        <div className="sl-between">
          {["from", "to"].map((name, i) => (
            <label key={name}>
              {i ? "End" : "Start"}
              <input required type="time" name={name} disabled={busy} />
            </label>
          ))}
        </div>
        <p>
          Visible on the Chief Board and daily log. No invitations will be sent.
          {shift.key === "overnight"
            ? " Times after midnight are on the next calendar day."
            : ""}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="sl-between">
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button className="sl-primary" disabled={busy}>
            {busy ? "Posting…" : "Post event"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ShiftBoard({
  date,
  selected,
  pick,
  staffing,
  calls,
  notes,
  approvals,
  plan,
  refresh,
  employee,
  pending,
  readOnly,
  ready,
  open,
  newCall,
  approve,
}: Props) {
  const [posting, setPosting] = useState(false),
    [posted, setPosted] = useState("");
  const shift = shiftSections.find((s) => s.key === selected)!;
  const today = chicagoOperationalContext().operationalDate;
  const crew = staffing.filter(
    (row) => row.shiftKey === selected && row.employeeId,
  );
  const scheduled = plan?.scheduled?.filter((row) => row.shiftKey === selected);
  const roster = shiftRoster(crew, scheduled);
  const differences = roster.filter((row) => row.difference).length;
  const duty = plan?.duties?.find((row) => row.shiftKey === dutyKey(selected));
  const events = plan?.events && shiftEvents(plan.events, date, selected);
  const approval = approvals.find((a) => a.shiftKey === selected);
  const finished = Boolean(approval?.signOutAt),
    started = Boolean(approval?.signInAt);
  const entries = readLogNotes(notes),
    outstanding = entries.entries.filter((n) => n.status === "Open");
  const active = calls.filter((c) => !callIsComplete(c));
  const heading = finished
    ? "Signed out · " + employee(approval?.signOutOfficerId || "")
    : started
      ? "Officer on duty · " + employee(approval?.signInOfficerId || "")
      : readOnly
        ? "Review shift"
        : crew.length
          ? "Ready for officer sign-in"
          : "Start with the crew";
  return (
    <div className="sl-board no-print">
      <nav className="sl-switch" aria-label="Select shift">
        {shiftSections.map(({ key, icon: Icon, label, title }) => (
          <button
            key={key}
            aria-pressed={key === selected}
            onClick={() => pick(key)}
          >
            <span>
              <Icon />
              {label}
              {date === today && key === currentLogShift() && <em>Now</em>}
              {approvals.some((a) => a.shiftKey === key && a.signOutAt) && (
                <Check aria-label="Signed out" />
              )}
            </span>
            <small>{title}</small>
          </button>
        ))}
      </nav>
      <section className="sl-summary">
        <div className="sl-between">
          <div>
            <h2>{heading}</h2>
            <small>
              {finished
                ? approval?.signOutNote || "Officer sign-out recorded."
                : readOnly
                  ? "Review the recorded crew, calls and checks."
                  : started
                    ? "Record activity as it happens. Review the shift before signing out."
                    : crew.length
                      ? "Check prior notes and equipment to take the shift."
                      : "Review scheduled names, then record who is working."}
            </small>
          </div>
          {readOnly || finished ? (
            <button onClick={() => open("staffing")}>View crew</button>
          ) : !started ? (
            crew.length ? (
              <button
                className="sl-primary"
                disabled={!ready}
                onClick={() => approve("in")}
              >
                <LogIn /> Officer sign-in
              </button>
            ) : (
              <button className="sl-primary" onClick={() => open("staffing")}>
                <Users />
                Review crew
              </button>
            )
          ) : (
            <button onClick={() => open("checks")}>
              <ClipboardCheck />
              Review duties
            </button>
          )}
        </div>
        <div className="sl-counts">
          <button onClick={() => open("staffing")}>
            <Users />
            {new Set(crew.map((c) => c.employeeId)).size} on crew
          </button>
          <button onClick={() => open("checks")}>
            <ClipboardCheck />
            {pending === null
              ? "Checks unavailable"
              : pending
                ? pending + (pending === 1 ? " check due" : " checks due")
                : "No pending checks"}
          </button>
          <button onClick={() => open("notes")}>
            <Flag />
            {outstanding.length} open notes
          </button>
        </div>
      </section>
      <div className="sl-columns">
        <div className="sl-stack">
          <h3>{readOnly ? "Review log" : "Quick actions"}</h3>
          <div className="sl-actions">
            <button onClick={readOnly ? () => open("calls") : newCall}>
              <Siren />
              {readOnly ? "View calls" : "Add call"}
            </button>
            <button onClick={() => open("notes", "Station activity")}>
              <NotebookPen />
              {readOnly ? "View notes" : "Add activity"}
            </button>
            {!readOnly && (
              <button onClick={() => open("notes", "Equipment issue")}>
                <Wrench />
                Equipment issue
              </button>
            )}
            <button onClick={() => open("checks")}>
              <ClipboardCheck />
              Checks &amp; duties
            </button>
            <button onClick={() => open("staffing")}>
              <Users />
              {readOnly ? "Staffing" : "Change staffing"}
            </button>
            {!readOnly && started && !finished ? (
              <button disabled={!ready} onClick={() => approve("out")}>
                <LogOut />
                Officer sign-out
              </button>
            ) : (
              <button onClick={() => open("notes", "Handoff item")}>
                <Flag />
                {readOnly ? "Handoff" : "Handoff note"}
              </button>
            )}
          </div>
          <section className="sl-card">
            <div className="sl-between">
              <h3>Calls · full day</h3>
              <button onClick={() => open("calls")}>
                All calls ({calls.length})<ChevronRight />
              </button>
            </div>
            {!calls.length ? (
              <p>No calls recorded for this log.</p>
            ) : (
              <>
                {(active.length ? active : calls.slice(-2)).map((c) => (
                  <button
                    key={c.id}
                    className="sl-item"
                    onClick={() => open("calls")}
                  >
                    <strong>
                      {formatMilitaryTime(c.timeOut)} · {c.callType}{" "}
                      {c.reportNumber}
                    </strong>
                    <small>
                      {callIsComplete(c)
                        ? "Returned " + formatMilitaryTime(c.timeIn)
                        : "Active or draft"}{" "}
                      · {c.address || "Address not entered"}
                    </small>
                  </button>
                ))}
              </>
            )}
          </section>
          <section className="sl-card">
            <div className="sl-between">
              <h3>Notes &amp; handoff</h3>
              <button onClick={() => open("notes")}>
                All notes
                <ChevronRight />
              </button>
            </div>
            {entries.text && <p className="sl-copy">{entries.text}</p>}
            {(outstanding.length ? outstanding : entries.entries.slice(-2)).map(
              (n) => (
                <p key={n.id}>
                  <strong>
                    {n.category} · {n.status}
                  </strong>
                  <br />
                  {n.text}
                </p>
              ),
            )}
            {!entries.text && !entries.entries.length && (
              <p>No notes on this log.</p>
            )}
          </section>
        </div>
        <aside className="sl-stack">
          <section className="sl-card sl-crew" aria-label="Shift crew">
            <div className="sl-between">
              <h3>{shift.label} crew</h3>
              <button onClick={() => open("staffing")}>
                {readOnly ? "View staffing" : "Review staffing"}
                <ChevronRight />
              </button>
            </div>
            {plan === undefined ? (
              <p>Loading schedule…</p>
            ) : !scheduled ? (
              <p>Staffing schedule unavailable. Refresh to retry.</p>
            ) : !crew.length ? (
              <p>
                {scheduled.length
                  ? "Scheduled crew only. No one is in the log yet."
                  : "No one scheduled or entered in the log."}
              </p>
            ) : differences ? (
              <p className="sl-difference">
                {differences} {differences === 1 ? "difference" : "differences"}{" "}
                from the schedule
              </p>
            ) : (
              <p className="sl-match">
                <Check aria-hidden="true" />
                Names and hours match the schedule
              </p>
            )}
            {!scheduled && !crew.length && <p>No crew entered in the log.</p>}
            {roster.length > 0 && (
              <ul className="sl-roster">
                {roster.map(
                  ({ employeeId, entries, plan: expected, difference }) => (
                    <li key={employeeId}>
                      <div>
                        <strong>
                          {expected?.[0]?.employeeName || employee(employeeId)}
                        </strong>
                        {crew.length > 0 && difference && (
                          <small className="sl-difference">{difference}</small>
                        )}
                      </div>
                      <div className="sl-hours">
                        {entries.length === 0 &&
                          expected?.map((row) => (
                            <small key={row.id}>
                              {crew.length > 0 && "Scheduled · "}
                              {row.timeIn} – {row.timeOut}
                            </small>
                          ))}
                        {entries.map((row) => (
                          <small key={row.id}>
                            {difference === "Different hours" && "Log · "}
                            {row.timeIn} – {row.timeOut}
                            {row.actingOfficer && " · AO"}
                          </small>
                        ))}
                        {difference === "Different hours" &&
                          expected?.map((row) => (
                            <small key={row.id}>
                              Scheduled · {row.timeIn} – {row.timeOut}
                            </small>
                          ))}
                      </div>
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>
          {(plan === undefined ||
            !plan ||
            plan.canViewEvents ||
            plan.canPost ||
            posted === selected) && (
            <section className="sl-card">
              <div className="sl-between">
                <h3>Shift events</h3>
                {plan?.canPost && !readOnly && date >= today && (
                  <button
                    onClick={() => {
                      setPosted("");
                      setPosting(true);
                    }}
                  >
                    <CalendarPlus />
                    Add event
                  </button>
                )}
              </div>
              {posted === selected && (
                <p role="status">Event posted to the Chief Board.</p>
              )}
              {plan === undefined ? (
                <p>Loading events…</p>
              ) : !plan || (plan.canViewEvents && !events) ? (
                <p>Events unavailable. Refresh to retry.</p>
              ) : (
                plan.canViewEvents &&
                (events?.length ? (
                  events.map((ev) => (
                    <p key={ev.id}>
                      <strong>{ev.title}</strong>
                      <br />
                      {eventLabel(ev.startsAt)} – {eventLabel(ev.endsAt)}
                      <br />
                      {ev.body}
                    </p>
                  ))
                ) : (
                  <p>No events for this shift.</p>
                ))
              )}
            </section>
          )}
          <section className="sl-card">
            <div className="sl-between">
              <h3>Shift duties</h3>
              <button onClick={() => open("checks")}>
                Checks
                <ChevronRight />
              </button>
            </div>
            <p className="sl-copy">
              {plan === undefined
                ? "Loading duties…"
                : !plan?.duties
                  ? "Duty list unavailable."
                  : duty?.duty || "No recurring duty listed for this shift."}
            </p>
            <small>
              Current weekly rotation
              {date < today ? " · reference only for past logs" : ""}
            </small>
          </section>
          <button onClick={refresh} disabled={plan === undefined}>
            <RefreshCw />
            Refresh schedule &amp; duties
          </button>
        </aside>
      </div>
      {posting && (
        <NewEvent
          date={date}
          shift={shift}
          done={(saved) => {
            setPosting(false);
            if (saved) {
              setPosted(selected);
              refresh();
            }
          }}
        />
      )}
    </div>
  );
}
