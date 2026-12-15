import { addCalendarDays } from "./operational-day.ts";
import { chicagoLocalInstant } from "./staffing-time.ts";
import type { ScheduledStaffingRow } from "./department-schedule.ts";

export type ShiftEvent = {
  id: string;
  title: string;
  body: string;
  startsAt: string;
  endsAt: string;
};
export type Duty = { shiftKey: string; duty: string; updatedAt: string };
export type ShiftPlan = {
  date: string;
  scheduled: (ScheduledStaffingRow & { employeeName?: string })[] | null;
  duties: Duty[] | null;
  events: ShiftEvent[] | null;
  canPost: boolean;
  canViewEvents: boolean;
};
export const dutyKey = (key: string) => (key === "overnight" ? "night" : key);
export const validLogDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;
export function shiftWindow(date: string, key: string) {
  const next = addCalendarDays(date, 1);
  const start =
    key === "morning"
      ? "06:00"
      : key === "afternoon"
        ? "12:00"
        : key === "overnight"
          ? "18:00"
          : null;
  if (!start) throw Error("Choose a shift.");
  return [
    chicagoLocalInstant(date, start),
    chicagoLocalInstant(
      key === "overnight" ? next : date,
      key === "morning" ? "12:00" : key === "afternoon" ? "18:00" : "06:00",
    ),
  ];
}
export function shiftEvents(events: ShiftEvent[], date: string, key: string) {
  const [start, end] = shiftWindow(date, key);
  return events.filter(
    (item) =>
      Date.parse(item.startsAt) < end && Date.parse(item.endsAt) > start,
  );
}
export function eventTimes(
  date: string,
  shift: string,
  from: string,
  to: string,
) {
  const [start, end] = shiftWindow(date, shift);
  const day = (time: string) =>
    shift === "overnight" && time <= "06:00" ? addCalendarDays(date, 1) : date;
  const begins = chicagoLocalInstant(day(from), from),
    finishes = chicagoLocalInstant(day(to), to);
  if (begins < start || begins >= end || finishes <= begins || finishes > end)
    throw Error("Enter a start and later end within this shift.");
  return {
    startsAt: new Date(begins).toISOString(),
    endsAt: new Date(finishes).toISOString(),
  };
}
type CrewTime = {
  employeeId: string;
  timeIn: string;
  timeOut: string;
  actingOfficer: boolean;
};

// Compare the selected shift only. Keep every interval, including split AO rows.
export function shiftRoster<T extends CrewTime, S extends CrewTime>(
  logged: T[],
  scheduled: S[] | undefined,
) {
  const ids = new Set(
    [...logged, ...(scheduled ?? [])].map((r) => r.employeeId),
  );
  const hours = (rows: CrewTime[]) =>
    rows
      .map((r) => r.timeIn + "/" + r.timeOut)
      .sort()
      .join(",");
  return Array.from(ids, (employeeId) => {
    const entries = logged.filter((r) => r.employeeId === employeeId);
    const plan = scheduled?.filter((r) => r.employeeId === employeeId);
    const difference = !plan
      ? null
      : !entries.length
        ? "Not in log"
        : !plan.length
          ? "Not scheduled"
          : hours(entries) !== hours(plan)
            ? "Different hours"
            : null;
    return { employeeId, entries, plan, difference };
  });
}

export function missingPeople<T extends { employeeId: string }>(
  planned: T[],
  saved: { employeeId: string }[],
) {
  return planned.filter(
    (row) => !saved.some((working) => working.employeeId === row.employeeId),
  );
}
export function handoffProblem(data: Record<string, unknown>) {
  const equipment = data.equipment as
    Record<string, { status?: string; detail?: string }> | undefined;
  const keys = ["knox", "radios", "phones", "tics", "sensit"];
  for (const key of keys) {
    const item = equipment?.[key];
    if (
      !item ||
      !["Present", "Missing", "Out of Service"].includes(item.status || "")
    )
      return "Check every equipment group.";
    if (
      item.status !== "Present" &&
      (!String(item.detail ?? "").trim() || !String(data.note ?? "").trim())
    )
      return "Document the equipment issue and leave a note.";
  }
  if (data.mode === "out") {
    if (
      data.crewConfirmed !== true ||
      data.activityConfirmed !== true ||
      data.dutiesConfirmed !== true
    )
      return "Review the crew, hours, activity and duties before signing out.";
    if (!String(data.note ?? "").trim() && data.noNotes !== true)
      return "Leave a handoff note or confirm there is nothing to add.";
  }
  return "";
}
