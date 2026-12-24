import { emailMode, emailModes, type ShiftEmail } from "./shift-email.ts";
import { immediateKinds, immediateRules, type ImmediateKind, type ImmediatePolicy, type ShiftEvent } from "./immediate.ts";
import { dateSummary, nextDates, requestDeadline } from "./request-dates.ts";
import { validReminderTiming } from "./scheduler-reminders.ts";
import {
  checkChange,
  hourBudget,
  hoursLabel,
  limitLabel,
  usedMinutes,
} from "./hour-limits.ts";
import {
  alertSchema,
  atOffset,
  alertsFor,
  dated,
  timings,
  previewTimes,
  type Alert,
} from "./alerts.ts";
import {
  approvalSchema,
  approvalNames,
  canReviewOffer,
  groupFor,
  isOffer,
  offerKinds,
  reviewersFor,
  type ApprovalPolicy,
} from "./approval-policy.ts";
export { isOffer };
import { z } from "zod";
import {
  isOfficer,
  builtIn,
  qualifierName,
  defaultPlan,
  patternOn,
  planSchema,
  planText,
  rankForPlan,
  reviewTiming,
  type Plan,
} from "./planning.ts";
import {
  autoDistribute,
  buildCallList,
  daysBetween,
  recurringShiftOccursOnDate as occurs,
  scheduledDistributionHours,
  seniorityFromStartDate,
  classifyAward,
  type OtSettings,
} from "./station-scheduler-logic.ts";
import {
  distributionConsent,
  type DistributionAvailability,
} from "./station-distribution.ts";
import {
  scheduleWindow,
  scheduleSafetyIssues,
  validateScheduleSafetyRules,
  type ScheduleSafetyRules,
} from "./schedule-safety.ts";
import {
  staffingRoles,
  requiredStaffingRoles,
} from "./staffing-eligibility.ts";
import { expandAvailabilityDates } from "./availability-repeat.ts";

export const openingKinds = ["Pickup", "Interest", "Availability"] as const;
// Set only by the administrator's seat command after direct confirmation.
// Submitted availability remains independent of this assignment-specific consent.
export const DIRECT_CONFIRMATION_SOURCE = "Manual · Availability confirmed directly";
export const openingLabels = {
  Pickup: "Pickup",
  Interest: "Interested",
  Availability: "Add to my availability",
};
export function openingChoices(b: Board) {
  return openingKinds.filter((kind) => b.openingOptions?.[kind] !== false);
}
export const roles = [
  ...requiredStaffingRoles,
  "Extra member",
  "Firefighter",
  "Training/Orientation",
] as const;
export const ranks = [
  "Firefighter",
  "Lieutenant",
  "Captain",
  "Deputy Chief",
  "Chief",
  "Single role",
  "Temp Firefighter",
] as const;
export const leaveTypes = [
  "Vacation",
  "Recovery",
  "Floating holiday",
  "Sick",
  "Official business",
] as const;
export const shiftNames = ["Morning", "Afternoon", "Overnight"];
export const todayTime = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Chicago",
    dateStyle: "short",
    timeStyle: "short",
    hourCycle: "h23",
  })
    .format(new Date())
    .replace(" ", "T");
export const plus = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00Z") + 86400000 * n).toISOString().slice(0, 10);
export const monthStart = (date: string) => date.slice(0, 7) + "-01";
export const monthEnd = (d: string) =>
  plus(monthStart(plus(monthStart(d), 32)), -1);
export const between = (d: string, a: string, b: string) => a <= d && d <= b;
const word = z.string().trim().max(70),
  id = word.min(1),
  date = z
    .string()
    .date()
    .min(10)
    .refine(
      (d) => between(d, "2000-01-01", "2100-12-31"),
      "Choose a valid date.",
    );
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  hours = z.number().min(0).max(100000);
const interval = z.number().int().min(1).max(365),
  times = { startTime: time, endTime: time };
const prefs = { email: z.boolean(), sms: z.boolean(), push: z.boolean() };
const person = z.object({
  id: word,
  name: id,
  rank: z.enum(ranks),
  driverStatus: z.enum(["Not cleared", "Ambulance only", "Cleared"]),
  actingOfficerEligible: z.boolean(),
  start: z.union([z.string().date(), z.literal("")]),
  lastDay: z.union([date, z.literal("")]).optional(),
  active: z.boolean(),
  ot: hours,
  mandatory: hours,
  qualifiers: z.array(qualifierName).max(24).optional(),
  ...prefs,
});
const pattern = z.object({
  id: word,
  name: id,
  anchor: date,
  until: date.optional(),
  every: interval,
  ...times,
  counts: z.array(z.number().int().min(0).max(12)).min(4).max(7),
  active: z.boolean(),
});
const crew = z.object({
  id: word,
  member: id,
  pattern: id,
  role: z.enum(roles),
  linked: z.boolean().optional(),
  from: date,
  to: date,
  every: interval,
});
const patternInput = pattern.extend({
  workers: z
    .array(crew.extend({ pattern: word }))
    .max(120)
    .optional(),
});
const seat = z.object({
  id: word,
  date,
  rig: word,
  pattern: word,
  role: z.enum(roles),
  member: word,
  ...times,
  extra: z.boolean(),
  note: z.string().trim().max(200),
});
const mode = z.enum(["voluntary", "mandatory"]);
const otSettings = z.object({
  priorityOrder: z
    .array(
      z.enum(["leastOT", "leastMandatory", "mostSeniority", "leastSeniority"]),
    )
    .min(1)
    .max(4),
  exemptOffDuty: z.boolean(),
  exemptAlreadyScheduled: z.boolean(),
  exemptDeclined: z.boolean(),
  exemptRecentlyMandated: z.boolean(),
  recentDays: interval,
  exemptMaxConsecutive: z.boolean(),
  maxConsecutive: interval,
});
const timing = z.array(z.string().refine(validReminderTiming)).max(10);
const rules = z.object({
  open_shift_blast: timing,
  request_deadline: timing,
  shift_request: timing,
  minimumRestHours: hours.nullable(),
  maximumContinuousHours: hours.nullable(),
  awardDaysOut: interval,
  completeByDaysOut: z.number().int().min(0),
  voluntary: otSettings,
  mandatory: otSettings,
  reminderHours: hours,
  availabilityDay: z.number().int().min(1).max(28),
  remindOpen: z.boolean(),
  remindTrade: z.boolean(),
});
const leavePolicy = z.object({
  reasons: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(70),
        enabled: z.boolean(),
      }),
    )
    .min(1)
    .max(60),
  reviewers: z.array(id).max(500).nullable(),
});
export function leaveOptions(b: Board): z.infer<typeof leavePolicy> {
  return (
    b.leavePolicy ?? {
      reasons: leaveTypes.map((name) => ({ name, enabled: true })),
      reviewers: null,
    }
  );
}
export function leaveReviewers(b: Board, member = "") {
  const ids = leaveOptions(b).reviewers;
  return b.people
    .filter(
      (p) =>
        p.active &&
        p.id !== member &&
        qualified(p, roles[0]) &&
        (!ids || ids.includes(p.id)),
    )
    .sort((x, y) => x.name.localeCompare(y.name));
}
const range = { from: date, to: date };
export const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("immediate"),
    kind: z.enum(["enabled", "reopen", ...immediateKinds] as ["enabled", "reopen", ...ImmediateKind[]]),
    enabled: z.boolean(),
  }),
  z.object({ action: z.literal("openingOptions"), kind: z.enum(openingKinds), enabled: z.boolean() }),
  z.object({ action: z.literal("openingAvailability"), member: id, seat: id }),
  z.object({ action: z.literal("smartOffers"), kind: z.enum(offerKinds), enabled: z.boolean() }),
  z.object({ action: z.literal("approvals"), value: approvalSchema }),
  z.object({ action: z.literal("leaveOptions"), value: leavePolicy }),
  z.object({ action: z.literal("person"), value: person }),
  z.object({
    action: z.literal("patterns"),
    values: z.array(patternInput).min(1).max(15),
  }),
  z.object({ action: z.literal("plan"), value: planSchema }),
  z.object({
    action: z.literal("month"),
    ...range,
    patterns: z.array(id).min(1).max(60),
    mode: z.enum(["build", "both", "fill"]),
    overlap: z.enum(["keep", "parallel", "reuse"]),
    update: z.boolean(),
    plan: planSchema,
  }),
  z.object({ action: z.literal("pattern"), value: patternInput }),
  z.object({ action: z.literal("crew"), value: crew }),
  z.object({ action: z.literal("endCrew"), id }),
  z.object({
    action: z.literal("build"),
    ...range,
    pattern: word,
    update: z.boolean(),
  }),
  z.object({ action: z.literal("fill"), ...range, pattern: word }),
  z.object({
    action: z.literal("seat"),
    value: seat,
    availabilityConfirmed: z.boolean().optional(),
  }),
  z.object({ action: z.literal("clearEnded"), from: date, to: date }),
  z.object({ action: z.literal("clear"), id }),
  z.object({ action: z.literal("remove"), id }),
  z.object({
    action: z.literal("split"),
    id,
    at: time,
    rig: word,
    keep: z.boolean(),
    role: z.enum(roles),
  }),
  z.object({ action: z.literal("move"), id, target: id }),
  z.object({ action: z.literal("dropTour"), pattern: id, date }),
  z.object({
    action: z.literal("deadline"),
    id,
    until: z.union([
      z.literal(""),
      z.string().regex(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/),
    ]),
  }),
  z.object({
    action: z.literal("cancelAvailability"),
    member: id,
    date,
    scope: z.enum(["single", "series"]),
    series: word,
  }),
  z.object({
    action: z.literal("availability"),
    member: id,
    dates: z.array(date).min(1).max(93),
    every: z.number().int().min(0).max(365),
    through: date,
    status: z.enum(["available", "unavailable", "remove"]),
    allDay: z.boolean(),
    ...times,
    note: z.string().max(160),
  }),
  z.object({
    action: z.literal("request"),
    member: id,
    kind: z.enum(["Pickup", "Trade", "Giveaway", "Leave", "Interest"]),
    seat: word,
    partner: word,
    other: word,
    dates: z.array(date).max(93),
    type: id,
    note: z.string().max(200),
  }),
  z.object({
    action: z.literal("respond"),
    id,
    as: id,
    returnSeat: id.optional(),
    decision: z.enum(["Accept", "Pass", "Approve", "Deny", "Withdraw"]),
  }),
  z.object({ action: z.literal("call"), id, mode }),
  z.object({ action: z.literal("prefs"), member: id, ...prefs }),
  z.object({ action: z.literal("shiftEmail"), member: word, mode: z.enum([...emailModes, "Department default"]) }),
  z.object({ action: z.literal("pushPolicy"), required: z.boolean() }),
  z.object({ action: z.literal("alert"), value: alertSchema }),
  z.object({ action: z.literal("rules"), value: rules }),
  z.object({
    action: z.literal("notice"),
    enabled: z.boolean(),
    title: z.string().trim().min(1).max(120),
    message: z.string().trim().max(4000),
  }),
  z.object({
    action: z.literal("confirm"),
    member: id,
    revision: z.number().int(),
  }),
]);
export type Cmd = z.infer<typeof command>;
export type Person = z.infer<typeof person>;
export type Pattern = z.infer<typeof pattern>;
export type PatternInput = z.infer<typeof patternInput>;
export type Crew = z.infer<typeof crew>;
export type Seat = z.infer<typeof seat> & {
  source?: string;
  deadline?: string;
  key?: string;
};
export type Rules = z.infer<typeof rules> & ScheduleSafetyRules;
export type Ticket = {
  id: string;
  kind: "Pickup" | "Trade" | "Giveaway" | "Leave" | "Interest" | "Call";
  member: string;
  partner: string;
  seat: string;
  other: string;
  note: string;
  description: string;
  dates: string[];
  state:
    | "Offered"
    | "Awaiting return shift"
    | "Return proposed"
    | "Pending"
    | "Approved"
    | "Declined"
    | "Denied"
    | "Withdrawn"
    | "Cancelled";
  mode?: "voluntary" | "mandatory";
  created: string;
  decided?: string;
  by?: string;
  direct?: boolean;
  excluded?: string[];
  reopenedAs?: string;
  smart?: boolean;
  moves?: CrewMove[];
  accepted?: { id: string; at: string }[];
  reviewNote?: string;
  approval?: { mode: "automatic" | "manual"; reviewer: string; at: string };
};
export type Board = {
  immediate?: ImmediatePolicy;
  shiftEvents?: ShiftEvent[];
  employmentEnds?: Record<string, string>;
  // Server-computed choices for a member without exposing anyone else’s availability.
  smartCounts?: Record<string, number>;
  smartViews?: Record<string, { moves: CrewMove[]; returns: string[] }>;
  openingOptions?: Partial<Record<(typeof openingKinds)[number], boolean>>;
  smartOffers?: Partial<Record<(typeof offerKinds)[number], boolean>>;
  eligible?: Record<string, string[]>;
  cleared?: Record<string, string[]>;
  duty?: Record<string, { off: boolean; last: string; consecutive: number }>;
  draft?: {
    rows: {
      before?: Seat;
      after?: Seat;
      pickup?: string;
      plannedAt?: string;
    }[];
    saved: string;
  };
  publication?: { at: string; requireAck: boolean; number: number };
  updates?: {
    id: string;
    member: string;
    at: string;
    changes: string[];
    slots: string[];
    required: boolean;
    read?: string;
  }[];
  monthOptions?: {
    mode: "fill" | "build" | "both";
    overlap: "parallel" | "keep" | "reuse";
    update: boolean;
  };
  approvals?: ApprovalPolicy;
  leavePolicy?: z.infer<typeof leavePolicy>;
  alerts?: Alert[];
  requirePush?: boolean;
  shiftEmail?: ShiftEmail;
  profileEmailReady?: Record<string, boolean>;
  textConsent?: Record<string, { at: string; on: boolean }>;
  plan?: Plan;
  recentPatterns?: string[];
  notice: {
    revision: number;
    title: string;
    message: string;
    enabled: boolean;
    confirmed: Record<string, string>;
  };
  people: Person[];
  patterns: Pattern[];
  crews: Crew[];
  seats: Seat[];
  availability: (DistributionAvailability & {
    note: string;
    series?: string;
    every?: number;
    through?: string;
  })[];
  tickets: Ticket[];
  rules: Rules;
  counter: number;
};
export const label = (b: Board, id: string) =>
  b.people.find((p) => p.id === id)?.name || "Open";
