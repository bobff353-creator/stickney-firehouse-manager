import { z } from "zod";
export const requestLabels = {
  Trade: "Trade request",
  Giveaway: "Shift giveaway",
  Pickup: "Open shift requested",
  Interest: "Interest in a shift",
  Leave: "Time off requested",
  reply: "Trade or giveaway reply",
  approved: "Trade or giveaway approved",
  filled: "Open shift filled",
  closed: "Request denied or withdrawn",
  urgent: "Any activity within 12 hours",
} as const;
export type RequestKind = keyof typeof requestLabels;
export const requestKinds = Object.keys(requestLabels) as RequestKind[];
const choices = z
  .array(z.enum(Object.keys(requestLabels) as [RequestKind, ...RequestKind[]]))
  .max(requestKinds.length)
  .refine((list) => new Set(list).size === list.length);
export const requestOptions = z
  .object({ push: choices, text: choices })
  .strict();
export type RequestOptions = z.infer<typeof requestOptions>;
export const emptyOptions = (): RequestOptions => ({ push: [], text: [] });
export type RequestSettings = {
  options: RequestOptions;
  version: string;
  pushConfigured: boolean;
  devices: number;
  textConfigured: boolean;
  consent: boolean;
  mobile: boolean;
  last?: string;
};
