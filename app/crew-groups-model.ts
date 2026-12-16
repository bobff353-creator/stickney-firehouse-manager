import { z } from "zod";
export const crewTopics = [
  ["vehicle", "Vehicle maintenance"],
  ["ems", "EMS"],
  ["tools", "Tools"],
  ["radios", "Radios"],
  ["airpacks", "Airpacks"],
  ["gear", "Gear"],
  ["other", "Other equipment"],
] as const;
export const crewEvents = [
  ["deficiency", "Deficiencies / write-ups"],
  ["overdue", "Past due checks, repairs & service"],
  ["repair", "Repair progress & verification"],
  ["check", "Completed apparatus checks"],
  ["inventory", "Items added, replaced, moved or removed"],
] as const;
export const crewActions = [
  ["progress", "Add progress notes"],
  ["scheduled", "Schedule repair"],
  ["repaired", "Report repaired · crew verifies"],
  ["replaced", "Record a saved replacement"],
  ["out_of_service", "Take an item out of service"],
  ["retired", "Remove an item from active inventory"],
] as const;
const id = z.string().uuid();
const events = z
  .array(z.enum(["deficiency", "overdue", "repair", "check", "inventory"]))
  .max(5);
export const crewCommand = z.discriminatedUnion("action", [
  z.object({action:z.literal('verify_email')}),
  z.object({
    action: z.literal("group"),
    id: id.nullable(),
    version: z.number().int().positive().nullable(),
    name: z.string().trim().min(1).max(80),
    topics: z
      .array(
        z.enum([
          "vehicle",
          "ems",
          "tools",
          "radios",
          "airpacks",
          "gear",
          "other",
        ]),
      )
      .min(1)
      .max(7),
    events,
    actions: z
      .array(
        z.enum([
          "progress",
          "scheduled",
          "repaired",
          "replaced",
          "out_of_service",
          "retired",
        ]),
      )
      .max(6),
    members: z.array(z.string().min(1).max(100)).max(500),
    active: z.boolean(),
  }),
  z.object({
    action: z.literal("preference"),
    id,
    version: z.number().int().nonnegative(),
    events,
    push: z.boolean(),
    email: z.boolean(),
  }),
  z.object({
    action: z.literal("work"),
    id,
    requestId: id,
    version: z.string().regex(/^[a-f0-9]{32}$/),
    op: z.enum([
      "progress",
      "scheduled",
      "repaired",
      "replaced",
      "out_of_service",
      "retired",
    ]),
    note: z.string().trim().min(1).max(1000),
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    replacement: id.optional(),
  }),
]);
export type CrewGroup = {
  id: string;
  name: string;
  topics: string[];
  events: string[];
  actions: string[];
  active: boolean;
  version: number;
  members: string[];
  preference: null | {
    events: string[];
    push: boolean;
    email: boolean;
    version: number;
  };
};
export type CrewWork = {
  id: string;
  summary: string;
  status: string;
  due_at: string | null;
  apparatus: string;
  apparatus_id: string;
  equipment: string | null;
  equipment_id: string | null;
  topics: string[];
  version: string;
  verification: string | null;
  crew_log: null | { by: string; at: string; action: string; note: string }[];
};
export type CrewWorkspace = {
  groups: CrewGroup[];
  employees: { id: string; name: string }[];
  work: CrewWork[];
  updates: {
    id: string;
    kind: string;
    title: string;
    detail: string;
    created_at: string;
    topics: string[];
  }[];
  items: {
    id: string;
    name: string;
    apparatus_id: string;
    equipment_category: string;
  }[];
  canManage: boolean;
  employeeId: string | null;
  delivery: { push: boolean; email: boolean; emailState?: string };
  canManageWork: boolean;
  canSetupInventory: boolean;
};
export function allowedCrewActions(data: CrewWorkspace, work: CrewWork) {
  return crewActions.filter(
    ([action]) =>
      (data.canManageWork &&
        (!["replaced", "retired", "out_of_service"].includes(action) ||
          data.canSetupInventory)) ||
      data.groups.some(
        (g) =>
          g.active &&
          g.members.includes(data.employeeId || "") &&
          g.topics.some((t) => work.topics.includes(t)) &&
          g.actions.includes(action),
      ),
  );
}
