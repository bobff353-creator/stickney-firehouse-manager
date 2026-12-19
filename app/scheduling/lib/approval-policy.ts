import { z } from "zod";
import type { Board, Ticket } from "./board.ts";
const group = z.object({
  automatic: z.boolean(),
  admin: z.boolean(),
  reviewers: z.array(z.string().min(1).max(70)).max(500),
});
export const approvalSchema = z.object({ Trade: group, Giveaway: group });
export type ApprovalPolicy = z.infer<typeof approvalSchema>;
export type OfferKind = keyof ApprovalPolicy;
export const offerKinds = ["Trade", "Giveaway"] as const;
export const approvalDefault: ApprovalPolicy = {
  Trade: { automatic: false, admin: true, reviewers: [] },
  Giveaway: { automatic: false, admin: true, reviewers: [] },
};
export function isOffer(kind: string): kind is OfferKind {
  return kind === "Trade" || kind === "Giveaway";
}
export function groupFor(b: Board, kind: OfferKind) {
  return (b.approvals || approvalDefault)[kind];
}
export function reviewersFor(b: Board, kind: OfferKind, t?: Ticket) {
  const policy = groupFor(b, kind);
  return [
    ...(policy.admin ? [{ id: "admin", name: "Schedule admin" }] : []),
    ...b.people.filter(
      (x) =>
        x.active &&
        policy.reviewers.includes(x.id) &&
        x.id !== t?.member &&
        x.id !== t?.partner &&
        !t?.moves?.some((m) => m.after === x.id),
    ),
  ].map((x) => ({ id: x.id, name: x.name }));
}
export function approvalNames(b: Board, kind: OfferKind, t?: Ticket) {
  return (
    reviewersFor(b, kind, t)
      .map((x) => x.name)
      .join(", ") || "No independent reviewer. Update Setup / Approvals."
  );
}
export function canReviewOffer(b: Board, t: Ticket, as: string) {
  return (
    isOffer(t.kind) &&
    t.state === "Pending" &&
    reviewersFor(b, t.kind, t).some((x) => x.id === as)
  );
}
