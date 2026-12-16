import {
  type Board,
  type Person,
  type Seat,
  monthStart,
  monthEnd,
  future,
  between,
  flags,
} from "./board.ts";
export type Entry = Board["availability"][number];
export type Period = "month" | "future" | "all" | "custom";
export function datesFor(
  period: Period,
  day: string,
  today: string,
  from: string,
  to: string,
) {
  switch (period) {
    case "month":
      return [monthStart(day), monthEnd(day)];
    case "future":
      return [today, "2100-12-31"];
    case "all":
      return ["2000-01-01", "2100-12-31"];
    case "custom":
      return [from, to];
  }
}
export function rosterEntries(
  b: Board,
  from: string,
  to: string,
  member?: string,
) {
  const records = new Map<string, Entry[]>();
  for (const a of b.availability) {
    if (!between(a.availabilityDate, from, to)) continue;
    const entries = records.get(a.employeeId) || [];
    entries.push(a);
    records.set(a.employeeId, entries);
  }
  return b.people
    .filter((p) =>
      member
        ? p.id === member
        : p.active && p.start <= to && (!p.lastDay || p.lastDay >= from),
    )
    .sort((a, c) => a.name.localeCompare(c.name))
    .map((person) => {
      const entries = (records.get(person.id) || [])
        .filter(
          (a) =>
            !!member ||
            (a.availabilityDate >= person.start &&
              (!person.lastDay || a.availabilityDate <= person.lastDay)),
        )
        .sort((a, c) => a.availabilityDate.localeCompare(c.availabilityDate));
      return { person, entries };
    });
}
export function submissionSummary(rows: ReturnType<typeof rosterEntries>) {
  const submitted = rows.filter((x) => x.entries.length);
  return {
    total: rows.length,
    submitted: submitted.length,
    missing: rows.length - submitted.length,
    unavailableOnly: submitted.filter(
      (x) => !x.entries.some((a) => a.status === "available"),
    ).length,
  };
}
export function filteredRoster(
  rows: ReturnType<typeof rosterEntries>,
  group: string,
  type: string,
  query: string,
) {
  return rows
    .filter(
      ({ person, entries }) =>
        (group === "all" ||
          (group === "missing" ? !entries.length : entries.length > 0)) &&
        (person.name + " " + person.rank)
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .map((row) => ({
      ...row,
      entries: row.entries.filter((a) => type === "all" || type === a.status),
    }))
    .filter((row) => type === "all" || row.entries.length);
}
export function upcomingFor(seats: Seat[], member: string, now: string) {
  return seats
    .filter((s) => !!member && s.member === member && future(s, now))
    .sort((a, c) => (a.date + a.startTime).localeCompare(c.date + c.startTime));
}
export const issueLabels = {
  overlap: "Overlapping assignments",
  qualification: "Qualifications",
  rest: "Rest between shifts",
  continuous: "Continuous hours",
  invalid: "Dates, availability or service",
};
export function reviewIssues(b: Board, from: string, to: string, kind: string) {
  if (!from || !to || to < from) return [];
  return flags(b, from, to).filter((i) => kind === "all" || kind === i.kind);
}
export function releaseCount(rows: Seat[], p: Person, now: string) {
  return p.id && p.lastDay
    ? rows.filter(
        (s) => s.member === p.id && s.date > p.lastDay! && future(s, now),
      ).length
    : 0;
}
