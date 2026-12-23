"use client";
import { useState, type ReactNode } from "react";
import {
  endedAssignments,
  type Board,
  type Seat,
  monthStart,
  monthEnd,
  title,
} from "../lib/board";
import {
  type Period,
  datesFor,
  rosterEntries,
  submissionSummary,
  filteredRoster,
  issueLabels,
  reviewIssues,
  upcomingFor,
} from "../lib/schedule-review";
import { CalendarDays, ChevronRight, Pencil, Plus } from "lucide-react";

const displayDay = (d: string) =>
  new Date(d + "T12:00Z").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
function datesSaved(n: number) {
  return n + (n === 1 ? " saved date" : " saved dates");
}
type Group = "all" | "submitted" | "missing";
type Rows = ReturnType<typeof rosterEntries>;
function Counts({
  rows,
  choose,
  active,
}: {
  rows: Rows;
  choose: (g: Group) => void;
  active?: Group;
}) {
  const count = submissionSummary(rows);
  return (
    <div className="stack">
      <div className="responseCounts">
        {(
          [
            ["all", "Members", count.total],
            ["submitted", "Submitted", count.submitted],
            ["missing", "No response", count.missing],
          ] as const
        ).map(([id, name, n]) => (
          <button
            key={id}
            type="button"
            aria-pressed={active === id}
            onClick={() => choose(id)}
          >
            <span>{name}</span>
            <strong>{n}</strong>
          </button>
        ))}
      </div>
      <small>
        {count.unavailableOnly} marked only unavailable. A submission can cover
        just part of the period.
      </small>
    </div>
  );
}
export function AvailabilityOverview({
  b,
  day,
  choose,
}: {
  b: Board;
  day: string;
  choose: (g: Group) => void;
}) {
  return (
    <div className="stack">
      <h3>Monthly availability</h3>
      <Counts
        rows={rosterEntries(b, monthStart(day), monthEnd(day))}
        choose={choose}
      />
    </div>
  );
}
function Bounds({
  from,
  to,
  change,
}: {
  from: string;
  to: string;
  change: (f: string, t: string) => void;
}) {
  return (
    <div className="pair">
      <label className="field">
        From
        <input
          type="date"
          min="2000-01-01"
          max="2100-12-31"
          value={from}
          onChange={(e) => change(e.target.value, to)}
        />
      </label>
      <label className="field">
        Through
        <input
          type="date"
          min={from || "2000-01-01"}
          max="2100-12-31"
          value={to}
          onChange={(e) => change(from, e.target.value)}
        />
      </label>
    </div>
  );
}
function valid(from: string, to: string) {
  return (
    !!from && !!to && from >= "2000-01-01" && from <= to && to <= "2100-12-31"
  );
}
const invalid = (
  <p role="alert" className="alert">
    Choose both dates. The end date must be on or after the start date.
  </p>
);

