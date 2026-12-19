import { z } from "zod";
import type { Board, Seat } from "./board.ts";

export const frequencies = {
  monthly: "Monthly",
  weekly: "Every week",
  fortnight: "Every 2 weeks",
  alternate: "Every 2 months",
  once: "One time",
} as const;
export const requestDay = z.string().date().refine(d => d >= "2000-01-01" && d <= "2100-12-31");
export const requestDateSchema = z.object({
  first: requestDay,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  repeat: z.enum(["monthly", "weekly", "fortnight", "alternate", "once"]),
  block: z.object({ from: requestDay, to: requestDay }).strict().optional(),
}).strict().refine(r => !r.block || (r.first <= r.block.from && r.block.from <= r.block.to),
  "Choose a shift range starting on or after the due date and ending on or after its start.");
export type RequestDate = z.infer<typeof requestDateSchema>;

// Work in Central calendar dates, never elapsed hours across a clock change.
function parts(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return { month: year * 12 + month - 1, day };
}
function iso(month: number, day: number) {
  return new Date(Date.UTC(Math.floor(month / 12), month % 12, day)).toISOString().slice(0, 10);
}
function end(month: number) {
  return iso(month + 1, 0);
}
function advance(date: string, repeat: RequestDate["repeat"], n: number, keepEnd = false) {
  if (!n || repeat === "once") return date;
  const { month, day } = parts(date);
  if (repeat === "weekly" || repeat === "fortnight")
    return iso(month, day + n * (repeat === "weekly" ? 7 : 14));
  const target = month + n * (repeat === "alternate" ? 2 : 1);
  const last = end(target);
  if (keepEnd && date === end(month)) return last;
  return iso(target, Math.min(day, Number(last.slice(-2))));
}
export function defaultWindow(first: string, repeat: RequestDate["repeat"]) {
  const { month, day } = parts(first);
  if (repeat === "weekly" || repeat === "fortnight")
    return { from: iso(month, day + 1), to: advance(first, repeat, 1) };
  return { from: iso(month + 1, 1), to: end(month + (repeat === "alternate" ? 2 : 1)) };
}
export function defaultRequestDate(today: string): RequestDate {
  const { month, day } = parts(today);
  return { first: iso(month + (day >= 15 ? 1 : 0), 15), repeat: "monthly", time: "17:00" };
}
function occurrence(rule: RequestDate, n: number) {
  const { repeat, block } = rule;
  return {
    due: advance(rule.first, repeat, n) + "T" + rule.time,
    range: block && {
      from: advance(block.from, repeat, n),
      to: advance(block.to, repeat, n, block.from !== block.to),
    },
  };
}
// First occurrence on or after a date, including schedules anchored years ago.
function index(start: string, repeat: RequestDate["repeat"], date: string, keepEnd = false) {
  if (start >= date || repeat === "once") return 0;
  if (repeat === "weekly" || repeat === "fortnight")
    return Math.ceil((Date.parse(date) - Date.parse(start)) / 86400000 / (repeat === "weekly" ? 7 : 14));
  const n = Math.floor((parts(date).month - parts(start).month) / (repeat === "alternate" ? 2 : 1));
  return advance(start, repeat, n, keepEnd) < date ? n + 1 : n;
}
export function nextDates(rule: RequestDate, now: string, count = 3) {
  const n = index(rule.first, rule.repeat, now.slice(0, 10));
  const result = [];
  for (let i = n; i <= n + count; i++) {
    if (rule.repeat === "once" && i > 0) break;
    const entry = occurrence(rule, i);
    if (entry.due >= now) result.push(entry);
    if (result.length === count) break;
  }
  return result;
}
export function dateSummary(rule: RequestDate) {
  const { first, time, repeat, block } = rule;
  return frequencies[repeat] + " from " + first + " at " + time + " Central" +
    (block ? " · Block late requests for shifts starting " + block.from + " through " + block.to : " · Remind only");
}
export function activeRequestDates(b: Board) {
  return b.alerts?.find(a => a.kind === "shift_request" && a.enabled)?.requestDates ?? [];
}
export function requestDeadline(b: Board, seat: Pick<Seat, "date" | "deadline">) {
  let deadline = seat.deadline || "";
  for (const rule of activeRequestDates(b)) {
    if (!rule.block || seat.date < rule.block.from) continue;
    const n = index(rule.block.to, rule.repeat, seat.date, rule.block.from !== rule.block.to);
    const { due, range } = occurrence(rule, n);
    if (range && range.from <= seat.date && seat.date <= range.to && (!deadline || due < deadline))
      deadline = due;
  }
  return deadline;
}
export function upcomingRequests(b: Board, now: string) {
  return [...new Set(activeRequestDates(b).flatMap(r => nextDates(r, now).map(e => e.due)))].sort().slice(0, 3);
}
