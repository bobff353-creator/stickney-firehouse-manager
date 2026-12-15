import {
  addCalendarDays,
  chicagoOperationalContext,
} from "./operational-day.ts";
import { shiftWindow, validLogDay, type ShiftEvent } from "./log-shift-plan.ts";
import { chicagoLocalInstant } from "./staffing-time.ts";

export const blocks = [
  { key: "morning", label: "Morning", from: "06:00", to: "12:00" },
  { key: "afternoon", label: "Afternoon", from: "12:00", to: "18:00" },
  { key: "overnight", label: "Overnight", from: "18:00", to: "06:00" },
];
export type CalendarItem = ShiftEvent & { version: string; source: string };
export type EventDraft = {
  title: string;
  body: string;
  date: string;
  first: string;
  last: string;
  from: string;
  to: string;
  repeat: "once" | "daily" | "weekly";
  count: number;
};
export function localBlock(iso: string) {
  const { minutes, operationalDate } = chicagoOperationalContext(new Date(iso));
  const index =
    minutes >= 360 && minutes < 720
      ? 0
      : minutes >= 720 && minutes < 1080
        ? 1
        : 2;
  const two = (n: number) => String(n).padStart(2, "0");
  return {
    date: operationalDate,
    index,
    time: two(Math.floor(minutes / 60)) + ":" + two(minutes % 60),
  };
}
export function draftFor(item: CalendarItem): EventDraft {
  const start = localBlock(item.startsAt);
  const end = localBlock(new Date(Date.parse(item.endsAt) - 1).toISOString());
  return {
    date: start.date,
    first: blocks[start.index].key,
    last: blocks[end.index].key,
    from: start.time,
    to: localBlock(item.endsAt).time,
    title: item.title,
    body: item.body,
    repeat: "once",
    count: 1,
  };
}
export function occurrences(d: EventDraft) {
  if (!validLogDay(d.date) || d.date > "9998-12-31")
    throw Error("Choose a valid event date.");
  const first = blocks.findIndex((b) => b.key === d.first),
    last = blocks.findIndex((b) => b.key === d.last);
  if (first < 0 || last < first) throw Error("Choose shifts in order.");
  if (
    !["once", "daily", "weekly"].includes(d.repeat) ||
    !Number.isInteger(d.count) ||
    d.count > 52 ||
    d.count < (d.repeat === "once" ? 1 : 2) ||
    (d.repeat === "once" && d.count !== 1)
  )
    throw Error("Choose 2 to 52 occurrences.");
  return Array.from({ length: d.count }, (_, i) => {
    const date = addCalendarDays(d.date, i * (d.repeat === "weekly" ? 7 : 1));
    const [a, b] = shiftWindow(date, d.first),
      [c, e] = shiftWindow(date, d.last);
    const start = chicagoLocalInstant(
      first === 2 && d.from < "06:00" ? addCalendarDays(date, 1) : date,
      d.from,
    );
    const end = chicagoLocalInstant(
      last === 2 && d.to <= "06:00" ? addCalendarDays(date, 1) : date,
      d.to,
    );
    if (start < a || start >= b || end <= c || end > e || end <= start)
      throw Error(
        "Check the start and end times against the selected shifts on " +
          date +
          ".",
      );
    return {
      date,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
    };
  });
}
