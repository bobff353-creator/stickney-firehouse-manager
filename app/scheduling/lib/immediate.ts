export const immediateRules = {
  award: ["Open shift awarded", "Tell the person assigned to a new or open position when the assignment is saved or published."],
  pickupDenied: ["Pickup denied", "Tell the applicant when a reviewer denies their request."],
  pickupLost: ["Awarded to someone else", "Tell other applicants when another member gets the opening."],
  pickupCancelled: ["Pickup cancelled", "Tell the applicant when a schedule edit closes their request."],
  assignmentChanged: ["Assignment changed", "Tell members who gain, lose or change a position through reassignment, including crew moves."],
  giveawayInvite: ["Giveaway invitation", "Notify eligible members for a public offer or just the person selected for a private offer."],
  giveawayPending: ["Giveaway accepted · awaiting approval", "Tell both members someone accepted. The original member still has the shift."],
  giveawayReview: ["Giveaway ready for review", "Ask independent approvers to review the accepted giveaway."],
  giveawayApproved: ["Giveaway approved", "Tell the original member who covered the shift and the recipient which shift they now work."],
  giveawayDenied: ["Giveaway denied", "Tell the denied member. Tell the original member only if the offer closes, including private offers."],
  giveawayDeclined: ["Giveaway declined", "Tell the original member when the invited person passes."],
  giveawayWithdrawn: ["Giveaway withdrawn", "Tell the invited or accepting member when the owner withdraws the offer."],
  giveawayCancelled: ["Giveaway cancelled", "Tell the owner and any invited or accepting member when a schedule change cancels the offer."],
  tradeInvite: ["Trade invitation", "Ask the selected member to respond. Public trades go to eligible members."],
  tradeInterested: ["Waiting for a return shift", "Tell the requester when the invited person says yes but still needs to choose a shift."],
  tradeReturn: ["Return shift proposed", "Ask the requester to accept or decline the proposed shift."],
  tradePending: ["Trade agreed · awaiting approval", "Tell both members they agreed. They keep their current shifts until approval."],
  tradeReview: ["Trade ready for review", "Ask independent approvers to review both shifts once the members agree."],
  tradeApproved: ["Trade approved", "Tell each member which shift they now work and who covers their original shift."],
  tradeDenied: ["Trade denied", "Tell both members a reviewer denied the trade. Assignments stay the same."],
  tradeDeclined: ["Trade declined", "Tell the other member when someone declines the invitation or the proposed return shift."],
  tradeWithdrawn: ["Trade withdrawn", "Tell the invited or responding member when the requester withdraws the trade."],
  tradeCancelled: ["Trade cancelled", "Tell the requester and any trade partner when a schedule change cancels the trade."],
} as const;
export type ImmediateKind = keyof typeof immediateRules;
export const immediateKinds = Object.keys(immediateRules) as ImmediateKind[];
// Saved decisions and the former shared decision switch still apply after upgrade.
type EventKind = ImmediateKind | "tradeDecision";
export type ImmediatePolicy = Partial<Record<EventKind | "enabled" | "reopen", boolean>>;
export const enabledFor = (p: ImmediatePolicy | undefined, kind: EventKind) =>
  !!p?.enabled && (p[kind] ?? (kind === "tradeApproved" || kind === "tradeDenied" ? p.tradeDecision : true)) !== false;
export type ShiftEvent = {
  id: string;
  kind: EventKind;
  expires?: string;
  assignments?: { seat: string; member: string; shift: string }[];
  personal?: Record<string, { title: string; detail: string }>;
  at: string;
  title: string;
  detail: string;
  seat: string;
  ticket?: string;
  members: string[];
  admin: boolean;
};
export type InboxItem = Pick<ShiftEvent, "id" | "title" | "detail" | "at" | "kind" | "ticket"> & { admin: boolean };