export function AvailabilityList({
  b,
  day,
  today,
  member,
  initial = "all",
  edit,
}: {
  b: Board;
  day: string;
  today: string;
  member?: string;
  initial?: Group;
  edit: (id: string, date?: string) => void;
}) {
  const [period, setPeriod] = useState<Period>("month"),
    [type, setType] = useState("all"),
    [group, setGroup] = useState<Group>(initial),
    [name, search] = useState("");
  const [from, setFrom] = useState(monthStart(day)),
    [to, setTo] = useState(monthEnd(day));
  const [lo, hi] = datesFor(period, day, today, from, to);
  const ok = valid(lo, hi);
  const rows = ok ? rosterEntries(b, lo, hi, member) : [];
  const filtered = filteredRoster(rows, group, type, name);
  return (
    <div className="stack">
      <section className="panel pad stack">
        <div className="pair">
          <label className="field">
            Dates
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
            >
              <option value="month">Selected month</option>
              <option value="future">Today and later</option>
              <option value="all">All dates</option>
              <option value="custom">Custom dates</option>
            </select>
          </label>
          <label className="field">
            Entry type
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                if (group === "missing") setGroup("all");
              }}
            >
              <option value="all">All entry types</option>
              <option value="available">Available</option>
              <option value="unavailable">Unavailable</option>
            </select>
          </label>
        </div>
        {period === "custom" && (
          <Bounds
            from={from}
            to={to}
            change={(f, t) => {
              setFrom(f);
              setTo(t);
            }}
          />
        )}
        {!ok
          ? invalid
          : !member && (
              <>
                <h3>Availability responses</h3>
                <Counts
                  rows={rows}
                  active={group}
                  choose={(g) => {
                    setGroup(g);
                    setType("all");
                    search("");
                  }}
                />
                <label className="field">
                  Find a member
                  <input
                    type="search"
                    value={name}
                    placeholder="Name or rank"
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
              </>
            )}
        <div className="row between">
          <small role="status">
            {ok &&
              (member
                ? datesSaved(filtered[0]?.entries.length || 0)
                : filtered.length +
                  (filtered.length === 1 ? " member shown" : " members shown"))}
          </small>
          <button
            onClick={() => {
              setPeriod("month");
              setGroup("all");
              setType("all");
              search("");
              setFrom(monthStart(day));
              setTo(monthEnd(day));
            }}
          >
            Reset filters
          </button>
        </div>
      </section>
      {ok && (!filtered.length || (member && !filtered[0].entries.length)) && (
        <p className="panel pad">
          {group === "missing" && !name
            ? "No missing responses in this period."
            : "No matches for these filters."}
        </p>
      )}
      {filtered
        .filter((row) => !member || row.entries.length > 0)
        .map(({ person: p, entries }) => (
          <section className="panel pad stack" key={p.id}>
            {!member && (
              <div className="row between">
                <div>
                  <strong>{p.name}</strong>
                  <small>
                    {entries.length
                      ? datesSaved(entries.length)
                      : "No response"}
                  </small>
                </div>
                <button
                  onClick={() => edit(p.id)}
                  aria-label={"Add dates for " + p.name}
                >
                  <Plus />
                  Add dates
                </button>
              </div>
            )}
            {entries.length > 0 && (
              <EntryRows
                key={[lo, hi, type].join(":")}
                entries={entries}
                personal={!!member}
                edit={(d) => edit(p.id, d)}
              />
            )}
          </section>
        ))}
    </div>
  );
}
function EntryRows({
  entries,
  personal,
  edit,
}: {
  entries: Rows[number]["entries"];
  personal: boolean;
  edit: (d: string) => void;
}) {
  const [count, more] = useState(10);
  const list = (
    <div className="stack">
      {entries.slice(0, count).map((a) => (
        <button
          className="between entryRow"
          key={a.availabilityDate}
          onClick={() => edit(a.availabilityDate)}
        >
          <span>
            {displayDay(a.availabilityDate)} · {a.status}
            <small>
              {a.allDay
                ? "All day"
                : a.startTime +
                  "–" +
                  a.endTime +
                  (a.endTime <= a.startTime ? " next day" : "")}
              {a.series
                ? " · Every " + a.every + " days through " + a.through
                : ""}
              {a.note ? " · " + a.note : ""}
            </small>
          </span>
          <Pencil />
        </button>
      ))}
      {count < entries.length && (
        <button onClick={() => more(count + 10)}>
          Show more dates ({entries.length - count} remaining)
        </button>
      )}
    </div>
  );
  return personal ? (
    list
  ) : (
    <details>
      <summary>View saved dates</summary>
      {list}
    </details>
  );
}
export function ConflictList({
  b,
  day,
  open,
  now,
  reopen,
}: {
  now: string;
  reopen?: (from: string, to: string) => void;
  b: Board;
  day: string;
  open: (s: Seat) => void;
}) {
  const [from, start] = useState(monthStart(day)),
    [to, end] = useState(monthEnd(day)),
    [kind, filter] = useState("all");
  const ok = valid(from, to);
  const issues = ok ? reviewIssues(b, from, to, kind) : [];
  const count = ok && reopen && (kind === "all" || kind === "invalid")
    ? endedAssignments(b, from, to, now).length
    : 0;
  const map = new Map(b.seats.map((s) => [s.id, s]));
  return (
    <div className="stack">
      <section className="panel pad stack">
        <Bounds
          from={from}
          to={to}
          change={(f, t) => {
            start(f);
            end(t);
          }}
        />
        <label className="field">
          Conflict type
          <select value={kind} onChange={(e) => filter(e.target.value)}>
            <option value="all">All conflicts</option>
            {Object.entries(issueLabels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="row between">
          <strong role="status">
            {ok &&
              issues.length +
                (issues.length === 1
                  ? " matching conflict"
                  : " matching conflicts")}
          </strong>
          <button
            onClick={() => {
              start(monthStart(day));
              end(monthEnd(day));
              filter("all");
            }}
          >
            Reset to month
          </button>
        </div>
        {!ok ? (
          invalid
        ) : (
          <small>
            Checks saved assignments. Rest and continuous hours are advisory.
            Vacancies are shown on the shift board.
          </small>
        )}
      </section>
      {count > 0 && reopen && (
        <div className="panel pad row between">
          <strong>
            {count} future {count === 1 ? "assignment" : "assignments"} after a last working day
          </strong>
          <button onClick={() => reopen(from, to)}>
            Review seats to reopen
          </button>
        </div>
      )}
      {ok && !issues.length && (
        <p className="panel pad">
          {b.seats.some((s) => s.member && s.date >= from && s.date <= to)
            ? "No conflicts match these filters."
            : "No assignments to check in this range."}
        </p>
      )}
      {issues.map((i) => (
        <div className="panel pad stack" key={i.id}>
          <strong>
            {i.employeeName} · {issueLabels[i.kind]}
          </strong>
          <p>{i.message}</p>
          {i.slotIds
            .map((id) => map.get(id))
            .map(
              (s) =>
                s && (
                  <button
                    className="between entryRow"
                    key={s.id}
                    onClick={() => open(s)}
                  >
                    <span>
                      {displayDay(s.date)} · {s.startTime}–{s.endTime}
                      <small>
                        {s.rig || title(b, s.pattern)} · {s.role}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ),
            )}
        </div>
      ))}
    </div>
  );
}
export function UpcomingList({
  seats,
  member,
  now,
  card,
  show,
}: {
  seats: Seat[];
  member: string;
  now: string;
  card: (s: Seat) => ReactNode;
  show: (date: string) => void;
}) {
  const [count, more] = useState(12);
  const rows = upcomingFor(seats, member, now);
  return (
    <section className="stack">
      <h2>Upcoming shifts · {rows.length}</h2>
      {!rows.length && (
        <p className="panel pad">No upcoming shifts scheduled.</p>
      )}
      {rows.slice(0, count).map((s, i) => (
        <div key={s.id} className="stack">
          {s.date !== rows[i - 1]?.date && (
            <div className="row between">
              <strong>{displayDay(s.date)}</strong>
              <button
                aria-label={"View " + s.date + " on calendar"}
                onClick={() => show(s.date)}
              >
                <CalendarDays />
                Calendar
              </button>
            </div>
          )}
          {card(s)}
        </div>
      ))}
      {rows.length > count && (
        <button onClick={() => more(count + 12)}>
          Show more shifts ({rows.length - count} remaining)
        </button>
      )}
    </section>
  );
}