export const title = (b: Board, id: string) =>
  b.patterns.find((p) => p.id === id)?.name || "One day";
export const shift = (s: Seat) =>
  s.date +
  " · " +
  (s.rig || "Float") +
  " · " +
  s.role +
  " · " +
  s.startTime +
  "–" +
  s.endTime;
export const pending = (t: Ticket) =>
  ["Offered", "Awaiting return shift", "Return proposed", "Pending"].includes(
    t.state,
  );
export const future = (s: Seat, now: string) =>
  s.date + "T" + s.startTime > now;
export const span = (s: Pick<Seat, "date" | "startTime" | "endTime">) =>
  scheduleWindow(s.date, s.startTime, s.endTime)!;
export const duration = (s: Seat) => (span(s).end - span(s).start) / 60;
export function touches(s: Seat, d: string) {
  return (
    s.date === d ||
    (s.endTime <= s.startTime && s.endTime !== "00:00" && plus(s.date, 1) === d)
  );
}
export function overlap(s: Seat, u: Seat) {
  return span(s).start < span(u).end && span(u).start < span(s).end;
}
export function qualified(p: Person, r: string) {
  return roles.slice(4).some((v) => v === r) || staffingRoles(p).includes(r);
}
export const bookings = (b: Board) =>
  b.seats.filter((s) => s.member).map((s) => ({ ...s, employeeId: s.member }));
export const sums = (b: Board, from: string, to: string) =>
  scheduledDistributionHours(bookings(b), from, to);
export const award = (b: Board, s: Seat, today: string) =>
  classifyAward(daysBetween(today, s.date), b.rules);
function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg);
}
function next(b: Board) {
  return "sfd-board-" + ++b.counter;
}
export function reason(
  b: Board,
  p: Person,
  s: Seat,
  consent = true,
  ignore: string[] = [],
) {
  if (!scheduleWindow(s.date, s.startTime, s.endTime))
    return "Choose valid shift times";
  if (!p || !p.active || p.start > s.date || (p.lastDay && s.date > p.lastDay))
    return "Outside active service";
  if (!qualified(p, s.role)) return "Not cleared for this seat";
  if (
    b.tickets.some(
      (t) =>
        t.kind === "Leave" &&
        t.member === p.id &&
        t.state === "Approved" &&
        t.dates.some((d) => touches(s, d)),
    )
  )
    return "Approved leave";
  if (
    b.seats.some(
      (u) =>
        u.member === p.id &&
        u.id !== s.id &&
        !ignore.includes(u.id) &&
        overlap(s, u),
    )
  )
    return "Already scheduled";
  const own = b.availability.filter(
    (a) =>
      a.employeeId === p.id &&
      Math.abs(daysBetween(s.date, a.availabilityDate)) <= 1,
  );
  if (
    own.some(
      (a) =>
        a.status === "unavailable" &&
        overlap(s, {
          ...s,
          date: a.availabilityDate,
          startTime: a.allDay ? "00:00" : a.startTime,
          endTime: a.allDay ? "00:00" : a.endTime,
        }),
    )
  )
    return "Marked unavailable";
  if (
    consent &&
    !distributionConsent(
      { ...s, entryDate: s.date, shiftTypeId: s.pattern, shiftActive: 1 },
      p.id,
      own,
      [],
    )
  )
    return "Needs full availability";
  return checkChange(b.seats, b.plan?.limits, p.id, s, ignore);
}
// Named invitations check service and role only. Acceptance is consent for
// these exact terms, never a change to the member's submitted availability.
export function clearedFor(p: Person, s: Seat) {
  return (
    p.active &&
    p.start <= s.date &&
    (!p.lastDay || p.lastDay >= s.date) &&
    qualified(p, s.role)
  );
}
export function directRecipients(b: Board, s: Seat) {
  return b.people
    .filter(
      (p) =>
        p.id !== s.member &&
        (b.cleared ? b.cleared[s.id]?.includes(p.id) : clearedFor(p, s)),
    )
    .sort((a, c) => a.name.localeCompare(c.name));
}
// Only move people already working the exact same tour. Each step fills one
// seat and opens a lower-priority one, so the path cannot cycle.
export type CrewMove = {
  seat: string;
  before: string;
  after: string;
  position: string;
  pattern: string;
  extra: boolean;
};
export function smartCoverage(
  b: Board,
  offered: Seat,
  incoming: Person,
  consent = true,
  exchange = "",
  ticket = "",
): CrewMove[] | undefined {
  if (incoming.id === offered.member) return;
  const order = (s: Seat) =>
    s.extra ? -1 : requiredStaffingRoles.findIndex((r) => r === s.role);
  const move = (s: Seat, after: string): CrewMove => ({
    seat: s.id, before: s.member, after, position: shift(s),
    pattern: s.pattern, extra: s.extra,
  });
  const available = (s: Seat) =>
    !b.draft?.rows.some((row) => (row.before || row.after)?.id === s.id) &&
    !b.tickets.some((t) =>
      t.id !== ticket && pending(t) &&
      (t.seat === s.id || t.other === s.id || t.moves?.some((m) => m.seat === s.id)),
    );
  if (!available(offered)) return;
  const cleared = qualified(incoming, offered.role);
  // All role-independent checks are identical across this tour.
  if (!cleared && order(offered) < 0) return;
  const entry = cleared ? offered : { ...offered, role: roles[3] };
  if (reason(b, incoming, entry, consent, [exchange])) return;
  if (cleared && (order(offered) !== 0 || isOfficer(incoming)))
    return [move(offered, incoming.id)];
  const crew = b.seats.filter((s) =>
    s.date === offered.date && s.pattern === offered.pattern &&
    s.startTime === offered.startTime && s.endTime === offered.endTime &&
    s.member && s.member !== incoming.id && s.member !== offered.member &&
    order(s) > order(offered) && available(s),
  ).sort((a, c) => order(a) - order(c) || a.id.localeCompare(c.id));
  function fill(target: Seat): CrewMove[] | undefined {
    let best = qualified(incoming, target.role) ? [move(target, incoming.id)] : undefined;
    let officer = !!best && isOfficer(incoming);
    for (const from of crew) {
      if (order(from) <= order(target)) continue;
      const p = b.people.find((x) => x.id === from.member);
      if (!p || reason(b, p, target, false, [from.id])) continue;
      const ranked = order(target) === 0 && isOfficer(p);
      if (best && (officer ? !ranked : !ranked && best.length === 1)) continue;
      const tail = fill(from);
      if (tail && (!best || (ranked && !officer) || tail.length + 1 < best.length)) {
        best = [move(target, p.id), ...tail];
        officer = ranked;
      }
    }
    return best;
  }
  return fill(offered);
}
export function smartEnabled(b: Board, t: Ticket) {
  return !!(t.smart && !t.direct && isOffer(t.kind) && b.smartOffers?.[t.kind]);
}
export function moveText(b: Board, m: CrewMove) {
  return m.position + " · " + label(b, m.before) + " → " + label(b, m.after);
}
export function returnOptions(
  b: Board,
  offered: Seat,
  partner: string,
  now: string,
  direct = false,
  offer?: Ticket,
) {
  const p = b.people.find((p) => p.id === offered.member);
  const other = b.people.find((p) => p.id === partner);
  if (!p || !other || p.id === other.id) return [];
  if (offer && smartEnabled(b, offer)) {
    const visible = b.smartViews?.[offer.id];
    return b.seats.filter((u) =>
      u.member === partner && future(u, now) &&
      (b.smartViews ? visible?.returns.includes(u.id) :
        !overlap(offered, u) &&
        smartCoverage(b, u, p, false, offered.id, offer.id) &&
        smartCoverage(b, offered, other, true, u.id, offer.id)),
    ).sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime));
  }
  if (direct)
    return b.seats
      .filter((u) => u.member === partner && future(u, now) && clearedFor(p, u))
      .sort((x, y) =>
        (x.date + x.startTime).localeCompare(y.date + y.startTime),
      );
  return b.seats
    .filter(
      (u) =>
        u.member === partner &&
        future(u, now) &&
        !reason(b, p, u, false, [offered.id]) &&
        (b.eligible?.[offered.id]
          ? b.eligible[offered.id].includes(other.id)
          : !reason(b, other, offered, true, [u.id])),
    )
    .sort((x, y) => (x.date + x.startTime).localeCompare(y.date + y.startTime));
}
export function tradeRecipients(b: Board, s: Seat) {
  return b.people
    .filter(
      (p) =>
        p.id !== s.member &&
        (b.eligible
          ? b.eligible[s.id]?.includes(p.id)
          : !reason(b, p, s, true)),
    )
    .sort((a, c) => a.name.localeCompare(c.name));
}
export function smartCount(b: Board, s: Seat) {
  return b.smartCounts?.[s.id] ??
    b.people.filter((p) => smartCoverage(b, s, p)).length;
}
export function canSeeTrade(b: Board, t: Ticket, id: string, now: string) {
  if (
    !isOffer(t.kind) ||
    t.state !== "Offered" ||
    t.excluded?.includes(id) ||
    t.member === id ||
    (t.partner && t.partner !== id)
  )
    return false;
  const s = b.seats.find((x) => x.id === t.seat);
  const p = b.people.find((x) => x.id === id);
  return !!(
    s &&
    p &&
    s.member === t.member &&
    future(s, now) &&
    (t.direct ? clearedFor(p, s) : smartEnabled(b, t)
      ? (b.smartViews ? b.smartViews[t.id] : smartCoverage(b, s, p, true, "", t.id))
      : !reason(b, p, s, true, [t.other]))
  );
}
export function flags(b: Board, from: string, to: string) {
  const result = scheduleSafetyIssues(
    b.seats.map((s) => ({
      ...s,
      entryDate: s.date,
      employeeId: s.member,
      status: s.member ? "filled" : "open",
    })),
    b.people.map((p) => ({ ...p, roles: JSON.stringify(staffingRoles(p)) })),
    b.rules,
    from,
    to,
  );
  for (const s of b.seats.filter(
    (s) => s.member && between(s.date, from, to),
  )) {
    const problem = reason(
      b,
      b.people.find((p) => p.id === s.member)!,
      s,
      false,
    );
    if (
      problem &&
      [
        "Approved leave",
        "Marked unavailable",
        "Outside active service",
      ].includes(problem)
    )
      result.push({
        kind: "invalid",
        date: s.date,
        id: s.id,
        employeeId: s.member,
        employeeName: label(b, s.member),
        slotIds: [s.id],
        message: problem + " · " + s.role,
      });
  }
  return result;
}
export function ranked(
  b: Board,
  s: Seat,
  mode: "mandatory" | "voluntary",
  today: string,
) {
  const pool = b.people
    .filter((p) => !reason(b, p, s, false))
    .map((p) => {
      const prior = b.tickets
        .filter(
          (t) =>
            t.kind === "Call" &&
            t.member === p.id &&
            t.state === "Approved" &&
            t.decided &&
            t.dates[0] <= s.date,
        )
        .sort((a, c) => c.dates[0].localeCompare(a.dates[0]));
      const mandates = prior.filter((t) => t.mode === "mandatory");
      return {
        employeeId: p.id,
        name: p.name,
        otHours: p.ot,
        mandatoryHours: p.mandatory,
        seniority: seniorityFromStartDate(p.start, today),
        alreadyScheduled: b.seats.some(
          (u) => u.member === p.id && touches(u, s.date),
        ),
        declined: b.tickets.some(
          (t) => t.seat === s.id && t.member === p.id && t.state === "Declined",
        ),
        offDuty: b.duty?.[p.id]?.off,
        lastMandated: b.duty?.[p.id]?.last || mandates[0]?.dates[0],
        consecutiveMandatory:
          b.duty?.[p.id]?.consecutive ??
          (prior.findIndex((t) => t.mode !== "mandatory") < 0
            ? prior.length
            : prior.findIndex((t) => t.mode !== "mandatory")),
      };
    });
  return buildCallList(pool, mode, b.rules[mode], s.date);
}
export function emptyBoard(): Board {
  const defaults: OtSettings = {
    priorityOrder: ["leastOT", "mostSeniority"],
    exemptOffDuty: true,
    exemptAlreadyScheduled: true,
    exemptDeclined: true,
    exemptRecentlyMandated: true,
    recentDays: 3,
    exemptMaxConsecutive: true,
    maxConsecutive: 2,
  };
  const b: Board = {
    notice: {
      revision: 0,
      title: "Schedule confirmation",
      message: "",
      enabled: false,
      confirmed: {},
    },
    counter: 0,
    people: [],
    patterns: [],
    seats: [],
    crews: [],
    availability: [],
    tickets: [],
    rules: {
      open_shift_blast: ["1 day before"],
      request_deadline: ["1 hour before"],
      shift_request: ["immediate"],
      minimumRestHours: null,
      maximumContinuousHours: null,
      awardDaysOut: 14,
      completeByDaysOut: 3,
      voluntary: defaults,
      mandatory: {
        ...defaults,
        priorityOrder: ["leastMandatory", "leastSeniority"],
      },
      reminderHours: 12,
      availabilityDay: 15,
      remindOpen: true,
      remindTrade: true,
    },
  };
  return b;
}

