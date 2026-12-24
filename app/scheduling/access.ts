import {
  canSeeTrade,
  smartCoverage,
  smartEnabled,
  smartCount,
  returnOptions,
  future,
  tradeRecipients,
  directRecipients,
  type Board,
  type Ticket,
  type Seat,
  type Person,
} from "./lib/board.ts";
import { canReviewOffer } from "./lib/approval-policy.ts";
import { studioApply, type StudioCmd } from "./lib/studio.ts";
import { seatChange } from "./store.ts";
export type Viewer = { admin: boolean; setup: boolean; id: string };
export class Denied extends Error {}
export function gated(b: Board, id: string) {
  return !!b.notice.enabled && !b.notice.confirmed[id];
}
export function authorize(b: Board, c: StudioCmd, user: Viewer) {
  const { id, admin, setup } = user;
  const deny = (): never => {
    throw new Denied("This change is not permitted for your account.");
  };
  if (!c || typeof c.action !== "string") deny();
  if (
    [
      "availability",
      "cancelAvailability",
      "request",
      "openingAvailability",
      "confirm",
      "readUpdate",
      "prefs",
    ].includes(c.action)
  ) {
    if (!id || !("member" in c) || c.member !== id) {
      if (!admin || !["availability", "cancelAvailability"].includes(c.action))
        deny();
    }
  } else if (c.action === "respond") {
    const t = b.tickets.find((x) => x.id === c.id);
    if (!t) return deny();
    if (c.as === "admin") {
      if (
        !admin ||
        !["Approve", "Deny"].includes(c.decision) ||
        (!!id && ([t.partner, t.member].includes(id) || t.moves?.some((m) => m.after === id)))
      )
        deny();
    } else if (!id || id !== c.as) deny();
  } else {
    if (!admin) deny();
    if (
      !setup &&
      ![
        "seat",
        "clear",
        "split",
        "move",
        "remove",
        "dropTour",
        "call",
        "publish",
        "discard",
        "fill",
        "deadline",
      ].includes(c.action)
    )
      deny();
    if (c.action === "person") {
      const p = b.people.find((p) => p.id === c.value?.id);
      const fixed: (keyof Person)[] = [
        "id",
        "name",
        "rank",
        "driverStatus",
        "actingOfficerEligible",
        "start",
        "active",
        "email",
        "sms",
        "push",
        "ot",
        "mandatory",
      ];
      if (!p || fixed.some((k) => p[k] !== c.value[k])) deny();
    }
  }
  if (
    gated(b, id) &&
    c.action !== "confirm" &&
    (!admin ||
      ("member" in c && c.member === id) ||
      (c.action === "respond" && c.as !== "admin"))
  )
    deny();
}
function protectedHistory(s: Seat, now: string) {
  return s.date + "T" + s.startTime <= now;
}
export function evaluate(b: Board, c: StudioCmd, user: Viewer, now: string) {
  authorize(b, c, user);
  const r = studioApply(b, c, now);
  const after = new Map(r.board.seats.map((s) => [s.id, s]));
  const before = new Map(b.seats.map((s) => [s.id, s]));
  for (const s of b.seats)
    if (protectedHistory(s, now) && seatChange(s, after.get(s.id)))
      throw Error(
        "Started shifts are protected. Use Daily Log for actual staffing.",
      );
  for (const s of r.board.seats)
    if (
      protectedHistory(s, now) &&
      (!before.has(s.id) || seatChange(s, before.get(s.id)))
    )
      throw Error("Cannot publish a position in the past.");
  if (
    c.action !== "discard" &&
    r.board.draft?.rows.some(
      (x) =>
        (x.before && protectedHistory(x.before, now)) ||
        (x.after && protectedHistory(x.after, now)),
    ) &&
    [
      "seat",
      "move",
      "remove",
      "clear",
      "clearEnded",
      "month",
      "split",
      "build",
      "fill",
      "dropTour",
      "deadline",
    ].includes(c.action)
  )
    throw Error(
      "A position has already started. Check the dates or undo the expired draft change.",
    );
  return r;
}
export function project(b: Board, user: Viewer, now: string): Board {
  if (user.admin) return { ...b, shiftEvents: undefined };
  const id = user.id,
    own = b.people.find((x) => x.id === id);
  if (!own) throw new Denied();
  const locked = gated(b, id);
  const tickets = locked
    ? []
    : b.tickets.filter(
        (t: Ticket) =>
          t.member === id ||
          t.partner === id ||
          canReviewOffer(b, t, id) ||
          canSeeTrade(b, t, id, now),
      );
  const smartCounts: Board["smartCounts"] = {};
  const smartViews: Board["smartViews"] = {};
  for (const t of tickets) {
    if (t.state !== "Offered" || !smartEnabled(b, t) || t.member === id) continue;
    const s = b.seats.find((row) => row.id === t.seat);
    if (!s) continue;
    const moves = smartCoverage(b, s, own, true, "", t.id);
    if (moves) smartViews[t.id] = {
      moves,
      returns: t.kind === "Trade"
        ? returnOptions(b, s, id, now, false, t).map((x) => x.id)
        : [],
    };
  }
  const eligible: Record<string, string[]> = {};
  const cleared: Record<string, string[]> = {};
  if (!locked) {
    const days = new Map<string, Board>();
    for (const s of b.seats)
      if (s.member === id && future(s, now)) {
        let local = days.get(s.date);
        if (!local) {
          local = b.plan?.limits?.some(Boolean)
            ? b
            : {
                ...b,
                seats: b.seats.filter(
                  (q) =>
                    Math.abs(Date.parse(q.date) - Date.parse(s.date)) <=
                    86400000,
                ),
                availability: b.availability.filter(
                  (a) =>
                    Math.abs(
                      Date.parse(a.availabilityDate) - Date.parse(s.date),
                    ) <= 86400000,
                ),
              };
          days.set(s.date, local);
        }
        if (b.smartOffers?.Trade || b.smartOffers?.Giveaway)
          smartCounts[s.id] = smartCount(local, s);
        eligible[s.id] = tradeRecipients(local, s).map((p) => p.id);
        cleared[s.id] = directRecipients(local, s).map((p) => p.id);
      }
  }
  return {
    counter: 0,
    eligible,
    cleared,
    smartCounts,
    smartViews,
    smartOffers: b.smartOffers,
    openingOptions: b.openingOptions,
    immediate: b.immediate,
    shiftEmail: b.shiftEmail && { mode: b.shiftEmail.mode, overrides:
      b.shiftEmail.overrides[id] ? { [id]: b.shiftEmail.overrides[id] } : {} },
    profileEmailReady: b.profileEmailReady && { [id]: !!b.profileEmailReady[id] },
    notice: { ...b.notice, confirmed: { [id]: b.notice.confirmed[id] } },
    rules: b.rules,
    requirePush: !!b.requirePush,
    people: locked
      ? [own]
      : b.people.map((p) =>
          p.id === id
            ? p
            : {
                ...p,
                start: "",
                lastDay: undefined,
                qualifiers: undefined,
                ot: 0,
                mandatory: 0,
                email: false,
                push: false,
                sms: false,
              },
        ),
    patterns: locked ? [] : b.patterns,
    crews: [],
    seats: locked
      ? []
      : b.seats.map((s) => ({
          ...s,
          note: "",
          source: undefined,
          key: undefined,
        })),
    tickets: tickets.map(t => ({ ...t, excluded: undefined, reopenedAs: undefined })),
    availability: locked
      ? []
      : b.availability.filter((a) => a.employeeId === id),
    updates: locked ? [] : b.updates?.filter((x) => x.member === id),
    approvals: b.approvals,
    leavePolicy: b.leavePolicy,
    plan: b.plan ? { ...b.plan, worked: {} } : undefined,
    textConsent: b.textConsent?.[id] ? { [id]: b.textConsent[id] } : {},
    alerts: locked
      ? []
      : b.alerts
          ?.filter(
            (a) => a.enabled && (!a.members?.length || a.members.includes(id)),
          )
          .map((a) => ({ ...a, members: a.members?.filter((x) => x === id) })),
  };
}
