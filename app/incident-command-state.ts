export const commandPositions = ["Incident Commander", "Operations", "Safety", "Accountability", "Division / Group"] as const;
export const tacticalAssignments = ["Staging", "Fire Attack", "Primary Search", "Secondary Search", "Ventilation", "Exposure", "Water Supply", "Overhaul", "RIT", "Rehab", "Command"] as const;
export const writeInAssignmentLimit = 60;
export const unitStatuses = ["Responding", "Staged", "On scene", "Rehab", "Released"] as const;
export const searchPhases = ["primary", "secondary", "final"] as const;
export const searchStatuses = ["not_started", "in_progress", "confirmed"] as const;
export const supportResources = ["Water", "Gas", "Electric", "Board up"] as const;
export const supportStatuses = ["not_reported", "needed", "called", "en_route", "on_scene", "secured"] as const;
export const benchmarkLabels = ["Command established", "Water supply established", "Primary search complete", "Secondary search complete", "Fire control", "All clear", "Incident terminated"] as const;

export const chiefPositions = [...commandPositions, "Interior Chief", "RIT Chief", "EMS Chief", "Staging Chief", "Scribe", "Plans Chief"] as const;
export const sideChiefs = ["Alpha Side Chief","Bravo Side Chief","Charlie Side Chief","Delta Side Chief"] as const;
export const divisionChiefs = Array.from({length:20}, (_,i)=>`Division ${i+1}` as const);
export const positionChoices = [...chiefPositions, ...sideChiefs, "Basement Chief", ...divisionChiefs] as const;
export type CommandPosition = typeof positionChoices[number] | `custom:${string}`;

export type PositionChoice = CommandPosition | "Scribe / Plans";

export function positionLabel(key: PositionChoice) {
  if (key === "Incident Commander") return "Incident Commander (IC)";
  if (/^Division \d+$/.test(key)) return key+" Chief / Floor "+key.slice(9);
  if (key === "Safety") return "Safety Chief";
  return key.replace(/^custom:/, "");
}

