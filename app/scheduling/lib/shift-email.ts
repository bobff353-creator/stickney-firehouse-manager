import type { Board, Person } from "./board.ts";

export const emailModes = ["Off", "Member choice", "Required"] as const;
export type EmailMode = typeof emailModes[number];
export type ShiftEmail = { mode: EmailMode; overrides: Record<string, EmailMode> };

export function emailMode(b: Board, id: string): EmailMode {
  return b.shiftEmail?.overrides[id] ?? b.shiftEmail?.mode ?? "Off";
}

export function receivesEmail(b: Board, p: Person) {
  const mode = emailMode(b, p.id);
  return p.active && (mode === "Required" || (mode === "Member choice" && p.email));
}
