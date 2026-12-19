"use client";
import { useState } from "react";
import {
  CalendarDays,
  CalendarPlus,
  ArrowLeftRight,
  ClipboardList,
  ChevronRight,
  CalendarCheck,
  UserRoundPlus,
  AlertTriangle,
  Inbox,
  CheckCircle2,
} from "lucide-react";
import {
  type Board,
  type Seat,
  monthStart,
  monthEnd,
  label,
  title,
  future,
  sums,
} from "../lib/board";
import { type StudioCmd, describe, rowId, staleRows } from "../lib/studio";
import { upcomingRequests } from "../lib/request-dates";
import { rosterEntries, submissionSummary } from "../lib/schedule-review";
const monthName = (d: string) =>
  new Date(d.slice(0, 7) + "-01T12:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
type Target = "filled" | "open" | "missing" | "pending" | "conflicts" | "acknowledgment";
export function Dashboard({
  b,
  day,
  now,
  requests,
  issues,
  navigate,
  build,
  setup,
}: {
  b: Board;
  day: string;
  now: string;
  requests: number;
  issues: number;
  navigate: (v: Target) => void;
  build?: () => void;
  setup?: () => void;
}) {
  const rows = b.seats.filter((s) => s.date.startsWith(day.slice(0, 7)));
  const mandatory = rows.filter((s) => !s.extra);
  const filled = mandatory.filter((s) => s.member).length;
  const missing = submissionSummary(
    rosterEntries(b, monthStart(day), monthEnd(day)),
  ).missing;
  const open = mandatory.filter((s) => !s.member && future(s, now)).length;
  const cards = [
    {
      action: "open",
      text: "Open positions",
      n: open,
      detail: "Upcoming · required",
      Icon: UserRoundPlus,
    },
    {
      action: "missing",
      text: "Missing availability",
      n: missing,
      detail: "No response this month",
      Icon: CalendarCheck,
    },
    {
      action: "pending",
      text: "Pending requests",
      n: requests,
      detail: "All dates",
      Icon: Inbox,
    },
    {
      action: "conflicts",
      text: "Scheduling conflicts",
      n: issues,
      detail: "Review assignments",
      Icon: AlertTriangle,
    },
    {
      action: "acknowledgment",
      text: "Acknowledgment",
      n: b.notice.enabled
        ? b.people.filter((p) => p.active && !b.notice.confirmed[p.id]).length
        : null,
      detail: b.notice.enabled ? "Waiting for confirmation" : "Set up message",
      Icon: CheckCircle2,
    },
  ] as const;
  const pct = mandatory.length
    ? Math.round((100 * filled) / mandatory.length)
    : 0;
  return (
    <div className="stack">
      <section className="panel pad stack">
        <div className="row between">
          <div>
            <small>{b.draft ? "Working draft" : "Published schedule"}</small>
            <h2>{monthName(day)}</h2>
          </div>
          {build && (
            <button className="primary" onClick={build}>
              <CalendarPlus />
              Plan this month
            </button>
          )}
        </div>
        <button className="coverageLine" onClick={() => navigate("filled")}>
          <span className="row between">
            <strong>
              {mandatory.length
                ? pct + "% filled"
                : "No required positions built"}
            </strong>
            <span>
              {filled} of {mandatory.length} required positions <ChevronRight />
            </span>
          </span>
          <span className="coverageTrack">
            <span style={{ width: pct + "%" }} />
          </span>
        </button>
      </section>
      <div className={setup ? "deskCards withAck" : "deskCards"}>
        {cards.filter((c) => setup || c.action !== "acknowledgment").map(({ action, text, n, detail, Icon }) => (
          <button
            className="panel pad deskMetric"
            key={action}
            onClick={() => navigate(action)}
          >
            <span className="row between">
              <Icon />
              <ChevronRight />
            </span>
            <strong className={n === null ? "inactive" : n ? "attention" : ""}>
              {n ?? "Off"}
            </strong>
            <b>{text}</b>
            <small>{detail}</small>
          </button>
        ))}
      </div>
      <div className="row between">
        {setup && <button onClick={setup}>Month settings</button>}
        <small>Select a tile to see details.</small>
      </div>
    </div>
  );
}
type Act = (cmd: StudioCmd) => void;
export function DraftReview({
  b,
  stage,
  edit,
  back,
}: {
  b: Board;
  stage: Act;
  edit: (s: Seat) => void;
  back: () => void;
}) {
  const [ack, set] = useState(b.publication?.requireAck || false);
  const rows = b.draft?.rows || [];
  const conflicts = staleRows(b);
  const people = new Set(
    rows.flatMap((r) => [r.before?.member, r.after?.member]).filter(Boolean),
  );
  const dates = rows.map((r) => (r.after || r.before)!.date).sort();
  const [shown, more] = useState(12);
  return (
    <section className="stack">
      <div className="panel pad stack">
        <div className="row between">
          <h2>
            {rows.length} draft {rows.length === 1 ? "change" : "changes"}
          </h2>
          <button onClick={back}>Keep editing</button>
        </div>
        <p>
          {dates[0]}
          {dates[0] !== dates.at(-1) ? " through " + dates.at(-1) : ""} ·{" "}
          {people.size} {people.size === 1 ? "member" : "members"} ·{" "}
          {
            rows.filter((r) => r.after && !r.after.member && !r.after.extra)
              .length
          }{" "}
          required openings in this draft
        </p>
        <p>
          Publish all dates together. Only members whose assignments change get
          an in-app update. Admins can receive alerts for openings filled.
        </p>
        <label className="box">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => set(e.target.checked)}
          />
          Require acknowledgment of schedule changes
        </label>
        <small>
          This choice also applies to later approvals until the next
          publication.
        </small>
        {conflicts.length > 0 && (
          <p className="alert">
            Published assignments changed. Use the published version for each
            highlighted row before continuing.
          </p>
        )}
        <div className="row between">
          <button
            className="danger"
            onClick={() => stage({ action: "discard" })}
          >
            Discard draft
          </button>
          <button
            className="primary"
            disabled={!!conflicts.length}
            onClick={() => stage({ action: "publish", requireAck: ack })}
          >
            Review publication
          </button>
        </div>
      </div>
      {[...rows]
        .sort(
          (a, c) =>
            Number(conflicts.includes(c)) - Number(conflicts.includes(a)) ||
            (a.after || a.before)!.date.localeCompare(
              (c.after || c.before)!.date,
            ),
        )
        .slice(0, shown)
        .map((r) => (
          <div className="panel pad stack" key={rowId(r)}>
            {conflicts.includes(r) && (
              <strong className="alert">
                Changed since drafting ·{" "}
                {b.seats.find((x) => x.id === rowId(r))
                  ? label(b, b.seats.find((x) => x.id === rowId(r))!.member)
                  : "Removed"}
              </strong>
            )}
            {r.before && (
              <small>
                Previously · {label(b, r.before.member)} ·{" "}
                {describe(b, r.before)}
              </small>
            )}
            <strong>
              {r.after
                ? label(b, r.after.member) + " · " + describe(b, r.after)
                : "Position removed"}
            </strong>
            <div className="row">
              {r.after && !conflicts.includes(r) && (
                <button onClick={() => edit(r.after!)}>Edit</button>
              )}
              <button
                onClick={() => stage({ action: "discard", id: rowId(r) })}
              >
                {conflicts.includes(r)
                  ? "Use published version"
                  : "Undo this change"}
              </button>
            </div>
          </div>
        ))}
      {shown < rows.length && (
        <button onClick={() => more(shown + 24)}>
          Show more changes ({rows.length - shown} remaining)
        </button>
      )}
    </section>
  );
}
export function Receipts({ b }: { b: Board }) {
  const list = [...(b.updates || [])].reverse();
  return list.length ? (
    <details className="panel pad">
      <summary>
        Schedule updates · {list.filter((n) => n.required && !n.read).length}{" "}
        awaiting acknowledgment
      </summary>
      {list.map((n) => (
        <div key={n.id} className="change">
          <strong>{label(b, n.member)}</strong> · {n.at.replace("T", " ")} ·{" "}
          {n.read
            ? (n.required ? "Acknowledged " : "Read ") +
              n.read.replace("T", " ")
            : n.required
              ? "Acknowledgment needed"
              : "Unread"}
          <small>{n.changes.length} assignment changes</small>
        </div>
      ))}
    </details>
  ) : null;
}
export function MemberHome({
  b,
  mine,
  now,
  go,
  stage,
  request,
}: {
  b: Board;
  mine: string;
  now: string;
  go: (s: string) => void;
  stage: Act;
  request: () => void;
}) {
  const dueDates = upcomingRequests(b, now);
  const next = b.seats
    .filter((s) => s.member === mine && future(s, now))
    .sort((a, c) =>
      (a.date + a.startTime).localeCompare(c.date + c.startTime),
    )[0];
  const updates = (b.updates || []).filter((x) => x.member === mine).reverse();
  const unread = updates.filter((x) => !x.read);
  const total = sums(b, monthStart(now), monthEnd(now)).get(mine) || 0;
  const actions = [
    ["Shift calendar", CalendarDays, "Calendar"],
    ["Submit availability", CalendarCheck, "Availability"],
    ["Open shifts", UserRoundPlus, "Openings"],
    ["Trades & giveaways", ArrowLeftRight, "Trade"],
  ] as const;
  return (
    <div className="stack">
      <section className="panel pad stack">
        <div className="row between">
          <strong>Next shift</strong>
          <small>
            {Number(total.toFixed(2))} h · {monthName(now)}
          </small>
        </div>
        {next ? (
          <>
            <h2>
              {new Date(next.date + "T12:00Z").toLocaleDateString("en-US", {
                weekday: "short",
                month: "short",
                day: "numeric",
                timeZone: "UTC",
              })}{" "}
              · {next.startTime}–{next.endTime}
              {next.endTime <= next.startTime ? " +1" : ""}
            </h2>
            <span>
              {next.rig || "Float"} · {next.role} · {title(b, next.pattern)}
            </span>
          </>
        ) : (
          <p>No upcoming assignments</p>
        )}
      </section>
      {dueDates.length > 0 && (
        <button className="panel pad between" onClick={() => go("Openings")}>
          <span>
            <strong>Shift requests due · Central</strong>
            {dueDates.map(d => <small key={d}>{d.replace("T", " ")}</small>)}
            <small>Check each opening for its cutoff.</small>
          </span>
          <ChevronRight />
        </button>
      )}
      <div className="memberActions">
        {actions.map(([text, Icon, task]) => (
          <button
            key={task}
            className="panel"
            onClick={() => (task === "Trade" ? request() : go(task))}
          >
            <Icon />
            {text}
            <ChevronRight />
          </button>
        ))}
      </div>
      <div className="row">
        <button onClick={() => go("Requests")}>
          <ClipboardList />
          Requests & offers
        </button>
        <button onClick={() => go("Reminders")}>Reminders</button>
      </div>
      {unread.map((u) => (
        <div className="panel pad stack" key={u.id}>
          <strong>
            {u.required ? "Acknowledgment needed" : "Schedule changed"} ·{" "}
            {u.at.replace("T", " ")}
          </strong>
          {u.changes.map((line, i) => (
            <p className="change" key={i}>
              {line}
            </p>
          ))}
          <button
            className="primary"
            onClick={() =>
              stage({ action: "readUpdate", member: mine, id: u.id })
            }
          >
            <CheckCircle2 />
            {u.required ? "Acknowledge changes" : "Mark as read"}
          </button>
        </div>
      ))}
      {updates.some((x) => x.read) && (
        <details className="panel pad">
          <summary>Previous schedule changes</summary>
          {updates
            .filter((x) => x.read)
            .map((x) => (
              <div key={x.id} className="change">
                {x.required ? "Acknowledged" : "Read"} ·{" "}
                {x.read?.replace("T", " ")}
                {x.changes.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            ))}
        </details>
      )}
    </div>
  );
}