export function customPosition(title: string): CommandPosition | null {
  const label = title.trim().replace(/\s+/g, " ");
  const reserved = ["IC", "Scribe / Plans", ...positionChoices, ...positionChoices.map(positionLabel),
    ...divisionChiefs.map(role=>role+" Chief")];
  const compare = (name:string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!/^[a-z0-9][a-z0-9 .&'/#()-]{0,47}$/i.test(label) || reserved.some(name=>compare(name) === compare(label))) return null;
  return `custom:${label}`;
}

function validPosition(key: string): key is CommandPosition {
  return positionChoices.some(role=>role===key) ||
    (typeof key === "string" && key.startsWith("custom:") && customPosition(key.slice(7)) === key);
}

// Only assigned extra positions are stored. The RIT panel owns its chief.
function savedPositions(positions?: IncidentCommandState["positions"]) {
  const result = emptyPositions();
  for (const [key,value] of Object.entries(positions ?? {})) {
    if (validPosition(key) && key !== "RIT Chief" && typeof value === "string" && value) result[key] = value.slice(0,120);
  }
  return result;
}

export function positionList(state: IncidentCommandState) {
  const roles: CommandPosition[] = [...commandPositions];
  for (const role of positionChoices.slice(commandPositions.length)) {
    if (positionAssignee(state,role)) roles.push(role);
  }
  return roles.concat(Object.keys(state.positions).filter(validPosition).filter(key=>key.startsWith("custom:")));
}

export function positionAssignee(state: IncidentCommandState, role: CommandPosition) {
  return role === "RIT Chief" ? state.rit.chiefEmployeeId : state.positions[role] ?? "";
}

export function matchingPosition(state: IncidentCommandState, key: CommandPosition) {
  return positionList(state).find(role=>role.toLowerCase() === key.toLowerCase());
}
export type TacticalAssignment = typeof tacticalAssignments[number];
export type AssignmentChoice = TacticalAssignment | "write-in";
export type UnitStatus = typeof unitStatuses[number];
export type SearchPhase = typeof searchPhases[number];
export type SearchStatus = typeof searchStatuses[number];
export type SupportResource = typeof supportResources[number];
export type SupportStatus = typeof supportStatuses[number];

export type CommandUnitState = {
  assignment: string;
  status: UnitStatus;
  floor: string;
  side: "" | "A" | "B" | "C" | "D";
  crewStrength: number | null;
  assignmentStartedAt?: string;
  crewNames?: string;
};

export type TacticalHazard = {
  id: string;
  label: string;
  floor: string;
  side: "" | "A" | "B" | "C" | "D";
  status: "active" | "mitigated" | "resolved";
  mitigationNote: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
};

export const maydayAnswers = ["Unknown", "Yes", "No"] as const;
export const commandNoteLimit = 1000;
export type MaydayResolution = {
  confirmedNames: string;
  transported: typeof maydayAnswers[number];
  notes: string;
};
export type MaydayDetails = {
  notes?: string;
  names: string;
  crew: string;
  floor: string;
  channel: string;
  alarmUpgraded: typeof maydayAnswers[number];
  extraAmbulance: typeof maydayAnswers[number];
};
export const blankMayday: MaydayDetails = {
  notes: "", names: "", crew: "", floor: "", channel: "", alarmUpgraded: "Unknown", extraAmbulance: "Unknown",
};

export type IncidentCommandState = {
  revision: number;
  radioChannel: string;
  positions: Partial<Record<CommandPosition, string>> & Record<typeof commandPositions[number], string>;
  manualUnits: string[];
  units: Record<string, CommandUnitState>;
  par: {
    intervalMinutes: number;
    status: "paused" | "running";
    startedAt: string | null;
    remainingSeconds: number;
    confirmations: Record<string, { confirmedBy: string; confirmedAt: string }>;
  };
  building: { floorCount: number | null; basement: "unknown" | "present" | "none" };
  searches: Record<string, Partial<Record<SearchPhase, SearchStatus>>>;
  rit: { unitId: string; additionalUnitIds: string[]; chiefEmployeeId: string; readiness: "not_reported" | "assembling" | "ready" };
  rehab: { providerUnitId: string; unitIds: string[]; chiefEmployeeId: string; assignmentNote: string };
  hazards: TacticalHazard[];
  support: Record<SupportResource, SupportStatus>;
  benchmarks: Record<string, { recordedAt: string; recordedBy: string }>;
  mayday: { details?: MaydayDetails; resolution?: MaydayResolution; active: boolean; activatedAt: string | null; activatedBy: string; resolvedAt: string | null; resolvedBy: string };
  closeout: { endedAt: string | null; endedBy: string };
  updatedAt: string | null;
  updatedBy: string;
};

export type CommandAction =
  | { action: "set-radio"; radioChannel: string }
  | { action: "assign-position"; position: PositionChoice; assignee: string }
  | { action: "add-manual-unit"; unitId: string }
  | { action: "return-unit"; unitId: string }
  | { action: "assign-unit"; unitId: string; assignment: AssignmentChoice; customAssignment?: string; status?: UnitStatus; floor?: string; side?: CommandUnitState["side"]; crewStrength?: number | null; crewNames?: string }
  | { action: "set-par-interval"; intervalMinutes: number }
  | { action: "toggle-par" }
  | { action: "reset-par" }
  | { action: "call-par"; confirmation: string }
  | { action: "confirm-par-unit"; unitId: string }
  | { action: "set-building"; floorCount: number | null; basement: IncidentCommandState["building"]["basement"] }
  | { action: "set-search"; level: string; phase: SearchPhase; status: SearchStatus }
  | { action: "set-rit"; unitId: string; additionalUnitIds?: string[]; chiefEmployeeId: string; readiness: IncidentCommandState["rit"]["readiness"] }
  | { action: "set-rehab-sector"; providerUnitId: string; chiefEmployeeId: string; assignmentNote: string }
  | { action: "set-rehab"; unitIds: string[]; chiefEmployeeId: string; assignmentNote?: string }
  | { action: "add-hazard"; label: string; floor: string; side: TacticalHazard["side"] }
  | { action: "update-hazard"; hazardId: string; status: TacticalHazard["status"]; mitigationNote: string }
  | { action: "remove-hazard"; hazardId: string }
  | { action: "set-support"; resource: SupportResource; status: SupportStatus }
  | { action: "record-benchmark"; benchmark: typeof benchmarkLabels[number] }
  | { action: "add-note"; note: string }
  | { action: "mayday-details"; activatedAt: string | null; details: MaydayDetails }
  | { action: "set-mayday"; active: boolean; confirmation: string; resolution?: MaydayResolution }
  | { action: "end-call"; confirmation: string };

const emptyPositions = () => Object.fromEntries(commandPositions.map((position) => [position, ""])) as IncidentCommandState["positions"];
const emptySupport = () => Object.fromEntries(supportResources.map((resource) => [resource, "not_reported"])) as Record<SupportResource, SupportStatus>;

export function emptyIncidentCommandState(): IncidentCommandState {
  return {
    revision: 0,
    radioChannel: "",
    positions: emptyPositions(),
    manualUnits: [],
    units: {},
    par: { intervalMinutes: 15, status: "paused", startedAt: null, remainingSeconds: 15 * 60, confirmations: {} },
    building: { floorCount: null, basement: "unknown" },
    searches: {},
    rit: { unitId: "", chiefEmployeeId: "", readiness: "not_reported", additionalUnitIds: [] },
    rehab: { providerUnitId: "", unitIds: [], chiefEmployeeId: "", assignmentNote: "" },
    hazards: [],
    support: emptySupport(),
    benchmarks: {},
    mayday: { active: false, activatedAt: null, activatedBy: "", resolvedAt: null, resolvedBy: "" },
    closeout: { endedAt: null, endedBy: "" },
    updatedAt: null,
    updatedBy: "",
  };
}

export function parseRespondingUnits(value: unknown) {
  return [...new Set(String(value ?? "").toUpperCase().split(/[^A-Z0-9-]+/).map((unit) => unit.trim()).filter(Boolean))];
}

// Dispatch may shorten a roster without releasing a crew from command.
export function incidentRoster(state: IncidentCommandState, cadUnits: string[]) {
  return [...new Set([...cadUnits, ...state.manualUnits, ...Object.keys(state.units)])];
}

export function normalizeManualUnit(value: unknown) {
  const unitId = String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase().slice(0, 32);
  if (!unitId || !/^[A-Z0-9][A-Z0-9 .#/-]*$/.test(unitId)) throw new Error("Enter a valid unit name or identifier.");
  return unitId;
}

export function normalizeIncidentCommandState(value: unknown): IncidentCommandState {
  const fallback = emptyIncidentCommandState();
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Partial<IncidentCommandState>;
  const interval = [10, 15, 20, 30].includes(Number(candidate.par?.intervalMinutes)) ? Number(candidate.par?.intervalMinutes) : 15;
  const state: IncidentCommandState = {
    ...fallback,
    ...candidate,
    revision: Math.max(0, Number(candidate.revision) || 0),
    radioChannel: String(candidate.radioChannel ?? "").slice(0, 80),
    positions: savedPositions(candidate.positions),
    manualUnits: Array.isArray(candidate.manualUnits) ? [...new Set(candidate.manualUnits.map((unit) => normalizeManualUnit(unit)))] : [],
    units: candidate.units && typeof candidate.units === "object" ? candidate.units : {},
    par: {
      ...fallback.par,
      ...(candidate.par ?? {}),
      intervalMinutes: interval,
      remainingSeconds: Number.isFinite(candidate.par?.remainingSeconds) ? Math.max(0, Number(candidate.par?.remainingSeconds)) : interval * 60,
      confirmations: { ...candidate.par?.confirmations },
    },
    building: { ...fallback.building, ...(candidate.building ?? {}) },
    searches: candidate.searches ?? {},
    rit: { ...fallback.rit, ...(candidate.rit ?? {}),
      additionalUnitIds: Array.isArray(candidate.rit?.additionalUnitIds) ? [...new Set(candidate.rit.additionalUnitIds.filter(id=>typeof id === "string" && id && id !== candidate.rit?.unitId))] : [],
    },
    rehab: { ...fallback.rehab, ...(candidate.rehab ?? {}), assignmentNote: String(candidate.rehab?.assignmentNote ?? "").slice(0, 120) },
    hazards: Array.isArray(candidate.hazards) ? candidate.hazards.filter((hazard) => hazard && typeof hazard === "object").map((hazard) => ({
      id: String(hazard.id ?? "").slice(0, 80),
      label: String(hazard.label ?? "").slice(0, 80),
      floor: String(hazard.floor ?? "").slice(0, 40),
      side: (["A", "B", "C", "D"].includes(String(hazard.side)) ? String(hazard.side) : "") as TacticalHazard["side"],
      status: (["active", "mitigated", "resolved"].includes(String(hazard.status)) ? String(hazard.status) : "active") as TacticalHazard["status"],
      mitigationNote: String(hazard.mitigationNote ?? "").slice(0, 240),
      createdAt: String(hazard.createdAt ?? ""),
      createdBy: String(hazard.createdBy ?? "").slice(0, 120),
      updatedAt: String(hazard.updatedAt ?? hazard.createdAt ?? ""),
      updatedBy: String(hazard.updatedBy ?? hazard.createdBy ?? "").slice(0, 120),
    })).filter((hazard) => hazard.id && hazard.label) : [],
    support: { ...fallback.support, ...(candidate.support ?? {}) },
    benchmarks: candidate.benchmarks ?? {},
    mayday: { ...fallback.mayday, ...(candidate.mayday ?? {}) },
    closeout: { ...fallback.closeout, ...(candidate.closeout ?? {}) },
  };
  // Older boards can still link a released unit to an active role.
  if (!state.closeout.endedAt) {
    for (const [id, unit] of Object.entries(state.units)) {
      if (unit?.status === "Released") clearUnitDuties(state, id);
    }
  }
  return state;
}

function clearUnitDuties(state: IncidentCommandState, id: string) {
  if (state.rit.chiefEmployeeId === "unit:"+id) state.rit.chiefEmployeeId = "";
  if (state.rehab.chiefEmployeeId === "unit:"+id) state.rehab.chiefEmployeeId = "";
  state.rehab.unitIds = state.rehab.unitIds.filter(unit => unit !== id);
  if (state.rehab.providerUnitId === id) state.rehab.providerUnitId = "";
  if (state.rit.unitId === id || state.rit.additionalUnitIds.includes(id)) {
    const remaining = [state.rit.unitId,...state.rit.additionalUnitIds].filter(unit=>unit && unit !== id);
    state.rit = { ...state.rit, unitId: remaining[0] || "", additionalUnitIds: remaining.slice(1), readiness: "not_reported" };
  }
  for (const role of positionList(state)) {
    if (state.positions[role] === `unit:${id}`) clearPosition(state, role);
  }
  delete state.par.confirmations[id];
}

type ReduceContext = { actor: string; now: string; validPersonnel: Set<string>; validUnits: Set<string>; rosteredUnits?: Set<string>; validLevels: Set<string> };
type ReduceResult = { state: IncidentCommandState; eventType: string; summary: string };

function oneOf<T extends readonly string[]>(values: T, value: unknown, label: string): T[number] {
  if (!values.includes(String(value) as T[number])) throw new Error(`Select a valid ${label}.`);
  return String(value) as T[number];
}

export function validateWriteInAssignment(value: unknown) {
  const label = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!label) return { label, error: "Enter a write-in assignment." };
  if (label.length > writeInAssignmentLimit || /\p{Cc}/u.test(label)) return { label, error: `Use up to ${writeInAssignmentLimit} printable characters.` };
  const standard = tacticalAssignments.find(option => option.toLowerCase() === label.toLowerCase());
  return { label, error: standard ? `Choose ${standard} from the assignment list.` : "" };
}

export type ChiefSector = "rit" | "rehab";

export function chiefDuty(state: IncidentCommandState, id: string) {
  if (state.rit.chiefEmployeeId === "unit:"+id) return "RIT Chief";
  if (state.rehab.chiefEmployeeId === "unit:"+id) return "Rehab Chief";
  return "";
}

export function idleOnScene(unit?: Pick<CommandUnitState,"status"|"assignment"|"floor"|"side">) {
  return !!unit && (unit.status === "On scene" || unit.status === "Staged") &&
    (!unit.assignment || unit.assignment === "Staging") && !unit.floor && !unit.side;
}

// The saved sector and unsaved form both use this rule. Staging is the
// board's initial assignment for a newly arrived mutual-aid unit.
export function availableChief(state: IncidentCommandState, id: string, sector: ChiefSector) {
  const other = sector === "rit" ? state.rehab : state.rit;
  return idleOnScene(state.units[id]) && !Object.values(state.positions).includes("unit:"+id) &&
    state.rit.unitId !== id && !state.rit.additionalUnitIds.includes(id) &&
    state.rehab.providerUnitId !== id && !state.rehab.unitIds.includes(id) &&
    other.chiefEmployeeId !== "unit:"+id;
}

// Staging alone is not evidence that a crew is free for another task.
export function freeIncidentUnit(state: IncidentCommandState, id: string) {
  return availableChief(state, id, "rit") && !chiefDuty(state, id);
}

function validateChiefChange(before: IncidentCommandState, after: IncidentCommandState, sector: ChiefSector, context: ReduceContext) {
  const value = after[sector].chiefEmployeeId;
  if (value === "") return;
  const changed = value !== before[sector].chiefEmployeeId;
  // Retain older personnel IDs and write-ins until explicitly replaced or cleared.
  if (typeof value !== "string" || !value.startsWith("unit:")) {
    if (!changed) return;
    throw new Error("Choose an unassigned unit on scene for chief.");
  }
  const id = value.slice(5);
  if (changed && (!context.validUnits.has(id) || !availableChief(before,id,sector))) {
    throw new Error("Choose an unassigned unit on scene for chief.");
  }
  if (!availableChief(after,id,sector) && (changed || availableChief(before,id,sector))) {
    throw new Error("Replace or clear the "+chiefDuty(after,id)+" before assigning this unit elsewhere.");
  }
}

function validUnit(value: string, context: ReduceContext) {
  if (!value || !context.validUnits.has(value)) throw new Error("Select an incident or manually added unit.");
  return value;
}

function clearPosition(state: IncidentCommandState, key: CommandPosition) {
  if (commandPositions.some(role => role === key)) state.positions[key] = "";
  else delete state.positions[key];
}

function validCommandAssignee(value: string, context: ReduceContext) {
  const assignee = String(value ?? "").trim();
  if (!assignee) return "";
  if (context.validPersonnel.has(assignee)) return assignee;
  if (assignee.startsWith("unit:")) {
    const id = assignee.slice(5).trim();
    const unitId = validUnit(context.validUnits.has(id) ? id : id.toUpperCase(), context);
    return `unit:${unitId}`;
  }
  if (assignee.startsWith("manual:")) {
    const label = assignee.slice(7).trim().replace(/\s+/g, " ").slice(0, 80);
    if (!label) throw new Error("Enter a name or unit for the command position.");
    return `manual:${label}`;
  }
  throw new Error("Select an on-scene unit or enter a name or unit.");
}

function remainingParSeconds(state: IncidentCommandState, now: string) {
  if (state.par.status !== "running" || !state.par.startedAt) return state.par.remainingSeconds;
  const elapsed = Math.max(0, Math.floor((Date.parse(now) - Date.parse(state.par.startedAt)) / 1000));
  return Math.max(0, state.par.remainingSeconds - elapsed);
}

// Only new additions must be in staging. Preserve saved crews when their duties change.
export function availableForRit(state: IncidentCommandState, id: string) {
  const unit = state.units[id];
  return idleOnScene(unit) && !chiefDuty(state,id) && !state.rehab.unitIds.includes(id) && state.rehab.providerUnitId !== id;
}

export function inRit(state: IncidentCommandState, id: string) {
  return !!id && (state.rit.unitId === id || state.rit.additionalUnitIds.includes(id));
}

export function ritConflicts(state: IncidentCommandState) {
  return [state.rit.unitId, ...state.rit.additionalUnitIds].filter(id => {
    if (!id) return false;
    const unit = state.units[id];
    return !unit || (!idleOnScene(unit) && !(unit.status === "On scene" && unit.assignment === "RIT")) ||
      state.rehab.providerUnitId === id || state.rehab.unitIds.includes(id) || !!chiefDuty(state,id);
  });
}

function commandNote(value: unknown, label = "MAYDAY notes"): string {
  if (typeof value !== "string" || value.length > commandNoteLimit || /\p{Cc}/u.test(value.replace(/[\r\n]/g, ""))) {
    throw new Error(`Check the ${label} and its length.`);
  }
  return value.replace(/\r\n?/g, "\n").trim();
}

function sameAssignment(before: IncidentCommandState, after: IncidentCommandState, id: string) {
  const prior = before.units[id], unit = after.units[id];
  return !!prior && unit.assignment === prior.assignment && unit.floor === prior.floor &&
    unit.side === prior.side && unit.status === prior.status && chiefDuty(before,id) === chiefDuty(after,id) &&
    inRit(before,id) === inRit(after,id) && (before.rehab.providerUnitId === id) === (after.rehab.providerUnitId === id);
}

// Merge display times only. Never replace a recorded start or copy a time across a move.
export function withAssignmentStarts(state: IncidentCommandState, previous: IncidentCommandState) {
  const units = { ...state.units };
  for (const [id, unit] of Object.entries(units)) {
    const start = previous.units[id]?.assignmentStartedAt;
    if (start && !unit.assignmentStartedAt && unit.status !== "Released" && sameAssignment(previous,state,id)) {
      units[id] = { ...unit, assignmentStartedAt: start };
    }
  }
  return { ...state, units };
}

export function reduceIncidentCommandState(current: IncidentCommandState, mutation: CommandAction, context: ReduceContext): ReduceResult {
  const before = normalizeIncidentCommandState(current);
  const state = structuredClone(before);
  let eventType: string = mutation.action;
  let summary: string = mutation.action;

  if (state.closeout.endedAt) throw new Error("This incident is closed. Reopen the active incident from CAD before making more changes.");

  // A dispatch or manual roster entry stays linked for history and return.
  // Only an explicit return can put a released unit back into active roles.
  if (mutation.action !== "return-unit" && mutation.action !== "add-manual-unit") {
    context = { ...context, validUnits: new Set([...context.validUnits].filter(id => state.units[id]?.status !== "Released")) };
  }

  if (mutation.action === "set-radio") {
    state.radioChannel = mutation.radioChannel.trim().slice(0, 80);
    summary = state.radioChannel ? `Radio channel set to ${state.radioChannel}` : "Radio channel cleared";
  } else if (mutation.action === "assign-position") {
    const position = mutation.position;
    if (typeof mutation.assignee !== "string") throw new Error("Select a valid command assignee.");
    if (position === "Scribe / Plans") {
      if (state.positions.Scribe || state.positions["Plans Chief"]) throw new Error("Review the existing Scribe and Plans Chief assignments.");
      const assignee = validCommandAssignee(mutation.assignee, context);
      if (!assignee) throw new Error("Choose a name or unit for both positions.");
      state.positions.Scribe = state.positions["Plans Chief"] = assignee;
      summary = "Scribe / Plans assigned";
    } else {
      if (!validPosition(position)) throw new Error("Select a valid command position.");
      const existing = matchingPosition(state, position);
      if (existing && existing !== position) throw new Error("Choose the existing position to update it.");
      if (position === "RIT Chief") {
        state.rit.chiefEmployeeId = mutation.assignee;
      } else {
        const assignee = validCommandAssignee(mutation.assignee, context);
        if (!assignee) clearPosition(state, position);
        else state.positions[position] = assignee;
      }
      summary = `${positionLabel(position)} ${positionAssignee(state,position) ? "assigned" : "cleared"}`;
    }
  } else if (mutation.action === "add-manual-unit") {
    const unitId = normalizeManualUnit(mutation.unitId);
    if (context.validUnits.has(unitId) || state.manualUnits.includes(unitId) || Object.hasOwn(state.units,unitId)) throw new Error(`${unitId} is already listed on this incident.`);
    state.manualUnits = [...state.manualUnits, unitId];
    state.units[unitId] = { assignment: "Staging", status: "On scene", floor: "", side: "", crewStrength: null };
    summary = `${unitId} manually added on scene`;
  } else if (mutation.action === "return-unit") {
    const unitId = validUnit(mutation.unitId, context);
    if (state.units[unitId]?.status !== "Released") throw new Error("Select a released unit to return.");
    state.units[unitId] = { assignment: "Staging", status: "On scene", floor: "", side: "", crewStrength: null };
    summary = `${unitId} returned to the scene in Staging`;
  } else if (mutation.action === "assign-unit" && mutation.status === "Released") {
    const unitId = validUnit(mutation.unitId, context);
    const previous = state.units[unitId];
    const roles = positionList(state).filter(role => state.positions[role] === `unit:${unitId}`).map(positionLabel);
    const duties = [...roles, chiefDuty(state,unitId), (state.rit.unitId === unitId || state.rit.additionalUnitIds.includes(unitId)) && "RIT", state.rehab.unitIds.includes(unitId) && "Rehab", state.rehab.providerUnitId === unitId && "Rehab crew"].filter(Boolean);
    clearUnitDuties(state, unitId);
    state.units[unitId] = { status: "Released", assignment: previous?.assignment ?? "Staging", floor: "", side: "", crewStrength: previous?.crewStrength ?? null };
    summary = `${unitId} released from the incident${duties.length ? " · Cleared " + duties.join(", ") : ""}`;
  } else if (mutation.action === "assign-unit") {
    const unitId = validUnit(mutation.unitId, context);
    const existing = state.units[unitId] ?? { assignment: "Staging", status: "Responding", floor: "", side: "", crewStrength: null };
    if (mutation.crewNames !== undefined && (typeof mutation.crewNames !== "string" || mutation.crewNames.length > 500)) {
      throw new Error("Enter crew names in 500 characters or fewer.");
    }
    const crewNames = mutation.crewNames === undefined ? existing.crewNames : mutation.crewNames.trim();
    const crewStrength = mutation.crewStrength === undefined ? existing.crewStrength : mutation.crewStrength === null ? null : Math.max(1, Math.min(20, Math.round(Number(mutation.crewStrength))));
    const floor = String(mutation.floor ?? existing.floor).slice(0, 40);
    if (floor && floor !== "Roof" && !context.validLevels.has(floor)) throw new Error("Select a valid tactical level.");
    if (floor === "Roof" && mutation.side) throw new Error("Choose Roof or a building side.");
    const writeIn = mutation.assignment === "write-in" ? validateWriteInAssignment(mutation.customAssignment) : null;
    if (writeIn?.error) throw new Error(writeIn.error);
    state.units[unitId] = {
      assignment: writeIn ? writeIn.label : oneOf(tacticalAssignments, mutation.assignment, "tactical assignment"),
      status: mutation.status ? oneOf(unitStatuses, mutation.status, "unit status") : existing.status,
      floor,
      side: mutation.side === undefined && floor === existing.floor ? existing.side :
        mutation.side && ["A", "B", "C", "D"].includes(mutation.side) ? mutation.side : "",
      crewStrength: Number.isFinite(crewStrength) ? crewStrength : null,
      ...(crewNames ? { crewNames } : {}),
    };
    if (state.rehab.providerUnitId === unitId && (state.units[unitId].assignment === "Rehab" || state.units[unitId].status === "Rehab")) {
      throw new Error("Replace or clear the crew running Rehab before sending it to rest.");
    }
    if (state.units[unitId].assignment === "Rehab") {
      state.units[unitId].status = "Rehab";
      state.rehab.unitIds = [...new Set([...state.rehab.unitIds, unitId])];
    } else {
      state.rehab.unitIds = state.rehab.unitIds.filter((candidate) => candidate !== unitId);
    }
    if (state.units[unitId].assignment === "Primary Search" && floor && floor !== "Roof" && (state.searches[floor]?.primary ?? "not_started") === "not_started") {
      state.searches[floor] = { ...(state.searches[floor] ?? {}), primary: "in_progress" };
      summary = `${unitId} assigned to Primary Search on ${floor}; primary search started`;
    } else {
      const side = state.units[unitId].side;
      const location = [floor ? `on ${floor}` : side ? "outside on" : "", side ? `Side ${side}` : ""].filter(Boolean).join(" ");
      summary = `${unitId} assigned to ${state.units[unitId].assignment}${location ? ` ${location}` : ""}`;
    }
  } else if (mutation.action === "set-par-interval") {
    const interval = Number(mutation.intervalMinutes);
    if (![10, 15, 20, 30].includes(interval)) throw new Error("Select a valid PAR interval.");
    const left = remainingParSeconds(state, context.now);
    const elapsed = state.par.intervalMinutes * 60 - left;
    state.par = {
      ...state.par, intervalMinutes: interval,
      remainingSeconds: left === 0 ? 0 : Math.max(0, interval * 60 - elapsed),
      startedAt: state.par.status === "running" ? context.now : null,
    };
    summary = `PAR interval set to ${interval} minutes · confirmations kept`;
  } else if (mutation.action === "toggle-par") {
    if (state.par.status === "running") {
      state.par.remainingSeconds = remainingParSeconds(state, context.now);
      state.par.status = "paused";
      state.par.startedAt = null;
      summary = "PAR countdown paused";
    } else {
      state.par.status = "running";
      state.par.startedAt = context.now;
      summary = "PAR countdown resumed";
    }
  } else if (mutation.action === "reset-par") {
    state.par = { ...state.par, status: "running", startedAt: context.now, remainingSeconds: state.par.intervalMinutes * 60, confirmations: {} };
    summary = "PAR countdown reset; confirmations cleared";
  } else if (mutation.action === "call-par") {
    if (mutation.confirmation !== "CALL FOR PAR") throw new Error("Confirm the new PAR round before clearing checkmarks.");
    const count = Object.keys(state.par.confirmations).length;
    state.par.confirmations = {};
    summary = `PAR called · ${count} previous ${count === 1 ? "confirmation" : "confirmations"} cleared · timer unchanged`;
  } else if (mutation.action === "confirm-par-unit") {
    const unitId = validUnit(mutation.unitId, context);
    state.par.confirmations[unitId] = { confirmedBy: context.actor, confirmedAt: context.now };
    summary = `PAR confirmed for ${unitId}`;
  } else if (mutation.action === "set-building") {
    const floorCount = mutation.floorCount == null ? null : Math.max(1, Math.min(99, Math.round(Number(mutation.floorCount))));
    state.building = { floorCount, basement: oneOf(["unknown", "present", "none"] as const, mutation.basement, "basement status") };
    summary = "Tactical building profile updated";
  } else if (mutation.action === "set-search") {
    if (!context.validLevels.has(mutation.level)) throw new Error("Select a valid tactical level.");
    const phase = oneOf(searchPhases, mutation.phase, "search phase");
    const status = oneOf(searchStatuses, mutation.status, "search status");
    state.searches[mutation.level] = { ...(state.searches[mutation.level] ?? {}), [phase]: status };
    summary = `${mutation.level} ${phase} search marked ${status.replaceAll("_", " ")}`;
  } else if (mutation.action === "set-rit") {
    if (mutation.readiness === "ready" && !mutation.unitId) throw new Error("Assign a RIT unit before marking the team ready.");
    // A save from a pre-multi-unit client must not silently remove other crews.
    const extras = mutation.additionalUnitIds === undefined ? state.rit.additionalUnitIds : mutation.additionalUnitIds;
    if (!Array.isArray(extras) || extras.some(id=>typeof id !== "string")) throw new Error("Select additional RIT units from the incident.");
    if (extras.length && !mutation.unitId) throw new Error("Assign a RIT unit before adding other units.");
    const unitId = mutation.unitId ? validUnit(mutation.unitId, context) : "";
    const additionalUnitIds = extras.map(id=>validUnit(id,context));
    if (new Set([unitId,...additionalUnitIds]).size !== 1 + extras.length) throw new Error("Choose each RIT unit only once.");
    for (const id of additionalUnitIds) {
      if (!state.rit.additionalUnitIds.includes(id) && !availableForRit(state, id)) {
        throw new Error("Select additional RIT units from staging. Review the current unit assignments.");
      }
    }
    state.rit = {
      unitId,
      chiefEmployeeId: mutation.chiefEmployeeId,
      readiness: oneOf(["not_reported", "assembling", "ready"] as const, mutation.readiness, "RIT readiness"),
      additionalUnitIds,
    };
    if (inRit(state,state.rehab.providerUnitId)) throw new Error("Choose separate crews for RIT and Rehab.");
    const unlisted = context.rosteredUnits && [unitId,...additionalUnitIds].some(id => !context.rosteredUnits?.has(id));
    if (state.rit.readiness === "ready" && (unlisted || ritConflicts(state).length)) {
      throw new Error("Review RIT assignments. Each crew must be available on scene, staged or assigned to RIT.");
    }
    summary = `RIT status set to ${state.rit.readiness.replaceAll("_", " ")} · ${[unitId,...additionalUnitIds].filter(Boolean).join(", ") || "No units"}`;
  } else if (mutation.action === "set-rehab-sector") {
    const provider = mutation.providerUnitId === "" ? "" : validUnit(mutation.providerUnitId, context);
    if (inRit(state,provider)) throw new Error("Choose separate crews for RIT and Rehab.");
    if (provider && (state.rehab.unitIds.includes(provider) || state.units[provider]?.status === "Rehab")) {
      throw new Error("Select a crew that is not resting in Rehab.");
    }
    state.rehab = {
      ...state.rehab,
      providerUnitId: provider,
      chiefEmployeeId: mutation.chiefEmployeeId,
      assignmentNote: String(mutation.assignmentNote ?? "").trim().replace(/\s+/g, " ").slice(0, 120),
    };
    summary = `Rehab sector updated · Crew / ambulance ${provider || "not assigned"}`;
  } else if (mutation.action === "set-rehab") {
    const unitIds = [...new Set(mutation.unitIds.map((unit) => validUnit(unit, context)))];
    if (unitIds.includes(state.rehab.providerUnitId)) throw new Error("Replace or clear the crew running Rehab before sending it to rest.");
    for (const previousUnit of state.rehab.unitIds) {
      const existing = state.units[previousUnit];
      if (!unitIds.includes(previousUnit) && existing?.assignment === "Rehab") {
        state.units[previousUnit] = { ...existing, assignment: "Staging", status: "Staged", floor: "", side: "" };
      }
    }
    state.rehab = {
      ...state.rehab,
      unitIds,
      chiefEmployeeId: mutation.chiefEmployeeId,
      assignmentNote: String(mutation.assignmentNote ?? "").trim().replace(/\s+/g, " ").slice(0, 120),
    };
    for (const unitId of unitIds) {
      const existing = state.units[unitId] ?? { assignment: "Staging" as const, status: "On scene" as const, floor: "", side: "" as const, crewStrength: null };
      state.units[unitId] = { ...existing, assignment: "Rehab", status: "Rehab", floor: "", side: "" };
    }
    summary = `Rehab assignment updated (${state.rehab.unitIds.length} unit${state.rehab.unitIds.length === 1 ? "" : "s"})`;
  } else if (mutation.action === "add-hazard") {
    const label = String(mutation.label ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!label) throw new Error("Select or type a hazard.");
    const floor = String(mutation.floor ?? "").slice(0, 40);
    if (floor && floor !== "Roof" && !context.validLevels.has(floor)) throw new Error("Select a valid hazard level.");
    if (floor === "Roof" && mutation.side) throw new Error("Choose Roof or a building side.");
    const side = mutation.side && ["A", "B", "C", "D"].includes(mutation.side) ? mutation.side : "";
    if (!floor && !side) throw new Error("Place the hazard inside a level or on an exterior side.");
    state.hazards.push({ id: crypto.randomUUID(), label, floor, side, status: "active", mitigationNote: "", createdAt: context.now, createdBy: context.actor, updatedAt: context.now, updatedBy: context.actor });
    summary = `${label} hazard added ${side ? `to Side ${side}` : floor === "Roof" ? "on the roof" : `inside ${floor}`}`;
  } else if (mutation.action === "update-hazard") {
    const hazardIndex = state.hazards.findIndex((candidate) => candidate.id === mutation.hazardId);
    if (hazardIndex < 0) throw new Error("That hazard is no longer on the board.");
    const status = oneOf(["active", "mitigated", "resolved"] as const, mutation.status, "hazard status");
    const mitigationNote = String(mutation.mitigationNote ?? "").trim().replace(/\s+/g, " ").slice(0, 240);
    if (status !== "active" && !mitigationNote) throw new Error("Describe how the hazard was mitigated or resolved.");
    const hazard = state.hazards[hazardIndex];
    state.hazards[hazardIndex] = { ...hazard, status, mitigationNote, updatedAt: context.now, updatedBy: context.actor };
    summary = `${hazard.label} hazard${hazard.floor === "Roof" ? " on the roof" : ""} marked ${status}${mitigationNote ? ` — ${mitigationNote}` : ""}`;
  } else if (mutation.action === "remove-hazard") {
    const hazard = state.hazards.find((candidate) => candidate.id === mutation.hazardId);
    if (!hazard) throw new Error("That hazard is no longer on the board.");
    state.hazards = state.hazards.filter((candidate) => candidate.id !== mutation.hazardId);
    summary = `${hazard.label} hazard removed`;
  } else if (mutation.action === "set-support") {
    const resource = oneOf(supportResources, mutation.resource, "support resource");
    state.support[resource] = oneOf(supportStatuses, mutation.status, "support status");
    summary = `${resource} marked ${state.support[resource].replaceAll("_", " ")}`;
  } else if (mutation.action === "record-benchmark") {
    const benchmark = oneOf(benchmarkLabels, mutation.benchmark, "incident benchmark");
    state.benchmarks[benchmark] = { recordedAt: context.now, recordedBy: context.actor };
    summary = `${benchmark} recorded`;
  } else if (mutation.action === "add-note") {
    if (!commandNote(mutation.note, "incident note")) throw new Error("Enter an incident note.");
    summary = "Incident note";
  } else if (mutation.action === "mayday-details") {
    if (!state.mayday.active || mutation.activatedAt !== state.mayday.activatedAt) throw new Error("Review the current MAYDAY before updating details.");
    const details = mutation.details;
    const field = (value:unknown, limit:number) => {
      if (typeof value !== "string" || value.length > limit || /\p{Cc}/u.test(value)) throw new Error("Check the MAYDAY entry and its length.");
      return value.trim().replace(/\s+/g, " ");
    };
    const floor = field(details?.floor, 32);
    if (floor && floor !== "Roof" && !context.validLevels.has(floor)) throw new Error("Select a current building level.");
    state.mayday.details = {
      // A client opened before notes were added must not clear a newer note.
      notes: details.notes === undefined ? state.mayday.details?.notes ?? "" : commandNote(details.notes),
      floor, names: field(details.names, 240), crew: field(details.crew, 80), channel: field(details.channel, 80),
      alarmUpgraded: oneOf(maydayAnswers, details.alarmUpgraded, "alarm upgrade answer"),
      extraAmbulance: oneOf(maydayAnswers, details.extraAmbulance, "extra ambulance answer"),
    };
    summary = `MAYDAY details updated · ${floor || "Floor unknown"} · Alarm upgraded ${state.mayday.details.alarmUpgraded} · Extra ambulance ${state.mayday.details.extraAmbulance}`;
  } else if (mutation.action === "set-mayday") {
    if (state.mayday.active === mutation.active) throw new Error("MAYDAY status has already changed. Refresh the board.");
    const expected = mutation.active ? "CONFIRM MAYDAY" : "RESOLVE MAYDAY";
    if (mutation.confirmation !== expected) throw new Error(`Enter ${expected} to continue.`);
    if (mutation.active) {
      state.mayday = { active: true, activatedAt: context.now, activatedBy: context.actor, resolvedAt: null, resolvedBy: "" };
      summary = "MAYDAY / emergency traffic activated";
    } else {
      const confirmedNames = state.mayday.details?.names || "";
      if ((mutation.resolution?.confirmedNames ?? "") !== confirmedNames) {
        throw new Error("Confirm the recorded firefighter names before resolving this MAYDAY.");
      }
      const resolution: MaydayResolution = {
        confirmedNames,
        transported: oneOf(maydayAnswers, mutation.resolution?.transported ?? "Unknown", "transport answer"),
        notes: commandNote(mutation.resolution?.notes ?? ""),
      };
      state.mayday = { ...state.mayday, resolution, active: false, resolvedAt: context.now, resolvedBy: context.actor };
      summary = "MAYDAY / emergency traffic resolved";
    }
    eventType = mutation.active ? "mayday-activated" : "mayday-resolved";
  } else if (mutation.action === "end-call") {
    if (mutation.confirmation !== "END INCIDENT") throw new Error("Enter END INCIDENT to continue.");
    if (state.mayday.active) throw new Error("Resolve the active MAYDAY before ending the incident.");
    state.closeout = { endedAt: context.now, endedBy: context.actor };
    state.par = { ...state.par, status: "paused", startedAt: null, remainingSeconds: remainingParSeconds(state, context.now) };
    state.benchmarks["Incident terminated"] = { recordedAt: context.now, recordedBy: context.actor };
    eventType = "incident-ended";
    summary = "Incident command board ended and locked for reporting";
  }

  // Retain the listed team for review, but never carry Ready into a conflicting move.
  if ((mutation.action === "assign-unit" || mutation.action === "set-rehab") && state.rit.readiness === "ready" && ritConflicts(state).length) {
    state.rit.readiness = "not_reported";
    summary += " · RIT readiness cleared — review crew assignments";
  }
  validateChiefChange(before,state,"rit",context);
  validateChiefChange(before,state,"rehab",context);
  // Stamp the final, validated placement, including moves made through Rehab.
  // A repeat save cannot establish a missing start. The read path checks history.
  for (const [id, unit] of Object.entries(state.units)) {
    const prior = before.units[id];
    if (unit.status === "Released") {
      delete unit.assignmentStartedAt;
    } else if (!sameAssignment(before,state,id)) {
      unit.assignmentStartedAt = context.now;
    } else if (prior?.assignmentStartedAt) {
      unit.assignmentStartedAt = prior.assignmentStartedAt;
    }
  }
  state.revision += 1;
  state.updatedAt = context.now;
  state.updatedBy = context.actor;
  return { state, eventType, summary };
}

export function assignmentElapsed(startedAt: string | undefined, now: number) {
  if (!startedAt) return null;
  const seconds = Math.floor((now - Date.parse(startedAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return {
    text: (hours ? hours + ":" : "") + pad(minutes) + ":" + pad(seconds % 60),
    highlight: seconds >= 15 * 60,
  };
}

export function tacticalLevels(state: IncidentCommandState, approvedFloorCount?: number | null) {
  const count = state.building.floorCount || approvedFloorCount || 0;
  // Keep recorded crews, hazards and search results visible if the profile is corrected.
  const recordedLevels = [state.mayday.active ? state.mayday.details?.floor || "" : "", ...Object.values(state.units).filter(unit => unit.status !== "Released").map((unit) => unit.floor), ...state.hazards.map((hazard) => hazard.floor), ...Object.keys(state.searches)].filter(Boolean);
  const recordedFloorCount = Math.max(0, ...recordedLevels.map((level) => Number(/^Floor (\d+)$/.exec(level)?.[1]) || 0));
  const visibleCount = Math.max(count, Math.min(99, recordedFloorCount));
  const levels = Array.from({ length: visibleCount }, (_, index) => `Floor ${visibleCount - index}`);
  if (state.building.basement === "present") levels.push("Basement");
  if (recordedLevels.includes("Basement") && !levels.includes("Basement")) levels.push("Basement");
  if (recordedLevels.includes("Level unknown")) levels.push("Level unknown");
  return levels.length ? levels : ["Level unknown"];
}
