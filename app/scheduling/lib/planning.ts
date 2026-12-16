import { hourLimit, limitText } from "./hour-limits.ts";
import { z } from "zod";
import { staffingRoles } from "./staffing-eligibility.ts";
import {
  distributionRankPriority,
  type DistributionEmployee,
} from "./station-scheduler-logic.ts";
import type { Person, Board, Pattern } from "./board.ts";

export const builtIn = [
  "Officer",
  "Acting officer",
  "Engine Driver",
  "Ambulance Driver",
  "FF/Attendant",
] as const;
export const criteria = [
  "Seniority",
  "Scheduled hours",
  "Hours worked",
  "Rank",
  "Overtime hours",
  "Mandatory hours",
] as const;
export const qualifierName = z.string().trim().min(1).max(48);
export const maxHourLimits = 52;
export const planSchema = z.object({
  requestedOnly: z.boolean().optional(),
  limits: z.array(hourLimit.nullable()).max(maxHourLimits).optional(),
  order: z.array(qualifierName).min(1).max(20),
  officerFirst: z.boolean(),
  preferences: z.array(qualifierName).max(30),
  ties: z
    .array(z.object({ by: z.enum(criteria), reverse: z.boolean() }))
    .max(criteria.length),
  period: z.string().trim().max(75),
  worked: z.record(
    z.string().regex(/^[a-zA-Z0-9-]+$/),
    z.number().min(0).max(100000),
  ),
});
export type Plan = z.infer<typeof planSchema>;
export const defaultPlan: Plan = {
  order: [
    "Officer/AO",
    "Engine Driver",
    "Ambulance Driver",
    "FF/Attendant",
    "Extra member",
    "Firefighter",
    "Training/Orientation",
  ],
  officerFirst: true,
  preferences: [],
  ties: [
    { by: "Scheduled hours", reverse: false },
    { by: "Rank", reverse: false },
    { by: "Seniority", reverse: false },
  ],
  period: "",
  worked: {},
};
export function qualifierList(b: Board) {
  return [
    ...new Set<string>([
      ...builtIn,
      ...b.people.flatMap((p) => p.qualifiers || []),
      ...(b.plan?.preferences || []),
    ]),
  ];
}
export const isOfficer = (p: Person) =>
  /\b(chief|lieutenant|captain)\b/i.test(p.rank) &&
  staffingRoles(p).includes("Officer/AO");
export function hasQualifier(p: Person, q: string) {
  if (q === "Officer") return isOfficer(p);
  if (q === "Acting officer")
    return (
      !isOfficer(p) &&
      p.actingOfficerEligible &&
      staffingRoles(p).includes("Officer/AO")
    );
  if (builtIn.some((k) => k === q)) return staffingRoles(p).includes(q);
  return p.qualifiers?.includes(q) ?? false;
}
export function direction(by: Plan["ties"][number]["by"], reverse: boolean) {
  if (by === "Seniority") return reverse ? "Newest first" : "Most senior first";
  if (by === "Rank")
    return reverse ? "Lowest rank first" : "Highest rank first";
  return reverse ? "More hours first" : "Fewer hours first";
}
export function planText(p: Plan) {
  return [
    ...(p.requestedOnly
      ? ["Requested openings only · Recurring crews paused"]
      : []),
    ...(limitText(p.limits) ? [limitText(p.limits)] : []),
    p.officerFirst
      ? "Officer first for Officer/AO"
      : "Officers and approved AOs equal",
    ...(p.preferences.length ? ["Prefer " + p.preferences.join(" → ")] : []),
    ...p.ties.map((t) => t.by + " · " + direction(t.by, t.reverse)),
    "Name",
  ].join(" → ");
}
export function rankForPlan(b: Board, plan: Plan) {
  const people = new Map(b.people.map((p) => [p.id, p]));
  const scores = new Map(
    b.people.map((p) => [
      p.id,
      plan.preferences.map((k) => Number(hasQualifier(p, k))),
    ]),
  );
  function value(p: DistributionEmployee, t: Plan["ties"][number]) {
    switch (t.by) {
      case "Seniority":
        return -p.seniority;
      case "Rank":
        return distributionRankPriority(p.rank);
      case "Scheduled hours":
        return p.hours;
      case "Hours worked":
        return plan.worked[p.employeeId];
      case "Overtime hours":
        return people.get(p.employeeId)!.ot;
      case "Mandatory hours":
        return people.get(p.employeeId)!.mandatory;
    }
  }
  return (role: string, a: DistributionEmployee, c: DistributionEmployee) => {
    const x = people.get(a.employeeId)!,
      y = people.get(c.employeeId)!;
    if (
      plan.officerFirst &&
      role === "Officer/AO" &&
      isOfficer(x) !== isOfficer(y)
    )
      return isOfficer(x) ? -1 : 1;
    for (let i = 0; i < plan.preferences.length; i++) {
      const diff = scores.get(y.id)![i] - scores.get(x.id)![i];
      if (diff) return diff;
    }
    for (const tie of plan.ties) {
      if (tie.by === "Seniority" && (!x.start || !y.start)) {
        if (!!x.start !== !!y.start) return x.start ? -1 : 1;
        continue;
      }
      const diff = value(a, tie) - value(c, tie);
      if (diff) return tie.reverse ? -diff : diff;
    }
    return (
      a.name.localeCompare(c.name, "en-US") ||
      a.employeeId.localeCompare(c.employeeId, "en-US")
    );
  };
}
export function patternOn(p: Pattern, date: string) {
  if (!p.active || date < p.anchor || (p.until && date > p.until) || !p.every)
    return false;
  const day =
    (Date.parse(date + "T12:00Z") - Date.parse(p.anchor + "T12:00Z")) /
    86400000;
  return day % p.every === 0;
}
export function reviewTiming(p: Pattern) {
  return (
    p.name +
    " · " +
    p.startTime +
    "–" +
    p.endTime +
    (p.endTime <= p.startTime ? " next day" : "") +
    " · Every " +
    p.every +
    " days from " +
    p.anchor +
    (p.until ? " through " + p.until : "")
  );
}
