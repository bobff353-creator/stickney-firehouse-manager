export const immediateRules = {
  award: ["Open shift awarded", "Tell the member who gets an open shift after approval or publication."],
  tradeInvite: ["Trade invitation", "Ask the selected member to respond and offer a return shift. Public trades go to eligible members."],
  tradeReturn: ["Return shift proposed", "Ask the original member to accept or decline the proposed day."],
  tradeReview: ["Trade ready for review", "Notify independent approvers once both members agree."],
  tradeDecision: ["Trade decision", "Tell both members when a trade is approved or denied."],
  giveawayInvite: ["Giveaway invitation", "Notify all eligible members for a public offer, or only the person selected for a private offer."],
  giveawayReview: ["Giveaway ready for review", "Notify independent approvers when someone accepts."],
  giveawayApproved: ["Giveaway approved", "Notify the original member and the person taking the shift."],
  giveawayDenied: ["Giveaway denied", "Notify the denied member. Tell the original member only if the offer closes, including private offers."],
} as const;
export type ImmediateKind = keyof typeof immediateRules;
export const immediateKinds = Object.keys(immediateRules) as ImmediateKind[];
export type ImmediatePolicy = Partial<Record<ImmediateKind | "enabled" | "reopen", boolean>>;
export const enabledFor = (p: ImmediatePolicy | undefined, kind: ImmediateKind) =>
  !!p?.enabled && p[kind] !== false;
export type ShiftEvent = {
  id: string;
  kind: ImmediateKind;
  at: string;
  title: string;
  detail: string;
  seat: string;
  ticket?: string;
  members: string[];
  admin: boolean;
};
export type InboxItem = Pick<ShiftEvent, "id" | "title" | "detail" | "at" | "kind" | "ticket"> & { admin: boolean };
