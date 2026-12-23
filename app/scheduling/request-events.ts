import type { Board, Seat } from "./lib/board.ts";
import { chicagoLocalCandidates } from "../staffing-time.ts";
import {
  requestLabels,
  type RequestKind,
  type RequestOptions,
} from "./lib/request-alerts.ts";
export type Activity = {
  kind: Exclude<RequestKind, "urgent">;
  title: string;
  when: string;
  soon: boolean;
  start: number;
  count?: number;
};
export function requestEvents(before: Board, after: Board, now: number) {
  const events: Activity[] = [];
  const oldSeats = new Map(before.seats.map((s) => [s.id, s]));
  const seats = new Map(after.seats.map((s) => [s.id, s]));
  const tickets = new Map(before.tickets.map((t) => [t.id, t]));
  function emit(
    kind: Activity["kind"],
    list: (Seat | undefined)[],
    title: string = requestLabels[kind],
  ) {
    const times = list
      .flatMap((s) => {
        if (!s) return [];
        try {
          return chicagoLocalCandidates(s.date, s.startTime)
            .filter((ms) => ms > now)
            .map((ms) => ({ ms, s }));
        } catch {
          return [];
        }
      })
      .sort((a, b) => a.ms - b.ms);
    // An ambiguous fall-back time uses the earliest future occurrence.
    const first = times[0];
    if (!first) return;
    const { ms, s } = first;
    events.push({
      kind,
      title,
      when: s.date + " " + s.startTime + " CT",
      start: ms,
      soon: ms - now <= 12 * 3600_000,
    });
  }
  for (const t of after.tickets) {
    // Once department routing is configured, never broadcast private offers,
    // intermediate negotiations or decisions to the legacy admin subscriber list.
    if (after.immediate && (t.kind === "Trade" || t.kind === "Giveaway")) continue;
    const prev = tickets.get(t.id);
    if (
      prev?.state === t.state &&
      prev?.partner === t.partner &&
      prev?.other === t.other
    )
      continue;
    const shifts =
      t.kind === "Leave"
        ? before.seats.filter(
            (s) => s.member === t.member && t.dates.includes(s.date),
          )
        : [
            seats.get(t.seat) ?? oldSeats.get(t.seat),
            seats.get(t.other) ?? oldSeats.get(t.other),
          ];
    if (!prev) {
      if (t.kind !== "Call") emit(t.kind, shifts);
    } else if (t.state === "Denied" || t.state === "Withdrawn")
      emit("closed", shifts, t.kind + " request " + t.state.toLowerCase());
    else if (t.kind === "Trade" || t.kind === "Giveaway") {
      if (t.state === "Approved")
        emit("approved", shifts, t.kind + " approved");
      else if (
        [
          "Pending",
          "Return proposed",
          "Awaiting return shift",
          "Declined",
        ].includes(t.state)
      )
        emit(
          "reply",
          shifts,
          t.kind +
            " · " +
            (t.state === "Pending" ? "Accepted, pending review" : t.state),
        );
    }
  }
  for (const s of after.seats) {
    const prior = oldSeats.get(s.id);
    if (s.member && prior && !prior.member) emit("filled", [s]);
  }
  return events;
}
// One message per channel per saved change. A routine choice and an urgent
// match for the same request never generate two notifications.
export function messageFor(
  events: Activity[],
  kinds: RequestOptions["push"],
  now: number,
) {
  const selected = events
    .filter(
      (e) =>
        e.start > now &&
        (kinds.includes(e.kind) || (kinds.includes("urgent") && e.soon)),
    )
    .sort((a, b) => a.start - b.start);
  if (!selected.length) return null;
  const e = selected[0];
  const count = selected.reduce((n, item) => n + (item.count || 1), 0);
  const title = (e.soon ? "Within 12h · " : "") + e.title;
  const body =
    e.when +
    (count > 1 ? " + " + (count - 1) + " more" : "") +
    ". Open Scheduling for details.";
  return {
    title,
    body,
    ttl: Math.max(1, Math.min(1800, Math.floor((e.start - now) / 1000))),
  };
}
