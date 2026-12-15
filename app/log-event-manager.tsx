"use client";
import { useEffect, useRef, useState } from "react";
import {
  blocks,
  draftFor,
  localBlock,
  occurrences,
  type CalendarItem,
  type EventDraft,
} from "./log-events";
import { chicagoOperationalContext, addCalendarDays } from "./operational-day";
import { useUnsavedWork } from "./use-unsaved-work";

const endpoint = "/api/logbook/events";
const stamp = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function blank(date: string, key: string): EventDraft {
  const shift = blocks.find((s) => s.key === key)!;
  return {
    title: "",
    body: "",
    date,
    first: key,
    last: key,
    from: shift.from,
    to: shift.to,
    repeat: "once",
    count: 1,
  };
}
export function EventManager({
  initial,
  date,
  shift,
  close,
  refresh,
}: {
  initial: "list" | "add";
  date: string;
  shift: string;
  close: () => void;
  refresh: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const today = chicagoOperationalContext().operationalDate;
  const [page, setPage] = useState<"list" | "add" | "edit" | "cancel">(initial);
  const [filter, setFilter] = useState("");
  const [items, setItems] = useState<CalendarItem[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [load, reload] = useState(0);
  const [selected, select] = useState<CalendarItem>();
  const [draft, setDraft] = useState(() =>
    blank(date < today ? today : date, shift),
  );
  const [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [requestId, setId] = useState(() => crypto.randomUUID());
  useUnsavedWork(dirty, busy);
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    modal.current?.scrollTo(0, 0);
    modal.current?.querySelector<HTMLElement>("h2")?.focus();
    if (page !== "list") return;
    const ctrl = new AbortController();

    void (async () => {
      try {
        const res = await fetch(endpoint, {
          cache: "no-store",
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(20000)]),
        });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.events)) throw Error();
        if (!ctrl.signal.aborted) setItems(data.events);
      } catch {
        if (!ctrl.signal.aborted) setLoadFailed(true);
      }
    })();
    return () => ctrl.abort();
  }, [page, load]);
  function begin(action: "edit" | "add" | "cancel", item?: CalendarItem) {
    setId(crypto.randomUUID());
    select(item);
    setNotice("");
    setError("");
    setDirty(false);
    setDraft(
      item
        ? draftFor(item)
        : blank(filter || (date < today ? today : date), shift),
    );
    setItems(undefined);
    setLoadFailed(false);
    setPage(action);
  }
  function back() {
    if (busy || (dirty && !confirm("Discard the changes to this event?")))
      return;
    if (page === "list") {
      close();
      return;
    }
    setDirty(false);
    setError("");
    setPage("list");
  }
  function change(next: Partial<EventDraft>) {
    setDirty(true);
    setDraft({ ...draft, ...next });
    setError("");
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (page !== "cancel") occurrences(draft);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: page,
          requestId,
          draft,
          id: selected?.id,
          version: selected?.version,
        }),
        signal: AbortSignal.timeout(30000),
      });
      const result = await res.json();
      if (!res.ok || !result.ok || result.requestId !== requestId)
        throw Error(result.error || "Change unconfirmed. Retry here.");
      setNotice(
        page === "cancel"
          ? "Event canceled."
          : page === "edit"
            ? "Event updated."
            : result.count === 1
              ? "Event posted to the Chief Board and Daily Log."
              : result.count +
                " events posted to the Chief Board and Daily Log.",
      );
      setFilter(page === "cancel" ? "" : draft.date);
      setDirty(false);
      setPage("list");
      refresh();
    } catch (e) {
      setError(
        e instanceof Error &&
          !(e instanceof DOMException || e instanceof TypeError)
          ? e.message
          : "Change unconfirmed. Keep the form open and retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  const shown = items?.filter(
    (item) =>
      !filter ||
      (localBlock(item.startsAt).date <= filter &&
        localBlock(new Date(Date.parse(item.endsAt) - 1).toISOString()).date >=
          filter),
  );
  const first = blocks.findIndex((b) => b.key === draft.first);
  return (
    <dialog
      className="sl-event sl-manager"
      ref={modal}
      aria-labelledby="cal-heading"
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
    >
      <div className="sl-between">
        <h2 id="cal-heading" tabIndex={-1}>
          {page === "list"
            ? "Manage events"
            : page === "cancel"
              ? "Cancel this event?"
              : page === "edit"
                ? "Edit event"
                : "Add shift event"}
        </h2>
        <button type="button" disabled={busy} onClick={back}>
          {page === "list" ? "← Daily log" : "← Back to events"}
        </button>
      </div>
      {page === "list" ? (
        <>
          <div className="sl-between">
            <label>
              Filter by shift date
              <input
                type="date"
                min={today}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {filter && <button onClick={() => setFilter("")}>Show all</button>}
            <button className="sl-primary" onClick={() => begin("add")}>
              Add event
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
          <h3>
            {filter
              ? "Events for this shift date"
              : "Current and upcoming events"}
          </h3>
          <p>Central time · Overnight belongs to the date the shift starts.</p>
          {loadFailed ? (
            <div role="alert">
              Could not load events.{" "}
              <button
                onClick={() => {
                  setLoadFailed(false);
                  reload((n) => n + 1);
                }}
              >
                Retry
              </button>
            </div>
          ) : !shown ? (
            <p>Loading events…</p>
          ) : !shown.length ? (
            <p>No events listed.</p>
          ) : (
            shown.map((item) => {
              const start = localBlock(item.startsAt),
                end = localBlock(
                  new Date(Date.parse(item.endsAt) - 1).toISOString(),
                );
              return (
                <article className="sl-cal-item" key={item.id}>
                  <strong>{item.title}</strong>
                  <p>
                    {stamp.format(new Date(item.startsAt))} –{" "}
                    {stamp.format(new Date(item.endsAt))}
                  </p>
                  <p>
                    {blocks[start.index].label}
                    {end.index !== start.index
                      ? " through " + blocks[end.index].label
                      : ""}{" "}
                    · {item.body}
                  </p>
                  {item.source === "board-only" && start.date === end.date ? (
                    <div className="sl-between">
                      <button onClick={() => begin("edit", item)}>
                        Edit event
                      </button>
                      <button onClick={() => begin("cancel", item)}>
                        Cancel event
                      </button>
                    </div>
                  ) : (
                    <small>Chief Board event · View only here</small>
                  )}
                </article>
              );
            })
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {page === "cancel" ? (
            <>
              <strong>{selected?.title}</strong>
              <p>
                {selected && stamp.format(new Date(selected.startsAt))} Central
              </p>
              <p>
                This removes only this occurrence from the Chief Board and Daily
                Log. Its history is retained.
              </p>
            </>
          ) : (
            <>
              <label>
                Event
                <input
                  required
                  maxLength={100}
                  disabled={busy}
                  value={draft.title}
                  onChange={(e) => change({ title: e.target.value })}
                />
              </label>
              <label>
                Location or details
                <textarea
                  rows={2}
                  required
                  maxLength={700}
                  disabled={busy}
                  value={draft.body}
                  onChange={(e) => change({ body: e.target.value })}
                />
              </label>
              <div className="sl-cal-grid">
                <label>
                  Shift date
                  <input
                    type="date"
                    required
                    min={today}
                    disabled={busy}
                    value={draft.date}
                    onChange={(e) => change({ date: e.target.value })}
                  />
                </label>
                <label>
                  Starting shift
                  <select
                    value={draft.first}
                    disabled={busy}
                    onChange={(e) => {
                      const b = blocks.find((s) => s.key === e.target.value)!;
                      change({
                        first: b.key,
                        last: b.key,
                        from: b.from,
                        to: b.to,
                      });
                    }}
                  >
                    {blocks.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Start
                  <input
                    type="time"
                    required
                    disabled={busy}
                    value={draft.from}
                    onChange={(e) => change({ from: e.target.value })}
                  />
                </label>
                <label>
                  End
                  <input
                    type="time"
                    required
                    disabled={busy}
                    value={draft.to}
                    onChange={(e) => change({ to: e.target.value })}
                  />
                </label>
                <label>
                  Ending shift
                  <select
                    value={draft.last}
                    disabled={busy}
                    onChange={(e) => {
                      const b = blocks.find((s) => s.key === e.target.value)!;
                      change({ last: b.key, to: b.to });
                    }}
                  >
                    {blocks.slice(first).map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </label>
                {page === "add" && (
                  <label>
                    Repeat
                    <select
                      disabled={busy}
                      value={draft.repeat}
                      onChange={(e) =>
                        change({
                          repeat: e.target.value as EventDraft["repeat"],
                          count: e.target.value === "once" ? 1 : 2,
                        })
                      }
                    >
                      <option value="once">Once</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                    </select>
                  </label>
                )}
                {draft.repeat !== "once" && (
                  <label>
                    Total occurrences
                    <input
                      type="number"
                      min={2}
                      max={52}
                      required
                      disabled={busy}
                      value={draft.count || ""}
                      onChange={(e) =>
                        change({ count: Number(e.target.value) })
                      }
                    />
                  </label>
                )}
              </div>
              <small>
                Central time ·{" "}
                {blocks
                  .slice(
                    first,
                    blocks.findIndex((b) => b.key === draft.last) + 1,
                  )
                  .map((b) => b.label)
                  .join(" + ")}
                {draft.last === "overnight"
                  ? " · After midnight falls on the next calendar day."
                  : ""}
              </small>
              {draft.repeat !== "once" &&
                draft.count >= 2 &&
                draft.count <= 52 &&
                draft.date && (
                  <p>
                    Last shift date{" "}
                    {addCalendarDays(
                      draft.date,
                      (draft.count - 1) * (draft.repeat === "weekly" ? 7 : 1),
                    )}
                    . Edit or cancel each occurrence separately.
                  </p>
                )}
              <p>
                {page === "edit" ? "Only this occurrence changes. " : ""}Posts
                to the Chief Board and Daily Log. No invitations or payroll
                hours.
              </p>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="sl-between">
            <button type="button" disabled={busy} onClick={back}>
              {page === "cancel" ? "Keep event" : "Cancel"}
            </button>
            <button className="sl-primary" disabled={busy}>
              {busy
                ? "Saving…"
                : page === "cancel"
                  ? "Confirm cancellation"
                  : page === "edit"
                    ? "Save changes"
                    : draft.count > 1
                      ? "Post " + draft.count + " events"
                      : "Post event"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
