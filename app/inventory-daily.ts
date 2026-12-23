import { vehicleReading } from "./inventory-vehicle-readings.ts";

export const dailySections = {
  vehicle: "Vehicle",
  pump: "Pump / Booster",
  equipment: "Equipment",
  tools: "Small tools & electronics",
} as const;

export const dailyLevels = {
  fuel: { label: "Fuel level", choices: ["Full", "3/4", "1/2", "1/4", "Empty"] },
  battery: { label: "Battery charge", choices: ["Full", "75%", "50%", "25%", "Empty"] },
} as const;

export type DailySection = keyof typeof dailySections;
export type ToolSetup = { section: "tools"; level: keyof typeof dailyLevels | "none"; question: string };
type DailySetup = { section: DailySection } | ToolSetup | {section: "equipment"; minimumPsi: 4100};
type Item = {
  daily_setup?: unknown; compartment_label?: unknown; check_types?: unknown;
  id?: unknown; equipment_id?: unknown; name?: unknown; equipment_name?: unknown; response_type?: unknown;
};

// An unconfigured, already assigned daily item keeps its original response controls.
export function dailySetup(input: unknown): DailySetup | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { section, level, question } = input as Record<string, unknown>;
  if (typeof section !== "string" || !Object.hasOwn(dailySections, section)) return null;
  if ("minimumPsi" in input) {
    return section === "equipment" && input.minimumPsi === 4100 && Object.keys(input).length === 2
      ? { section, minimumPsi: 4100 } : null;
  }
  if (level === undefined && question === undefined) return { section: section as DailySection };
  if (section !== "tools" || (level !== "fuel" && level !== "battery" && level !== "none")
    || typeof question !== "string" || !question.trim() || question.length > 90 || /[\r\n]/.test(question)) return null;
  return { section, level, question: question.trim() };
}

export function dailySectionId(item: Item): DailySection {
  const saved = dailySetup(item.daily_setup);
  if (saved) return saved.section;
  // Some rigs store vehicle readings in the Cab alongside actual equipment.
  // Setup uses the asset row, while an open check references it by equipment_id.
  const reading = vehicleReading(String(item.equipment_id ?? item.id ?? ""), "daily");
  const name = String(item.equipment_name ?? item.name ?? "").trim();
  if (reading?.label === "Fuel level" || item.response_type === "mileage"
    || /^(?:record )?(?:miles|mileage|odometer)$/i.test(name)) return "vehicle";
  const label = String(item.compartment_label ?? "").trim();
  if (/^(vehicle|engine compartment|lights & electrical)$/i.test(label)) return "vehicle";
  if (/^pump\s*(?:\/|$)/i.test(label)) return "pump";
  if (/^tools & equipment$/i.test(label)) return "tools";
  return "equipment";
}

export function dailySection(item: Item) {
  return dailySections[dailySectionId(item)];
}

export function dailyPressure(item: Item) {
  const setup = dailySetup(item.daily_setup);
  return Boolean(setup && "minimumPsi" in setup);
}

export function dailyBadge(item: Item) {
  return Array.isArray(item.check_types) && item.check_types.includes("daily")
    ? "Daily · " + dailySection(item) + (dailyPressure(item) ? " · 4,100 PSI minimum" : "") : "Daily check · Off";
}

export function dailyTool(item: Item, type: string) {
  const setup = type === "daily" && dailySetup(item.daily_setup);
  return setup && "level" in setup ? setup : null;
}

export function toolNotes(tool: ToolSetup, reading: string, result: string) {
  const outcome = ({ pass: "Pass", failed: "Fail", damaged: "Damaged", missing: "Missing", not_applicable: "N/A" } as Record<string,string>)[result];
  const level = tool.level === "none" ? null : dailyLevels[tool.level];
  const measured = level?.choices.some(option => option === reading);
  if (!outcome || (level && !measured && result === "pass")) return "";
  const prefix = level && measured ? level.label + ": " + reading + " · " : "";
  return prefix + tool.question + ": " + outcome;
}

export function savedToolLevel(tool: ToolSetup, notes: string) {
  if (tool.level === "none") return "";
  const level = dailyLevels[tool.level];
  return level.choices.find(option => notes.startsWith(level.label + ": " + option + " · ")) || "";
}

export function validToolResult(tool: ToolSetup, notes: string, result: string) {
  const expected = toolNotes(tool, savedToolLevel(tool, notes), result);
  return Boolean(expected && notes.split("\n")[0] === expected);
}
