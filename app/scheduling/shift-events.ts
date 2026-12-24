import { canSeeTrade, future, label, shift, type Board, type Seat, type Ticket } from "./lib/board.ts";
import { canReviewOffer, isOffer, reviewersFor } from "./lib/approval-policy.ts";
import { enabledFor, type ImmediateKind, type InboxItem, type ShiftEvent } from "./lib/immediate.ts";

// Compare published seats and saved ticket transitions. Never notify from a preview or draft.
export function shiftEvents(before: Board, after: Board, now: string, version: number) {
  if (!after.immediate?.enabled) return [];
  const events: ShiftEvent[] = [];
  const seats = new Map(after.seats.map(s => [s.id, s]));
  const oldSeats = new Map(before.seats.map(s => [s.id, s]));
  const handled = new Set<string>();
  const previous = new Map(before.tickets.map(t => [t.id, t]));
  const reopened = new Set(after.tickets.map(t => t.reopenedAs).filter(Boolean));
  function emit(kind: ImmediateKind, title: string, seat: string, members: string[], t?: Ticket,
    admin = false, personal?: ShiftEvent["personal"], original?: Seat) {
    const s = original || seats.get(seat);
    if (!enabledFor(after.immediate, kind) || !s || !future(s, now)) return;
    const recipients = [...new Set(members.filter(id => after.people.some(p => p.active && p.id === id)))];
    if (!recipients.length && !admin) return;
    // A delayed approval should never describe an assignment replaced by a later edit.
    const assignments = t?.state === "Approved"
      ? [...new Set([t.seat, t.other, ...(t.moves || []).map(m => m.seat)])].flatMap(id => {
          const row = seats.get(id);
          return row ? [{ seat: id, member: row.member, shift: shift(row) }] : [];
        }) : undefined;
    events.push({
      id: version + "-" + events.length, kind, title, seat, at: now,
      detail: shift(s) + (t?.other && seats.has(t.other) ? " for " + shift(seats.get(t.other)!) : ""),
      members: recipients, admin, ticket: t?.id, personal, assignments,
      expires: original ? original.date + "T" + original.startTime : undefined,
    });
  }
  for (const t of after.tickets) {
    const prior = previous.get(t.id);
    if (prior?.state === t.state) continue;
    const seat = seats.get(t.seat);
    const original = oldSeats.get(t.seat);
    if (t.kind === "Pickup" || t.kind === "Call") {
      if (t.state === "Denied") {
        emit("pickupDenied", "Your shift request was denied", t.seat, [t.member], t);
      } else if (t.state === "Cancelled" && prior?.state === "Pending" && seat?.member !== t.member) {
        const filled = !!seat?.member && !!original && shift(seat) === shift(original);
        emit(filled ? "pickupLost" : "pickupCancelled",
          filled ? "Another member got the shift you requested" : "Schedule changed. Your shift request was cancelled",
          t.seat, [t.member], t, false, undefined, original);
      }
      continue;
    }
    if (!isOffer(t.kind)) continue;
    const trade = t.kind === "Trade";
    const giver = label(after, t.member);
    if (t.state === "Offered" && !reopened.has(t.id)) {
      const audience = after.people.filter(p => canSeeTrade(after, t, p.id, now)).map(p => p.id);
      emit(trade ? "tradeInvite" : "giveawayInvite",
        trade ? giver + (t.other ? " offered a trade" : " wants to trade. Choose a return shift")
          : giver + " offered a shift", t.seat, audience, t);
    } else if (t.state === "Awaiting return shift") {
      emit("tradeInterested", label(after, t.partner) + " said yes and still needs to propose a return shift", t.seat, [t.member], t);
    } else if (t.state === "Return proposed") {
      emit("tradeReturn", label(after, t.partner) + " proposed a return shift", t.seat, [t.member], t);
    } else if (t.state === "Pending") {
      emit(trade ? "tradePending" : "giveawayPending",
        trade ? "Trade agreed. Keep your current shift until approval" : "Giveaway accepted. Waiting for approval",
        t.seat, [t.member, t.partner], t);
      const reviewers = reviewersFor(after, t.kind, t).map(p => p.id);
      emit(trade ? "tradeReview" : "giveawayReview",
        trade ? "Trade agreed. Review both shifts" : "Giveaway accepted. Review the request",
        t.seat, reviewers.filter(id => id !== "admin"), t, reviewers.includes("admin"));
    } else if (t.state === "Declined") {
      const returnDeclined = prior?.state === "Return proposed";
      const who = returnDeclined ? t.member : t.partner;
      emit(trade ? "tradeDeclined" : "giveawayDeclined",
        label(after, who) + " declined " + (returnDeclined ? "your return shift" : trade ? "your trade" : "your giveaway"),
        t.seat, [returnDeclined ? t.partner : t.member], t);
    } else if (t.state === "Withdrawn") {
      emit(trade ? "tradeWithdrawn" : "giveawayWithdrawn", giver + " withdrew the " + t.kind.toLowerCase(),
        t.seat, [t.partner], t);
    } else if (t.state === "Cancelled") {
      emit(trade ? "tradeCancelled" : "giveawayCancelled", "Schedule changed. Your " + t.kind.toLowerCase() + " was cancelled",
        t.seat, [t.member, t.partner], t, false, undefined, original);
    } else if (t.state === "Approved" && seat) {
      const incoming = (member: string, fallback: string) =>
        seats.get(t.moves?.find(move => move.after === member)?.seat || fallback);
      const assigned = incoming(t.partner, t.seat);
      const returned = trade && incoming(t.member, t.other);
      if (!assigned || assigned.member !== t.partner || (trade && (!returned || returned.member !== t.member))) continue;
      handled.add(t.member + ":" + t.seat);
      handled.add(t.partner + ":" + assigned.id);
      if (returned) {
        handled.add(t.member + ":" + returned.id);
        handled.add(t.partner + ":" + t.other);
      }
      const covered = (member: string) => label(after, member) + " covers your shift";
      emit(trade ? "tradeApproved" : "giveawayApproved", t.kind + " approved", t.seat,
        [t.member, t.partner], t, false, {
          [t.member]: returned
            ? { title: "Trade approved. " + covered(seat.member), detail: "You now work " + shift(returned) + ". Covered for you · " + shift(seat) }
            : { title: "Giveaway approved. " + covered(seat.member), detail: shift(seat) },
          [t.partner]: {
            title: trade ? "Trade approved. " + covered(seats.get(t.other)?.member || t.member)
              : "Giveaway approved. You got the shift from " + giver,
            detail: "You now work " + shift(assigned) +
              (trade && seats.has(t.other) ? ". Covered for you · " + shift(seats.get(t.other)!) : ""),
          },
        });
    } else if (t.state === "Denied") {
      emit(trade ? "tradeDenied" : "giveawayDenied",
        trade ? "Trade denied. Keep your current shift" : "Giveaway denied. The original assignment stands",
        t.seat, t.reopenedAs ? [t.partner] : [t.member, t.partner], t);
    }
  }
  const moveKey = (row: Seat) => [row.member, row.date, row.startTime, row.endTime].join("|");
  const moved = new Set<string>();
  for (const s of after.seats) {
    const old = oldSeats.get(s.id);
    if (!s.member || handled.has(s.member + ":" + s.id)) continue;
    if (!old?.member) emit("award", "You were awarded an open shift", s.id, [s.member]);
    else if (old.member !== s.member || shift(old) !== shift(s)) {
      moved.add(moveKey(s));
      emit("assignmentChanged", "Your assignment changed. You now work this shift", s.id, [s.member]);
    }
  }
  for (const old of before.seats) {
    if (old.member && seats.get(old.id)?.member !== old.member && !handled.has(old.member + ":" + old.id) &&
        !moved.has(moveKey(old)))
      emit("assignmentChanged", "You no longer work this position", old.id, [old.member], undefined, false, undefined, old);
  }
  return events;
}

