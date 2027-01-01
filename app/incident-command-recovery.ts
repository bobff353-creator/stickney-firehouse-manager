import type { CommandAction } from "./incident-command-state";

export type CommandDraft = {
  scope: string;
  incidentId: string;
  expectedRevision: number;
  requestId: string;
  mutation: CommandAction;
  queuedAt: string;
};

// These are proposed changes only. Timed/critical confirmations must be live.
const draftActions = new Set(["add-note", "set-radio", "assign-position", "add-manual-unit", "return-unit", "assign-unit", "set-building", "set-rit", "set-rehab", "set-rehab-sector", "add-hazard", "update-hazard", "remove-hazard", "set-support"]);
export function canDraftCommand(mutation: CommandAction) { return draftActions.has(mutation.action); }
export function commandDraftKey(scope: string) { return `firehouse:command-draft:v1:${scope}`; }

export function parseCommandDraft(raw: string | null, scope: string): CommandDraft | null {
  try {
    const value = JSON.parse(raw || "null") as CommandDraft | null;
    if (!value || value.scope !== scope || !value.incidentId || !value.requestId || !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 0 || !Number.isFinite(Date.parse(value.queuedAt)) || !value.mutation || !canDraftCommand(value.mutation)) return null;
    return value;
  } catch { return null; }
}

export function commandDraftReview(draft: CommandDraft, incidentId: string | undefined, revision: number | undefined, now = Date.now()) {
  if (draft.incidentId !== incidentId) return "This draft belongs to another incident. It cannot be applied to the current board.";
  const age = now - Date.parse(draft.queuedAt);
  if (!Number.isFinite(age) || age < -60_000 || age > 24 * 60 * 60 * 1000) return "This draft is more than 24 hours old or its device time is invalid. Review and re-enter it on the current board.";
  if (draft.expectedRevision !== revision) return "The board has changed since this draft was prepared. Check whether it was already saved; otherwise download the draft and re-enter the change on the latest board.";
  return "";
}

export function commandSaveConfirmed(draft: CommandDraft, receipt: { ok?: boolean; incidentId?: string; requestId?: string; savedRevision?: number }) {
  return receipt.ok === true && receipt.incidentId === draft.incidentId && receipt.requestId === draft.requestId && receipt.savedRevision === draft.expectedRevision + 1;
}

// Describe the proposal without treating a local draft as a confirmed change.
export function commandDraftSummary(change: CommandAction, person: (id:string) => string, hazard: (id:string) => string) {
  const location = (floor?:string, side?:string) => [floor, side && `Side ${side}`].filter(Boolean).join(" · ");
  const chief = (id:string) => id ? person(String(id)) : "No chief assigned";
  switch (change.action) {
    case "return-unit": return `Return ${change.unitId} to Staging`;
    case "assign-unit":
      if (change.status === "Released") return `Release ${change.unitId} from the incident`;
      return [change.unitId, change.assignment === "write-in" ? change.customAssignment : change.assignment,
        location(change.floor, change.side), change.status !== change.assignment && change.status,
        change.crewStrength === null ? "Crew count unknown" : change.crewStrength && `Crew of ${change.crewStrength}`, change.crewNames].filter(Boolean).join(" · ");
    case "add-note": return `Incident note · ${change.note}`;
    case "set-radio": return change.radioChannel ? `Radio channel · ${change.radioChannel}` : "Clear radio channel";
    case "assign-position": return `${change.position} · ${change.assignee ? person(String(change.assignee)) : "Clear assignment"}`;
    case "add-manual-unit": return `Add ${change.unitId} on scene`;
    case "set-building": return [change.floorCount == null ? "Height unknown" : `${change.floorCount} ${change.floorCount===1?'floor':'floors'}`, `Basement ${change.basement}`].join(" · ");
    case "set-rit": return [[change.unitId,...(change.additionalUnitIds ?? [])].filter(Boolean).join(", ") || "No RIT unit", chief(change.chiefEmployeeId), change.readiness].join(" · ");
    case "set-rehab-sector": return [change.providerUnitId || "No Rehab crew", chief(change.chiefEmployeeId), change.assignmentNote || "No location note"].join(" · ");
    case "set-rehab": return [(Array.isArray(change.unitIds) && change.unitIds.join(", ")) || "No Rehab units", chief(change.chiefEmployeeId), change.assignmentNote || "No location note"].join(" · ");
    case "add-hazard": return [change.label, location(change.floor, change.side)].filter(Boolean).join(" · ");
    case "update-hazard": return [hazard(change.hazardId), change.status, change.mitigationNote].filter(Boolean).join(" · ");
    case "remove-hazard": return `Remove ${hazard(change.hazardId)}`;
    case "set-support": return `${change.resource} · ${String(change.status).replaceAll("_", " ")}`;
    default: return "Review the downloaded draft before proceeding.";
  }
}