function cancelPosition(b: Board, id: string, now: string, changes: string[]) {
  for (const t of b.tickets)
    if (pending(t) && (t.seat === id || t.other === id)) {
      t.state = "Cancelled";
      t.decided = now;
      changes.push(
        "Cancel " +
          t.kind.toLowerCase() +
          " · " +
          label(b, t.member) +
          " · " +
          t.description,
      );
    }
}
// Shared by the schedule editor and the Employees transaction. Only mutate a working copy.
export function endService(
  b: Board,
  p: Person,
  end: string,
  now: string,
  changes: string[],
  warnings: string[],
) {
  const today = now.slice(0, 10);
  const release = b.seats.filter(
    (s) => s.member === p.id && s.date > end && future(s, now),
  );
  if (release.length)
    warnings.push(
      "Reopen " +
        release.length +
        " future position" +
        (release.length === 1 ? "" : "s") +
        " after " +
        end +
        ". Shifts already started stay assigned. Review overtime balances separately.",
    );
  for (const s of release) {
    changes.push(
      "Reopen · " +
        title(b, s.pattern) +
        " · " +
        shift(s) +
        " · " +
        p.name +
        " → Open",
    );
    cancelPosition(b, s.id, now, changes);
    s.member = "";
    s.source = "";
    delete s.deadline;
  }
  for (const t of b.tickets) {
    if (!pending(t)) continue;
    const beyond = (id: string) =>
      b.seats.some((s) => s.id === id && s.date > end && future(s, now));
    const lateLeave =
      t.kind === "Leave" &&
      t.member === p.id &&
      t.dates.some((d) => d > end && d >= today);
    if (lateLeave && t.dates.some((d) => d <= end || d < today)) {
      const prior = t.description;
      const suffix = " · " + t.dates.join(", ");
      const reasonName = prior.endsWith(suffix)
        ? prior.slice(0, -suffix.length)
        : "Leave";
      t.dates = t.dates.filter((d) => d <= end || d < today);
      t.description = reasonName + " · " + t.dates.join(", ");
      changes.push(
        "Keep remaining leave pending · " +
          p.name +
          " · " +
          prior +
          " → " +
          t.description,
      );
      continue;
    }
    if (
      lateLeave ||
      (t.member === p.id && (beyond(t.seat) || beyond(t.other))) ||
      (isOffer(t.kind) &&
        t.partner === p.id &&
        (beyond(t.seat) || beyond(t.other)))
    ) {
      t.state = "Cancelled";
      t.decided = now;
      t.by = "Admin · Last working day";
      changes.push(
        "Cancel " +
          t.kind.toLowerCase() +
          " · " +
          label(b, t.member) +
          " · " +
          t.description,
      );
    }
  }
  b.crews = b.crews.filter((u) => {
    if (u.member !== p.id || u.to <= end || u.to < today) return true;
    const keep = u.from <= end;
    changes.push(
      (keep
        ? "End recurring assignment on " + end
        : "Remove future recurring assignment starting " + u.from) +
        " · " +
        p.name +
        " · " +
        title(b, u.pattern) +
        " · " +
        u.role,
    );
    if (keep) {
      u.to = end;
      u.linked = false;
    }
    return keep;
  });
}

export function endedAssignments(b: Board, from: string, to: string, now: string) {
  return b.seats.filter((s) => {
    const end = b.employmentEnds?.[s.member];
    return end && s.date > end && s.date >= from && s.date <= to && future(s, now);
  });
}

