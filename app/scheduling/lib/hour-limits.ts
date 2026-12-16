import { z } from "zod";
import { scheduleWindow } from "./schedule-safety.ts";
import type { Seat } from "./board.ts";

const day = z
  .string()
  .date()
  .refine(
    (d) => d >= "2000-01-01" && d <= "2100-12-31",
    "Choose a valid date.",
  );
export const hourLimit = z
  .object({
    hours: z
      .number()
      .positive("Enter a maximum greater than zero.")
      .max(100000),
    from: day,
    to: day,
  })
  .refine(
    (l) => l.from <= l.to,
    "End date must be the same as or after the start date.",
  );
export type HourLimit = z.infer<typeof hourLimit>;
export type Limits = (HourLimit | null)[] | undefined;
type Shift = Pick<Seat, "date" | "startTime" | "endTime">;
type Window = { start: number; end: number };
function clip(s: Shift, l: HourLimit): Window | undefined {
  const span = scheduleWindow(s.date, s.startTime, s.endTime);
  if (!span)
    throw Error("Check shift dates and times before applying hour limits.");
  const start = Math.max(span.start, Date.parse(l.from + "T00:00Z") / 60000);
  const end = Math.min(span.end, Date.parse(l.to + "T00:00Z") / 60000 + 1440);
  if (end > start) return { start, end };
}
const exceeds = (n: number, l: HourLimit) => n > l.hours * 60 + 1e-8;
export function hoursLabel(minutes: number) {
  return (
    Math.floor(minutes / 60) +
    "h" +
    (minutes % 60 ? " " + (minutes % 60) + "m" : "")
  );
}
export function limitLabel(l: HourLimit, index: number) {
  return (
    "Limit " +
    (index + 1) +
    " · " +
    l.hours +
    "h per member · " +
    l.from +
    " through " +
    l.to
  );
}
export function limitText(limits: Limits) {
  return (
    limits
      ?.map((l, i) => (l ? limitLabel(l, i) : ""))
      .filter(Boolean)
      .join(" · ") || ""
  );
}
// Merge overlapping duty once. A split or a change of apparatus does not add hours.
export function usedMinutes(seats: Seat[], l: HourLimit) {
  const groups = new Map<string, Window[]>();
  for (const s of seats) {
    if (!s.member) continue;
    const span = clip(s, l);
    if (!span) continue;
    const rows = groups.get(s.member) || [];
    rows.push(span);
    groups.set(s.member, rows);
  }
  const totals = new Map<string, number>();
  for (const [id, rows] of groups) {
    let end = -Infinity,
      sum = 0;
    for (const w of rows.sort((a, b) => a.start - b.start)) {
      sum += Math.max(0, w.end - Math.max(w.start, end));
      end = Math.max(end, w.end);
    }
    totals.set(id, sum);
  }
  return totals;
}
function message(l: HourLimit, i: number, n: number) {
  return limitLabel(l, i) + " · Would total " + hoursLabel(n);
}
// A replacement releases the old time. Allow an existing overage to be reduced.
export function checkChange(
  seats: Seat[],
  limits: Limits,
  member: string,
  s: Seat,
  ignore: string[],
) {
  if (!limits?.some(Boolean)) return "";
  const own = seats.filter((u) => u.member === member);
  const keep = own.filter((u) => u.id !== s.id && !ignore.includes(u.id));
  for (const [i, l] of limits.entries()) {
    if (!l) continue;
    const w = clip(s, l);
    if (!w) continue;
    const n = (usedMinutes(keep, l).get(member) || 0) + w.end - w.start;
    if (exceeds(n, l) && n > (usedMinutes(own, l).get(member) || 0))
      return message(l, i, n);
  }
  return "";
}
// Automatic choices are already checked for overlapping work. Debit each selection immediately.
export function hourBudget(seats: Seat[], limits: Limits) {
  const rows = (limits || []).flatMap((l, i) =>
    l ? [{ l, i, totals: usedMinutes(seats, l) }] : [],
  );
  const skipped = new Map<string, Set<string>>();
  return {
    allows(id: string, s: Shift) {
      let ok = true;
      for (const { l, i, totals } of rows) {
        const w = clip(s, l);
        if (w && exceeds((totals.get(id) || 0) + w.end - w.start, l)) {
          const key = limitLabel(l, i);
          const ids = skipped.get(key) || new Set<string>();
          ids.add(id);
          skipped.set(key, ids);
          ok = false;
        }
      }
      return ok;
    },
    add(id: string, s: Shift) {
      for (const { l, totals } of rows) {
        const w = clip(s, l);
        if (w) totals.set(id, (totals.get(id) || 0) + w.end - w.start);
      }
    },
    skipped,
  };
}