export function visibleEvent(b: Board, event: ShiftEvent, member: string, admin: boolean, now: string): InboxItem | undefined {
  const { id, at, kind, ticket } = event;
  const { title, detail } = event.personal?.[member] || event;
  const t = ticket ? b.tickets.find(r => r.id === ticket) : undefined;
  const reviewer = kind === "tradeReview" || kind === "giveawayReview";
  const personal = !!member && event.members.includes(member) && b.people.some(p => p.id === member && p.active);
  const adminReview = !!(reviewer && admin && event.admin && t && canReviewOffer(b,t,"admin") &&
    (!member || (![t.member,t.partner].includes(member) && !t.moves?.some(m => m.after === member))));
  if (!personal && !adminReview) return;
  const s = b.seats.find(r => r.id === event.seat);
  if (event.assignments?.some(expected => {
    const current = b.seats.find(row => row.id === expected.seat);
    return !current || current.member !== expected.member || shift(current) !== expected.shift;
  })) return;
  if (event.expires ? event.expires <= now : !s || !future(s,now)) return;
  if ((kind === "award" || (kind === "assignmentChanged" && !event.expires)) &&
      (s?.member !== member || shift(s) !== event.detail)) return;
  if (kind === "assignmentChanged" && event.expires && s?.member === member) return;
  if ((kind === "tradePending" || kind === "giveawayPending") && t?.state !== "Pending") return;
  if (kind === "tradeInterested" && t?.state !== "Awaiting return shift") return;
  if (reviewer && !adminReview && !(t && canReviewOffer(b,t,member))) return;
  if (kind === "tradeInvite" || kind === "giveawayInvite") {
    // A denial can keep the original invitation in other eligible members'
    // inboxes without broadcasting the denial or sending a second push.
    let offer = t;
    const seen = new Set<string>();
    while (offer?.reopenedAs && !seen.has(offer.id)) {
      seen.add(offer.id);
      const next = offer.reopenedAs;
      offer = b.tickets.find(r => r.id === next);
    }
    if (!offer) return;
    const awaiting = kind === "tradeInvite" && offer.state === "Awaiting return shift" && offer.partner === member;
    if (!awaiting && !canSeeTrade(b,offer,member,now)) return;
    return {id, title, detail, at, kind, ticket: offer.id, admin: false};
  }
  if (kind === "tradeReturn" && t?.state !== "Return proposed") return;
  return {id, title, detail, at, kind, ticket, admin: adminReview};
}

export function inbox(b: Board, member: string, admin: boolean, now: string) {
  if (b.notice.enabled && !b.notice.confirmed[member] && !admin) return [];
  return (b.shiftEvents || []).flatMap(e => {
    const item = visibleEvent(b,e,member,admin,now);
    return item ? [item] : [];
  });
}
