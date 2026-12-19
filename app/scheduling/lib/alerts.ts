import { requestDateSchema } from "./request-dates.ts";
import { z } from "zod";
import type { Board } from "./board.ts";

export const alertNames = {
  open_shift_blast: "Open shifts",
  shift_request: "Shift requests",
  request_deadline: "Request deadlines",
  assigned: "Assigned shifts",
  availability: "Availability due",
  acknowledgment: "Schedule acknowledgment",
  custom: "Custom reminder",
} as const;
export const audiences = {
  open_shift_blast:
    "Eligible, available members who have not requested the opening. Counts back from shift start.",
  shift_request:
    "Due dates appear for all active members. Pending request reminders for members and admins still count back from shift start.",
  request_deadline:
    "Eligible members who have not requested the opening. Counts back from the request cutoff.",
  assigned: "The assigned member. Counts back from shift start.",
  availability:
    "Active members. Counts back from the monthly due day in Rules at 09:00 Central.",
  acknowledgment:
    "Only members waiting to acknowledge the current message. Set a target date for follow-ups.",
  custom:
    "Choose who should see this reminder and the date and time to count back from.",
};
export const alertSchema = z.object({
  id: z.string().max(70),
  kind: z.enum([
    "open_shift_blast",
    "shift_request",
    "request_deadline",
    "assigned",
    "availability",
    "acknowledgment",
    "custom",
  ]),
  title: z.string().trim().min(1).max(90),
  text: z.string().trim().max(1000),
  push: z.boolean(),
  sms: z.boolean(),
  enabled: z.boolean(),
  offsets: z.array(z.number().int().min(0).max(525600)).max(64),
  target: z.string().max(16),
  requestDates: z.array(requestDateSchema).max(12).optional(),
  members: z.array(z.string().min(1).max(70)).max(500),
});
export type Alert = z.infer<typeof alertSchema>;
export function timing(n: number) {
  if (!n) return "Immediate";
  const [x, unit] =
    n % 10080 === 0
      ? [n / 10080, "week"]
      : n % 1440 === 0
        ? [n / 1440, "day"]
        : n % 60 === 0
          ? [n / 60, "hour"]
          : [n, "minute"];
  return x + " " + unit + (x === 1 ? "" : "s");
}
export function timings(a: Alert) {
  return a.offsets
    .map((n) =>
      !n &&
      (a.kind === "custom" ||
        a.kind === "acknowledgment" ||
        a.kind === "availability")
        ? "At target"
        : timing(n),
    )
    .join(", ");
}
export function blankAlert(kind: Alert["kind"]): Alert {
  return {
    id: kind === "custom" ? "" : kind,
    kind,
    title: alertNames[kind],
    text: "",
    push: false,
    sms: false,
    enabled: true,
    offsets: [0],
    target: "",
    members: [],
  };
}
export function alertsFor(b: Board): Alert[] {
  if (b.alerts) return b.alerts;
  return (Object.keys(alertNames) as Alert["kind"][])
    .filter((k) => k !== "custom")
    .map((k) => {
      const a = blankAlert(k);
      if (
        k === "open_shift_blast" ||
        k === "shift_request" ||
        k === "request_deadline"
      ) {
        a.offsets = [
          ...new Set(
            b.rules[k].map((v) =>
              v === "immediate"
                ? 0
                : Number(v.split(" ")[0]) * (v.includes("day") ? 1440 : 60),
            ),
          ),
        ];
        a.enabled = !!a.offsets.length;
      } else if (k === "assigned")
        a.offsets = [Math.round(b.rules.reminderHours * 60)];
      else a.enabled = false;
      return a;
    });
}
export function dated(a: Alert) {
  return a.kind === "custom" || a.kind === "acknowledgment";
}
export function atOffset(target: string, n: number) {
  return new Date(Date.parse(target + "Z") - n * 60000)
    .toISOString()
    .slice(0, 16);
}
export function previewTimes(a: Alert, target: string, now: string) {
  return a.offsets
    .map((n) =>
      !n && !dated(a) && a.kind !== "availability"
        ? "At change"
        : atOffset(target, n),
    )
    .filter((x) => x === "At change" || x >= now);
}