export function apply(original: Board, input: Cmd, now: string) {
  const parsed = command.safeParse(input);
  if (!parsed.success)
    throw Error(
      "Check " +
        parsed.error.issues[0].path.join(" ") +
        " · " +
        parsed.error.issues[0].message,
    );
  const c = parsed.data,
    today = now.slice(0, 10);
  const b = structuredClone(original),
    changes: string[] = [],
    warnings: string[] = [];
  const find = (id: string) => {
    const s = b.seats.find((u) => u.id === id);
    check(s, "Position no longer exists.");
    return s;
  };
  const get = (id: string) => {
    const p = b.people.find((p) => p.id === id);
    check(p?.active, "Choose an active member.");
    return p;
  };
  const pat = (id: string) => {
    const t = b.patterns.find((t) => t.id === id);
    check(t?.active, "Choose an active pattern.");
    return t;
  };
  const cancel = (id: string) => cancelPosition(b, id, now, changes);
  function eligible(
    s: Seat,
    member: string,
    consent = true,
    ignore: string[] = [],
  ) {
    const p = get(member),
      why = reason(b, p, s, consent, ignore);
    check(!why, p.name + " · " + why);
  }
  function assign(s: Seat, member: string, source: string) {
    cancel(s.id);
    changes.push(
      shift(s) + " · " + label(b, s.member) + " → " + label(b, member),
    );
    s.member = member;
    s.source = source;
    delete s.deadline;
  }
  function upsert<T extends { id: string }>(items: T[], value: T) {
    if (!value.id) {
      value.id = next(b);
      items.push(value);
    } else {
      const i = items.findIndex((a) => a.id === value.id);
      check(i !== -1, "Refresh and try again.");
      items[i] = value;
    }
  }
  if (c.action === "immediate") {
    b.immediate = { ...b.immediate, [c.kind]: c.enabled };
    const name = c.kind === "enabled" ? "Immediate shift alerts"
      : c.kind === "reopen" ? "Keep public giveaways open after denial"
      : immediateRules[c.kind][0];
    changes.push(name + (c.enabled ? " · On" : " · Off"));
    if (c.kind === "enabled") {
      changes.push(c.enabled
        ? "New awards, trades and giveaways use the selected in-app alerts and push on enabled devices. No past alerts will be sent."
        : "Stop new immediate alerts. Approval requirements and existing offers stay in place.");
      if (c.enabled && !original.immediate)
        changes.push("Keep public giveaways open for other eligible members after a denial. Private offers close.");
      if (c.enabled && offerKinds.some((k) => groupFor(b, k).automatic))
        warnings.push("Automatic approvals are on. Only requests that still require a reviewer trigger review alerts.");
    } else if (c.kind !== "reopen") changes.push(immediateRules[c.kind][1]);
    if (b.immediate.reopen === undefined && c.kind === "enabled" && c.enabled)
      b.immediate.reopen = true;
  }
  if (c.action === "openingOptions") {
    b.openingOptions = { ...b.openingOptions, [c.kind]: c.enabled };
    changes.push((c.enabled ? "Show " : "Hide ") + openingLabels[c.kind] +
      " for open positions. Existing requests and availability stay in place.");
    if (!openingChoices(b).length)
      warnings.push("Members can still view openings. All request choices are off.");
    if (c.kind === "Pickup" && !c.enabled && b.plan?.requestedOnly)
      warnings.push("Requested shifts only is on. Members cannot submit new pickups for auto-fill.");
  }
  if (c.action === "smartOffers") {
    b.smartOffers = { ...b.smartOffers, [c.kind]: c.enabled };
    changes.push((c.enabled ? "Turn on" : "Turn off") + " Smart " + c.kind +
      (c.enabled ? " for new open offers. Qualified crew members may change positions at approval." :
        ". Open offers require direct clearance. Accepted smart plans must be withdrawn or re-enabled before approval."));
  }
  if (c.action === "shiftEmail") {
    const policy = b.shiftEmail ??= { mode: "Off", overrides: {} };
    if (c.member) {
      const member = get(c.member);
      check(member.active, "Choose an active member.");
      if (c.mode === "Department default") delete policy.overrides[c.member];
      else policy.overrides[c.member] = c.mode;
      changes.push(member.name + " · Shift email · " + c.mode +
        (c.mode === "Department default" ? " (" + policy.mode + ")" : ""));
      if (emailMode(b, member.id) !== "Off" && b.profileEmailReady?.[member.id] === false)
        warnings.push("Correct the profile email in Employees before this member can receive email.");
    } else {
      if (c.mode === "Department default") throw Error("Choose a department email rule.");
      policy.mode = c.mode;
      changes.push("Department shift email · " + c.mode + ". Individual overrides stay in effect.");
    }
    changes.push("Required locks email on. Off locks it off. Member choice uses the saved personal preference.");
    changes.push("Only future enabled shift alerts use the address in Employees. Saving this rule sends no email.");
    if (!b.immediate?.enabled) warnings.push("Immediate shift alerts are off. No shift email will be sent.");
  }
  if (c.action === "pushPolicy") {
    b.requirePush = c.required;
    changes.push(
      c.required
        ? "Require push for all Stickney scheduling accounts. Members cannot turn it off in My reminders or the portal device settings."
        : "Let members choose push again. Their saved preferences will apply.",
    );
    changes.push(
      "Text messages remain opt-in. No device permissions or delivery settings will change.",
    );
    if (c.required)
      warnings.push(
        "Members must enable push on their devices. The portal uses one device registration for schedule and call alerts.",
      );
  }
  if (c.action === "alert") {
    const a = c.value;
    const saved = alertsFor(b);
    const old = saved.find((x) => x.id === a.id);
    check(
      a.id ? old?.kind === a.kind : a.kind === "custom",
      "Reopen the reminder.",
    );
    if (a.requestDates !== undefined) {
      check(a.kind === "shift_request", "Due dates belong under Shift requests.");
      const keys = a.requestDates.map(r => r.first + "T" + r.time + r.repeat);
      check(new Set(keys).size === keys.length, "Remove duplicate request schedules.");
    } else if (old?.requestDates?.length) {
      throw Error("Refresh and reopen Shift requests to keep the saved due dates.");
    }
    check(!a.enabled || a.offsets.length, "Select at least one reminder time.");
    check(
      new Set(a.offsets).size === a.offsets.length,
      "Choose each reminder time once.",
    );
    check(
      a.kind === "custom" || a.members.length === 0,
      "This audience follows the schedule.",
    );
    if (a.kind === "custom") {
      if (a.enabled) check(a.text, "Enter a custom message.");
      for (const id of a.members)
        check(
          b.people.some((p) => p.id === id),
          "Check the selected members.",
        );
    }
    if (dated(a) && a.enabled) {
      check(
        date.safeParse(a.target.slice(0, 10)).success &&
          a.target[10] === "T" &&
          time.safeParse(a.target.slice(11)).success &&
          a.target > now,
        "Choose a future target date and time.",
      );
      check(
        previewTimes(a, a.target, now).length,
        "All selected times have passed. Choose a later target or a shorter interval.",
      );
      if (previewTimes(a, a.target, now).length < a.offsets.length)
        warnings.push("Reminder times already past are skipped.");
    }
    if (a.kind === "acknowledgment" && a.enabled && !b.notice.enabled)
      warnings.push(
        "Turn on the acknowledgment message before follow-ups will appear.",
      );
    a.offsets.sort((x, y) => y - x);
    upsert(saved, a);
    b.alerts = saved;
    changes.push(
      (a.enabled ? "Enable " : "Pause ") +
        a.title +
        " · " +
        timings(a) +
        (dated(a) ? " · " + a.target.replace("T", " ") : "") +
        " · Push " +
        (a.push ? "selected" : "off") +
        " · Text " +
        (a.sms ? "selected for opted-in members" : "off") +
        " · In-app only",
    );
    if (a.kind === "custom")
      changes.push(
        a.members.length
          ? "Selected members · " +
              a.members.map((id) => label(b, id)).join(", ")
          : "All active members",
      );
    if (a.kind === "shift_request") {
      for (const rule of a.requestDates ?? []) {
        changes.push((a.enabled ? "" : "Paused · ") + dateSummary(rule));
        if (a.enabled && rule.block) {
          const upcoming = nextDates(rule, now, 1)[0];
          if (upcoming?.range) changes.push("Next cutoff " + upcoming.due.replace("T", " ") +
            " · Shift start dates " + upcoming.range.from + " through " + upcoming.range.to);
        }
      }
      if (old?.requestDates?.length && !a.requestDates?.length)
        changes.push("Remove all shift request due dates and their late-request blocks.");
      if (old?.requestDates?.some(r => r.block) || a.requestDates?.some(r => r.block)) {
        let closed = 0, reopened = 0;
        for (const seat of b.seats) {
          if (seat.member || !future(seat, now)) continue;
          const before = requestDeadline(original, seat);
          const after = requestDeadline(b, seat);
          if (after && now >= after && (!before || now < before)) closed++;
          if (before && now >= before && (!after || now < after)) reopened++;
        }
        warnings.push("New Pickup and Interest requests only. " + closed + " openings close now, " +
          reopened + " reopen. Existing requests and individual cutoffs stay in place.");
      }
    }
    if (a.text) changes.push(a.text);
    warnings.push("Preview only. No push, email or text will be sent.");
  }
  if (c.action === "approvals") {
    for (const kind of offerKinds) {
      const group = c.value[kind];
      check(
        group.admin || group.reviewers.length,
        "Choose a backup reviewer for " + kind.toLowerCase() + " requests.",
      );
      check(
        new Set(group.reviewers).size === group.reviewers.length,
        "Choose each reviewer once.",
      );
      for (const id of group.reviewers) get(id);
      const nextBoard = { ...b, approvals: c.value };
      check(
        !b.tickets.some(
          (t) =>
            t.kind === kind &&
            t.state === "Pending" &&
            !reviewersFor(nextBoard, kind, t).length,
        ),
        "Choose an independent reviewer for each pending " +
          kind.toLowerCase() +
          ".",
      );
      changes.push(
        kind +
          " approval · " +
          (group.automatic
            ? "Automatic after agreement if all checks pass"
            : "Manual") +
          " · Reviewers · " +
          approvalNames(nextBoard, kind),
      );
      if (!group.admin && group.reviewers.length < 3)
        warnings.push(
          "A " +
            kind.toLowerCase() +
            " participant cannot review their own request. Include a backup in case a reviewer is involved.",
        );
    }
    b.approvals = c.value;
    warnings.push(
      "Reviewers apply to pending and future requests. Automatic approval only runs when the final member accepts. Existing assignments stay in place.",
    );
  }
  if (c.action === "leaveOptions") {
    const { reasons, reviewers } = c.value;
    check(
      !reasons.some((r) =>
        ["trade request", "shift giveaway"].includes(r.name.toLowerCase()),
      ),
      "Trade request and Shift giveaway are already in the Reason menu.",
    );
    check(
      new Set(reasons.map((r) => r.name.toLowerCase())).size === reasons.length,
      "Use a different name for each reason.",
    );
    const enabled = reasons.some((r) => r.enabled);
    if (!enabled)
      changes.push(
        "New time off requests off · Trades and giveaways remain available.",
      );
    if (reviewers) {
      check(
        (!enabled || reviewers.length > 0) &&
          new Set(reviewers).size === reviewers.length &&
          reviewers.every((id) => qualified(get(id), roles[0])),
        "Select active, qualified reviewing officers.",
      );
      if (enabled && reviewers.length === 1)
        warnings.push(
          "One selected officer cannot review their own leave. Select a second officer for backup.",
        );
    }
    b.leavePolicy = c.value;
    if (enabled)
      changes.push(
        "Leave reasons · " +
          reasons
            .filter((r) => r.enabled)
            .map((r) => r.name)
            .join(", "),
      );
    if (reasons.some((r) => !r.enabled))
      changes.push(
        "Hidden reasons · " +
          reasons
            .filter((r) => !r.enabled)
            .map((r) => r.name)
            .join(", "),
      );
    changes.push(
      "Reviewers · " +
        (reviewers
          ? reviewers.map((id) => label(b, id)).join(", ") || "None"
          : "All eligible officers"),
    );
    warnings.push(
      "Applies to new leave requests. Existing requests keep their original reason and reviewer.",
    );
  }
  if (c.action === "notice") {
    check(!c.enabled || c.message, "Add the message members need to read.");
    b.notice = {
      enabled: c.enabled,
      title: c.title,
      message: c.message,
      revision: b.notice.revision + 1,
      confirmed: {},
    };
    changes.push(
      (c.enabled ? "Require confirmation · " : "Disable confirmation · ") +
        c.title,
    );
    if (c.enabled) changes.push(c.message);
    warnings.push(
      "A new message version starts with no confirmations. No delivery.",
    );
  }
  if (c.action === "confirm") {
    check(
      b.notice.enabled &&
        c.revision === b.notice.revision &&
        !b.notice.confirmed[c.member],
      "Refresh to review the current message.",
    );
    b.notice.confirmed[c.member] = now;
    changes.push(get(c.member).name + " confirmed " + b.notice.title);
  }
  if (c.action === "person") {
    const p = c.value;
    const previous = b.people.find((x) => x.id === p.id);
    check(
      p.sms === (previous?.sms ?? false) &&
        p.push === (previous?.push ?? false),
      "Only members can change their text and push preferences.",
    );
    const tags = p.qualifiers || [];
    check(
      new Set(tags.map((x) => x.toLowerCase())).size === tags.length &&
        tags.every(
          (x) => !builtIn.some((t) => t.toLowerCase() === x.toLowerCase()),
        ),
      "Use unique custom qualifiers. Officer and driver eligibility follow the roster.",
    );
    check(
      !b.people.some(
        (x) => x.id !== p.id && x.name.toLowerCase() === p.name.toLowerCase(),
      ),
      "Use a distinct name or add an initial.",
    );
    if (p.lastDay === undefined && previous?.lastDay)
      p.lastDay = previous.lastDay;
    check(
      !p.lastDay || p.lastDay >= p.start,
      "Last working day must be on or after the start date.",
    );
    if ((previous?.lastDay || "") !== (p.lastDay || "")) {
      changes.push(
        p.name +
          " · Last working day · " +
          (previous?.lastDay || "None") +
          " → " +
          (p.lastDay || "None"),
      );
      if (previous?.lastDay && (!p.lastDay || p.lastDay > previous.lastDay))
        warnings.push(
          "Extending service does not restore earlier assignments, requests or recurring crews.",
        );
    }
    if (p.id && p.lastDay) {
      const end = p.lastDay;
      endService(b, p, end, now, changes, warnings);
      if (
        end !== previous?.lastDay &&
        b.availability.some(
          (a) => a.employeeId === p.id && a.availabilityDate > end,
        )
      )
        warnings.push(
          "Availability after the last working day stays in history and cannot be used to assign this member.",
        );
    }
    const blocked = b.seats.filter(
      (s) =>
        s.member &&
        s.member === p.id &&
        future(s, now) &&
        (!p.active || !qualified(p, s.role) || p.start > s.date),
    );
    check(
      !blocked.length,
      "Reassign " +
        blocked.length +
        " affected positions first. " +
        (blocked[0] ? shift(blocked[0]) : ""),
    );
    check(
      !b.crews.some(
        (u) =>
          u.member === p.id &&
          u.to >= today &&
          (!p.active || !qualified(p, u.role)),
      ),
      "End affected recurring crews first.",
    );
    check(
      p.active ||
        !b.tickets.some(
          (t) => pending(t) && [t.member, t.partner].includes(p.id) && p.id,
        ),
      "Resolve open requests first.",
    );
    if (!p.active && p.id) {
      for (const kind of offerKinds) {
        const group = groupFor(b, kind);
        if (group.reviewers.includes(p.id)) {
          const remaining = group.reviewers.filter((id) => id !== p.id);
          check(
            group.admin || remaining.length,
            "Choose a replacement " +
              kind.toLowerCase() +
              " reviewer before archiving this member.",
          );
          check(
            !b.tickets.some(
              (t) =>
                t.kind === kind &&
                t.state === "Pending" &&
                !reviewersFor(b, kind, t).some((r) => r.id !== p.id),
            ),
            "Choose another independent reviewer for pending requests first.",
          );
          group.reviewers = remaining;
          changes.push(
            "Remove " + p.name + " from " + kind.toLowerCase() + " approvals.",
          );
        }
      }
    }
    upsert(b.people, p);
    changes.push(
      (p.active ? "Save " : "Archive ") +
        p.name +
        " · " +
        p.rank +
        " · " +
        (staffingRoles(p).join(", ") || "Extra positions only") +
        (tags.length ? " · " + tags.join(", ") : ""),
    );
  }
  if (c.action === "plan" || c.action === "month") {
    const value = c.action === "plan" ? c.value : c.plan;
    if (value.requestedOnly === undefined && b.plan?.requestedOnly)
      value.requestedOnly = true;
    if (b.plan?.requestedOnly && value.requestedOnly === false)
      warnings.push(
        "Turning off requested shifts only allows auto-fill from full availability and resumes recurring crews on future builds.",
      );
    if (value.limits === undefined && b.plan?.limits)
      value.limits = b.plan.limits;
    const removed = (b.plan?.limits || []).flatMap((l, i) =>
      l && !value.limits?.[i] ? ["Turn off " + limitLabel(l, i)] : [],
    );
    changes.push(...removed);
    value.limits?.forEach((l, i) => {
      if (!l) return;
      for (const [id, n] of usedMinutes(b.seats, l)) {
        if (n > l.hours * 60 + 1e-8)
          warnings.push(
            label(b, id) +
              " · Already scheduled " +
              hoursLabel(n) +
              " · " +
              limitLabel(l, i) +
              ". Existing shifts stay assigned.",
          );
      }
    });
    const unique = (v: string[]) => new Set(v).size === v.length;
    check(
      unique(value.order) &&
        value.order.every((k) => roles.some((x) => x === k)),
      "Check at least one position and use it only once.",
    );
    check(
      unique(value.preferences) && unique(value.ties.map((t) => t.by)),
      "Use each qualifier and tie-breaker once.",
    );
    check(
      Object.keys(value.worked).every((k) => b.people.some((x) => x.id === k)),
      "Check the roster for worked hours.",
    );
    if (value.ties.some((x) => x.by === "Hours worked"))
      check(value.period, "Name the period for worked hours.");
    if (
      JSON.stringify(b.plan || defaultPlan) !== JSON.stringify(value) ||
      c.action === "plan"
    ) {
      b.plan = value;
      changes.push(
        "Save fill rules · " +
          value.order.join(" → ") +
          " · " +
          planText(value) +
          (value.period ? " · " + value.period : ""),
      );
    }
  }
  function saveWorker(t: Pattern, row: Crew) {
    const person = get(row.member);
    const u = { ...row, pattern: t.id };
    if (u.linked) {
      const offset = Math.max(
        0,
        Math.ceil(daysBetween(t.anchor, person.start || t.anchor) / t.every),
      );
      u.from = plus(t.anchor, offset * t.every);
      u.every = t.every;
      u.to = t.until || "2100-12-31";
    }
    if (person.lastDay && u.to > person.lastDay) {
      check(
        u.from <= person.lastDay && person.lastDay >= today,
        "Recurring assignment starts outside " +
          person.name +
          "’s service dates.",
      );
      u.to = person.lastDay;
      u.linked = false;
      warnings.push(
        person.name +
          " · Recurring assignment ends on the last working day, " +
          u.to +
          ".",
      );
    }
    check(
      u.to >= today && u.from <= u.to && u.from >= person.start,
      "Check the crew dates for " + person.name + ".",
    );
    check(
      qualified(person, u.role),
      person.name + " is not qualified for " + u.role + ".",
    );
    const old = b.crews.find((y) => y.id === u.id);
    upsert(b.crews, u);
    const describe = (v: Crew) =>
      label(b, v.member) +
      " · " +
      v.role +
      " · " +
      title(b, v.pattern) +
      " · " +
      v.from +
      (v.linked && v.to === "2100-12-31" ? " onward" : " through " + v.to) +
      " · Every " +
      v.every +
      " days";
    if (!old || describe(old) !== describe(u) || !!old.linked !== !!u.linked)
      changes.push(
        (old ? "Change " + describe(old) + " → " : "Repeat ") +
          describe(u) +
          (u.linked ? " · Follows shift pattern" : " · Custom dates"),
      );
  }
  function checkCrew(t: Pattern) {
    const rows = b.crews.filter((u) => u.pattern === t.id && u.to >= today);
    const usage = new Map<string, Map<number, number>>();
    for (const u of rows) {
      const capacity = t.counts[roles.indexOf(u.role)];
      check(
        t.active && capacity,
        "Remove affected workers before retiring a shift or removing a position.",
      );
      check(
        patternOn(t, u.from) &&
          u.every % t.every === 0 &&
          (!t.until || u.to <= t.until),
        "Check the dates and interval for " +
          label(b, u.member) +
          " on " +
          t.name +
          ".",
      );
      // Enumerate only when two workers could be competing for a position or time.
      for (const [key, max, competing] of [
        [
          "member:" + u.member,
          1,
          rows.filter((v) => v.member === u.member).length,
        ],
        [
          "role:" + u.role,
          capacity,
          rows.filter((v) => v.role === u.role).length,
        ],
      ] as const) {
        if (competing <= max) continue;
        const used = usage.get(key) || new Map<number, number>();
        usage.set(key, used);
        const first = daysBetween(today, u.from),
          last = daysBetween(today, u.to);
        for (
          let d = first + Math.max(0, Math.ceil(-first / u.every)) * u.every;
          d <= last;
          d += u.every
        ) {
          const count = (used.get(d) || 0) + 1;
          if (count > max)
            throw Error(
              t.name +
                " · " +
                plus(today, d) +
                " · " +
                (key.startsWith("member:")
                  ? label(b, u.member) + " already repeats on this shift."
                  : "Too many workers for " +
                    u.role +
                    ". Increase positions or adjust dates."),
            );
          used.set(d, count);
        }
      }
    }
  }
  if (c.action === "patterns") {
    b.recentPatterns = [];
    check(
      c.values.every((p) => !p.id && p.active),
      "Use the individual shift editor for existing shifts.",
    );
  }
  if (c.action === "pattern" || c.action === "patterns") {
    for (const { workers, ...p } of c.action === "patterns"
      ? c.values
      : [c.value]) {
      check(
        !p.until || p.until >= p.anchor,
        "Last date must be on or after the first shift for " + p.name,
      );
      check(p.counts.some(Boolean), "Include at least one position.");
      check(
        !b.patterns.some(
          (t) =>
            t.id !== p.id &&
            t.active &&
            p.active &&
            t.name.toLowerCase() === p.name.toLowerCase() &&
            t.startTime === p.startTime &&
            t.endTime === p.endTime,
        ),
        "Use a different name or different hours.",
      );
      upsert(b.patterns, p);
      if (c.action === "patterns") b.recentPatterns!.push(p.id);
      changes.push(
        (p.active ? "Save " : "Retire ") +
          reviewTiming(p) +
          " · " +
          p.counts
            .map((n, i) => (n ? n + " " + roles[i] : ""))
            .filter(Boolean)
            .join(", "),
      );
      const existing = b.crews.filter(
        (u) => u.pattern === p.id && u.to >= today,
      );
      if (workers) {
        const ids = new Set<string>();
        for (const u of workers) {
          check(
            !u.pattern || u.pattern === p.id,
            "Check the worker’s shift pattern.",
          );
          if (u.id) {
            check(
              !ids.has(u.id) && existing.some((x) => x.id === u.id),
              "Refresh the shift and check the recurring workers.",
            );
            ids.add(u.id);
          }
          saveWorker(p, u);
        }
        for (const u of existing)
          if (!ids.has(u.id)) {
            changes.push(
              "Stop repeating " +
                label(b, u.member) +
                " · " +
                u.role +
                " · " +
                p.name +
                ". Saved shifts stay assigned.",
            );
            b.crews = b.crews.filter((x) => x.id !== u.id);
          }
      } else for (const u of existing) if (u.linked) saveWorker(p, u);
      checkCrew(p);
    }
    warnings.push(
      b.plan?.requestedOnly
        ? "Recurring workers are saved but paused. Only requested shifts can be auto-filled."
        : "Use Month setup to apply recurring workers to open positions. Previously scheduled shifts stay assigned. Recurring workers are standing assignments and do not require new availability.",
    );
  }
  if (c.action === "endCrew") {
    const x = b.crews.find((u) => u.id === c.id);
    check(x, "Choose an existing crew.");
    b.crews = b.crews.filter((u) => u.id !== c.id);
    changes.push(
      "Stop repeating " +
        label(b, x.member) +
        " · " +
        x.role +
        ". Saved shifts stay assigned.",
    );
  }
  if (c.action === "crew") {
    const u = c.value,
      t = pat(u.pattern);
    const previous = b.crews.find((y) => y.id === u.id);
    check(!u.id || previous, "Choose an existing assignment.");
    saveWorker(t, u);
    checkCrew(t);
  }
  if (c.action === "build" || c.action === "fill" || c.action === "month") {
    const plan = b.plan || defaultPlan;
    const ids =
      c.action === "month" ? c.patterns : c.pattern ? [c.pattern] : [];
    const included = (id: string) => !ids.length || ids.includes(id);
    if (c.action === "month") b.recentPatterns = ids;
    if (plan.requestedOnly)
      warnings.push(
        "Requested shifts only · Build dates first. Members need a pending Pickup for the exact opening and full availability. Recurring crews are paused. Publication approves the listed pickups.",
      );
    const both = c.action === "month" && c.mode === "both";
    const skip = new Set<string>();
    check(
      c.from <= c.to && daysBetween(c.from, c.to) < 93,
      "Choose an ordered range up to 93 days.",
    );
    for (const id of ids) pat(id);
    const selected = (s: Seat) =>
      between(s.date, c.from, c.to) &&
      included(s.pattern) &&
      !skip.has(s.date + "|" + s.pattern) &&
      future(s, now) &&
      b.patterns.some((t) => t.id === s.pattern && t.active);
    if (c.action === "build" || (c.action === "month" && c.mode !== "fill")) {
      const chosen = b.patterns.filter((t) => t.active && included(t.id));
      for (let d = c.from; d <= c.to; d = plus(d, 1))
        for (const t of chosen) {
          if (!patternOn(t, d) || d + "T" + t.startTime <= now) continue;
          const seats = b.seats.filter(
            (s) => s.date === d && s.pattern === t.id,
          );
          const overlaps = b.seats.filter(
            (s) =>
              s.date === d &&
              s.pattern !== t.id &&
              s.key &&
              s.startTime === t.startTime &&
              s.endTime === t.endTime,
          );
          const policy = c.action === "month" ? c.overlap : "keep";
          if (
            !seats.some((s) => s.key) &&
            overlaps.length &&
            policy !== "parallel"
          ) {
            const other = overlaps[0].pattern;
            const source = b.seats.filter(
              (s) => s.date === d && s.pattern === other,
            );
            const exact =
              source.length === overlaps.length &&
              overlaps.every(
                (s) =>
                  s.pattern === other &&
                  !s.extra &&
                  s.key &&
                  s.key.startsWith(String(roles.indexOf(s.role)) + "-"),
              ) &&
              new Set(source.map((s) => s.key)).size === source.length &&
              t.counts.reduce((a, v) => a + v, 0) === source.length &&
              t.counts.every(
                (n, i) =>
                  source.filter((s) => s.role === roles[i]).length === n,
              );
            if (
              !seats.length &&
              policy === "reuse" &&
              (!plan.requestedOnly ||
                !b.tickets.some(
                  (t) =>
                    t.kind === "Pickup" &&
                    t.state === "Pending" &&
                    source.some((row) => row.id === t.seat),
                )) &&
              exact &&
              !included(other) &&
              !b.crews.some(
                (x) =>
                  x.pattern === other &&
                  d <= x.to &&
                  occurs(x.from, x.every, d),
              )
            ) {
              for (const s of source) {
                s.pattern = t.id;
                seats.push(s);
              }
              changes.push(
                d +
                  " · Reuse " +
                  title(b, other) +
                  " as " +
                  t.name +
                  " · Keep " +
                  source.length +
                  " positions and existing assignments",
              );
            } else {
              skip.add(d + "|" + t.id);
              warnings.push(
                d +
                  " · Kept " +
                  title(b, other) +
                  " at " +
                  t.startTime +
                  " instead of adding " +
                  t.name +
                  ". Review matching hours.",
              );
              continue;
            }
          }
          if (!seats.length && policy === "parallel" && overlaps.length)
            warnings.push(
              d +
                " · Separate simultaneous shifts · " +
                title(b, overlaps[0].pattern) +
                " and " +
                t.name,
            );
          for (let i = 0; i < t.counts.length; i++)
            for (let j = 0; j < t.counts[i]; j++) {
              const key = i + "-" + j;
              const old = seats.find((s) => s.key === key);
              if (old) {
                if (
                  c.update &&
                  !old.member &&
                  future(old, now) &&
                  (old.startTime !== t.startTime || old.endTime !== t.endTime)
                ) {
                  check(
                    !old.deadline ||
                      old.deadline < old.date + "T" + t.startTime,
                    "Clear the request deadline before moving the start on " +
                      old.date,
                  );
                  cancel(old.id);
                  old.startTime = t.startTime;
                  old.endTime = t.endTime;
                  changes.push("Update hours · " + shift(old));
                }
                continue;
              }
              const s = {
                id: next(b),
                date: d,
                rig: "",
                pattern: t.id,
                role: roles[i],
                member: "",
                startTime: t.startTime,
                endTime: t.endTime,
                note: "",
                key,
                extra: i >= 4,
              };
              b.seats.push(s);
              seats.push(s);
              changes.push("Add " + t.name + " · " + shift(s));
            }
          if (plan.requestedOnly) continue;
          for (const u of b.crews.filter(
            (u) =>
              u.pattern === t.id && d <= u.to && occurs(u.from, u.every, d),
          )) {
            if (seats.some((s) => s.member === u.member && s.role === u.role))
              continue;
            const s = seats.find(
              (s) =>
                s.role === u.role &&
                !s.member &&
                (!s.extra || roles.indexOf(u.role) >= 4) &&
                selected(s),
            );
            const recurringPerson = b.people.find(
              (p) => p.id === u.member && p.active,
            );
            const why = !recurringPerson
              ? "Outside active service"
              : s
                ? reason(b, recurringPerson, s, false)
                : "No matching open position";
            if (!s || why) {
              warnings.push(d + " · " + label(b, u.member) + " · " + why);
              continue;
            }
            assign(s, u.member, u.id);
          }
        }
    }
    if (
      c.action === "fill" ||
      (c.action === "month" && (c.mode === "fill" || both))
    ) {
      const allOpen = b.seats.filter((s) => selected(s) && !s.member);
      const open = allOpen.filter((s) => plan.order.includes(s.role));
      if (allOpen.length > open.length)
        warnings.push(
          allOpen.length - open.length + " unchecked positions left open.",
        );
      const totals = sums(b, c.from, c.to);
      const pool = b.people
        .filter((p) => p.active)
        .map((p) => ({
          employeeId: p.id,
          name: p.name,
          rank: p.rank,
          seniority: seniorityFromStartDate(p.start, today),
          hours: totals.get(p.id) || 0,
          crossTrained: false,
        }));
      // Restrict overlap and consent checks to the neighboring dates, including overnight work.
      const contexts = new Map<string, Board>();
      function localBoard(date: string) {
        let local = contexts.get(date);
        if (!local) {
          const lo = plus(date, -1),
            hi = plus(date, 1);
          local = {
            ...b,
            // The full board budget below checks limits outside this three-day overlap window.
            plan: undefined,
            seats: b.seats.filter((x) => x.member && between(x.date, lo, hi)),
            availability: b.availability.filter((x) =>
              between(x.availabilityDate, lo, hi),
            ),
          };
          contexts.set(date, local);
        }
        return local;
      }
      const pickups = new Map<string, Map<string, Ticket>>();
      if (plan.requestedOnly) {
        const byId = new Map(open.map((s) => [s.id, s]));
        for (const t of b.tickets) {
          if (t.state !== "Pending" || t.kind !== "Pickup") continue;
          const row = byId.get(t.seat);
          if (!row || t.description !== shift(row) || t.dates[0] !== row.date)
            continue;
          const list = pickups.get(t.seat) || new Map<string, Ticket>();
          list.set(t.member, t);
          pickups.set(t.seat, list);
        }
      }
      const budget = hourBudget(b.seats, plan.limits);
      const matches = Object.fromEntries(
        open.map((s) => [
          s.id,
          b.people
            .filter(
              (p) =>
                (!plan.requestedOnly || pickups.get(s.id)?.has(p.id)) &&
                !reason(localBoard(s.date), p, s) &&
                budget.allows(p.id, s),
            )
            .map((p) => p.id),
        ]),
      );
      if (plan.ties.some((t) => t.by === "Hours worked")) {
        const candidates = new Set(Object.values(matches).flat());
        const missing = b.people.filter(
          (p) => candidates.has(p.id) && !Object.hasOwn(plan.worked, p.id),
        );
        check(
          !missing.length,
          "Enter worked hours for " +
            missing.map((p) => p.name).join(", ") +
            ", or use scheduled hours. Missing hours are unknown.",
        );
      }
      if (plan.ties.some((t) => t.by === "Seniority")) {
        const poolIds = new Set(Object.values(matches).flat());
        const missing = b.people.filter((p) => poolIds.has(p.id) && !p.start);
        if (missing.length)
          warnings.push(
            "No recorded start date · " +
              missing.map((p) => p.name).join(", ") +
              ". Members with a recorded date come first when seniority breaks a tie.",
          );
      }
      const assignments = autoDistribute(
        open.map((s) => ({ ...s, slotId: s.id, hours: duration(s) })),
        pool,
        {
          hoursWeight: 0,
          seniorityWeight: 0,
          customLabel: "",
          customWeight: 0,
        },
        matches,
        bookings(b),
        { order: plan.order, compare: rankForPlan(b, plan), budget },
      );
      for (const [rule, ids] of budget.skipped) {
        warnings.push(
          rule +
            " · Skipped for at least one opening because it would exceed the limit · " +
            [...ids].map((id) => label(b, id)).join(", "),
        );
      }
      for (const a of assignments) {
        const s = find(a.slotId);
        if (plan.requestedOnly) {
          const t = pickups.get(s.id)?.get(a.employeeId);
          check(
            t && t.state === "Pending",
            "Pickup request changed. Preview again.",
          );
          eligible(s, t.member);
          t.state = "Approved";
          t.by = "Admin · Requested shifts only";
          t.decided = now;
          changes.push(
            "Approve pickup · " + label(b, t.member) + " · " + shift(s),
          );
        }
        assign(s, a.employeeId, "Auto");
        changes[changes.length - 1] =
          title(b, s.pattern) + " · " + changes.at(-1);
      }
      for (const s of open)
        if (!s.member)
          warnings.push(
            (plan.requestedOnly && !pickups.has(s.id)
              ? "Still open · No pickup request · "
              : "Still open · ") +
              title(b, s.pattern) +
              " · " +
              shift(s),
          );
    }
  }
  if (c.action === "seat") {
    const v = c.value,
      old = v.id ? find(v.id) : null;
    if (v.pattern && v.pattern !== old?.pattern) pat(v.pattern);
    if (old)
      check(
        old.date === v.date && old.pattern === v.pattern,
        "Edit this position on its original date.",
      );
    const s: Seat = { ...old, ...v };
    const termsChanged =
      !old ||
      old.member !== s.member ||
      old.date !== s.date ||
      old.startTime !== s.startTime ||
      old.endTime !== s.endTime ||
      old.role !== s.role;
    const confirmed = !!s.member && (
      c.availabilityConfirmed === true ||
      (!termsChanged && old?.source === DIRECT_CONFIRMATION_SOURCE)
    );
    // Direct confirmation replaces only positive availability / portal pickup
    // consent. Service dates, clearance, leave, unavailable hours, overlapping
    // work and hour limits are always checked for confirmed assignments.
    if (s.member && (termsChanged || confirmed))
      eligible(s, s.member, !confirmed);
    if (
      old &&
      (shift(old) !== shift(s) ||
        old.member !== s.member ||
        old.extra !== s.extra)
    ) {
      cancel(old.id);
      delete s.deadline;
    }
    if (confirmed) s.source = DIRECT_CONFIRMATION_SOURCE;
    else if (termsChanged) s.source = "Manual";
    if (old && old.role !== s.role) delete s.key;
    if (s.deadline)
      check(
        s.deadline < s.date + "T" + s.startTime,
        "Clear the deadline first.",
      );
    upsert(b.seats, s);
    changes.push(
      (old ? label(b, old.member) + " · " + shift(old) + " → " : "Add ") +
        label(b, s.member) +
        " · " +
        shift(s) +
        (s.extra ? " · Extra" : " · Required"),
    );
    if (c.availabilityConfirmed && s.member)
      changes.push(
        "Availability confirmed directly · " + label(b, s.member) + " · " + shift(s),
      );
  }
  if (c.action === "move") {
    const s = find(c.id),
      u = find(c.target);
    check(
      s.member &&
        s.id !== u.id &&
        s.date === u.date &&
        s.startTime === u.startTime &&
        s.endTime === u.endTime,
      "Choose two different positions with the same hours.",
    );
    const x = s.member,
      y = u.member;
    eligible(u, x, false, [s.id]);
    if (y) eligible(s, y, false, [u.id]);
    assign(s, y, "Move");
    assign(u, x, "Move");
  }
  if (c.action === "clearEnded") {
    const seats = endedAssignments(b, c.from, c.to, now);
    check(seats.length, "No future assignments after a last working day in this range.");
    for (const s of seats) assign(s, "", "");
  }
  if (
    c.action === "clear" ||
    c.action === "remove" ||
    c.action === "split" ||
    c.action === "deadline"
  ) {
    const s = find(c.id);
    if (c.action === "clear") {
      check(s.member, "Already open.");
      assign(s, "", "");
    }
    if (c.action === "remove") {
      check(!s.member, "Clear the assignment before removing this position.");
      cancel(s.id);
      b.seats = b.seats.filter((u) => u.id !== s.id);
      changes.push("Remove " + shift(s));
    }
    if (c.action === "split") {
      const part = { ...s, endTime: c.at },
        second = {
          ...s,
          id: next(b),
          date: c.at <= s.startTime ? plus(s.date, 1) : s.date,
          startTime: c.at,
          key: undefined,
          member: c.keep ? s.member : "",
          role: c.role,
          rig: c.rig,
          source: c.keep ? "Move" : "",
          deadline: "",
        };
      check(duration(part) < duration(s), "Pick a time inside the shift.");
      if (s.member && s.source === DIRECT_CONFIRMATION_SOURCE)
        eligible(part, s.member, false);
      if (second.member) eligible(second, second.member, false, [s.id]);
      cancel(s.id);
      changes.push(
        "Keep " + label(b, s.member) + " · " + shift(part),
        label(b, second.member) + " · " + shift(second),
      );
      s.endTime = c.at;
      if (s.source === DIRECT_CONFIRMATION_SOURCE) s.source = "Move";
      b.seats.push(second);
    }
    if (c.action === "deadline") {
      check(
        !s.member &&
          (!c.until ||
            (c.until > now &&
              c.until < s.date + "T" + s.startTime &&
              z.string().date().safeParse(c.until.slice(0, 10)).success)),
        "Set the deadline before this open position starts.",
      );
      s.deadline = c.until;
      const effective = requestDeadline(b, s);
      changes.push(
        "Individual cutoff · " + (c.until || "None") + " · " + shift(s),
        "Requests close · " + (effective ? effective.replace("T", " ") + " Central" : "Shift start"),
      );
      if (effective && effective !== c.until)
        warnings.push("An earlier recurring cutoff applies. Review Setup / Reminders / Shift requests.");
    }
  }
  if (c.action === "dropTour") {
    const group = b.seats.filter(
      (s) => s.date === c.date && s.pattern === c.pattern,
    );
    check(
      group.length && group.every((s) => !s.member),
      "Clear assignments first.",
    );
    for (const s of group) {
      cancel(s.id);
      changes.push("Remove " + shift(s));
    }
    b.seats = b.seats.filter((s) => !group.includes(s));
  }
  function windowText(a: {
    allDay: boolean | number;
    startTime: string;
    endTime: string;
  }) {
    return a.allDay
      ? "all day"
      : a.startTime +
          "–" +
          a.endTime +
          (a.endTime <= a.startTime ? " next day" : "");
  }
  if (c.action === "cancelAvailability") {
    const person = get(c.member);
    const selected = b.availability.find(
      (a) => a.employeeId === c.member && a.availabilityDate === c.date,
    );
    check(
      selected && (selected.series || "") === c.series,
      "This entry changed. Reopen the saved date.",
    );
    check(c.date >= today, "Past availability stays in the history.");
    check(
      c.scope === "single" || c.series,
      "This date is not linked to a recurring series.",
    );
    const rows = b.availability.filter(
      (a) =>
        a.employeeId === c.member &&
        a.availabilityDate >= today &&
        (c.scope === "single" ? a === selected : a.series === c.series),
    );
    check(rows.length, "There is no availability left to cancel.");
    const removed = new Set(rows);
    for (const row of rows)
      changes.push(
        "Cancel " +
          person.name +
          " · " +
          row.availabilityDate +
          " · " +
          row.status +
          " · " +
          windowText(row),
      );
    b.availability = b.availability.filter((a) => !removed.has(a));
    const work = b.seats.filter(
      (s) =>
        s.member === person.id &&
        rows.some(
          (row) =>
            touches(s, row.availabilityDate) ||
            (row.endTime <= row.startTime &&
              !row.allDay &&
              plus(row.availabilityDate, 1) === s.date),
        ),
    );
    for (const s of work) warnings.push("Still assigned · " + shift(s));
  }
  if (c.action === "openingAvailability") {
    check(openingChoices(b).includes("Availability"), "Adding availability from openings is off.");
    const s = find(c.seat), p = get(c.member);
    check(!s.member && future(s, now), "Choose an upcoming open position.");
    const deadline = requestDeadline(b, s);
    check(!deadline || now < deadline, "Requests closed for this opening.");
    eligible(s, p.id, false);
    check(reason(b, p, s, true), "You’re already available for these hours.");
    const old = b.availability.find(
      (a) => a.employeeId === p.id && a.availabilityDate === s.date,
    );
    let { startTime, endTime } = s;
    if (old) {
      // The station stores one window per start date. Never bridge a gap,
      // replace an unavailable day, detach a series or drop a saved note.
      const existing = scheduleWindow(s.date, old.startTime, old.endTime);
      const add = span(s);
      check(
        old.status === "available" && !old.series && !old.allDay && existing &&
        existing.start <= add.end && add.start <= existing.end &&
        Math.max(existing.end, add.end) - Math.min(existing.start, add.start) <= 1440,
        "This date already has an entry. Review it in My schedule / Availability to change it.",
      );
      if (existing.start < add.start) startTime = old.startTime;
      if (existing.end > add.end) endTime = old.endTime;
    }
    const added = {
      employeeId: p.id, availabilityDate: s.date, status: "available",
      allDay: 0, startTime, endTime, note: old?.note || "",
    };
    changes.push(
      p.name + " · " + s.date + " · " +
      (old ? "Extend availability from " + windowText(old) + " to " : "Add availability ") + windowText(added) +
      ". No shift requested. These hours can be used for other positions.",
    );
    if (old) Object.assign(old, added);
    else b.availability.push(added);
  }
  if (c.action === "availability") {
    const p = get(c.member),
      dates = expandAvailabilityDates(c.dates, c.every, c.through);
    check(
      c.status !== "remove",
      "Use the saved date to review a cancellation.",
    );
    check(dates.length, "Choose at least one date.");
    check(
      dates.every((d) => d >= today),
      "Past availability stays in history.",
    );
    check(
      !p.lastDay || dates.every((d) => d <= p.lastDay!),
      "Choose dates on or before the last working day.",
    );
    const first = b.availability.find(
      (a) => a.employeeId === p.id && a.availabilityDate === dates[0],
    );
    const keep =
      first?.series &&
      first.every === c.every &&
      first.through === c.through &&
      dates.every((d) =>
        b.availability.some(
          (r) =>
            r.employeeId === p.id &&
            r.availabilityDate === d &&
            r.series === first.series,
        ),
      ) &&
      b.availability.filter(
        (a) => a.series === first.series && a.employeeId === p.id,
      ).length === dates.length;
    const series = c.every ? (keep ? first!.series : next(b)) : undefined;
    const previous = new Map(
      b.availability
        .filter((a) => a.employeeId === p.id)
        .map((a) => [a.availabilityDate, a]),
    );
    const chosen = new Set(dates);
    b.availability = b.availability.filter(
      (a) => a.employeeId !== p.id || !chosen.has(a.availabilityDate),
    );
    for (const d of dates) {
      const old = previous.get(d);
      b.availability.push({
        employeeId: p.id,
        availabilityDate: d,
        status: c.status,
        startTime: c.startTime,
        endTime: c.endTime,
        allDay: +c.allDay,
        note: c.note,
        ...(series ? { series, every: c.every, through: c.through } : {}),
      });
      changes.push(
        p.name +
          " · " +
          d +
          " · " +
          (old
            ? "Replace " +
              old.status +
              " " +
              windowText(old) +
              (old.series && old.series !== series
                ? " (leaves previous series)"
                : "") +
              " with "
            : "") +
          c.status +
          " " +
          windowText(c),
      );
    }
    for (const s of b.seats.filter(
      (s) => s.member === p.id && dates.some((d) => touches(s, d)),
    ))
      if (reason(b, p, s, false))
        warnings.push("Existing assignment needs review · " + shift(s));
  }

  function trade(
    s: Seat,
    member: string,
    partner: string,
    other: string,
    direct = false,
  ) {
    check(
      s.member === member && member !== partner && future(s, now),
      "Choose a future shift you still hold.",
    );
    const u = other ? find(other) : null;
    if (u) {
      check(
        partner && u.member === partner && future(u, now),
        "Check the return shift.",
      );
      if (direct)
        check(
          clearedFor(get(member), u),
          "You must be cleared for the return position.",
        );
      else eligible(u, member, false, [s.id]);
    }
    if (partner) {
      if (direct)
        check(
          clearedFor(get(partner), s),
          "Choose a member cleared for this position.",
        );
      else eligible(s, partner, true, [other]);
    }
  }
  function validateOffer(t: Ticket, s: Seat) {
    if (!smartEnabled(b, t)) {
      check(!t.moves, "Smart coverage is off. Withdraw this plan or re-enable smart coverage.");
      trade(s, t.member, t.partner, t.other, t.direct);
      return;
    }
    const u = t.other ? find(t.other) : undefined;
    check(
      s.member === t.member && t.member !== t.partner && future(s, now) &&
      (t.kind === "Trade" ? u && u.member === t.partner && future(u, now) && !overlap(s, u) : !u) &&
      t.description === shift(s) + (u ? " for " + shift(u) : ""),
      "The shift changed or overlaps the return. Review the offer again.",
    );
    const first = smartCoverage(b, s, get(t.partner), true, t.other, t.id);
    const second = u ? smartCoverage(b, u, get(t.member), false, s.id, t.id) : [];
    check(first && second, "No qualified coverage for these shifts. Check availability, crew, drafts and pending requests.");
    const moves = [...first, ...second];
    check(
      !t.moves || JSON.stringify(t.moves) === JSON.stringify(moves),
      "Crew coverage changed. Withdraw this request and review a new offer.",
    );
    t.moves = moves;
  }
  // Evaluate both incoming shifts after removing only the exchanged assignments.
  function directBlock(t: Ticket, s: Seat) {
    const issues = [
      reason(b, get(t.partner), s, false, [t.other]),
      t.other && reason(b, get(t.member), find(t.other), false, [s.id]),
    ].filter(Boolean);
    return issues.length
      ? "Schedule unchanged. Resolve before approval · " + issues.join(" · ")
      : "";
  }
  function finishOffer(t: Ticket, s: Seat, automatic: boolean, actor: string) {
    check(
      isOffer(t.kind) && t.partner && t.member !== t.partner,
      "Both members must agree.",
    );
    validateOffer(t, s);
    const other = t.other ? find(t.other) : undefined;
    const checks: string[] = [];
    const sender = get(t.member);
    if (t.direct) {
      check(
        t.accepted?.some((a) => a.id === t.partner),
        "Wait for the member to say yes.",
      );
      check(t.kind !== "Trade" || other, "A trade requires a return shift.");
      check(
        t.description === shift(s) + (other ? " for " + shift(other) : ""),
        "The shift changed. Withdraw this request and review the new hours.",
      );
      const note = directBlock(t, s);
      if (note) {
        if (!automatic) throw Error(note);
        t.reviewNote = note;
        warnings.push(note);
        return;
      }
    }
    if (automatic) {
      if (sender.start > s.date || !qualified(sender, s.role))
        checks.push("Original member’s clearance or service needs review.");
      if (t.kind === "Trade" && !other)
        checks.push("No confirmed return shift.");
      if (other) {
        const destination = t.moves?.find((m) => m.after === sender.id);
        const issue = reason(b, sender, destination ? find(destination.seat) : other, !t.direct, [s.id]);
        if (issue)
          checks.push(sender.name + " · " + issue + " for the return shift.");
      }
    }
    const incoming = t.moves
      ? t.moves.map((m) => ({ ...find(m.seat), member: m.after }))
      : [
          { ...s, member: t.partner },
          ...(other ? [{ ...other, member: t.member }] : []),
        ];
    const changed = new Map(incoming.map((row) => [row.id, row]));
    const projected = {
      ...b,
      seats: b.seats.map((row) => changed.get(row.id) || row),
    };
    const participants = [t.member, ...incoming.map((row) => row.member)];
    const affected = projected.seats.filter((x) =>
      participants.includes(x.member),
    );
    const issues = flags(
      { ...projected, seats: affected },
      "2000-01-01",
      "2100-12-31",
    );
    for (const issue of issues)
      if (issue.slotIds.some((id) => changed.has(id)))
        checks.push(label(b, issue.employeeId) + " · " + issue.message);
    for (const [i, cap] of (b.plan?.limits || []).entries()) {
      if (!cap) continue;
      const used = usedMinutes(affected, cap);
      for (const row of incoming) {
        if (
          (used.get(row.member) || 0) > cap.hours * 60 + 1e-8 &&
          usedMinutes([row], cap).has(row.member)
        )
          checks.push(label(b, row.member) + " exceeds " + limitLabel(cap, i));
      }
    }
    for (const r of b.tickets) {
      if (r.id === t.id || !pending(r)) continue;
      if (changed.has(r.seat) || changed.has(r.other))
        checks.push("Another request involves the same shift.");
      if (
        r.kind === "Leave" &&
        incoming.some(
          (x) => x.member === r.member && r.dates.some((d) => touches(x, d)),
        )
      )
        checks.push("Pending leave overlaps an incoming assignment.");
    }
    if (checks.length) {
      const note = [...new Set(checks)].join(" ");
      if (automatic) {
        t.reviewNote = note;
        warnings.push("Manual review required · " + note);
        return;
      }
      if (t.moves) throw Error("Resolve before approving smart coverage · " + note);
      warnings.push("Review before approving · " + note);
    }
    t.state = "Approved";
    t.approval = {
      mode: automatic ? "automatic" : "manual",
      reviewer: actor,
      at: now,
    };
    delete t.reviewNote;
    if (automatic)
      changes.push(
        "Auto-approve " +
          t.kind.toLowerCase() +
          " · Both members agreed and all checks passed.",
      );
    for (const row of incoming) assign(find(row.id), row.member, t.kind);
  }
  if (c.action === "request") {
    const p = get(c.member),
      dates = [...new Set(c.dates)].sort();
    const t: Ticket = {
      id: next(b),
      member: p.id,
      kind: c.kind,
      partner: "",
      seat: "",
      other: "",
      dates: [],
      description: "",
      note: c.note,
      state: "Pending",
      created: now,
    };
    if (c.kind === "Leave") {
      check(
        leaveOptions(b).reasons.some((r) => r.enabled && r.name === c.type),
        "Choose a current leave reason.",
      );
      check(
        leaveReviewers(b, p.id).some((x) => x.id === c.partner),
        "Choose another officer to review.",
      );
      check(
        dates.length &&
          dates.every(
            (d) =>
              d >= today &&
              b.seats.some((s) => s.date === d && s.member === p.id),
          ),
        "Choose scheduled dates.",
      );
      check(
        !b.tickets.some(
          (r) =>
            r.kind === "Leave" &&
            r.member === p.id &&
            (pending(r) || r.state === "Approved") &&
            r.dates.some((d) => dates.includes(d)),
        ),
        "Leave already requested on that date.",
      );
      t.dates = dates;
      t.partner = c.partner;
      t.description = c.type + " · " + dates.join(", ");
    } else {
      const s = find(c.seat);
      check(future(s, now), "This shift has started.");
      check(
        !b.tickets.some(
          (r) =>
            pending(r) &&
            (r.kind === c.kind || (isOffer(r.kind) && isOffer(c.kind))) &&
            r.member === c.member &&
            r.seat === c.seat,
        ),
        "Already requested.",
      );
      t.dates = [s.date];
      t.seat = s.id;
      t.description = shift(s);
      if (isOffer(c.kind)) {
        check(!dates.length, "Choose one shift to offer.");
        check(
          c.kind !== "Giveaway" || !c.other,
          "A giveaway cannot include a return shift.",
        );
        t.direct = !!c.partner;
        trade(s, p.id, c.partner, c.other, t.direct);
        if (t.direct)
          changes.push(
            "Ask " +
              label(b, c.partner) +
              " in Requests. No assignment changes until both members agree and the schedule checks pass.",
          );
        if (!t.direct && b.smartOffers?.[c.kind]) {
          t.smart = true;
          changes.push("Smart " + c.kind + " · Qualified crew may move to cover this opening when approved.");
        }
        if (!c.partner && !(t.smart ? smartCount(b, s) : tradeRecipients(b, s).length))
          warnings.push(
            "No one currently qualifies. The offer will appear when a cleared member has full availability and meets the schedule rules.",
          );
        t.other = c.other;
        t.partner = c.partner;
        t.state = "Offered";
        if (c.other) t.description += " for " + shift(find(c.other));
      } else {
        check(openingChoices(b).includes(c.kind), openingLabels[c.kind] + " is off for openings.");
        const deadline = requestDeadline(b, s);
        check(!s.member, "This position is filled or closed.");
        check(!deadline || now < deadline, "Requests closed " + deadline.replace("T", " ") + " Central.");
        eligible(s, p.id, false);
      }
    }
    b.tickets.push(t);
    changes.push(
      c.kind +
        " · " +
        p.name +
        " · " +
        t.description +
        (isOffer(c.kind)
          ? " · Offer to " +
            (t.partner ? label(b, t.partner) : "anyone available and cleared")
          : c.kind === "Leave"
            ? " · Reviewer " + label(b, t.partner)
            : ""),
    );
  }
  if (c.action === "call") {
    const s = find(c.id);
    check(
      !s.member && future(s, now) && award(b, s, today) !== "early",
      "Choose an open position in the award window.",
    );
    const list = ranked(b, s, c.mode, today);
    for (const [i, p] of list.entries()) {
      if (
        b.tickets.some(
          (t) =>
            t.seat === s.id &&
            t.kind === "Call" &&
            t.member === p.employeeId &&
            pending(t),
        )
      )
        continue;
      b.tickets.push({
        id: next(b),
        member: p.employeeId,
        kind: "Call",
        dates: [s.date],
        description: shift(s),
        note: "Rank " + (i + 1),
        state: c.mode === "mandatory" ? "Pending" : "Offered",
        created: now,
        mode: c.mode,
        partner: "",
        seat: s.id,
        other: "",
      });
      changes.push(i + 1 + ". " + p.name + " · " + c.mode + " · " + shift(s));
    }
  }
  if (c.action === "respond") {
    const t = b.tickets.find((r) => r.id === c.id);
    check(t && pending(t), "Request already closed.");
    const reviewer = c.as === "admin",
      who = reviewer ? "Administrator" : get(c.as).name;
    const s = t.seat ? find(t.seat) : null;
    if (c.decision === "Withdraw") {
      check(
        c.as === t.member && t.kind !== "Call",
        "Only the requester can withdraw.",
      );
      t.state = "Withdrawn";
    } else if (
      t.state === "Return proposed" &&
      (c.decision === "Accept" || c.decision === "Pass")
    ) {
      check(
        t.kind === "Trade" && s && t.member === c.as && t.partner && t.other,
        "Only the person who offered the shift can review the return.",
      );
      if (c.decision === "Accept") {
        validateOffer(t, s);
        t.state = "Pending";
      } else t.state = "Declined";
    } else if (
      t.direct &&
      t.kind === "Trade" &&
      !t.other &&
      !c.returnSeat &&
      c.decision === "Accept"
    ) {
      check(
        t.state === "Offered" && s && c.as === t.partner,
        "Only the invited member can respond.",
      );
      trade(s, t.member, t.partner, "", true);
      t.state = "Awaiting return shift";
      changes.push(
        "Yes · Propose a return shift before this trade can be approved. Both assignments stay unchanged.",
      );
    } else if (c.decision === "Accept" || c.decision === "Pass") {
      let proposed = false;
      check(
        (t.state === "Offered" || t.state === "Awaiting return shift") &&
          s &&
          future(s, now),
        "This offer is no longer available.",
      );
      if (isOffer(t.kind)) {
        check(
          t.member !== c.as && !t.excluded?.includes(c.as) && (!t.partner || t.partner === c.as),
          "Choose the offered member.",
        );
        if (c.decision === "Pass")
          check(t.partner, "Only direct offers can be declined.");
        else {
          if (t.kind === "Trade" && !t.other) {
            check(c.returnSeat, "Select a return shift.");
            t.other = c.returnSeat;
            proposed = true;
            t.description += " for " + shift(find(c.returnSeat));
          } else
            check(
              !c.returnSeat,
              "The terms of an existing offer cannot be changed.",
            );
          t.partner = c.as;
          if (!smartEnabled(b, t)) delete t.smart;
          validateOffer(t, s);
        }
      } else {
        check(
          t.member === c.as && t.kind === "Call" && !s.member,
          "Choose your open offer.",
        );
        if (c.decision === "Accept") eligible(s, c.as, false);
      }
      t.state = proposed
        ? "Return proposed"
        : c.decision === "Accept"
          ? "Pending"
          : "Declined";
    } else {
      check(
        isOffer(t.kind)
          ? canReviewOffer(b, t, c.as)
          : reviewer ||
              (t.kind === "Leave" &&
                t.partner === c.as &&
                qualified(get(c.as), roles[0])),
        isOffer(t.kind) && t.state !== "Pending"
          ? "Wait for the member to accept."
          : "Only an authorized reviewer can decide.",
      );
      check(t.kind !== "Interest", "Interest alone cannot be awarded.");
      if (c.decision === "Deny") {
        t.state = "Denied";
        if (t.kind === "Giveaway" && t.partner) {
          // Keep the decision on the original ticket. A new round cannot inherit
          // an acceptance, proposed crew moves, or the identity of a denied member.
          if (b.immediate?.reopen && t.direct === false && s && s.member === t.member && future(s, now)) {
            const again: Ticket = {
              id: next(b), kind: "Giveaway", member: t.member, partner: "",
              seat: s.id, other: "", dates: [s.date], note: t.note,
              description: shift(s), state: "Offered", created: now,
              direct: false, smart: smartEnabled(b, t),
              excluded: [...new Set([...(t.excluded || []), t.partner])],
            };
            if (b.people.some((p) => canSeeTrade(b, again, p.id, now))) {
              t.reopenedAs = again.id;
              b.tickets.push(again);
            }
          }
          changes.push(t.reopenedAs
            ? "Keep this giveaway open for other eligible members. Only the denied member receives the decision if alerts are on."
            : "Close this giveaway. Both members receive the decision if alerts are on. The assignment stays unchanged.");
        }
      } else {
        check(t.state === "Pending", "Wait for the member to accept.");
        t.state = "Approved";
        if (t.kind === "Leave") {
          check(
            t.dates.every(
              (d) =>
                d >= today &&
                b.seats.some((u) => u.member === t.member && u.date === d),
            ),
            "The requested dates have changed.",
          );
          const release = b.seats.filter(
            (u) => u.member === t.member && t.dates.some((d) => touches(u, d)),
          );
          check(
            release.every((u) => future(u, now)),
            "A tour has started. Review it on the board first.",
          );
          for (const u of release) assign(u, "", "");
        } else if (s) {
          check(future(s, now), "The shift has started.");
          if (isOffer(t.kind)) {
            finishOffer(t, s, false, c.as);
          } else {
            check(!s.member, "Position already filled.");
            eligible(s, t.member, false);
            if (t.mode) {
              check(
                ranked(b, s, t.mode, today).some(
                  (p) => p.employeeId === t.member,
                ),
                "Recheck the call list.",
              );
              const p = get(t.member);
              p.ot += duration(s);
              if (t.mode === "mandatory") p.mandatory += duration(s);
              if (b.duty?.[p.id]) {
                const d = b.duty[p.id];
                if (t.mode === "mandatory") {
                  d.last = s.date;
                  d.consecutive++;
                } else d.consecutive = 0;
              }
            }
            assign(s, t.member, t.mode || "Pickup");
          }
        }
      }
    }
    if (
      isOffer(t.kind) &&
      c.decision === "Accept" &&
      s &&
      t.state !== "Awaiting return shift"
    ) {
      if (t.moves) changes.push(...t.moves.map((m) => "Proposed · " + moveText(b, m)));
      t.accepted = [...(t.accepted || []), { id: c.as, at: now }];
      if (t.state === "Pending") {
        if (groupFor(b, t.kind).automatic) finishOffer(t, s, true, "automatic");
        else if (t.direct) {
          const note = directBlock(t, s);
          if (note) {
            t.reviewNote = note;
            warnings.push(note);
          }
        }
        if (!t.approval) {
          changes.push("Send for review · " + approvalNames(b, t.kind, t));
          if (!reviewersFor(b, t.kind, t).length)
            warnings.push(
              "No independent reviewer. The schedule stays unchanged until an admin updates Setup / Approvals.",
            );
        }
      }
    }
    t.decided = now;
    t.by = t.approval?.mode === "automatic" ? "Automatic approval" : who;
    changes.push(
      who +
        " · " +
        t.state +
        " · " +
        t.kind +
        " · " +
        label(b, t.member) +
        " · " +
        t.description,
    );
  }
  if (c.action === "prefs") {
    const p = get(c.member);
    const mode = emailMode(b, p.id);
    check(mode === "Member choice" || c.email === p.email,
      "Your administrator controls shift email. Refresh your preferences.");
    if (mode === "Member choice") p.email = c.email;
    if (c.sms !== textOptIn(b, p.id) || c.sms !== p.sms) {
      b.textConsent ??= {};
      b.textConsent[p.id] = { on: c.sms, at: now };
    }
    p.sms = c.sms;
    check(
      !b.requirePush || c.push,
      "Push is required by the department. Refresh your reminder settings.",
    );
    // Preserve the member's own choice while the department policy is active.
    if (!b.requirePush) p.push = c.push;
    changes.push(
      p.name +
        " · Text alerts " +
        (p.sms ? "ON" : "OFF") +
        " · Push " +
        (b.requirePush ? "REQUIRED" : p.push ? "ON" : "OFF") +
        " · Email " +
        (mode === "Member choice" ? (p.email ? "ON" : "OFF") : mode) +
        " · No message is sent when you save these preferences.",
    );
  }
  if (c.action === "rules") {
    validateScheduleSafetyRules(c.value);
    check(
      c.value.awardDaysOut > c.value.completeByDaysOut,
      "Award window must start before the urgent deadline.",
    );
    for (const key of ["mandatory", "voluntary"] as const) {
      const order = c.value[key].priorityOrder;
      check(
        new Set(order).size === order.length,
        "Choose each priority only once.",
      );
    }
    b.rules = c.value;
    changes.push("Update scheduling rules and reminders.");
  }
  if (!changes.length && !warnings.length)
    warnings.push(
      "No matching changes. Check dates, existing positions and qualifications.",
    );
  return { board: b, changes, warnings };
}

