import { canSeeTrade, future, label, shift, type Board, type Ticket } from "./lib/board.ts";
import { canReviewOffer, isOffer, reviewersFor } from "./lib/approval-policy.ts";
import { enabledFor, type ImmediateKind, type InboxItem, type ShiftEvent } from "./lib/immediate.ts";

// Compare published seats and saved ticket transitions. Never notify from a preview or draft.
export function shiftEvents(before: Board, after: Board, now: string, version: number) {
  if (!after.immediate?.enabled) return [];
  const events: ShiftEvent[] = [];
  const seats = new Map(after.seats.map(s => [s.id, s]));
  const previous = new Map(before.tickets.map(t => [t.id, t]));
  const reopened = new Set(after.tickets.map(t => t.reopenedAs).filter(Boolean));
  function emit(kind: ImmediateKind, title: string, seat: string, members: string[], t?: Ticket, admin = false) {
    const s = seats.get(seat);
    if (!enabledFor(after.immediate, kind) || !s || !future(s, now)) return;
    const recipients = [...new Set(members.filter(id => after.people.some(p => p.active && p.id === id)))];
    if (!recipients.length && !admin) return;
    events.push({
      id: version + "-" + events.length, kind, title, seat, at: now,
      detail: shift(s) + (t?.other && seats.has(t.other) ? " for " + shift(seats.get(t.other)!) : ""),
      members: recipients, admin, ticket: t?.id,
    });
  }
  for (const t of after.tickets) {
    if (!isOffer(t.kind) || previous.get(t.id)?.state === t.state) continue;
    const trade = t.kind === "Trade";
    const giver = label(after, t.member);
    if (t.state === "Offered" && !reopened.has(t.id)) {
      const audience = after.people.filter(p => canSeeTrade(after, t, p.id, now)).map(p => p.id);
      emit(trade ? "tradeInvite" : "giveawayInvite",
        trade ? giver + (t.other ? " offered a trade" : " wants to trade. Choose a return shift")
          : giver + " offered a shift", t.seat, audience, t);
    } else if (t.state === "Return proposed") {
      emit("tradeReturn", label(after, t.partner) + " proposed a return shift", t.seat, [t.member], t);
    } else if (t.state === "Pending") {
      const reviewers = reviewersFor(after, t.kind, t).map(p => p.id);
      emit(trade ? "tradeReview" : "giveawayReview",
        trade ? "Trade agreed. Review both shifts" : "Giveaway accepted. Review the request",
        t.seat, reviewers.filter(id => id !== "admin"), t, reviewers.includes("admin"));
    } else if (t.state === "Approved" || t.state === "Denied") {
      const approved = t.state === "Approved";
      const kind = trade ? "tradeDecision" : approved ? "giveawayApproved" : "giveawayDenied";
      emit(kind, t.kind + (approved ? " approved" : " denied"), t.seat,
        t.reopenedAs ? [t.partner] : [t.member, t.partner], t);
    }
  }
  const oldSeats = new Map(before.seats.map(s => [s.id, s]));
  for (const s of after.seats) {
    const old = oldSeats.get(s.id);
    if (s.member && old && !old.member)
      emit("award", "You were awarded an open shift", s.id, [s.member]);
  }
  return events;
}

export function visibleEvent(b: Board, event: ShiftEvent, member: string, admin: boolean, now: string): InboxItem | undefined {
  const { id, title, detail, at, kind, ticket } = event;
  const t = ticket ? b.tickets.find(r => r.id === ticket) : undefined;
  const reviewer = kind === "tradeReview" || kind === "giveawayReview";
  const personal = !!member && event.members.includes(member) && b.people.some(p => p.id === member && p.active);
  const adminReview = !!(reviewer && admin && event.admin && t && canReviewOffer(b,t,"admin") &&
    (!member || (![t.member,t.partner].includes(member) && !t.moves?.some(m => m.after === member))));
  if (!personal && !adminReview) return;
  const s = b.seats.find(r => r.id === event.seat);
  if (!s || !future(s,now)) return;
  if (kind === "award" && s.member !== member) return;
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