export function textOptIn(b: Board, id: string) {
  return !!(
    b.textConsent?.[id]?.on &&
    b.people.some((p) => p.id === id && p.active && p.sms)
  );
}
export function reminderPreview(b: Board, member: string, now: string) {
  const admin = member === "admin";
  const person = b.people.find((x) => x.id === member && x.active);
  const items: { when: string; what: string; push: string; sms: string }[] = [];
  if (!admin && !person) return items;
  const upcoming = b.seats.filter((s) => future(s, now));
  const available = new Map<string, boolean>();
  for (const a of alertsFor(b)) {
    if (!a.enabled || (admin && a.kind !== "shift_request")) continue;
    function add(target: string, detail: string, dueDate = false) {
      const times = dueDate ? a.offsets.map(n => atOffset(target, n)).filter(t => t >= now) : previewTimes(a, target, now);
      for (const when of times) {
        items.push({
          when,
          sms: !a.sms
            ? "Text off"
            : admin
              ? "Text requires individual opt-in"
              : textOptIn(b, member)
                ? "Text selected · Opted in"
                : "Text blocked · No opt-in",
          what: [a.title, a.text, detail].filter(Boolean).join(" · "),
          push: !a.push
            ? "Push off"
            : admin
              ? "Admin push selected"
              : b.requirePush
                ? "Push required by department"
                : person?.push
                  ? "Push selected"
                  : "Push selected · Member opt-in off",
        });
      }
    }
    if (a.kind === "custom") {
      if (!a.members.length || a.members.includes(member)) add(a.target, "");
    } else if (a.kind === "acknowledgment") {
      if (b.notice.enabled && !b.notice.confirmed[member])
        add(a.target, b.notice.title);
    } else if (a.kind === "availability") {
      let start = monthStart(now);
      for (let i = 0; i < 14; i++) {
        const due = plus(
          start,
          Math.min(b.rules.availabilityDay, Number(monthEnd(start).slice(-2))) -
            1,
        );
        add(due + "T09:00", "Due " + due);
        start = plus(monthEnd(start), 1);
      }
    } else if (a.kind === "shift_request") {
      const dates = new Set<string>();
      for (const rule of a.requestDates ?? []) {
        for (const {due} of nextDates(rule, now, 55)) {
          if (dates.has(due)) continue;
          dates.add(due);
          add(due, "Requests due " + due.replace("T", " ") + " Central", true);
        }
      }
      for (const t of b.tickets.filter(
        (t) =>
          pending(t) &&
          ((admin && (!isOffer(t.kind) || canReviewOffer(b, t, member))) ||
            t.member === member ||
            canReviewOffer(b, t, member) ||
            canSeeTrade(b, t, member, now)) &&
          (t.kind === "Pickup" || isOffer(t.kind)),
      )) {
        const s = upcoming.find((s) => s.id === t.seat);
        if (s)
          add(
            s.date + "T" + s.startTime,
            label(b, t.member) + " · " + t.kind + " · " + shift(s),
          );
      }
    } else if (person) {
      for (const s of upcoming) {
        const start = s.date + "T" + s.startTime;
        if (a.kind === "assigned") {
          if (s.member === member) add(start, shift(s));
          continue;
        }
        if (s.member || !openingChoices(b).some((k) => k !== "Availability")) continue;
        const deadline = requestDeadline(b, s);
        if (deadline && deadline <= now) continue;
        // Shared due dates already get one preview, not one per open seat.
        if (a.kind === "request_deadline" && (!s.deadline || s.deadline !== deadline)) continue;
        if (!available.has(s.id))
          available.set(
            s.id,
            !b.tickets.some(
              (t) =>
                pending(t) &&
                t.member === member &&
                t.seat === s.id &&
                (t.kind === "Pickup" || t.kind === "Interest"),
            ) && !reason(b, person, s),
          );
        if (!available.get(s.id)) continue;
        const target = a.kind === "request_deadline" ? deadline : start;
        if (target) add(target, shift(s));
      }
    }
  }
  return items.sort((a, c) => a.when.localeCompare(c.when));
}
