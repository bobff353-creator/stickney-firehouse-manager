"use client";
import { equipmentGroups, equipmentGroupLabel } from "./inventory-equipment-groups";
import { announceFleetChange } from "./fleet-check-refresh";
import { dailyBeforeWeekly, rigQueue, otherRigChecks, rigCheckLabels, rigReportsSavedToday, type CheckType, type RigJob } from "./inventory-rig-queue";
import {CrewBoard,VisualRig,Handoff,PrintLabel,RepairFollowup} from "./rig-workspace"
import {Connectivity,ReadingRecovery} from "./rig-extras"
import {board} from "./rig-workspace-model"
import {RigTools,VehiclePlans} from "./rig-setup"
import { InventoryWorkIcon } from "./inventory-work-icon";
import { WorkflowPractice } from "./scenario-help";
import InventoryChecklistLibrary from "./inventory-checklist-library";
import InventoryCrewProblem from "./inventory-crew-problem";
import EquipmentContinuity from './equipment-continuity';
import { kitPouches, kitStatus } from "./inventory-kit-model";
import InventoryContainerContents from "./inventory-container-contents";
import { isInventoryContainer } from './inventory-container-picker';
import InventoryGroupedChecklist from "./inventory-grouped-checklist";
import { inventoryAdminGroups, inventoryLocationFilter, isChecklistLocation, isEmpty1203Placeholder } from "./inventory-location-filter";
import InventoryBulkReview from './inventory-bulk-review';
import MeterCheckEditor, { MeterTemplateEditor } from './inventory-meter-check';
import { meterTemplate, type MeterResponse } from './inventory-meter-model';
import {repairsForFinding} from './equipment-continuity-model';
import { checkNextAction } from "./workflow-status";
import { SaveStatus } from "./save-status";
import { ServiceScheduleFields, ServiceScheduleSummary } from "./inventory-service-fields";
import { equipmentServiceOverview, serviceDateLabel, serviceToday, serviceScheduleInput } from "./inventory-service-schedule";

/* Authenticated inventory images must load directly so the browser sends the department session cookie. */
/* eslint-disable @next/next/no-img-element */

import { FormEvent, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { inventoryPreviewItems } from "./inventory-preview";
import { ambulanceJumpBagChecklist, checklistLocation } from "./inventory-check-containers";
import { engineWeeklyRole, equipmentDueForCheck, matchesWeeklyRole, weeklyRecurrenceLabel, type EngineWeeklyRoles } from "./inventory-check-recurrence";
import DrugCheckEditor from './inventory-drug-check';
import {ChecklistAlerts,ItemAlerts} from "./check-alert-editor";
import {checkAlertProblem,drugSchema,checkEntryOptions,itemCheckFields,type DrugResponse} from './inventory-drug-model';
import FuelButtons from "./inventory-fuel-buttons";
import { savedVehicleReading, vehicleReading, vehicleReadingNotes, vehicleReadingResult } from "./inventory-vehicle-readings";
import { useWorkspaceViewState } from "./workspace-view-state";
import { confirmLeavingWork, useUnsavedWork } from "./use-unsaved-work";
import InventoryAirSystems from "./inventory-air-systems";
import { airCheckLines } from "./inventory-air-checks";
import InventoryCapture from './inventory-capture';
import { createConditionalJsonReader } from './conditional-json-reader';
import { indexFirstBy, groupByKey, sortCheckItems, equipmentNameOrder } from './inventory-index';
import InventoryReports from './inventory-reports';
import DailyEditor from "./inventory-daily-editor";
import { dailyTool, dailySection, dailyBadge, dailySections, dailyLevels, savedToolLevel, toolNotes } from "./inventory-daily";
import InventoryCheckJourney from "./inventory-check-journey";
import { canSubmitInspection, initialCheckSection, inspectionReviewStatus, stockExpiryDays } from "./inventory-check-flow";
import { assetAttention } from "./inventory-asset-attention";
import { createInventorySaveReferences } from "./inventory-save-reference";
import { filterRepairOrders, filterStock, inventoryRefreshInterval, openRepair, recordedRepairCost, repairStage, stockAttention as stockAttentionState, stockGroups, type StockFilter } from "./inventory-workspace-filters";
import "./inventory/workspace-improvements.css";

type OperationsView = "due" | "inventory" | "check" | "equipment" | "air" | "reports" | "readiness" | "service" | "stock" | "builder" | "legacy_check" | "legacy_service";
type Row = Record<string, string | number | boolean | string[] | null>;
type CheckCard = {
  apparatusId: string;
  name: string;
  checkType: "daily" | "weekly" | "inventory" | "air_pack" | "drug";
  active: Row | undefined;
  pending: number;
  total: number;
  configured: number;
};
type Employee = { id: string; name: string; rank?: string };
type OperationsData = {
  configured: boolean;
  apparatus: Row[];
  engineRoles?: EngineWeeklyRoles | null;
  compartments: Row[];
  equipment: Row[];
  retiredEquipment: Row[];
  checks: Row[];
  checkItems: Row[];
  exceptions: Row[];
  workOrders: Row[];
  workOrderDocuments: Row[];
  inspectionSchedules: Row[];
  stock: Row[];
  supplyLocations?: string[] | null;
  restockRequests: Row[];
  locationChanges: Row[];
  scbaTemplates: Row[];
  scbaEntries: Row[];
  viewer?: { email?: string; role?: string; scope?:string };
  error?: string;
};

const emptyData: OperationsData = {
  configured: false,
  apparatus: [],
  compartments: [],
  equipment: [],
  retiredEquipment: [],
  checks: [],
  checkItems: [],
  exceptions: [],
  workOrders: [],
  workOrderDocuments: [],
  inspectionSchedules: [],
  stock: [],
  restockRequests: [],
  locationChanges: [],
  scbaTemplates: [],
  scbaEntries: [],
};

const inspectionTypes = [
  ["daily", "Daily inspection"],
  ["weekly", "Weekly mechanical inspection"],
  ["inventory", "Inventory check"],
  ["air_pack", "Air pack check"],
  ["drug", "Drug inventory"],
] as const;

const categoryOptions = [
  ["vehicle", "Vehicle"],
  ["air_pack", "Air pack"],
  ["equipment", "Equipment"],
] as const;

const weekDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function focusSubmittedHeading(node: HTMLHeadingElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: "center", behavior: "instant" });
}

function isScbaEligible(apparatus: Row) {
  const name = value(apparatus, "name").toLowerCase();
  const assetType = value(apparatus, "asset_type").toLowerCase();
  return name !== "1211" && !name.includes("utv") && assetType !== "utv";
}

function value(row: Row, key: string) {
  const item = row[key];
  return item === null || item === undefined ? "" : String(item);
}

function routineCheckNotNeeded(apparatus: Row | undefined, checkType: string) {
  return value(apparatus || {}, "status").trim().toLowerCase().replace(/[\s-]+/g, "_") === "out_of_service"
    && ["daily", "weekly"].includes(checkType);
}

function formatDate(input: Row[string]) {
  if (input === null || input === undefined || input === "") return "Not recorded";
  const numeric = Number(input);
  const date = Number.isFinite(numeric) && numeric > 0
    ? new Date(numeric)
    : new Date(String(input));
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Chicago",
    hourCycle: "h23",
  }).format(date);
}

function formatStatus(input: Row[string]) {
  if(input==='drug')return 'Drug inventory';
  return value({ status: input }, "status")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) || "Not recorded";
}

function isNumericReadingItem(item: Row) {
  return ["numeric", "mileage", "quantity"].includes(value(item, "response_type"))
    || (/\b(mileage|odometer)\b/i.test(value(item, "equipment_name")) || /\b(miles|milage|millage)\b/i.test(value(item, "equipment_name")));
}

function isFluidLevelItem(item: Row) {
  return /\b(engine oil|transmission fluid)\b/i.test(value(item, "equipment_name"));
}

function numericReadingLabel(item: Row) {
  const responseType = value(item, "response_type");
  if (responseType === "quantity") return "Quantity counted";
  if (responseType === "mileage" || /\b(miles|mileage|odometer|milage|millage)\b/i.test(value(item, "equipment_name"))) return "Current mileage / odometer";
  return "Numeric reading";
}

function numericReadingInputValue(input: Row[string]) {
  if (input === null || input === undefined || input === "") return "";
  const numeric = Number(input);
  return Number.isFinite(numeric) ? String(numeric) : "";
}

function displayNumericReading(input: Row[string]) {
  const inputValue = numericReadingInputValue(input);
  if (!inputValue) return "";
  const numeric = Number(inputValue);
  return Number.isFinite(numeric) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(numeric) : "";
}

const repairStages = [
  ["new", "New"],
  ["assigned", "Assigned"],
  ["in_repair", "In Repair"],
  ["waiting_parts", "Waiting Parts"],
  ["closed", "Completed"],
] as const;

function normalizedRepairStatus(item: Row) {
  return repairStage(item);
}

type ScannedEquipment = {
  name?: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  barcode: string;
};

function parseScannedEquipment(rawValue: string): ScannedEquipment {
  const raw = rawValue.trim();
  const fields: ScannedEquipment = { barcode: raw };
  const assign = (key: string, input: unknown) => {
    if (typeof input !== "string" && typeof input !== "number") return;
    const item = String(input).trim();
    if (!item) return;
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (["name", "equipment", "product", "description"].includes(normalized)) fields.name = item;
    if (["manufacturer", "maker", "brand"].includes(normalized)) fields.manufacturer = item;
    if (["model", "modelnumber", "partnumber", "sku"].includes(normalized)) fields.model = item;
    if (["serial", "serialnumber", "sn"].includes(normalized)) fields.serialNumber = item;
    if (["barcode", "asset", "assettag", "gtin", "upc", "ean"].includes(normalized)) fields.barcode = item;
  };

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      Object.entries(parsed).forEach(([key, item]) => assign(key, item));
    }
  } catch {
    // Most barcodes are plain text, so JSON parsing is intentionally optional.
  }

  try {
    const url = new URL(raw);
    url.searchParams.forEach((item, key) => assign(key, item));
  } catch {
    // A scanned value does not need to be a URL.
  }

  raw.split(/[\n|;]/).forEach((part) => {
    const match = part.match(/^\s*([^:=]+)\s*[:=]\s*(.+)\s*$/);
    if (match) assign(match[1], match[2]);
  });

  // GS1 application identifiers: (01) GTIN and (21) serial number.
  const gtin = raw.match(/(?:^|\()01\)?(\d{14})/);
  const serial = raw.match(/(?:\u001d|\()21\)?([^\u001d(]+)/i);
  if (gtin) fields.barcode = gtin[1];
  if (serial) fields.serialNumber = serial[1].trim();
  return fields;
}

function EmployeeNotifyPicker({
  employees,
  selectedIds,
  onChange,
  emptyText,
  className = "",
}: {
  employees: Employee[];
  selectedIds: string[];
  onChange: (employeeIds: string[]) => void;
  emptyText: string;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const filteredEmployees = useMemo(() => employees.filter((employee) => (
    !deferredQuery || `${employee.name} ${employee.rank || ""}`.toLowerCase().includes(deferredQuery)
  )), [deferredQuery, employees]);
  const selectedEmployees = useMemo(() => {
    const selected = new Set(selectedIds);
    return employees.filter((employee) => selected.has(employee.id));
  }, [employees, selectedIds]);
  const toggleEmployee = (employeeId: string) => {
    onChange(selectedIds.includes(employeeId)
      ? selectedIds.filter((id) => id !== employeeId)
      : [...selectedIds, employeeId]);
  };
  const selectMatching = () => {
    onChange([...new Set([...selectedIds, ...filteredEmployees.map((employee) => employee.id)])]);
  };

  return <fieldset className={`employee-notify-picker ${className}`.trim()}>
    <legend>Assign this repair notice</legend>
    <div className="employee-notify-summary">
      <div><strong>{selectedIds.length ? `${selectedIds.length} selected` : "No employees selected"}</strong><span>Selected employees see an assigned notice in the app. This does not send an email, text, or push notification.</span></div>
      {selectedIds.length ? <button type="button" onClick={() => onChange([])}>Clear</button> : null}
    </div>
    <p>For an urgent safety problem, also contact the officer using your department procedure. Saving a notice is not confirmation that someone has read it.</p>
    {selectedEmployees.length ? <div className="employee-notify-selected" aria-label="Selected employees">{selectedEmployees.map((employee) => <span key={employee.id}>{employee.name}<button type="button" aria-label={`Remove ${employee.name}`} onClick={() => toggleEmployee(employee.id)}>×</button></span>)}</div> : null}
    {employees.length ? <details className="employee-notify-directory">
      <summary><span>Choose employees</span><small>{employees.length} available</small></summary>
      <div className="employee-notify-tools">
        <label><span>Search by name or rank</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Start typing a name…" /></label>
        <button type="button" disabled={!filteredEmployees.length} onClick={selectMatching}>Select matching</button>
      </div>
      <div className="employee-notify-roster" role="group" aria-label="Employee recipients">
        {filteredEmployees.length ? filteredEmployees.map((employee) => <label key={employee.id}>
          <input type="checkbox" name="assignedEmployeeIds" value={employee.id} checked={selectedIds.includes(employee.id)} onChange={() => toggleEmployee(employee.id)} />
          <span><strong>{employee.name}</strong>{employee.rank ? <small>{employee.rank}</small> : null}</span>
        </label>) : <p>No employees match that search.</p>}
      </div>
    </details> : <p className="employee-notify-empty">{emptyText}</p>}
  </fieldset>;
}

function ScbaTemplateEditor({
  apparatus,
  template,
  busy,
  onSave,
}: {
  apparatus: Row;
  template?: Row;
  busy: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<boolean>;
}) {
  const [positions, setPositions] = useState<string[]>(Array.isArray(template?.pack_positions) ? template.pack_positions.map(String) : []);
  const [includeRit, setIncludeRit] = useState(template ? template.include_rit !== false : true);
  const [spareCount, setSpareCount] = useState(Number(template?.spare_bottle_count || 0));
  return <form className="scba-template-editor" onSubmit={(event) => {
    event.preventDefault();
    void onSave({
      action: "save_scba_template",
      apparatusId: value(apparatus, "id"),
      packPositions: positions.map((position) => position.trim()).filter(Boolean),
      includeRit,
      spareBottleCount: spareCount,
    });
  }}>
    <header><div><span>WEEKLY AIR PACK TEMPLATE</span><h3>{value(apparatus, "name")}</h3></div><b>{positions.length} riding positions</b></header>
    <p>Set the SCBA riding positions carried on this rig. The weekly sheet also records each harness number, cylinder number, 4500-PSI reading, electronics result, RIT bag, and spare cylinders.</p>
    <fieldset><legend>SCBA pack riding positions</legend>
      {positions.length ? positions.map((position, index) => <div className="scba-position-editor" key={index}>
        <label><span>Position {index + 1}</span><input value={position} onChange={(event) => setPositions((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} required /></label>
        <button type="button" onClick={() => setPositions((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
      </div>) : <div className="ops-empty"><strong>No riding positions configured.</strong><p>Add the first position or keep only the RIT/spare bottle sections.</p></div>}
      <button type="button" className="scba-add-position" disabled={positions.length >= 12} onClick={() => setPositions((current) => [...current, `Riding position ${current.length + 1}`])}>+ Add riding position</button>
    </fieldset>
    <div className="scba-template-options">
      <label><input type="checkbox" checked={includeRit} onChange={(event) => setIncludeRit(event.target.checked)} /> Include R.I.T. bag check</label>
      <label><span>Spare bottle count</span><input type="number" min="0" max="20" value={spareCount} onChange={(event) => setSpareCount(Number(event.target.value))} /></label>
    </div>
    <button className="ops-primary" disabled={busy || (!positions.length && !includeRit && spareCount === 0)}>Save weekly SCBA template</button>
  </form>;
}

function ScbaEntryEditor({
  entry,
  busy,
  canCheck,
  onSave,
  onDirty = () => {},
}: {
  entry: Row;
  busy: boolean;
  canCheck: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<boolean>;
  onDirty?: (id: string, dirty: boolean) => void;
}) {
  const savedResult = value(entry, "result") || "pending";
  const isPack = value(entry, "section") === "pack";
  const revision = JSON.stringify([entry.checked_at, entry.result, entry.issue_kind, entry.harness_number, entry.cylinder_number, entry.psi, entry.notes]);
  const readDraft = () => ({ revision, dirty: false, harnessNumber: (isPack && value(entry, "asset_number")) || value(entry, "harness_number"), cylinderNumber: value(entry, "mounted_asset_number") || (!isPack && value(entry, "asset_number")) || value(entry, "cylinder_number"), psi: value(entry, "psi"), result: savedResult === "pending" ? "" : value(entry,"issue_kind") || savedResult, notes: value(entry, "notes") });
  const [draft, setDraft] = useState(readDraft);
  // Refresh untouched fields only. A crew refresh must never discard a local edit.
  if (!draft.dirty && draft.revision !== revision) setDraft(readDraft());
  const result = draft.result;
  const conflict = draft.dirty && draft.revision !== revision;
  const edit = (field: "harnessNumber" | "cylinderNumber" | "psi" | "result" | "notes", text: string) => {
    setDraft(current => ({ ...current, [field]: text, dirty: true }));
    onDirty(value(entry, "id"), true);
  };
  const issueKind = result==="missing"||result==="damaged" ? result : null;
  const isNotApplicable = result === "not_applicable" || result==="missing";
  return <form className={`scba-entry result-${savedResult}`} onSubmit={async (event) => {
    event.preventDefault();
    if (busy || conflict || !canCheck) return;
    const saved = await onSave({
      action: "record_scba_entry",
      entryId: value(entry, "id"),
      expectedCheckedAt: entry.checked_at || null,
      harnessNumber: draft.harnessNumber,
      cylinderNumber: draft.cylinderNumber,
      psi: draft.psi,
      issueKind,
      result: issueKind ? "failed" : result,
      notes: draft.notes,
    });
    if (saved) { setDraft(current => ({ ...current, dirty: false })); onDirty(value(entry, "id"), false); }
  }}>
    <header><div><span>{formatStatus(entry.section)}</span><h4>{value(entry, "label")}</h4>{entry.location_snapshot ? <small>{value(entry, "location_snapshot")}</small> : null}</div><b>{formatStatus(entry.issue_kind||savedResult)}</b></header>
    {conflict && <p className="check-draft-warning" role="alert">Another saved version arrived while you were editing. Your draft is still here. <button type="button" disabled={busy} onClick={() => { if (window.confirm("Discard this local draft and load the saved crew entry?")) { setDraft(readDraft()); onDirty(value(entry, "id"), false); } }}>Discard draft &amp; load crew entry</button></p>}
    <fieldset disabled={busy || !canCheck} className="scba-entry-fields">
      {isPack ? <label><span>Harness number</span><input name="harnessNumber" value={draft.harnessNumber} onChange={event => edit("harnessNumber", event.target.value)} readOnly={Boolean(entry.asset_number)} required={!isNotApplicable} /></label> : null}
      <label><span>Cylinder number</span><input name="cylinderNumber" value={draft.cylinderNumber} onChange={event => edit("cylinderNumber", event.target.value)} readOnly={Boolean(entry.mounted_asset_number) || (Boolean(entry.asset_number) && !isPack)} required={!isNotApplicable} /></label>
      <label><span>PSI (fill to 4500)</span><input name="psi" type="number" inputMode="numeric" min="0" max="6000" value={draft.psi} onChange={event => edit("psi", event.target.value)} disabled={result==="missing"} required={!isNotApplicable} placeholder={result==="missing"?"Missing":"4500"} /></label>
      <label><span>{isPack ? "Electronics operational" : "Condition"}</span><select required value={result} onChange={(event) => edit("result", event.target.value)}><option value="">Choose result</option><option value="pass">Pass</option><option value="missing">Missing</option><option value="damaged">Broken / damaged</option><option value="failed">Issue</option><option value="not_applicable">N/A</option></select></label>
    </fieldset>
    <label className="scba-entry-notes"><span>Deficiency / note</span><textarea name="notes" rows={2} value={draft.notes} disabled={busy || !canCheck} onChange={event => edit("notes", event.target.value)} required={result === "failed" || !!issueKind} placeholder={result === "failed" || issueKind ? "Describe the issue" : "Optional note"} /></label>
    {draft.dirty && <small className="check-draft-warning">Unsaved changes — select Save entry before submitting.</small>}
    <footer>{value(entry, "checked_at") ? <small>Saved {formatDate(entry.checked_at)} by {value(entry, "checked_by") || "department crew"}</small> : <small>Not checked yet</small>}<button className="ops-primary" disabled={busy || conflict || !canCheck || !result}>{savedResult === "pending" ? "Save entry" : "Update entry"}</button></footer>
  </form>;
}

function EngineWeeklyRolesCard({ roles, busy, canEdit, unavailable, onSwitch }: {
  roles: EngineWeeklyRoles;
  busy: boolean;
  canEdit: boolean;
  unavailable: string[];
  onSwitch: (engine: "1201" | "1203") => void;
}) {
  const firstOut = roles.first_out;
  const reserve = firstOut === "1201" ? "1203" : "1201";
  return <section className="ops-card engine-weekly-roles" aria-label="Engine order for weekly checks">
    <h3>Engine order for weekly checks</h3>
    <p>{firstOut
      ? <><strong>First out</strong> · Engine {firstOut}<br /><strong>Second out (reserve)</strong> · Engine {reserve}</>
      : "First out has not been set. Weekly checks currently show the shared vehicle checklist."}</p>
    {canEdit && <>
      <p>Choose the engine that goes first. The other engine becomes reserve. This applies to new weekly checks.</p>
      <div className="engine-weekly-actions">{(["1201", "1203"] as const).filter(rig => rig !== firstOut).map(rig => {
        const outOfService = unavailable.includes(rig);
        const second = rig === "1201" ? "1203" : "1201";
        return <button className="ops-primary" type="button" key={rig} disabled={busy || outOfService} onClick={() => {
          if (window.confirm(`Move Engine ${rig} to first out and Engine ${second} to reserve? This updates new weekly checks. Checks already started keep their items.`)) {
            onSwitch(rig);
          }
        }}>{outOfService ? `Engine ${rig} is out of service` : `Move ${rig} to first out`}</button>;
      })}</div>
    </>}
  </section>;
}
export default function InventoryOperations({
  view,
  onSetup,
  setupSection,
  adminWorkspace = false,
  departmentId = "",
  initialSetupCompartment = "",
  initialApparatusId = "",
  initialDueRigId = "",
  initialEquipmentId = "",
  initialAirRecord = "",
  onEquipmentRecords,
  initialWorkOrderId = "",initialReportId="",
  initialCheckType = "",
  initialResumeId = "",
  initialRepairNotice = false,
  maintenanceMode = false,
  showAllChecks = false,
  onMaintenance,
  onRigSelected,
  startPreview=false,
  onCheckSubmitted,
  onCheckOpened,
  onOpenUnit,
  scanRequest = 0,
  canCheck = false,
  canManageRepairs = false,
  canSetup = false,
  onRepairs = onSetup,
  onAir = onSetup,
  onReports,
  onBackToDue,
  onRecords,
  onNavigate,
  duePrimaryAction,
}: {
  view: OperationsView;
  onSetup: () => void;
  adminWorkspace?: boolean;
  departmentId?: string;
  initialSetupCompartment?: string;
  setupSection?: "equipment" | "checks" | "settings";
  initialApparatusId?: string;
  initialDueRigId?: string;
  initialEquipmentId?: string;
  initialAirRecord?: string;
  onEquipmentRecords?: (rigId: string) => void;
  initialWorkOrderId?: string;initialReportId?:string;
  initialCheckType?: "daily" | "weekly" | "inventory" | "air_pack" | "drug" | "";
  initialResumeId?: string;
  initialRepairNotice?: boolean;
  maintenanceMode?: boolean;
  showAllChecks?: boolean;
  onMaintenance?: () => void;
  onRigSelected?: (apparatusId: string) => void;
  startPreview?:boolean;
  onCheckSubmitted?: (apparatusId: string) => void;
  onCheckOpened?: (apparatusId: string, type: CheckType, id: string) => void;
  onOpenUnit?: (apparatusId: string, checkType: CheckCard["checkType"], resumeId?: string) => void;
  scanRequest?: number;
  canCheck?: boolean;
  canManageRepairs?: boolean;
  canSetup?: boolean;
  onRepairs?: () => void;
  onAir?: (id?: string) => void;
  onReports?: (checkId?: string) => void;
  onBackToDue?: () => void;
  onNavigate?: (view: "equipment" | "service" | "stock") => void;
  duePrimaryAction?: ReactNode;
  onRecords?: (records: Pick<OperationsData, "equipment" | "checks" | "checkItems"> | null) => void;
}) {
  const [data, setData] = useState<OperationsData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [saveReceipt, setSaveReceipt] = useState<{ at: number; reference: string } | null>(null);
  const mutationPending = useRef(false);
  const [saveReferences] = useState(createInventorySaveReferences);
  const [scbaDirty, setScbaDirty] = useState<Record<string, boolean>>({});
  const [meterDirty, setMeterDirty] = useState<Record<string, boolean>>({});
  const handleMeterDirty = useCallback((id: string, dirty: boolean) => setMeterDirty(current => current[id] === dirty ? current : {...current,[id]:dirty}),[]);
  const [journey, setJourney] = useState<{ checkId: string; section: string } | null>(null);
  const [stockSearch, setStockSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [stockLocation, setStockLocation] = useState("all");
  const [selectedStockLots, setSelectedStockLots] = useState<Record<string, string>>({});
  const [dueRigId, setDueRigId] = useState(initialDueRigId);
  const [outstanding,toggleOutstanding]=useState(false);
  const [previousDueRigId, setPreviousDueRigId] = useState(initialDueRigId);
  const [submittedCheck, setSubmittedCheck] = useState("");
  const [error, setError] = useState("");
  const [itemSaveError, setItemSaveError] = useState<{ name: string; message: string } | null>(null);
  const itemSavePending = useRef(false);
  const itemSaveGeneration = useRef(0);
  const readPending = useRef<Promise<boolean> | null>(null);
  const readController = useRef<AbortController | null>(null);
  const readerMounted = useRef(true);
  const packetReader = useRef(createConditionalJsonReader());
  const appliedRevision = useRef<string | null>(null);
  const [accessRequired, setAccessRequired] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [repairNoticeAssignees, setRepairNoticeAssignees] = useState<string[]>([]);
  const [deficiencyAssignees, setDeficiencyAssignees] = useState<string[]>([]);
  const [viewerEmployeeId, setViewerEmployeeId] = useState("");
  const [selectedApparatusId, setSelectedApparatusId] = useState(initialApparatusId);
  const [selectedCheckId, setSelectedCheckId] = useState("");
  const [inspectionMenuOpen, setInspectionMenuOpen] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [deficiencyItem, setDeficiencyItem] = useState<Row | null>(null);
  const [savedIssueItemId, setSavedIssueItemId] = useState("");
  const [numericReadings, setNumericReadings] = useState<Record<string, string>>({});
  const [vehicleReadings, setVehicleReadings] = useState<Record<string, { value: string; comments: string }>>({});
  function clearVehicleReading(id: string) {
    setVehicleReadings(current => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }
  const [editingEquipment, setEditingEquipment] = useState<Row | null>(null);
  const [equipmentDraft,setEquipmentDraft] = useState({id:'',dirty:false});
  const [containerDraftDirty,setContainerDraftDirty] = useState(false);
  const reportContainerDraft = useCallback((dirty:boolean)=>setContainerDraftDirty(dirty),[]);
  const [directoryId, selectDirectoryId] = useState("");
  const compartmentMode = view === "builder" && canSetup && adminWorkspace && setupSection === "equipment" && Boolean(initialSetupCompartment);
  const currentCompartment = compartmentMode && selectedApparatusId === initialApparatusId
    ? data.compartments.find(row => row.apparatus_id === initialApparatusId && row.id === initialSetupCompartment)
    : undefined;
  const selectedDirectoryEquipment = directoryId
    ? data.equipment.find(item => item.id === directoryId && !item.retired_at && (!compartmentMode ||
      (currentCompartment && item.apparatus_id === initialApparatusId && item.compartment_id === initialSetupCompartment)))
    : undefined;
  const returnToEquipment = useRef("");
  const searchRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  function setSelectedDirectoryEquipment(item: Row | null) {
    if (!item) returnToEquipment.current = directoryId;
    selectDirectoryId(item ? value(item, "id") : "");
    if (view !== "equipment") return;
    const url = new URL(window.location.href);
    url.searchParams.set("view", "equipment");
    if (item) url.searchParams.set("equipment", value(item, "id"));
    else url.searchParams.delete("equipment");
    window.history.replaceState(window.history.state, "", url);
  }
  const equipmentLinkApplied=useRef(false);
  const rigFilterApplied = useRef(false);
  const repairLinkApplied=useRef(false);
  const [linkedRepairId,setLinkedRepairId]=useState('');

  const [scannerTarget, setScannerTarget] = useState<"create" | "edit" | "search">("create");
  const [equipmentSearch, setEquipmentSearch] = useWorkspaceViewState("equipment-search", "");
  const [equipmentWindow, setEquipmentWindow] = useState({ key: "", limit: 50 });
  const [equipmentRigFilter, setEquipmentRigFilter] = useWorkspaceViewState("equipment-rig", "all");
  const [equipmentSort, setEquipmentSort] = useWorkspaceViewState<"rig" | "name" | "compartment" | "status">("equipment-sort", "rig");
  const [equipmentAttention, setEquipmentAttention] = useState("all");
  const [repairEquipment, setRepairEquipment] = useState<Row | null>(null);
  const [groupFilter, setGroupFilter] = useState("");
  const [editorLocation, setEditorLocation] = useState("");
  const [setupSearch, setSetupSearch] = useState("");
  const [setupLocation, setSetupLocation] = useState({rigId:initialApparatusId,locationId:initialSetupCompartment,containerId:''});
  const [builderTask, setBuilderTask] = useState(startPreview?"preview":setupSection === "checks" ? "library" : "items");
  const [locationDraft, setLocationDraft] = useState<string | null>(null);
  const locationNameRef = useRef<HTMLInputElement>(null);
  const supplyLocationRef = useRef<HTMLInputElement>(null);
  const [stockSetupDirty, setStockSetupDirty] = useState(false);
  const [stockWorkspace, setStockWorkspace] = useState<"supplies" | "add" | "requests">("supplies");
  const [showAllTemplateItems, setShowAllTemplateItems] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState({rig:'',type:''});
  const [setupLimit, setSetupLimit] = useState(24);
  const [refreshError, setRefreshError] = useState("");
  const [templateType, setTemplateType] = useState("inventory");
  const [unitSearch, setUnitSearch] = useWorkspaceViewState("check-unit-search", "");
  const [editorSection, setEditorSection] = useState("basics");
  const directorySummaryRef = useRef<HTMLElement>(null);
  const builderTopRef = useRef<HTMLElement>(null);
  const scheduleEditorRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if ((view !== "equipment" && !compartmentMode) || loading) return;
    if (!directoryId) {
      if (!returnToEquipment.current) return;
      const row = Array.from(resultRef.current?.querySelectorAll("button") || [])
        .find(button => button.dataset.record === returnToEquipment.current);
      returnToEquipment.current = "";
      (row || searchRef.current)?.focus();
      return;
    }
    directorySummaryRef.current?.focus({ preventScroll: true });
    directorySummaryRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [loading, directoryId, view, compartmentMode]);
  const editingContainer = Boolean(canSetup && editingEquipment && isInventoryContainer(editingEquipment,data.equipment));
  const showingContents = editingContainer && editorSection === "contents";
  const openEquipmentEditor = (item: Row, section = "basics") => { if (item.scba_asset_kind) { onAir(value(item, "id")); return; } setContainerDraftDirty(false); setEquipmentDraft({id:value(item,'id'),dirty:false}); setError(""); setMessage(""); setEditorSection(section); setEditorLocation(value(item,"compartment_id")); setEditingEquipment(item); };
  const closeEquipmentEditor = () => { if (confirmLeavingWork()) { setEditingEquipment(null); setEquipmentDraft({id:'',dirty:false}); } };
  const changeBuilderTask = (task: string) => {
    setBuilderTask(task);
    window.requestAnimationFrame(() => {
      const target = task === "schedules" ? scheduleEditorRef.current : builderTopRef.current;
      target?.scrollIntoView({ block: "start", behavior: "auto" });
    });
  };
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [repairPath, setRepairPath] = useState<"notice" | "work" | null>(initialRepairNotice && canManageRepairs ? "notice" : null);
  const [noticeSaveState, setNoticeSaveState] = useState<"unsaved" | "saving" | "saved" | "failed" | null>(null);
  const [workOrderDirty, setWorkOrderDirty] = useState(false);
  const changeRepairPath = (next: "notice" | "work" | null) => { if (!confirmLeavingWork()) return; setRepairPath(next); setWorkOrderDirty(false); setNoticeSaveState(null); setRepairNoticeAssignees([]); };
  const [maintenanceApparatusId, setMaintenanceApparatusId] = useState(maintenanceMode && initialApparatusId ? initialApparatusId : "all");
  const [maintenanceSection, setMaintenanceSection] = useState<"history" | "open" | "reminders">("history");
  const [repairSearch, setRepairSearch] = useState("");
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [repairApparatus, setRepairApparatus] = useState("all");
  const [repairToComplete, setRepairToComplete] = useState<Row | null>(null);
  const [repairFilter, setRepairFilter] = useState("open");
  const [repairPriority, setRepairPriority] = useState("all");
  const [selectedMaintenanceOrder, setSelectedMaintenanceOrder] = useState<Row | null>(null);

  // A recheck link is navigation only. Never start a new inspection on a link click.
  const [recheck,setRecheck] = useState(() => {
    if (view !== "check" || typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const target = params.get("target"), type = params.get("recheck");
    return type && target && params.get("apparatus")===initialApparatusId && Object.hasOwn(rigCheckLabels,type)
      ? {type,target,rig:initialApparatusId} : null;
  });
  const [checkSearch, setCheckSearch] = useState("");
  const [checkResultFilter, setCheckResultFilter] = useState<"pending" | "all" | "completed" | "failed">("pending");
  const [checkCompartmentFilter, setCheckCompartmentFilter] = useState("all");
  const [bulkPassGroup, setBulkPassGroup] = useState<{ label: string; itemIds: string[] } | null>(null);
  const [relocationItem, setRelocationItem] = useState<Row | null>(null);
  const [relocationApparatusId, setRelocationApparatusId] = useState("");
  const [relocationCompartmentId, setRelocationCompartmentId] = useState("");
  const [locationReviewNotes, setLocationReviewNotes] = useState<Record<string, string>>({});
  const [mountedSections, setMountedSections] = useState<{checkId:string; sections:string[]}>({checkId:'',sections:[]});
  const [crewPreview, setCrewPreview] = useState<{ rig: string; type: CheckType } | null>(null);
  const savedEquipment = useRef<Row[]>([]);
  const equipmentFormRef = useRef<HTMLFormElement>(null);
  const [setupEntry, setSetupEntry] = useState({ rig: "", compartment: "", parent: "", kind: "individual" });
  const [setupEntryDirty, setSetupEntryDirty] = useState(false);
  const setupCreateAttempt = useRef<{ draft: string; id: string } | null>(null);
  const [recentSetupContainer, setRecentSetupContainer] = useState<Row | null>(null);
  const equipmentEditorRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!editingEquipment?.id) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    equipmentEditorRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { document.body.style.overflow = previousOverflow; previousFocus?.focus({preventScroll:true}); };
  }, [editingEquipment?.id]);
  const requestedCheckOpenedRef = useRef(false);
  const lastScanRequestRef = useRef(0);

  useEffect(() => {
    if (!scanRequest || scanRequest === lastScanRequestRef.current) return;
    lastScanRequestRef.current = scanRequest;
    setScannerTarget("search");
    setScannerOpen(true);
  }, [scanRequest]);

  const closeScanner = useCallback(() => {
    setScannerOpen(false);
  }, [setScannerOpen]);

  const fillEquipmentForm = useCallback((scan: ScannedEquipment) => {
    if (scannerTarget === "search") {
      setEquipmentSearch(scan.barcode);
      return;
    }
    const form = scannerTarget === "edit" ? equipmentEditorRef.current : equipmentFormRef.current;
    if (!form) return;
    const fill = (name: string, input?: string) => {
      if (!input) return;
      const element = form.elements.namedItem(name);
      if (element instanceof HTMLInputElement) {
        element.value = input;
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    fill("name", scan.name);
    fill("manufacturer", scan.manufacturer);
    fill("model", scan.model);
    fill("serialNumber", scan.serialNumber);
    fill("barcode", scan.barcode);
  }, [scannerTarget, setEquipmentSearch]);

  const load = useCallback(async ({ background = false, fresh = false }: { background?: boolean; fresh?: boolean } = {}) => {
    if (background && itemSavePending.current) return false;
    if (background && (document.visibilityState === "hidden" || !navigator.onLine)) return false;
    if (fresh) itemSaveGeneration.current += 1;
    // Foreground reloads after a save must get a fresh response, not an older read.
    while (readPending.current) {
      if (background && !fresh) return readPending.current;
      await readPending.current;
    }
    if (!readerMounted.current) return false;
    const controller = new AbortController();
    readController.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const request = (async () => {
    const readGeneration = itemSaveGeneration.current;
    if (!background) setLoading(true);
    try {
      const contextPromise = background ? null : Promise.all([
        fetch("/api/dashboard", { cache: "no-store", signal }).catch(() => null),
        fetch("/api/permissions", { cache: "no-store", signal }).catch(() => null),
      ]);
      const response = await packetReader.current.read('/api/operations' + (view === 'stock' ? '?stockLocations=1' : ''), { signal });
      const revision = response.headers.get('x-content-revision');
      if (controller.signal.aborted || readGeneration !== itemSaveGeneration.current || itemSavePending.current) return false;
      // A fresh authorized read confirmed the exact packet already applied here.
      // Explicit refresh/save recovery still parses and reapplies the full snapshot.
      if (background && !fresh && response.ok && revision && revision === appliedRevision.current) {
        await response.body?.cancel();
        setLastSyncedAt(Date.now()); setRefreshError(''); setAccessRequired(false);
        return true;
      }
      const payload = await response.json().catch(() => ({})) as Partial<OperationsData>;
      if (!response.ok || payload.configured !== true) {
        if (!background) setAccessRequired(response.status === 401 || response.status === 403);
        throw new Error(payload.error || "Operational records are unavailable.");
      }
      // An earlier crew refresh must not replace a newer acknowledged result.
      if (controller.signal.aborted || readGeneration !== itemSaveGeneration.current || itemSavePending.current) return false;
      appliedRevision.current = revision;
      onRecords?.({ equipment: payload.equipment || [], checks: payload.checks || [], checkItems: payload.checkItems || [] });
      if (view === "equipment" && initialApparatusId && !rigFilterApplied.current) {
        rigFilterApplied.current = true;
        const rig = payload.apparatus?.some(item => item.id === initialApparatusId);
        setEquipmentRigFilter(rig ? initialApparatusId : "all");
        setEquipmentSearch("");
        if (!rig) setMessage("That apparatus is unavailable. Showing all equipment.");
      }
      if(initialEquipmentId&&!equipmentLinkApplied.current){
        equipmentLinkApplied.current=true;
        const item=(payload.equipment||[]).find(row=>value(row,'id')===initialEquipmentId&&!value(row,'retired_at'));
        if (item) {
          selectDirectoryId(initialEquipmentId);
          if (!initialApparatusId && payload.apparatus?.some(rig => rig.id === item.apparatus_id))
            setEquipmentRigFilter(value(item, "apparatus_id"));
        }
        else setMessage('The requested equipment record is unavailable or retired. Search the active directory.');
      }
      if(initialWorkOrderId&&!repairLinkApplied.current){
        repairLinkApplied.current=true;
        const item=(payload.workOrders||[]).find(row=>value(row,'id')===initialWorkOrderId);
        if(item){setLinkedRepairId(initialWorkOrderId);setRepairFilter('all');}
        else setMessage('The requested repair is unavailable in this department. Review the saved repair list.');
      }
      savedEquipment.current = payload.equipment || [];
      setData({
        configured: true,
        apparatus: payload.apparatus || [],
        engineRoles: payload.engineRoles,
        compartments: payload.compartments || [],
        equipment: payload.equipment || [],
        retiredEquipment: payload.retiredEquipment || [],
        checks: payload.checks || [],
        checkItems: payload.checkItems || [],
        exceptions: payload.exceptions || [],
        workOrders: payload.workOrders || [],
        workOrderDocuments: payload.workOrderDocuments || [],
        inspectionSchedules: payload.inspectionSchedules || [],
        stock: payload.stock || [],
        supplyLocations: payload.supplyLocations,
        restockRequests: payload.restockRequests || [],
        locationChanges: payload.locationChanges || [],
        scbaTemplates: payload.scbaTemplates || [],
        scbaEntries: payload.scbaEntries || [],
        viewer: payload.viewer,
      });
      if (contextPromise) {
        const [dashboardResponse, permissionsResponse] = await contextPromise;
        const [dashboard, permissions] = await Promise.all([
          dashboardResponse?.ok ? dashboardResponse.json().catch(() => ({})) as Promise<{ viewer?: { employeeId?: string } }> : {} as { viewer?: { employeeId?: string } },
          permissionsResponse?.ok ? permissionsResponse.json().catch(() => ({})) as Promise<{ employees?: Employee[] }> : {} as { employees?: Employee[] },
        ]);
        if (controller.signal.aborted) return false;
        setViewerEmployeeId(dashboard.viewer?.employeeId || "");
        setEmployees(Array.isArray(permissions.employees) ? permissions.employees : []);
      }
      if (controller.signal.aborted) return false;
      setSelectedApparatusId((current) => current || initialApparatusId || payload.apparatus?.[0]?.id?.toString() || "");
      setLastSyncedAt(Date.now());
      setRefreshError("");
      setAccessRequired(false);
      return true;
    } catch (caught) {
      if (controller.signal.aborted) return false;
      appliedRevision.current = null;
      onRecords?.(null);
      setRefreshError(caught instanceof Error ? caught.message : "Operational records are unavailable.");
      return false;
    } finally {
      if (!background && !controller.signal.aborted) setLoading(false);
    }
    })();
    readPending.current = request;
    try { return await request; }
    finally { if (readPending.current === request) { readPending.current = null; readController.current = null; } }
  }, [initialApparatusId, initialEquipmentId, initialWorkOrderId, onRecords, view, setEquipmentRigFilter, setEquipmentSearch, setSelectedApparatusId]);

  useEffect(() => {
    // Loading is intentionally kicked off once when this operational panel opens.
    readerMounted.current = true;
    void load();
    const refresh = () => { void load({ background: true }); };
    const refreshAfterSave = () => {void load({background:true,fresh:true})};
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("firehouse:inventory-refresh", refreshAfterSave);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      readerMounted.current = false;
      readController.current?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("firehouse:inventory-refresh", refreshAfterSave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  useEffect(() => {
    const interval = window.setInterval(() => { if(document.visibilityState==="visible"&&navigator.onLine)void load({ background: true }); }, view==="check"?12000:view==="due"?45000:inventoryRefreshInterval(view));
    return () => window.clearInterval(interval);
  }, [load, view]);

  useEffect(() => {
    const timer = window.setTimeout(() => void (async () => {
      if (
        loading
        || requestedCheckOpenedRef.current
        || !canCheck
        || !initialCheckType
        || !selectedApparatusId
        || !data.configured
      ) return;
      requestedCheckOpenedRef.current = true;
      const requestedApparatus = data.apparatus.find((item) => value(item, "id") === selectedApparatusId);
      if (routineCheckNotNeeded(requestedApparatus, initialCheckType)) {
        setMessage("Not needed — this apparatus is Out of Service. Daily and weekly checks will resume when Fleet returns it to service.");
        setInspectionMenuOpen(true);
        return;
      }
      const existing = data.checks.find((check) => (
        value(check, "apparatus_id") === selectedApparatusId
        && value(check, "check_type") === initialCheckType
        && value(check, "status") === "in_progress"
        && (!initialResumeId || value(check, "id") === initialResumeId)
      ));
      if (existing) {
        setSelectedCheckId(value(existing, "id"));
        onCheckOpened?.(selectedApparatusId, initialCheckType, value(existing, "id"));
        setInspectionMenuOpen(false);
        setMessage(`Resumed the shared ${value(data.apparatus.find((item) => value(item, "id") === selectedApparatusId) || {}, "name")} ${initialCheckType.replace("_", " ")} inspection.`);
        return;
      }
      if (initialResumeId) {
        setMessage("That check is no longer unfinished. Return to due checks to see what is left.");
        return;
      }
      const scbaTemplate = data.scbaTemplates.find((item) => value(item, "apparatus_id") === selectedApparatusId && item.active !== false);
      const configuredItems = initialCheckType === "air_pack"
        ? airCheckLines(scbaTemplate, data.equipment, selectedApparatusId, engineWeeklyRole(requestedApparatus?.name, data.engineRoles)).length
        : data.equipment.filter((item) => (
          value(item, "apparatus_id") === selectedApparatusId
          && Array.isArray(item.check_types)
          && item.check_types.includes(initialCheckType)
        )).length;
      if (!configuredItems) {
        setError(`This apparatus does not have any items configured for its ${initialCheckType.replace("_", " ")} inspection.`);
        return;
      }
      setBusy(`start-${initialCheckType}-duty`);
      try {
        const response = await fetch("/api/operations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "start_check", apparatusId: selectedApparatusId, checkType: initialCheckType }),
        });
        const result = await response.json().catch(() => ({})) as { checkId?: string; error?: string };
        if (!response.ok || !result.checkId) throw new Error(result.error || "The apparatus inspection could not be opened.");
        onCheckOpened?.(selectedApparatusId, initialCheckType, result.checkId);
        const refreshed = await load({ background: true, fresh: true });
        setSelectedCheckId(result.checkId);
        setSubmittedCheck("");
        setInspectionMenuOpen(false);
        setMessage(refreshed ? "Apparatus check opened. Progress saves item by item." : "Check opened on the server. Use Retry refresh to load its items.");
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "The apparatus inspection could not be opened.");
      } finally {
        setBusy("");
      }
    })(), 0);
    return () => window.clearTimeout(timer);
  }, [canCheck, data, initialCheckType, initialResumeId, load, loading, onCheckOpened, selectedApparatusId]);

  async function action(name: string, payload: Record<string, unknown>) {
    if (mutationPending.current || itemSavePending.current) return false;
    mutationPending.current = true;
    setBusy(name);
    setError("");
    setMessage("");
    setSaveReceipt(null);
    const atomic = ["report_problem", "adjust_stock", "create_notice", "create_work_order", "close_work_order", "update_work_order_status", "create_stock_item", "request_restock", "approve_restock", "fulfill_restock", "create_stock_lot"].includes(String(payload.action));
    let reference: { key: string; id: string } | undefined;
    try {
      reference = atomic ? await saveReferences.acquire(payload, data.viewer?.email || "") : undefined;
      const response = await fetch("/api/operations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(reference ? { ...payload, operationId: reference.id } : payload),
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json() as { error?: string; checkId?: string; requestId?: string; completed?: boolean; equipment?: Row; location?: Row; deleted?:string };
      if (!response.ok) {
        if (response.status < 500 && reference) saveReferences.confirm(reference.key);
        throw new Error(result.error || "The change could not be saved.");
      }
      if ((payload.action === "create_equipment" && payload.createAttemptId && result.equipment?.id !== payload.createAttemptId) ||
          (payload.action === "update_air_alert" && result.equipment?.id !== payload.equipmentId) ||
          (payload.action === "update_equipment" && result.equipment?.id !== payload.equipmentId) ||
          (payload.action === "kit_pouch" && result.equipment?.id !== payload.containerId) ||
          (payload.action === "manage_container_item" && result.equipment?.id !== payload.equipmentId) ||
          (payload.action === "delete_equipment" && result.deleted !== payload.equipmentId)) throw new Error("Save not confirmed. Refresh and review the item.");
      if (payload.action === "create_supply_location" && (!result.location?.id || result.location.name !== payload.name)) {
        throw new Error("Location save was not confirmed. Refresh to check the list.");
      }
      if (payload.action === "start_check" && !result.checkId) throw new Error("Check opening was not confirmed. Refresh before retrying.");
      if (payload.action === "complete_check" && result.completed !== true) throw new Error("Submission was not confirmed. Refresh the check and look for the saved report.");
      if (payload.action === "complete_check" || payload.action === "review_check") announceFleetChange();
      if (reference) saveReferences.confirm(reference.key);
      if (payload.action !== "set_first_out") {
        setSaveReceipt({ at: Date.now(), reference: String(result.requestId || result.checkId || payload.checkId || payload.entryId || payload.lotId || "") });
      }
      // Keep every form mounted while reconciling a successful mutation.
      const refreshed = await load({ background: true, fresh: true });
      if (payload.action === "kit_pouch" && refreshed) {
        // A pouch save updates the parent revision. Only advance from this exact edit.
        const saved = savedEquipment.current.find(row=>row.id===payload.containerId);
        if (saved && saved.updated_at===result.equipment?.updated_at && !equipmentDraft.dirty) {
          setEditingEquipment(current=>current?.id===saved.id && current?.updated_at===payload.expectedUpdatedAt ? saved : current);
        }
      }
      if (payload.action === "complete_check") {
        setSubmittedCheck(String(payload.checkId));
        onCheckSubmitted?.(selectedApparatusId);
      }
      if (payload.action === "start_check") {
        setSelectedCheckId(result.checkId!);
        setSubmittedCheck("");
        onCheckOpened?.(selectedApparatusId, payload.checkType as CheckType, result.checkId!);
      }
      const confirmations: Record<string, string> = {
        start_check: "Inspection opened. Progress saves item by item.",
        set_first_out: `Engine ${payload.firstOut} is first out. Engine ${payload.firstOut === "1201" ? "1203" : "1201"} is reserve.`,
        record_scba_entry: "Air-pack entry saved. Progress has been refreshed.",
        review_check: "Review decision saved. The report status has been refreshed.",
        adjust_stock: "Stock quantity and movement audit saved together.",
        create_supply_location: "Supply location saved. Choose it when adding a supply or receiving a new lot.",
        create_stock_item: "Supply, initial lot and initial quantity audit saved together.",
        create_stock_lot: "New lot and receipt audit saved. Existing lots and their dates are retained.",
        request_restock: "Restock request saved for administrator approval.",
        approve_restock: "Restock request approved.",
        fulfill_restock: "Restock request marked fulfilled. Record each actual stock receipt against its lot; this action does not change quantities.",
        create_notice: `Repair notice saved. Assigned in-app to ${(payload.assignedEmployeeNames as string[] | undefined)?.join(", ") || "the selected employees"}. No email, text, or push was sent. Follow it in All repair records.`,
        report_problem: "Work order saved for the repair team.",
        create_work_order: "Work order opened. Follow progress and add service documents in Maintenance history.",
        complete_check: "Inspection submitted for administrator review. Find the saved report in Reports.",
        update_equipment: "Equipment changes saved. Existing inspection history is retained.",
        kit_pouch: "Compartment saved.",
        create_equipment: payload.itemType==="consumable" ? "Supply saved." : "Equipment added to the selected compartment.",
        manage_container_item: "Container contents saved. Existing check history is unchanged.",
        delete_equipment: "Item removed from active inventory. Saved history is retained.",
        register_1204_air: "Registered four packs and twelve bottles. Eleven duplicate inventory rows now appear only on air checks.",
        update_air_alert: "Air equipment notifications saved.",
        save_air_asset: "Air equipment record saved. View its details below; location changes apply to the next check.",
        log_air_maintenance: "Completed maintenance saved to this equipment ID. Service status and hydro dates are unchanged.",
        close_work_order: "Repair completion saved to maintenance history. Equipment service status is retained; review it separately before returning equipment to use.",
        update_work_order_status: "Repair status updated. The saved record is shown below.",
        request_location_change: "Location change submitted for administrator approval. The official location is unchanged until approved.",
      };
      setMessage(refreshed ? (confirmations[String(payload.action)] || `${name.replaceAll("_", " ")} saved. The records below have been refreshed.`) : "Your change was saved, but the refreshed records could not be loaded. Retry the refresh before reviewing the saved preview.");
      return true;
    } catch (caught) {
      setError(caught instanceof TypeError || caught instanceof SyntaxError || (caught instanceof DOMException && ["TimeoutError", "AbortError"].includes(caught.name)) ? "Save confirmation was not received. Refresh and check the record before trying again; the server may have saved it. Retry the same details to confirm the original save without repeating the quantity change." : caught instanceof Error ? caught.message : "The change could not be saved.");
      return false;
    } finally {
      mutationPending.current = false;
      setBusy("");
    }
  }

  async function recordCheckItems(name: string, payload: Record<string, unknown>) {
    if (itemSavePending.current || mutationPending.current) return false;
    itemSavePending.current = true;
    itemSaveGeneration.current += 1;
    setBusy(name);
    setError("");
    setItemSaveError(null);
    setMessage("");
    setSaveReceipt(null);
    try {
      const currentItem = name==="deficiency"?deficiencyItem:data.checkItems.find(i=>i.id===payload.checkItemId);
      const response = await fetch("/api/operations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({...payload,seen:name.startsWith("bulk-")?null:currentItem?.checked_at||null}),
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json().catch(() => ({})) as { checkItems?: Row[]; error?: string };
      if (!response.ok) throw new Error(result.error || "The inventory item could not be saved.");
      const savedItems = result.checkItems || [];
      const expectedIds = payload.action === "bulk_record_check_items"
        ? payload.checkItemIds as string[] : [String(payload.checkItemId)];
      if (!savedItems.length || savedItems.some(item => !expectedIds.includes(value(item, "id")) || value(item, "result") !== String(payload.result || "pass"))) {
        throw new Error("The server did not confirm this result. Refresh crew progress before trying again.");
      }
      const savedById = new Map(savedItems.map((item) => [value(item, "id"), item]));
      setData((current) => ({
        ...current,
        checkItems: current.checkItems.map((item) => {
          const saved = savedById.get(value(item, "id"));
          return saved ? { ...item, ...saved } : item;
        }),
      }));
      setLastSyncedAt(Date.now());
      setSaveReceipt({ at: Date.now(), reference: String(payload.checkId || savedItems[0]?.check_id || "") });
      if (["failed","missing","damaged"].includes(String(payload.result))) {
        setSavedIssueItemId(value(savedItems[0], "id"));
      } else setMessage(savedItems.length > 1 ? `${savedItems.length} inventory items passed.` : "Inventory item saved.");
      return true;
    } catch (caught) {
      const message = caught instanceof DOMException && ['TimeoutError','AbortError'].includes(caught.name) ? 'Save confirmation did not arrive. Refresh crew progress before retrying; the server may have saved this result.' : caught instanceof Error ? caught.message : "The inventory item could not be saved.";
      setError(message);
      setItemSaveError({ name, message });
      return false;
    } finally {
      itemSaveGeneration.current += 1;
      itemSavePending.current = false;
      setBusy("");
    }
  }

  useEffect(() => {
    if (savedIssueItemId) void load({ background: true, fresh: true });
  }, [savedIssueItemId, load]);

  async function recordScbaEntry(name: string, payload: Record<string, unknown>) {
    if (itemSavePending.current || mutationPending.current) return false;
    const original = data.scbaEntries.find(row => value(row, 'id') === payload.entryId);
    if (!original) return false;
    itemSavePending.current = true;
    itemSaveGeneration.current += 1;
    setBusy(name); setError(''); setMessage(''); setSaveReceipt(null);
    try {
      const response = await fetch('/api/operations', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
      const result = await response.json() as {scbaEntry?:Row;error?:string};
      if (!response.ok) throw new Error(result.error || 'The air-pack entry could not be saved.');
      const saved = result.scbaEntry;
      if (!saved || value(saved,'id') !== payload.entryId || value(saved,'check_id') !== value(original,'check_id') || value(saved,'result') !== payload.result || (saved.issue_kind??null)!==(payload.issueKind??null) || !value(saved,'checked_at')) throw new Error('The server did not confirm this entry. Refresh crew progress before retrying.');
      setData(current => ({...current,scbaEntries:current.scbaEntries.map(row => value(row,'id') === payload.entryId ? {...row,...saved} : row)}));
      setLastSyncedAt(Date.now());
      setSaveReceipt({at:Date.now(),reference:value(saved,'id')});
      setMessage('Air-pack entry saved. Progress updated.');
      return true;
    } catch (caught) {
      setError(caught instanceof DOMException && ['TimeoutError','AbortError'].includes(caught.name) ? 'Save confirmation did not arrive. Refresh crew progress before retrying; the server may have saved this entry.' : caught instanceof Error ? caught.message : 'Save confirmation was not received. Refresh crew progress before retrying.');
      return false;
    } finally {
      itemSaveGeneration.current += 1;
      itemSavePending.current = false;
      setBusy('');
    }
  }

  async function uploadEvidence(apparatusId: string, photo: File, checkItemId?: string) {
    const form = new FormData();
    form.set("apparatusId", apparatusId);
    form.set("photo", photo);
    if (checkItemId) form.set("checkItemId", checkItemId);
    const response = await fetch("/api/operations/evidence", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({})) as { photo?: { id?: string }; error?: string };
    if (!response.ok || !payload.photo?.id) {
      throw new Error(payload.error || "The deficiency photo could not be saved.");
    }
    return payload.photo.id;
  }

  async function saveMeter(item: Row, response: MeterResponse, version: number, complete: boolean, photo: File | null): Promise<Row> {
    if (itemSavePending.current || mutationPending.current) throw new Error('Wait for the current save to finish.');
    itemSavePending.current=true; itemSaveGeneration.current+=1; setBusy(`meter-${item.id}`);
    try {
      const parent=data.checks.find(check => check.id === item.check_id);
      if(!parent) throw new Error('Refresh this weekly check before saving.');
      const photoId=photo ? await uploadEvidence(String(parent.apparatus_id),photo,String(item.id)) : undefined;
      const result=await fetch('/api/operations/meters',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'save_response',id:item.id,response,version,complete,photoId})});
      const payload=await result.json();
      if(!result.ok) throw new Error(payload.error || 'Meter save was not confirmed. Refresh and review before retrying.');
      const saved=(payload.checkItems as Row[] | undefined)?.find(row => row.id === item.id);
      if(!saved || !saved.meter_response) throw new Error('The server did not confirm this meter entry. Refresh and review before retrying.');
      setData(current => ({...current,checkItems:current.checkItems.map(row => row.id === item.id ? {...row,...saved} : row)}));
      setMeterDirty(current => ({...current,[String(item.id)]:false}));
      return {...item,...saved};
    } finally {itemSavePending.current=false;setBusy('');}
  }

  async function saveDrug(item:Row,response:DrugResponse,version:number,complete:boolean,photo:File|null):Promise<Row>{
    if(itemSavePending.current||mutationPending.current)throw new Error('Wait for the current save to finish.');
    itemSavePending.current=true;itemSaveGeneration.current+=1;setBusy(`drug-${item.id}`);
    try{
      const parent=data.checks.find(check=>check.id===item.check_id);
      if(!parent)throw new Error('Refresh this check before saving.');
      const photoId=photo?await uploadEvidence(String(parent.apparatus_id),photo,String(item.id)):undefined;
      const result=await fetch('/api/operations/drugs',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:item.id,response,version,complete,photoId})});
      const payload=await result.json();if(!result.ok)throw new Error(payload.error||'Drug save was not confirmed. Refresh and review before retrying.');
      const saved=(payload.checkItems as Row[]|undefined)?.find(row=>row.id===item.id);
      if(!saved||!saved.drug_response)throw new Error('The server did not confirm this drug entry. Refresh and review before retrying.');
      setData(current=>({...current,checkItems:current.checkItems.map(row=>row.id===item.id?{...row,...saved}:row)}));
      setMeterDirty(current=>({...current,[String(item.id)]:false}));
      return {...item,...saved};
    }finally{itemSaveGeneration.current+=1;itemSavePending.current=false;setBusy('');}
  }

  async function saveMeterTemplate(item: Row,title: string,instructions: string) {
    if(mutationPending.current || itemSavePending.current) throw new Error('Wait for the current save to finish.');
    mutationPending.current=true;setBusy('meter-template');
    try {
      const result=await fetch('/api/operations/meters',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'save_template',id:item.id,version:Number(item.meter_template_version || 0),title,instructions})});
      const payload=await result.json();
      if(!result.ok || !payload.equipment) throw new Error(payload.error || 'Template save was not confirmed.');
      setData(current => ({...current,equipment:current.equipment.map(row => row.id === item.id ? {...row,...payload.equipment} : row)}));
      return {...item,...payload.equipment} as Row;
    } finally {mutationPending.current=false;setBusy('');}
  }

  async function restartWeekly(check:Row,reason:string){
    if(mutationPending.current||itemSavePending.current||unsavedCheck)return;
    mutationPending.current=true;itemSaveGeneration.current+=1;setBusy('restart-weekly');setMessage('');
    try{
      const response=await fetch('/api/operations/restart-weekly',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:check.id,reason})});
      const saved=await response.json();if(!response.ok||saved.saved!==true||!saved.checkId)throw new Error(saved.error||'The archive and replacement were not confirmed. Refresh and review before retrying.');
      const refreshed=await load({fresh:true});setSelectedCheckId(saved.checkId);setInspectionMenuOpen(false);
      setMessage(refreshed?'Original check archived in Reports & approvals. The new mechanical check is unanswered.':'The original was archived and its replacement created, but the refreshed checklist could not be loaded. Refresh before continuing.');
    }catch(error){setMessage(error instanceof Error?error.message:'The archive was not confirmed. Refresh and review before retrying.');}
    finally{itemSaveGeneration.current+=1;mutationPending.current=false;setBusy('');}
  }

  async function uploadMaintenanceDocument(workOrderId: string, file: File, documentType: string, note: string, uploadId?: string) {
    const form = new FormData();
    form.set("workOrderId", workOrderId);
    form.set("file", file);
    if (uploadId) form.set("uploadId", uploadId);
    form.set("documentType", documentType);
    form.set("note", note);
    const response = await fetch("/api/operations/documents", { method: "POST", body: form, signal: AbortSignal.timeout(45000) });
    const payload = await response.json().catch(() => ({})) as { document?: { id?: string }; error?: string };
    if (response.status === 413) throw new Error("This file is too large. Choose a smaller photo or PDF.");
    if (!response.ok || !payload.document?.id || (uploadId && uploadId !== payload.document.id)) throw new Error(payload.error || "Upload unconfirmed. Retry the same file before adding another.");
    await load({ background: true, fresh: true });
    setMessage("Service document added to the apparatus maintenance history.");
  }

  async function uploadEquipmentPhoto(item: Row, photo: File) {
    const form = new FormData();
    form.set("apparatusId", value(item, "apparatus_id"));
    form.set("compartmentId", value(item, "compartment_id"));
    form.set("equipmentId", value(item, "id"));
    form.set("viewKey", `interior-equipment-${value(item, "id")}`);
    form.set("viewLevel", "equipment");
    form.set("doorState", "not_applicable");
    form.set("photo", photo);
    const response = await fetch("/api/digital-twin", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(payload.error || "The equipment photo could not be saved.");
  }

  const equipmentById = useMemo(() => indexFirstBy(data.equipment, row => value(row, 'id')), [data.equipment]);
  const compartmentById = useMemo(() => indexFirstBy(data.compartments, row => value(row, 'id')), [data.compartments]);
  const apparatusById = useMemo(() => indexFirstBy(data.apparatus, row => value(row, 'id')), [data.apparatus]);
  const checkItemsByCheck = useMemo(() => groupByKey(data.checkItems, row => value(row, 'check_id')), [data.checkItems]);
  const scbaEntriesByCheck = useMemo(() => groupByKey(data.scbaEntries, row => value(row, 'check_id')), [data.scbaEntries]);
  const apparatusActiveChecks = useMemo(() => data.checks.filter((check) => (
    value(check, "status") === "in_progress"
    && (!selectedApparatusId || value(check, "apparatus_id") === selectedApparatusId)
  )), [data.checks, selectedApparatusId]);
  const targetCheckId = selectedCheckId || initialResumeId;
  const activeCheck = targetCheckId
    ? apparatusActiveChecks.find((check) => value(check, "id") === targetCheckId)
    : apparatusActiveChecks[0];
  const activeCheckId = activeCheck ? value(activeCheck, 'id') : '';
  const activeItems = useMemo(() => activeCheckId ? sortCheckItems(checkItemsByCheck.get(activeCheckId) || [], equipmentById, compartmentById) : [], [activeCheckId, checkItemsByCheck, equipmentById, compartmentById]);
  const savedIssue = activeItems.find(item => item.id === savedIssueItemId && ["failed","missing","damaged"].includes(value(item,"result")));
  const savedIssueNoticeIds = new Set(data.exceptions.filter(notice => notice.check_item_id === savedIssueItemId).map(notice => notice.id));
  const savedIssueRepair = savedIssue ? data.workOrders.find(order => order.linked_exception_id && savedIssueNoticeIds.has(order.linked_exception_id) && openRepair(order)) : undefined;
  const deficiencyRepairs = deficiencyItem ? repairsForFinding(deficiencyItem, data.exceptions, data.workOrders).filter(openRepair) : [];
  const activeScbaEntries = useMemo(() => activeCheck && value(activeCheck, 'check_type') === 'air_pack' ? scbaEntriesByCheck.get(activeCheckId) || [] : [], [activeCheck, activeCheckId, scbaEntriesByCheck]);
  const activeCheckType = value(activeCheck || {}, "check_type");
  const firstPendingMedication = view === "check" && activeCheckType === "drug"
    ? activeItems.find(row => row.result === "pending" && row.drug_schema && drugSchema(row.drug_schema)?.mode === "medication")
    : undefined;
  const checkIsOpen = view === "check" && Boolean(activeCheck) && !inspectionMenuOpen;
  const originalWeeklyItems = activeCheckType === "weekly" ? activeItems.filter(item => {
    const equipment = equipmentById.get(value(item, "equipment_id"));
    return equipment && Array.isArray(equipment.check_types) && !equipment.check_types.includes("weekly");
  }).length : 0;
  const activeAllowsRelocation = activeCheckType === "inventory";
  const activeChecklistRows = activeCheckType === "air_pack" ? activeScbaEntries : activeItems;
  const unsavedReadings = activeItems.some(item => {
    const reading = numericReadings[value(item, "id")];
    return reading !== undefined && numericReadingInputValue(reading) !== numericReadingInputValue(item.numeric_reading);
  });
  const unsavedScba = activeScbaEntries.some(item => scbaDirty[value(item, "id")]);
  const unsavedMeters = activeItems.some(item => meterDirty[value(item,'id')]);
  const unsavedVehicleReadings = activeItems.some(item => {
    const draft = vehicleReadings[value(item, "id")];
    const tool = dailyTool(item, activeCheckType);
    if (draft && tool) return draft.value !== savedToolLevel(tool, value(item, "notes"));
    const spec = vehicleReading(value(item, "equipment_id"), activeCheckType);
    if (!draft || !spec) return false;
    const saved = savedVehicleReading(spec, value(item, "notes"));
    return draft.value !== saved.value || draft.comments !== saved.comments;
  });
  const unsavedCheck = unsavedReadings || unsavedScba || unsavedMeters || unsavedVehicleReadings;
  useUnsavedWork(Boolean(locationDraft) || stockSetupDirty || setupEntryDirty || unsavedCheck || workOrderDirty || noticeSaveState === "unsaved" || noticeSaveState === "failed" || (equipmentDraft.dirty && equipmentDraft.id === value(editingEquipment || {},'id')), Boolean(busy) || noticeSaveState === "saving");
  const pendingItems = activeChecklistRows.filter((item) => value(item, "result") === "pending").length;
  const requiredDaily = dailyBeforeWeekly(data, activeCheck);
  const dailyBlocked = Boolean(requiredDaily && !pendingItems && activeChecklistRows.length && !unsavedCheck && !refreshError && !busy && canCheck);
  const submissionReview = dailyBlocked
    ? { heading: "Finish today’s Daily check first", detail: "Your Weekly entries are saved. Return to Weekly after the Daily check is submitted." }
    : inspectionReviewStatus(activeChecklistRows.length, pendingItems, unsavedCheck, Boolean(refreshError), Boolean(busy), canCheck);
  const dailyActions = requiredDaily && activeCheck ? <>
    {canCheck && onOpenUnit && <button type="button" className="ops-primary"
      disabled={Boolean(busy) || unsavedCheck || Boolean(refreshError) || (!requiredDaily.activeId && !requiredDaily.configured)}
      onClick={() => onOpenUnit(String(activeCheck.apparatus_id), "daily", requiredDaily.activeId || undefined)}>
      {requiredDaily.activeId ? "Continue Daily check" : requiredDaily.configured ? "Start Daily check" : "Daily check needs setup"}
    </button>}
    <button type="button" disabled={Boolean(busy) || unsavedCheck} onClick={() => void load({ background: true, fresh: true })}>Refresh Daily status</button>
  </> : null;
  const completedItems = activeChecklistRows.length - pendingItems;
  const checkProgress = activeChecklistRows.length ? Math.round((completedItems / activeChecklistRows.length) * 100) : 0;
  const groupJumpBag = ambulanceJumpBagChecklist(apparatusById.get(selectedApparatusId)?.name, activeCheckType);
  const checkCompartments = [...new Set(activeItems.map(item => checklistLocation(item, groupJumpBag)))];
  const sectionFor = (item: Row) => activeCheckType === "daily" ? dailySection(item) : checklistLocation(item, groupJumpBag);
  const sectionNames = activeCheckType === "daily" ? Object.values(dailySections) : activeCheckType === "air_pack" ? ["pack", "rit", "spare"] : checkCompartments;
  const checkSections = sectionNames.map(id => {
    const rows = activeChecklistRows.filter(item => activeCheckType === "air_pack" ? value(item, "section") === id : sectionFor(item) === id);
    return { id, label: activeCheckType === "air_pack" ? ({ pack: "SCBA packs", rit: "R.I.T. bag", spare: "Spare bottles" }[id] || id) : id, total: rows.length, pending: rows.filter(item => value(item, "result") === "pending").length };
  }).filter(section => section.total > 0);
  const recheckType = recheck?.rig === selectedApparatusId ? recheck?.type : null;
  const focusRow = recheck && recheckType===activeCheckType ? activeChecklistRows.find(row =>
    row.id===recheck.target || row.equipment_id===recheck.target) : undefined;
  const focusSection = focusRow && (activeCheckType==="air_pack" ? value(focusRow,"section") : sectionFor(focusRow));
  const checkId = value(activeCheck || {}, "id");
  const currentSection = journey?.checkId === checkId && (["all", "review"].includes(journey.section) || checkSections.some(section => section.id === journey.section))
    ? journey.section : focusSection || initialCheckSection(checkSections);
  // Pin the initial section once; incoming crew results never navigate for the user.
  if (activeCheck && journey?.checkId !== checkId) setJourney({ checkId, section: currentSection });
  const changeCheckSection = (section: string) => {
    setRecheck(null);
    // Mount a section on first use, then retain it so unsaved meter/drug drafts survive Back/Next.
    setMountedSections(previous => ({checkId, sections:[...new Set([...(previous.checkId === checkId ? previous.sections : []),currentSection,section])]}));
    setJourney({ checkId, section }); setCheckSearch(""); setCheckResultFilter(currentSection === "review" || checkSections.find(item => item.id === section)?.pending === 0 ? "all" : "pending"); setCheckCompartmentFilter("all");
    window.requestAnimationFrame(() => { const heading = document.getElementById("check-step-heading"); heading?.focus({ preventScroll: true }); heading?.scrollIntoView({ block: "start" }); });
  };
  const filteredActiveItems = activeItems.filter((item) => {
    if (focusRow) return item.id===focusRow.id;
    const result = value(item, "result");
    const failed = ["failed", "missing", "damaged"].includes(result);
    const matchesResult = checkResultFilter === "all"
      || (checkResultFilter === "pending" && result === "pending")
      || (checkResultFilter === "failed" && failed)
      || (checkResultFilter === "completed" && result !== "pending" && !failed);
    const compartment = checklistLocation(item, groupJumpBag);
    const matchesCompartment = checkCompartmentFilter === "all" || compartment === checkCompartmentFilter;
    const query = checkSearch.trim().toLowerCase();
    const matchesSearch = !query || [value(item, "equipment_name"), compartment, value(item, "compartment_label"), value(item, "source_form")]
      .some((field) => field.toLowerCase().includes(query));
    return matchesResult && matchesCompartment && matchesSearch;
  });
  const visibleCheckItemIds = new Set(filteredActiveItems.map(item => value(item, "id")));
  const groupedActiveItems = [...activeItems.reduce((groups, item) => {
    const label = sectionFor(item);
    const group = groups.get(label) || [];
    group.push(item);
    groups.set(label, group);
    return groups;
  }, new Map<string, Row[]>())];
  if (activeCheckType === "daily") groupedActiveItems.sort(([a], [b]) => sectionNames.indexOf(a) - sectionNames.indexOf(b));
  const pendingLocationChanges = data.locationChanges.filter((item) => value(item, "status") === "pending");
  const pendingLocationChangeByEquipmentId = new Map(
    pendingLocationChanges.map((item) => [value(item, "equipment_id"), item]),
  );
  const relocationEquipment = relocationItem
    ? data.equipment.find((item) => value(item, "id") === value(relocationItem, "equipment_id"))
    : undefined;
  const relocationCurrentApparatus = relocationEquipment
    ? data.apparatus.find((item) => value(item, "id") === value(relocationEquipment, "apparatus_id"))
    : undefined;
  const { storageLocations, checklistLocations } = useMemo(() => {
    const entries = groupByKey(data.equipment, row => row.compartment_id);
    const checklistLocations = data.compartments.filter(location =>
      !isEmpty1203Placeholder(departmentId, apparatusById.get(value(location, "apparatus_id"))?.name, location, entries.get(location.id) || []));
    const storageLocations = checklistLocations.filter(location =>
      !isChecklistLocation(departmentId, location.label, entries.get(location.id)));
    return { storageLocations, checklistLocations };
  }, [data.compartments, data.equipment, departmentId, apparatusById]);
  const openRelocation = (item: Row) => {
    const equipment = data.equipment.find((row) => value(row, "id") === value(item, "equipment_id"));
    const apparatusId = equipment ? value(equipment, "apparatus_id") : selectedApparatusId;
    const availableCompartments = storageLocations.filter((row) => value(row, "apparatus_id") === apparatusId);
    setRelocationItem(item);
    setRelocationApparatusId(apparatusId);
    const assigned = availableCompartments.find(place => place.id === equipment?.compartment_id);
    setRelocationCompartmentId(assigned ? value(assigned, "id") : "");
  };
  const renderActiveItem = (item: Row, preview = false) => {
    const itemCanCheck = canCheck && !preview;
    const itemId = value(item, "id");
    if(drugSchema(item.drug_schema))return <DrugCheckEditor key={itemId} initialOpen={!preview && (item.id === focusRow?.id || item.id === firstPendingMedication?.id)} item={item} apparatus={value(selectedApparatus||{},'name')} preview={preview} busy={Boolean(busy)} canCheck={itemCanCheck} onDirty={handleMeterDirty} onSave={(response,version,complete,photo)=>saveDrug(item,response,version,complete,photo)}/>;
    if (meterTemplate(item.meter_template) && (!preview || templateType === 'weekly')) return <MeterCheckEditor key={itemId} item={item} apparatus={value(selectedApparatus || {},'name')} busy={Boolean(busy)} preview={preview} canCheck={itemCanCheck} onDirty={handleMeterDirty} onSave={(response,version,complete,photo) => saveMeter(item,response,version,complete,photo)}/>;
    const numericItem = isNumericReadingItem(item);
    const fluidItem = isFluidLevelItem(item);
    const observation = vehicleReading(value(item, "equipment_id"), preview ? templateType : activeCheckType);
    const tool = dailyTool(item, preview ? templateType : activeCheckType);
    const level = tool && tool.level !== "none" ? dailyLevels[tool.level] : null;
    const selectedLevel = tool ? vehicleReadings[itemId]?.value ?? savedToolLevel(tool, value(item, "notes")) : "";
    const currentObservation = observation ? vehicleReadings[itemId] ?? savedVehicleReading(observation, value(item, "notes")) : null;
    const savedReading = displayNumericReading(item.numeric_reading);
    const reading = numericReadings[itemId] ?? numericReadingInputValue(item.numeric_reading);
    const compartment = value(item, "compartment_label") || "Location not assigned";
    const existingRepairs = preview ? [] : repairsForFinding(item, data.exceptions, data.workOrders).filter(openRepair);
    const allowsRelocation = preview ? templateType === "inventory" : activeAllowsRelocation;
    const pendingLocationChange = !preview && allowsRelocation
      ? pendingLocationChangeByEquipmentId.get(value(item, "equipment_id"))
      : undefined;
    return (
      <article key={itemId} className={`check-row result-${value(item, "result")} ${numericItem ? "numeric-reading-row" : ""}`}>
        <div className="check-item-copy">
          <strong>{value(item, "equipment_name")}{Number(item.quantity_required || 1) > 1 ? ` × ${item.quantity_required}` : ""}</strong>
          <small>{compartment}</small>
          {preview && weeklyRecurrenceLabel(item.weekly_recurrence) ? <small>{weeklyRecurrenceLabel(item.weekly_recurrence)}</small> : null}
          {existingRepairs.length > 0 && <details className="check-known-issue"><summary>Open repair already recorded</summary>{existingRepairs.map(order => <p key={String(order.id)}><a href={`/inventory?workOrder=${encodeURIComponent(String(order.id))}`} target="_blank" rel="noopener">View open repair · {String(order.summary)}</a> · {formatStatus(String(order.status))}</p>)}</details>}
          {value(item, "source_form") ? <details className="check-item-details"><summary>Details</summary><p>{value(item, "source_form")}</p></details> : null}
          {pendingLocationChange ? <small className="location-change-pending">Wrong location reported · awaiting administrator review</small> : null}
        </div>
        <div className="check-result">
          <span>{tool && value(item, "notes") ? value(item, "notes").split("\n")[0] : (observation && savedVehicleReading(observation, value(item, "notes")).value) || (fluidItem && value(item, "notes").startsWith("Fluid level:")) ? value(item, "notes").split("\n")[0] : numericItem && savedReading ? `${savedReading}${value(item, "response_type") === "mileage" || (/\b(mileage|odometer)\b/i.test(value(item, "equipment_name")) || /\b(miles|milage|millage)\b/i.test(value(item, "equipment_name"))) ? " miles" : ""}` : value(item, "result").replace("_", " ")}</span>
          {value(item, "result") !== "pending" && value(item, "checked_by") ? <small>By {value(item, "checked_by")} · {formatDate(item.checked_at)}</small> : null}
        </div>
        {tool ? <div className="daily-tool">
          {level && <label>{level.label}
            <select disabled={Boolean(busy) || !itemCanCheck} value={selectedLevel} onChange={event => {
              const reading = event.target.value;
              setVehicleReadings(current => ({ ...current, [itemId]: { value: reading, comments: "" } }));
            }}>
              <option value="">Choose a level</option>
              {level.choices.map(option => <option key={option}>{option}</option>)}
            </select>
          </label>}
          <strong>{tool.question}</strong>
          <div className="check-actions">
            <button type="button" className="pass" disabled={Boolean(busy) || !itemCanCheck || Boolean(level && !selectedLevel)}
              onClick={async () => {
                if (await recordCheckItems("item-" + itemId, { action: "record_check_item", checkItemId: itemId, result: "pass", notes: toolNotes(tool, selectedLevel, "pass") })) clearVehicleReading(itemId);
              }}>Pass</button>
            <button type="button" className="failed" disabled={Boolean(busy) || !itemCanCheck}
              onClick={() => { setDeficiencyAssignees([]); setDeficiencyItem({ ...item, notes: toolNotes(tool, selectedLevel, "failed") }); }}>Fail / issue</button>
            <button type="button" disabled={Boolean(busy) || !itemCanCheck || Boolean(selectedLevel)}
              onClick={async () => {
                if (await recordCheckItems("item-" + itemId, { action: "record_check_item", checkItemId: itemId, result: "not_applicable", notes: toolNotes(tool, "", "not_applicable") })) clearVehicleReading(itemId);
              }}>N/A</button>
          </div>
        </div> : observation && !observation.levelButtons && currentObservation ? <div className="numeric-reading-entry">
          {observation.label === "Fuel level" ? <FuelButtons spec={observation} value={currentObservation.value}
            disabled={Boolean(busy) || !itemCanCheck}
            choose={level => setVehicleReadings(current => ({ ...current, [itemId]: { ...currentObservation, value: level } }))} /> : <>
          <label htmlFor={`vehicle-reading-${itemId}`}>{observation.label}{observation.unit ? ` (${observation.unit})` : ""}</label>
          {observation.instruction && <small>{observation.instruction}</small>}
          {observation.options ? <select id={`vehicle-reading-${itemId}`} value={currentObservation.value} disabled={Boolean(busy) || !itemCanCheck} onChange={event => setVehicleReadings(current => ({ ...current, [itemId]: { ...currentObservation, value: event.target.value } }))}>
            <option value="">Choose the observed level</option>{observation.options.map(option => <option key={option}>{option}</option>)}
          </select> : <input id={`vehicle-reading-${itemId}`} type="number" min="0" max={observation.max} step="any" inputMode="decimal" value={currentObservation.value} disabled={Boolean(busy) || !itemCanCheck} onChange={event => setVehicleReadings(current => ({ ...current, [itemId]: { ...currentObservation, value: event.target.value } }))} />}
          </>}
          {observation.commentLabel && <label>{observation.commentLabel} (optional)<textarea rows={2} maxLength={180} value={currentObservation.comments} disabled={Boolean(busy) || !itemCanCheck} onChange={event => setVehicleReadings(current => ({ ...current, [itemId]: { ...currentObservation, comments: event.target.value } }))} /></label>}
          <button type="button" disabled={Boolean(busy) || !itemCanCheck || !vehicleReadingResult(observation, currentObservation.value)} onClick={async () => {
            const result = vehicleReadingResult(observation, currentObservation.value);
            const notes = vehicleReadingNotes(observation, currentObservation.value, currentObservation.comments);
            if (result === "failed") { setDeficiencyAssignees([]); setDeficiencyItem({ ...item, notes }); return; }
            if (result && await recordCheckItems(`item-${itemId}`, { action: "record_check_item", checkItemId: itemId, result, notes })) {
              clearVehicleReading(itemId);
            }
          }}>{vehicleReadingResult(observation, currentObservation.value) === "failed" ? "Record issue" : "Save reading"}</button>
        </div> : numericItem ? <div className="numeric-reading-entry">
          <label htmlFor={`numeric-reading-${itemId}`}>{numericReadingLabel(item)}</label>
          <div>
            <input id={`numeric-reading-${itemId}`} type="number" inputMode="decimal" min="0" step="0.1" placeholder="Enter reading" value={reading} onChange={(event) => setNumericReadings((current) => ({ ...current, [itemId]: event.target.value }))} disabled={Boolean(busy) || !itemCanCheck} />
            <button type="button" disabled={Boolean(busy) || !itemCanCheck || reading.trim() === "" || !Number.isFinite(Number(reading)) || Number(reading) < 0} onClick={() => void recordCheckItems(`item-${itemId}`, { action: "record_check_item", checkItemId: itemId, result: "pass", numericReading: reading })}>Save reading</button>
          </div>
        </div> : fluidItem || observation?.levelButtons ? <div className="check-actions" role="group" aria-label={`Fluid level for ${value(item, "equipment_name")}`}>
          {(observation?.options ?? ["Low", "In range", "High"]).map(level => (
            <button key={level} type="button" className={level === "In range" ? "pass" : "failed"}
              disabled={Boolean(busy) || !itemCanCheck} onClick={async () => {
                const notes = observation
                  ? vehicleReadingNotes(observation, level, currentObservation?.comments ?? "")
                  : `Fluid level: ${level}`;
                if (level !== "In range") {
                  setDeficiencyAssignees([]);
                  setDeficiencyItem({ ...item, notes });
                  return;
                }
                const saved = await recordCheckItems(`item-${itemId}`, { action: "record_check_item", checkItemId: itemId, result: "pass", notes });
                if (saved && observation) clearVehicleReading(itemId);
              }}>{level}</button>
          ))}
        </div> : <div className="check-actions" aria-label={`Check ${value(item, "equipment_name")}`}>
          <button className="pass" disabled={Boolean(busy) || !itemCanCheck} onClick={() => void recordCheckItems(`item-${itemId}`, { action: "record_check_item", checkItemId: itemId, result: "pass" })}>Pass</button>
          <button className="failed" disabled={Boolean(busy) || !itemCanCheck} onClick={() => { setDeficiencyAssignees([]); setDeficiencyItem(item); }}>Issue</button>
          <button disabled={Boolean(busy) || !itemCanCheck} onClick={() => void recordCheckItems(`item-${itemId}`, { action: "record_check_item", checkItemId: itemId, result: "not_applicable" })}>N/A</button>
          {allowsRelocation ? <button className="relocate" disabled={Boolean(busy) || !itemCanCheck || Boolean(pendingLocationChange)} onClick={() => openRelocation(item)}>{pendingLocationChange ? "Location review pending" : "Wrong location"}</button> : null}
        </div>}
        {!preview && observation?.levelButtons && vehicleReadings[itemId]?.value &&
          <p className="check-save-feedback" role="status">Unsaved reading · {vehicleReadings[itemId].value}. Choose a level to continue.</p>}
        {!preview && busy === `item-${itemId}` ? <p className="check-save-feedback" role="status">Saving result…</p> : null}
        {!preview && itemSaveError?.name === `item-${itemId}` ? <p className="check-save-feedback ops-error" role="alert">{itemSaveError.message} This item has not been confirmed saved.</p> : null}
      </article>
    );
  };
  const remainingForCheck = (checkId: string) => {
    const check = data.checks.find((item) => value(item, "id") === checkId);
    const rows = value(check || {}, "check_type") === "air_pack" ? data.scbaEntries : data.checkItems;
    return rows.filter((item) => value(item, "check_id") === checkId && value(item, "result") === "pending").length;
  };
  const selectedApparatus = data.apparatus.find((item) => value(item, "id") === selectedApparatusId);
  const eligibleScbaApparatus = data.apparatus.filter(isScbaEligible);
  const selectedScbaApparatus = eligibleScbaApparatus.find((item) => value(item, "id") === selectedApparatusId);
  const selectedScbaTemplate = selectedScbaApparatus
    ? data.scbaTemplates.find((item) => value(item, "apparatus_id") === value(selectedScbaApparatus, "id"))
    : undefined;
  const selectedEquipment = data.equipment.filter((item) => value(item, "apparatus_id") === selectedApparatusId);
  const setupLocations = setupSection === "checks" ? checklistLocations : storageLocations;
  const selectedCompartments = setupLocations.filter(item => item.apparatus_id === selectedApparatusId);
  const setupLocationFilter = inventoryLocationFilter(data.equipment,setupLocations,selectedApparatusId,setupLocation,
    setupSection === "equipment" ? data.compartments : setupLocations);
  const setupQuery = setupSearch.trim().toLowerCase();
  const checklistParentIds = new Set(
    (view === "builder" && builderTask === "items" ? selectedEquipment : [])
      .filter(item => Array.isArray(item.check_types) && item.check_types.includes(templateType))
      .map(item => value(item, "parent_equipment_id")).filter(Boolean),
  );
  const setupItems = view === "builder" && builderTask === "items" ? setupLocationFilter.items.filter(item => {
    if (setupSection !== "equipment" && !showAllTemplateItems && !checklistParentIds.has(value(item, "id")) && !(Array.isArray(item.check_types) && item.check_types.includes(templateType))) return false;
    if (groupFilter && (item.equipment_group || "unassigned") !== groupFilter) return false;
    if (setupQuery) {
      const parent = equipmentById.get(value(item, "parent_equipment_id"));
      const parentName = parent && !parent.retired_at && !parent.parent_equipment_id &&
        parent.apparatus_id === item.apparatus_id && parent.compartment_id === item.compartment_id ? parent.name : "";
      if (![item.name, item.barcode, item.compartment_label, parentName, equipmentGroupLabel(item.equipment_group)].some(field => String(field || "").toLowerCase().includes(setupQuery))) return false;
    }
    return !duplicatesOnly || selectedEquipment.some(other => other.id !== item.id && other.compartment_id === item.compartment_id && value(other, "name").trim().toLowerCase() === value(item, "name").trim().toLowerCase());
  }) : [];
  const setupGroups = setupItems.length ? inventoryAdminGroups(setupItems, selectedEquipment) : [];
  const expandContents = Boolean(groupFilter || setupQuery || duplicatesOnly || setupLocationFilter.containerId || setupSection === "checks");
  const compartmentItems = currentCompartment ? selectedEquipment.filter(item =>
    item.compartment_id === initialSetupCompartment && !item.retired_at) : [];
  const compartmentReady = currentCompartment && selectedApparatus && !refreshError && selectedCompartments.includes(currentCompartment);
  const entryLocation = setupEntry.rig === selectedApparatusId && selectedCompartments.some(item => value(item, "id") === setupEntry.compartment)
    ? setupEntry.compartment : "";
  const containerKinds = ["kit", "bag", "toolbox", "container"];
  const listedKits = setupSection === "equipment" && builderTask === "kits" ? selectedEquipment.filter(item =>
    !item.parent_equipment_id && isInventoryContainer(item, data.equipment)
    && (!setupQuery || [item.name, item.compartment_label].some(field => String(field || "").toLowerCase().includes(setupQuery)))) : [];
  const setupContainers = data.equipment.filter(item => value(item, "apparatus_id") === selectedApparatusId
    && value(item, "compartment_id") === entryLocation && !item.retired_at && !item.parent_equipment_id
    && containerKinds.includes(value(item, "item_type")));
  if (recentSetupContainer && value(recentSetupContainer, "apparatus_id") === selectedApparatusId
    && value(recentSetupContainer, "compartment_id") === entryLocation && !data.equipment.some(item => value(item, "id") === value(recentSetupContainer, "id"))) {
    setupContainers.push(recentSetupContainer);
  }
  const entryParent = entryLocation && setupContainers.some(item => value(item, "id") === setupEntry.parent) ? setupEntry.parent : "";
  const entryKind = entryParent || setupEntry.rig !== selectedApparatusId ? "individual" : setupEntry.kind;
  const setupTasks = [
    ["library", "Checklist library"],
    ["items", setupSection === "checks" ? "Checklist items" : "Equipment directory"],
    ["kits", "Kits & containers"],
    ["add", setupSection === "checks" ? "Add checklist item" : "Add item"],
    ["alerts", "Checklist notifications"],
    ["schedules", "Check schedules"],
    ["scba", "Air pack setup"],
    ["approvals", `Location requests (${pendingLocationChanges.length})`],
    ["preview", "Member preview"],
  ].filter(([id]) => {
    if (id === builderTask) return true;
    if (!setupSection) return id !== "library" && id !== "kits";
    return setupSection === "checks"
      ? ["library", "items", "add", "alerts", "schedules", "scba", "preview"].includes(id)
      : ["items", "kits", "add", "alerts", "approvals"].includes(id);
  });
  function selectSetupTask(id: string) {
    if (id === builderTask || (setupEntryDirty && !confirmLeavingWork())) return;
    setSetupEntryDirty(false);
    changeBuilderTask(id);
  }
  function openChecklist(type: string, destination: "items" | "scba" | "schedules") {
    if (!confirmLeavingWork()) return;
    setSetupEntryDirty(false);
    setTemplateType(type);
    setSetupLimit(24);
    setShowAllTemplateItems(false);
    setSetupSearch("");
    setGroupFilter("");
    setDuplicatesOnly(false);
    setSetupLocation({ rigId: selectedApparatusId, locationId: "", containerId: "" });
    if (destination === "schedules") setScheduleFilter({ rig: selectedApparatusId, type });
    changeBuilderTask(destination);
  }
  function startSetupEntry(compartment: string, parent = "", kind = "individual") {
    if (setupEntryDirty && !confirmLeavingWork()) return;
    equipmentFormRef.current?.reset();
    setSetupEntryDirty(false);
    setSetupEntry({ rig: selectedApparatusId, compartment, parent, kind });
    changeBuilderTask("add");
    window.requestAnimationFrame(() => equipmentFormRef.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus());
  }

  const configuredItemsFor = (checkType: string) => {
    if (checkType === "air_pack") {
      const template = data.scbaTemplates.find((item) => value(item, "apparatus_id") === selectedApparatusId && item.active !== false);
      return airCheckLines(template, data.equipment, selectedApparatusId, engineWeeklyRole(selectedApparatus?.name, data.engineRoles)).length;
    }
    return selectedEquipment.filter(item => matchesWeeklyRole(item, checkType, engineWeeklyRole(selectedApparatus?.name, data.engineRoles))
      && equipmentDueForCheck(item, checkType, today)).length;
  };
  const myOpenRepairs = data.workOrders.filter((item) => (
    openRepair(item)
    && Array.isArray(item.assigned_employee_ids)
    && Boolean(viewerEmployeeId)
    && item.assigned_employee_ids.includes(viewerEmployeeId)
  ));
  const maintenanceOrders = useMemo(() => data.workOrders.filter((item) => maintenanceApparatusId === "all" || value(item, "apparatus_id") === maintenanceApparatusId), [data.workOrders, maintenanceApparatusId]);
  const visibleMaintenanceHistory = maintenanceMode ? maintenanceOrders.filter(item => normalizedRepairStatus(item) === "closed") : maintenanceOrders;
  const serviceDay = serviceToday();
  const { schedules: serviceSchedules, reminders } = useMemo(
    () => equipmentServiceOverview(data.equipment, serviceDay), [data.equipment, serviceDay],
  );
  const maintenanceSchedules = maintenanceMode ? serviceSchedules.filter(({ item }) => maintenanceApparatusId === "all" || item.apparatus_id === maintenanceApparatusId) : [];
  const openRepairs = data.workOrders.filter(openRepair);
  const unassignedRepairs = openRepairs.filter(item => !item.assigned_to && !value(item, "assigned_employee_ids") && !value(item, "assigned_employee_names"));
  const unassignedRepairIds = new Set(unassignedRepairs.map(item => value(item,"id")));
  const repairButton = (item: Row) => canManageRepairs && (
    <button type="button" className="repair-launch" aria-haspopup="dialog"
      disabled={Boolean(busy)} onClick={() => setRepairToComplete(item)}>
      Record completed repair
    </button>
  );
  const filteredRepairs = filterRepairOrders(data.workOrders, { query: repairSearch, apparatus: repairApparatus, status: repairFilter, priority: repairPriority })
    .filter(item => (!linkedRepairId || value(item,"id") === linkedRepairId) && (!unassignedOnly || unassignedRepairIds.has(value(item,"id"))));
  const openEquipmentIds = useMemo(() => new Set([...data.exceptions, ...data.workOrders.filter(openRepair)].filter(row => !["resolved", "cancelled"].includes(value(row, "status"))).map(row => value(row, "equipment_id")).filter(Boolean)), [data.exceptions, data.workOrders]);
  const attentionForAsset = (item: Row) => assetAttention(item, Date.now(), openEquipmentIds.has(value(item, "id")));
  const dueEquipment = useMemo(() => new Set(reminders.map(({ item }) => value(item, "id"))), [reminders]);
  const documentsForOrder = (orderId: string) => data.workOrderDocuments.filter((item) => value(item, "work_order_id") === orderId);
  const printMaintenanceTicket = (order: Row) => {
    setSelectedMaintenanceOrder(order);
    window.setTimeout(() => window.print(), 80);
  };
  const stockRows = useMemo(() => stockGroups(data.stock), [data.stock]);
  const stockLocations = [...new Set([...(data.supplyLocations || []), ...data.stock.map(row => value(row, "location_id"))])].sort();
  function chooseStockLocation(location: string) {
    setStockLocation(location);
    if (!stockSetupDirty && supplyLocationRef.current) {
      supplyLocationRef.current.value = location && location !== "all" ? location : "Main station";
    }
  }
  async function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = locationDraft?.trim().replace(/\s+/g, " ") || "";
    if (!name || name.toLowerCase() === "all") {
      setError("Enter a location name. All is reserved for the filter.");
      return;
    }
    const existing = stockLocations.find(item => item.trim().replace(/\s+/g, " ").toLowerCase() === name.toLowerCase());
    if (existing) {
      setError(""); setMessage("This location is already available.");
    } else if (!await action("supply-location", { action: "create_supply_location", name })) return;
    if (!stockSetupDirty && supplyLocationRef.current) supplyLocationRef.current.value = existing || name;
    setLocationDraft(null);
  }
  const visibleStockRows = filterStock(stockRows, { query: stockSearch, location: stockLocation, status: stockFilter });
  const stockStatusCounts = { low: 0, expired: 0, expiring: 0 };
  for (const item of stockRows) { const state = stockAttentionState(item); if (state.low) stockStatusCounts.low++; if (state.expired.length) stockStatusCounts.expired++; if (state.expiring.length) stockStatusCounts.expiring++; }
  const equipmentMatches = useMemo(() => {
    const query = equipmentSearch.trim().toLowerCase();
    const apparatusName = (item: Row) => value(apparatusById.get(value(item, "apparatus_id")) || {}, "name");
    const matches = data.equipment.filter((item) => {
      const apparatus = apparatusById.get(value(item, "apparatus_id"));
      const matchesRig = equipmentRigFilter === "all" || value(item, "apparatus_id") === equipmentRigFilter;
      const matchesQuery = !query || [value(item, "name"), value(item,"asset_number"), value(item,"sku"),value(equipmentById.get(value(item,"parent_equipment_id"))||{},"name"), value(item, "manufacturer"), value(item, "model"), value(item, "serial_number"), value(item, "barcode"), value(item, "compartment_label"), value(item, "item_type"), value(item, "service_status"), apparatus ? value(apparatus, "name") : ""]
        .some((field) => field.toLowerCase().includes(query));
      const unavailable = ["out_of_service", "in_repair"].includes(value(item, "service_status"));
      const matchesAttention = equipmentAttention === "all" ||
        (equipmentAttention === "hydro" && assetAttention(item, Date.now(), false).some(entry => entry.kind === "hydro")) || (equipmentAttention === "attention" && assetAttention(item, Date.now(), openEquipmentIds.has(value(item, "id"))).length > 0) || (equipmentAttention === "service" && dueEquipment.has(value(item, "id"))) || (equipmentAttention === "unavailable" && unavailable);
      return matchesRig && matchesQuery && matchesAttention;
    });
    return [...matches].sort((left, right) => {
      const leftKey = equipmentSort === "name" ? value(left, "name")
        : equipmentSort === "compartment" ? `${apparatusName(left)} ${value(left, "compartment_label")} ${value(left, "name")}`
          : equipmentSort === "status" ? `${value(left, "service_status")} ${apparatusName(left)} ${value(left, "name")}`
            : `${apparatusName(left)} ${value(left, "compartment_label")} ${value(left, "name")}`;
      const rightKey = equipmentSort === "name" ? value(right, "name")
        : equipmentSort === "compartment" ? `${apparatusName(right)} ${value(right, "compartment_label")} ${value(right, "name")}`
          : equipmentSort === "status" ? `${value(right, "service_status")} ${apparatusName(right)} ${value(right, "name")}`
            : `${apparatusName(right)} ${value(right, "compartment_label")} ${value(right, "name")}`;
      return equipmentNameOrder.compare(leftKey, rightKey);
    });
  }, [equipmentById,apparatusById, data.equipment, equipmentRigFilter, equipmentSearch, equipmentSort, equipmentAttention, dueEquipment, openEquipmentIds]);
  const equipmentWindowKey = JSON.stringify([equipmentSearch, equipmentRigFilter, equipmentSort, equipmentAttention]);
  const equipmentVisibleCount = equipmentWindow.key === equipmentWindowKey ? equipmentWindow.limit : 50;
  const visibleEquipment = equipmentMatches.slice(0, equipmentVisibleCount);
  const today = new Date();
  const todayDay = weekDays.indexOf(new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long" }).format(today));
  const dueRig = view === "due" ? data.apparatus.find(rig => value(rig, "id") === dueRigId) : undefined;
  const roles = data.engineRoles;
  const dueEngine = dueRig && (dueRig.name === "1201" || dueRig.name === "1203");
  const roleLabel = (rigName: unknown) => {
    const role = engineWeeklyRole(rigName, roles);
    return role === "frontline" ? "First out (frontline)" : role === "reserve" ? "Second out (reserve)" : "First out not set";
  };

  const engineRolesCard = roles ? <EngineWeeklyRolesCard roles={roles} busy={Boolean(busy)} canEdit={view==="builder" && canSetup && !refreshError}
    unavailable={data.apparatus.filter(row => row.status === "out_of_service").map(row => String(row.name))}
    onSwitch={firstOut => void action("first-out", { action: "set_first_out", firstOut, revision: roles.revision })} /> : null;

  const dueRigRepairs = dueRig ? openRepairs.filter(repair => repair.apparatus_id === dueRigId).length : 0;
  const rigWork = view === "due" ? rigQueue(data, dueRigId, today) : null;
  const availableRigChecks = dueRig ? otherRigChecks(data, dueRigId, today) : [];
  const availableAirChecks = availableRigChecks.filter(job => job.type === "air_pack");
  const dueRigAirLines = dueRig ? airCheckLines(
    data.scbaTemplates.find(template => template.apparatus_id === dueRigId && template.active !== false),
    data.equipment,
    dueRigId,
    engineWeeklyRole(dueRig.name, roles),
  ) : [];
  const todayReports = dueRig && !showAllChecks ? rigReportsSavedToday(data.checks, dueRigId, today) : [];
  const nextRigJob = !showAllChecks && canCheck && rigWork
    ? [...rigWork.due, ...rigWork.unfinished].find(job => job.activeId || job.configured)
    : undefined;
  function pickRig(id: string) {
    setDueRigId(id);
    setCrewPreview(null);
    if (id) setPreviousDueRigId(id);
    setUnitSearch("");
    onRigSelected?.(id);
    window.requestAnimationFrame(() => {
      const heading = document.getElementById(id ? "rig-check-heading" : "rig-picker-heading");
      heading?.focus();
      if (id && window.matchMedia("(max-width: 760px)").matches) {
        heading?.closest(".rig-check-queue")?.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
  }

  function rigSubtitle(rig: Row) {
    const type = value(rig, "asset_type");
    const station = value(rig, "station").trim();
    return [type && formatStatus(type), formatStatus(rig.status), station].filter(Boolean).join(" · ");
  }



  function renderRigJobs(jobs: RigJob[], available = false) {
    // Put the next available action first when a different checklist needs setup.
    const ordered = nextRigJob && jobs.includes(nextRigJob) ? [nextRigJob, ...jobs.filter(job => job !== nextRigJob)] : jobs;
    return <div className="rig-check-jobs">{ordered.map((job) => {
      const title = rigCheckLabels[job.type];
      const previewOpen = crewPreview?.rig === dueRigId && crewPreview.type === job.type;
      const nextAction = checkNextAction(Boolean(job.activeId), job.total, job.pending);
      const dueTime = job.dueTime && new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })
        .format(new Date(`1970-01-01T${job.dueTime}:00Z`));
      return <article key={job.activeId || job.type} className={job === nextRigJob ? "rig-check-next" : undefined}>
        <span className="rig-check-symbol"><InventoryWorkIcon name="check" /></span>
        <div>
          {job === nextRigJob && <small className="rig-check-next-label">Next check</small>}
          <h3>{title}</h3>
          {job.type === "air_pack" && !job.activeId && dueRigAirLines.length > 0 && <small>{dueRigAirLines.filter(line => line.section === "pack").length} packs · {dueRigAirLines.filter(line => line.section === "spare").length} spare bottles</small>}
          {job.type === "weekly" && dueEngine && roles && <small>{job.activeId
            ? "Continue the checklist already started"
            : roleLabel(dueRig.name)}</small>}
          <p>{job.activeId ? job.total ? `${job.total - job.pending} of ${job.total} items saved` : "Saved check · item count unavailable"
            : available ? "Available to check today" : job.configured ? "Not started" : "Checklist setup needed"}</p>
          {dueTime && <small>Due by {dueTime}</small>}
          {job.signOutRequired && <small className="rig-check-required">Required for officer sign-out</small>}
        </div>
        <button className="rig-check-job-action" type="button" aria-label={`${job.activeId && job.pending ? "Continue" : nextAction}: ${title}`} disabled={!canCheck || (!job.activeId && !job.configured)} onClick={() => onOpenUnit?.(dueRigId, job.type, job.activeId || undefined)}>
          {job.activeId ? job.pending ? "Continue" : nextAction : job.configured ? "Start" : "Needs setup"}
        </button>
        {!job.activeId && job.configured > 0 && <div className="rig-template-preview">
          <button type="button" aria-expanded={previewOpen} aria-label={`${previewOpen ? "Hide" : "View"} checklist: ${title}`}
            onClick={() => setCrewPreview(previewOpen ? null : { rig: dueRigId, type: job.type })}>{previewOpen ? "Hide checklist" : "View checklist"}</button>
          {previewOpen && <section aria-label={`${title} preview for ${dueRig?.name}`}>
            <p>Read-only preview of the next new check.</p>
            {job.type === "air_pack" ? (["pack", "rit", "spare"] as const).map(section => {
              const lines = dueRigAirLines.filter(line => line.section === section);
              if (!lines.length) return section === "spare" ? <p key={section}>This checklist has no spare bottles.</p> : null;
              return <div key={section}><h4>{section === "pack" ? "SCBA packs" : section === "rit" ? "R.I.T. bag" : "Spare bottles"} ({lines.length})</h4><ul>{lines.map((line, index) => <li key={line.equipment_id || line.slot || index}>{line.label}</li>)}</ul></div>;
            }) : <InventoryGroupedChecklist
              items={inventoryPreviewItems(data.equipment.filter(item => matchesWeeklyRole(item, job.type, engineWeeklyRole(dueRig?.name, roles)) && equipmentDueForCheck(item, job.type, today)), data.compartments, dueRigId, job.type)}
              equipment={data.equipment} groupJumpBag={ambulanceJumpBagChecklist(dueRig?.name, job.type)} preview
              renderItem={item => {
                const fields = drugSchema(item.drug_schema);
                const perUnitExpiry = fields?.mode === "medication" || (fields?.mode === "equipment_readings" && fields.requiredFields?.includes("expiration_date"));
                return <p><strong>{value(item, "equipment_name")}</strong> · {value(item, "compartment_label")}{Number(item.quantity_required) > 1 && ` · Quantity ${item.quantity_required}`}{perUnitExpiry && " · Record an expiration date for each unit"}</p>;
              }} />}
          </section>}
        </div>}
      </article>;
    })}</div>;
  }

  const inventoryChecks: CheckCard[] = data.apparatus.flatMap((apparatus) => {
    const apparatusId = value(apparatus, "id");
    const configured = data.equipment.filter((item) => (
      value(item, "apparatus_id") === apparatusId
      && Array.isArray(item.check_types)
      && item.check_types.includes("inventory")
    )).length;
    const active = data.checks.find((check) => (
      value(check, "apparatus_id") === apparatusId
      && value(check, "check_type") === "inventory"
      && value(check, "status") === "in_progress"
    ));
    const checkItems = active ? data.checkItems.filter((item) => value(item, "check_id") === value(active, "id")) : [];
    const pending = checkItems.filter((item) => value(item, "result") === "pending").length;
    return [{ apparatusId, name: value(apparatus, "name"), checkType: "inventory" as const, active, pending, total: checkItems.length, configured }];
  });
  const criticalAssets = view === "due" ? data.equipment.flatMap(item => {
    if (item.retired_at || value(item, "service_status") === "retired") return [];
    const reasons = attentionForAsset(item).filter(attention => attention.severity === "critical");
    return reasons.length ? [{ item, reasons }] : [];
  }) : [];
  const criticalAssetCount = criticalAssets.length;
  const urgentRepairCount = view === "due" ? openRepairs.filter(item => ["critical", "high"].includes(value(item, "priority"))).length : 0;
  const apparatusSearch = <div className="inventory-find-unit"><label>Find your apparatus<input type="search" value={unitSearch} onChange={event => setUnitSearch(event.target.value)} placeholder="Unit name or check type" /></label>{unitSearch && <button type="button" onClick={() => setUnitSearch("")}>Clear search</button>}<p>Choose your apparatus → check each item → submit for review.</p></div>;

  const renderCheckCards = (
    checks: CheckCard[],
    labelFor: (checkType: CheckCard["checkType"]) => string,
  ) => <div className="due-check-grid">{!checks.some(item => `${item.name} ${item.checkType}`.toLowerCase().includes(unitSearch.trim().toLowerCase())) && <p>No apparatus match. Clear the search to see all checks.</p>}{checks.filter(item => `${item.name} ${item.checkType}`.toLowerCase().includes(unitSearch.trim().toLowerCase())).map((item) => {
    const complete = item.total ? item.total - item.pending : 0;
    const percent = item.total ? Math.round((complete / item.total) * 100) : 0;
    return <article key={`${item.apparatusId}-${item.checkType}`} className={item.active ? "in-progress" : "pending"}>
      <div><span>{labelFor(item.checkType)}</span><h3>{item.name}</h3><p>{item.active ? item.total ? `${item.pending} of ${item.total} items remaining. Crew progress is shared.` : "Checklist entries are unavailable. Open the checklist to inspect its setup; completion has not been verified." : item.configured ? `${item.configured} configured items are ready to check.` : "No items configured for this inventory."}</p></div>
      {onEquipmentRecords && <button className="inventory-record-link" type="button" onClick={() => onEquipmentRecords(item.apparatusId)}>Equipment records</button>}
      {item.total > 0 && <div className="due-progress" aria-label={`${percent}% complete`}><i style={{ width: `${percent}%` }} /></div>}
      <button type="button" disabled={!canCheck || (!item.active && item.configured === 0)} onClick={() => onOpenUnit?.(item.apparatusId, item.checkType)}>{!item.active && !item.configured ? "Not configured" : checkNextAction(Boolean(item.active), item.total, item.pending)}</button>
    </article>;
  })}</div>;

  function submit(event: FormEvent<HTMLFormElement>, name: string, payload: Record<string, unknown>) {
    event.preventDefault();
    const form = event.currentTarget;
    void action(name, payload).then((saved) => {
      if (saved) {
        form.reset();
        if (name === "stock") setStockSetupDirty(false);
      }
    });
  }

  if (loading) return <div className="inventory-ops"><div className="ops-state">Loading saved Inventory records…</div></div>;
  if ((error || refreshError) && !data.configured) {
    return (
      <div className="inventory-ops"><div className="ops-state ops-error" role="alert">
        {error || refreshError}
        <div className="ops-state-actions">
          {accessRequired ? <Link href="/">Return to department portal</Link> : null}
          <button type="button" onClick={() => void load()}>Try again</button>
        </div>
      </div></div>
    );
  }

  return (
    <div className="inventory-ops">
      <Connectivity/>
      {view !== "due" && !checkIsOpen && !submittedCheck && !initialRepairNotice && !maintenanceMode && view !== "builder" && <p className="ops-refresh-status">Saved snapshot · checks for updates every {(view==="check"?12000:inventoryRefreshInterval(view)) < 60_000 ? `${inventoryRefreshInterval(view) / 1000} seconds` : `${inventoryRefreshInterval(view) / 60_000} minutes`} while visible.{lastSyncedAt ? ` Last received ${formatDate(lastSyncedAt)}.` : " No successful receipt confirmed yet."}</p>}
      {message && !submittedCheck ? <div className="ops-message" role="status">{message}</div> : null}
      {saveReceipt && !submittedCheck && <div className="ops-save-receipt" role="status">Server confirmed {formatDate(saveReceipt.at)}{saveReceipt.reference && <small>Record: {saveReceipt.reference}</small>}<small>Saved results are not submission, approval, or confirmation that equipment is safe to use.</small></div>}
      {submittedCheck && <section className="check-submission-receipt" aria-labelledby="check-saved-heading">
        <div role="status">
          <h2 id="check-saved-heading" tabIndex={-1} ref={focusSubmittedHeading}>Check submitted</h2>
          <p>Your report is saved. An administrator reviews it next. Fleet status has not changed.</p>
        </div>
        <div className="check-submission-actions">
          {onReports && <button className="ops-primary" type="button" onClick={() => onReports(submittedCheck)}>Open this saved report</button>}
          {onBackToDue && <button type="button" onClick={onBackToDue}>Back to today’s checks</button>}
        </div>
      </section>}
      {error ? <div className="ops-message ops-error" role="alert">{error}</div> : null}
      {refreshError ? <div className="ops-message ops-error" role="alert">Live refresh unavailable. Previously loaded records may be out of date. {refreshError} <button type="button" disabled={Boolean(busy)} onClick={() => void load({ background: true, fresh: true })}>Retry refresh</button></div> : null}
      {view === "air" ? <InventoryAirSystems data={{...data, compartments:storageLocations}} adminWorkspace={adminWorkspace} initialAirRecord={initialAirRecord} busy={Boolean(busy)} canSetup={canSetup} canManageRepairs={canManageRepairs} canCheck={canCheck} onSave={action} onOpenCheck={id => onOpenUnit?.(id, "air_pack")} onRepairs={onRepairs}
        renderTemplate={apparatus => { const template = data.scbaTemplates.find(item => item.apparatus_id === apparatus.id); return <ScbaTemplateEditor key={`${apparatus.id}-${template?.updated_at}`} apparatus={apparatus} template={template} busy={Boolean(busy)} onSave={payload => action("air-template", payload)} />; }}
        uploadDocument={uploadMaintenanceDocument} uploadPhoto={async (asset, file) => { await uploadEquipmentPhoto(asset, file); await load({ background: true, fresh: true }); }} /> : null}
      {view === "inventory" ? apparatusSearch : null}

      {view === "due" ? (
        <>
          <CrewBoard data={data} query={unitSearch} search={setUnitSearch} pick={pickRig} find={()=>onNavigate?.("equipment")} report={duePrimaryAction} open={onOpenUnit} history={onReports} canCheck={canCheck} stale={Boolean(refreshError)} all={showAllChecks} last={previousDueRigId} active={!!dueRig} outstanding={outstanding} toggle={toggleOutstanding}/>
          {dueRig&&rigWork&&!outstanding&&<section className="ops-card due-now-card rig-check-queue">
              <div className="rig-check-heading">
                <span className="rig-check-symbol"><InventoryWorkIcon name="rig" /></span>
                <div><small>Current rig</small><h2 id="rig-check-heading" tabIndex={-1}>{value(dueRig, "name")}</h2><p>{rigSubtitle(dueRig)}</p><p>{refreshError ? "Last received: " : ""}{dueRigRepairs} open work order{dueRigRepairs === 1 ? "" : "s"}</p></div>
                <button type="button" onClick={() => pickRig("")}>Change rig</button>
              </div>
              {onEquipmentRecords && <button className="record-back" type="button" onClick={() => onEquipmentRecords(dueRigId)}>
                Equipment records · {value(dueRig, "name")}
              </button>}
              <div className="sf-board"><Handoff row={board(data,dueRig)} orders={data.workOrders} canCheck={canCheck&&!refreshError}/></div>
              {!showAllChecks && <>
                <dl className="rig-check-summary" aria-label={refreshError ? "Last received check summary" : "Current rig check summary"}>
                  <div><dt>Due today</dt><dd>{rigWork.due.length}</dd></div>
                  <div><dt>In progress</dt><dd>{rigWork.due.filter(job => job.activeId).length + rigWork.unfinished.length}</dd></div>
                  <div><dt>Reports saved today</dt><dd>{todayReports.length}</dd></div>
                </dl>
                {!canCheck && <p>Read-only access. Crew members with check access can start or continue checks.</p>}
              </>}
              <section aria-labelledby="rig-due-heading">
                <h3 id="rig-due-heading">Due checks</h3>
                {rigWork.due.length ? renderRigJobs(rigWork.due) : <p className="rig-check-empty rig-check-caught-up"><InventoryWorkIcon name="done" />{refreshError ? "Due checks could not be confirmed. Refresh to check again." : "No checks due for this vehicle today."}</p>}
                {rigWork.exempt.length > 0 && <p className="rig-check-empty">Not needed while out of service: {rigWork.exempt.map(type => rigCheckLabels[type]).join(", ")}.</p>}
              </section>
              {rigWork.unfinished.length > 0 && <section aria-labelledby="rig-unfinished-heading">
                <h3 id="rig-unfinished-heading">Unfinished checks</h3>
                {renderRigJobs(rigWork.unfinished)}
              </section>}
              <div className="sf-board">
              <VisualRig storageLocations={storageLocations} key={dueRigId} id={dueRigId} data={data} initial={typeof window!=="undefined"?new URLSearchParams(window.location.search).get("bay")||"":""}/>
              <PrintLabel path={"apparatus="+dueRigId} label={value(dueRig,"name")}/></div>
              {!showAllChecks && todayReports.length > 0 && <section aria-labelledby="rig-saved-heading">
                <h3 id="rig-saved-heading">Reports saved today</h3>
                <div className="rig-check-jobs">{todayReports.map(report => {
                  const title = rigCheckLabels[report.type];
                  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(report.completed);
                  const status = report.reviewStatus === "approved" ? "Approved" : report.reviewStatus === "changes_requested" ? "Changes requested" : report.reviewStatus === "pending" ? "Awaiting review" : "Submitted";
                  return <article key={report.id}>
                    <span className="rig-check-symbol"><InventoryWorkIcon name="done" /></span>
                    <div><h4>{title}</h4><p>{status} · {time}</p></div>
                    {onReports && <button className="rig-check-report-action" type="button" aria-label={`Open report: ${title}, ${time}`} onClick={() => onReports(report.id)}>Open report</button>}
                  </article>;
                })}</div>
              </section>}
              {showAllChecks && availableRigChecks.length > 0 && <section aria-label="Other configured checks"><h3>Other checks</h3>{renderRigJobs(availableRigChecks, true)}</section>}
              {!showAllChecks && availableAirChecks.length > 0 && <section aria-label="Available air checks"><h3>Other checks available</h3>{renderRigJobs(availableAirChecks, true)}</section>}
              {!showAllChecks && ![...rigWork.due, ...rigWork.unfinished].some(job => job.type === "inventory") && data.equipment.some(item => item.apparatus_id === dueRigId && Array.isArray(item.check_types) && item.check_types.includes("inventory")) &&
                <details className="rig-check-extra">
                  <summary>Other checks</summary>
                  <button type="button" disabled={!canCheck} onClick={() => onOpenUnit?.(dueRigId, "inventory")}>Open inventory count</button>
                </details>}
          </section>}
      {view === "due" && (criticalAssetCount > 0 || urgentRepairCount > 0 || stockStatusCounts.expired > 0) && <section className="inventory-priority-notice inventory-critical-work" aria-label="Saved critical issues">
        <strong>{refreshError ? "Last received critical issues · update unavailable" : "Saved critical issues to review"}</strong>
        {criticalAssetCount > 0 && <>
          <span>{criticalAssetCount} asset{criticalAssetCount === 1 ? "" : "s"} with critical issues</span>
          <ul className="inventory-critical-assets" aria-label="Equipment with critical issues">{criticalAssets.map(({ item, reasons }) => {
            const apparatus = data.apparatus.find(row => value(row, "id") === value(item, "apparatus_id"));
            return <li key={value(item, "id")}><a className="inventory-critical-asset-link" href={`/inventory?equipment=${encodeURIComponent(value(item, "id"))}`} onClick={event => { if (!confirmLeavingWork()) event.preventDefault(); }}>
              <strong>{value(item, "name") || "Unnamed equipment"}</strong>
              <small>{apparatus ? value(apparatus, "name") : "Apparatus not recorded"} · {value(item, "compartment_label") || "Location not recorded"}</small>
              <span>{reasons.map(reason => reason.label).join(" · ")}</span>
              <b>Open equipment record →</b>
            </a></li>;
          })}</ul>
        </>}
        {(urgentRepairCount > 0 || stockStatusCounts.expired > 0) && <div>{urgentRepairCount > 0 && <button type="button" disabled={!onNavigate} onClick={() => onNavigate?.("service")}>{urgentRepairCount} high / critical repair{urgentRepairCount === 1 ? "" : "s"} →</button>}{stockStatusCounts.expired > 0 && <button type="button" disabled={!onNavigate} onClick={() => onNavigate?.("stock")}>{stockStatusCounts.expired} suppl{stockStatusCounts.expired === 1 ? "y" : "ies"} with expired stock →</button>}</div>}
        <small>Department-wide saved records. Review the original issue and service status before use.</small>
      </section>}
          {engineRolesCard && <details className="engine-order-disclosure">
            <summary>View first-out engine</summary>
            {engineRolesCard}
          </details>}
          <details className="scenario-guide"><summary>Practice a check</summary><WorkflowPractice page="Inventory"/></details>
        </>
      ) : null}

      {view === "equipment" && !selectedDirectoryEquipment && (
          <details className="ops-card service-reminders" aria-label="Service reminders">
            <summary>Equipment service reminders · {reminders.length}</summary>
            <header><div><span>PLAN EQUIPMENT SERVICE</span><h2>Service reminders</h2></div></header>
            <p>Upcoming and overdue service for saved equipment schedules. Reminders stay here until an administrator updates Last serviced after completion. Weekly checks are separate.</p>
            <div className="service-reminder-list">{reminders.filter(({ item }) => !unitSearch || `${item.name} ${apparatusById.get(value(item, "apparatus_id"))?.name}`.toLowerCase().includes(unitSearch.toLowerCase())).map(({ item, due, reminder, status }) => <article key={value(item, "id")} className="service-reminder" data-status={status}>
              <strong>{value(item, "name")}{item.asset_number ? ` · ID ${item.asset_number}` : ""}</strong><span>{value(apparatusById.get(value(item, "apparatus_id")) || {}, "name")} · {value(item, "compartment_label")}</span>
              <b>{status === "overdue" ? "Overdue" : status === "due" ? "Due today" : "Schedule service"} · {serviceDateLabel(due)}</b><span>Last serviced: {serviceDateLabel(value(item, "last_serviced_date"))}</span><small>Reminder {status === "upcoming" ? "starts" : "started"} {serviceDateLabel(reminder)}</small>
              <button type="button" onClick={() => setSelectedDirectoryEquipment(item)}>View equipment record</button>
              {canSetup ? <button type="button" onClick={() => { openEquipmentEditor(item); if (!item.scba_asset_kind) setEditorSection("asset"); }}>{item.scba_asset_kind ? "Open Air Packs & Bottles" : "Edit service schedule"}</button> : <small>Contact an inventory administrator to update the service record.</small>}
            </article>)}</div>
            {!reminders.length ? <p>No service reminders are due. Set an item’s service schedule under Asset details or Air Packs &amp; Bottles.</p> : null}
          </details>
      )}

      {view === "inventory" || (view === "builder" && builderTask === "schedules") ? (
        <>
          <section className="ops-card inventory-checks-card standalone-inventory-checks" hidden={view !== "inventory"}>
            <header><div><span>APPARATUS INVENTORY</span><h2>Choose the apparatus to inventory</h2></div><b>{inventoryChecks.length} apparatus</b></header>
            {inventoryChecks.length ? renderCheckCards(inventoryChecks, () => "INVENTORY CHECK") : <div className="ops-empty"><strong>No apparatus inventory checks are configured.</strong><p>An administrator can assign equipment to the Inventory check in Admin Configuration.</p></div>}
          </section>
          {adminWorkspace && canSetup ? <details ref={scheduleEditorRef} className="ops-card inspection-scheduler-card" open={view === "builder"}><summary>Admin: change when checks are due</summary>
            <header><div><span>ADMIN INSPECTION SCHEDULER</span><h2>Set required day and completion window</h2><p>Set Start time and Due by for each check. The due time assigns its Daily Log shift: after 06:00 through 12:00 morning, after 12:00 through 18:00 afternoon, and after 18:00 through 06:00 overnight. Required checks block only that shift’s sign-out.</p></div><b>{data.inspectionSchedules.filter((item) => item.active !== false).length} active</b></header>
            <form key={`${selectedApparatusId}-${templateType}`} className="inspection-schedule-form" onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              submit(event, "inspection-schedule", { action: "save_inspection_schedule", apparatusId: form.get("apparatusId"), checkType: form.get("checkType"), dayOfWeek: form.get("dayOfWeek"), startTime: form.get("startTime"), endTime: form.get("endTime"), feedsDailyDuties: true, feedsOperationsBoard: true, requireOfficerSignoff: true });
            }}>
              <label>Apparatus<select name="apparatusId" required defaultValue={selectedApparatusId}>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>
              <label>Check type<select name="checkType" defaultValue={templateType}>{inspectionTypes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
              <label>Day of week<select name="dayOfWeek" defaultValue={todayDay}>{weekDays.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>
              <label>Start time<input name="startTime" type="time" defaultValue="06:00" required /></label>
              <label>Due by<input name="endTime" type="time" defaultValue="12:00" required /></label>
              <button className="ops-primary" disabled={Boolean(busy)}>Add or replace schedule</button>
            </form>
            <div className="inventory-location-filters" aria-label="Saved schedule filters"><label>Filter saved schedules by rig<select value={scheduleFilter.rig} onChange={event=>setScheduleFilter(current=>({...current,rig:event.target.value}))}><option value="">All rigs</option>{data.apparatus.map(rig=><option key={value(rig,'id')} value={value(rig,'id')}>{value(rig,'name')}</option>)}</select></label><label>Filter saved schedules by check type<select value={scheduleFilter.type} onChange={event=>setScheduleFilter(current=>({...current,type:event.target.value}))}><option value="">All check types</option>{inspectionTypes.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label></div>
            <div className="inventory-filter-summary"><p role="status">{data.inspectionSchedules.filter(row=>(!scheduleFilter.rig||row.apparatus_id===scheduleFilter.rig)&&(!scheduleFilter.type||row.check_type===scheduleFilter.type)).length} saved schedules shown</p><button type="button" onClick={()=>setScheduleFilter({rig:'',type:''})}>Clear schedule filters</button></div>
            <div className="inspection-schedule-list">{data.inspectionSchedules.map((schedule) => <form key={value(schedule, "id")} hidden={Boolean((scheduleFilter.rig&&schedule.apparatus_id!==scheduleFilter.rig)||(scheduleFilter.type&&schedule.check_type!==scheduleFilter.type))} style={(scheduleFilter.rig&&schedule.apparatus_id!==scheduleFilter.rig)||(scheduleFilter.type&&schedule.check_type!==scheduleFilter.type)?{display:'none'}:undefined} onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void action(`schedule-${value(schedule, "id")}`, { action: "save_inspection_schedule", id: value(schedule, "id"), apparatusId: value(schedule, "apparatus_id"), checkType: value(schedule, "check_type"), dayOfWeek: value(schedule, "day_of_week"), startTime: form.get("startTime"), endTime: form.get("endTime"), active: Boolean(form.get("active")), feedsDailyDuties: Boolean(form.get("feedsDailyDuties")), feedsOperationsBoard: Boolean(form.get("feedsOperationsBoard")), requireOfficerSignoff: Boolean(form.get("requireOfficerSignoff")) });
            }}>
              <div><strong>{value(schedule, "apparatus_name")}</strong><span>{weekDays[Number(schedule.day_of_week)]} · {formatStatus(schedule.check_type)}</span></div>
              <label>Start<input name="startTime" type="time" defaultValue={value(schedule, "start_time").slice(0, 5)} /></label>
              <label>Due by<input name="endTime" type="time" defaultValue={value(schedule, "end_time").slice(0, 5)} /></label>
              <label className="schedule-toggle"><input name="active" type="checkbox" defaultChecked={schedule.active !== false} /> Active</label>
              <label className="schedule-toggle"><input name="feedsDailyDuties" type="checkbox" defaultChecked={schedule.feeds_daily_duties !== false} /> Daily Duties</label>
              <label className="schedule-toggle"><input name="feedsOperationsBoard" type="checkbox" defaultChecked={schedule.feeds_operations_board !== false} /> Ops Board</label>
              <label className="schedule-toggle"><input name="requireOfficerSignoff" type="checkbox" defaultChecked={schedule.require_officer_signoff !== false} /> Sign-out required</label>
              <button disabled={Boolean(busy)}>Save</button><button className="danger" type="button" disabled={Boolean(busy)} onClick={() => void action(`delete-schedule-${value(schedule, "id")}`, { action: "delete_inspection_schedule", id: value(schedule, "id") })}>Remove</button>
            </form>)}</div>
          </details> : null}
        </>
      ) : null}

      {view === "equipment" || (compartmentMode && selectedDirectoryEquipment) ? (
        <section className="ops-card equipment-search-card">
          {directoryId && !selectedDirectoryEquipment && (
            <p role="alert">This equipment record is no longer available. Search the active directory.</p>
          )}
          {!selectedDirectoryEquipment && <>
          <header><div><span>EQUIPMENT DIRECTORY</span><h2>Equipment records</h2></div><b>{equipmentMatches.length} results</b></header>
          <div className="equipment-search-tools">
            <label className="equipment-search-query">Search equipment<input ref={searchRef} type="search" value={equipmentSearch} onChange={(event) => setEquipmentSearch(event.target.value)} placeholder="Name, barcode, serial, compartment, kit, or unit" /></label>
            <label>Apparatus<select value={equipmentRigFilter} onChange={(event) => setEquipmentRigFilter(event.target.value)}><option value="all">All apparatus</option>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>
            <label>Sort by<select value={equipmentSort} onChange={(event) => setEquipmentSort(event.target.value as typeof equipmentSort)}><option value="rig">Rig and compartment</option><option value="name">Item name</option><option value="compartment">Compartment</option><option value="status">Service status</option></select></label>
            <label>Show equipment<select value={equipmentAttention} onChange={event => setEquipmentAttention(event.target.value)}><option value="all">All equipment</option><option value="attention">All asset attention</option><option value="hydro">Hydro test alerts</option><option value="unavailable">Out of service / in repair</option><option value="service">Service due / reminder active</option></select></label>
            <button type="button" onClick={() => { setScannerTarget("search"); setScannerOpen(true); }}>Scan Barcode</button>
            <button type="button" onClick={() => { setEquipmentSearch(""); setEquipmentRigFilter("all"); setEquipmentAttention("all"); }}>Clear filters</button>
          </div>
          <p role="status">Showing {visibleEquipment.length} of {equipmentMatches.length} matching items. Search and filters include the entire equipment directory.</p>
          {equipmentMatches.length ? <div className="equipment-directory" ref={resultRef}>{visibleEquipment.map((item) => {
            const apparatus = apparatusById.get(value(item, "apparatus_id"));
            return <button className="equipment-record-button" data-record={value(item,"id")} type="button" key={value(item, "id")} onClick={() => setSelectedDirectoryEquipment(item)} aria-label={`View ${value(item, "name")} equipment record`}><div><span className={`equipment-status status-${value(item, "service_status") || "in_service"}`}>{formatStatus(item.service_status) || "In Service"}</span><strong>{value(item, "name")}</strong><small>{apparatus ? value(apparatus, "name") : "Unknown apparatus"} · {value(item, "compartment_label") || "Location not recorded"}</small></div><dl><div><dt>Type</dt><dd>{formatStatus(item.item_type) || "Individual"}</dd></div><div><dt>Serial</dt><dd>{value(item, "serial_number") || "Not recorded"}</dd></div><div><dt>Required</dt><dd>{value(item, "quantity_required") || "1"}</dd></div></dl>{attentionForAsset(item).length > 0 && <ul className="asset-attention-list" aria-label="Asset attention">{attentionForAsset(item).map(entry => <li key={entry.kind} data-severity={entry.severity}>{entry.label}</li>)}</ul>}</button>;
          })}</div> : <div className="ops-empty"><strong>No equipment matches this search.</strong><p>Try a unit name, compartment, asset tag, barcode, or serial number.</p></div>}
          {visibleEquipment.length < equipmentMatches.length && <button type="button" onClick={() => setEquipmentWindow({ key: equipmentWindowKey, limit: equipmentVisibleCount + 50 })}>Show next {Math.min(50, equipmentMatches.length - visibleEquipment.length)} items</button>}
          </>}
          {selectedDirectoryEquipment ? (() => {
            const apparatus = data.apparatus.find((row) => value(row, "id") === value(selectedDirectoryEquipment, "apparatus_id"));
            const parent = data.equipment.find((item) => value(item, "id") === value(selectedDirectoryEquipment, "parent_equipment_id"));
            const containedItems = data.equipment.filter((item) => value(item, "parent_equipment_id") === value(selectedDirectoryEquipment, "id"));
            return <article ref={directorySummaryRef} tabIndex={-1} className="equipment-record-summary" aria-label="Selected equipment record">
              <button className="record-back" type="button" onClick={() => setSelectedDirectoryEquipment(null)}>{currentCompartment ? "← Back to " + value(currentCompartment, "label") : "← Back to equipment records"}</button>
              <header><div><span>Equipment record · {apparatus ? value(apparatus, "name") : "Apparatus not recorded"}</span>
                <h3>{value(selectedDirectoryEquipment, "name")}</h3></div></header>
              {attentionForAsset(selectedDirectoryEquipment).length > 0 && <ul className="asset-attention-list" aria-label="Selected asset attention">
                {attentionForAsset(selectedDirectoryEquipment).map(entry => <li key={entry.kind} data-severity={entry.severity}>{entry.label}</li>)}
              </ul>}
              {selectedDirectoryEquipment.scba_asset_kind && <button type="button" className="ops-primary"
                onClick={() => onAir(value(selectedDirectoryEquipment, "id"))}>
                {selectedDirectoryEquipment.scba_asset_kind === "bottle" ? "Open bottle & hydro tests" : "Open air pack record"}
              </button>}
              {value(selectedDirectoryEquipment, "photo_url") ? <img className="equipment-record-photo" src={value(selectedDirectoryEquipment, "photo_url")} alt={value(selectedDirectoryEquipment, "name")} /> : null}
              <PrintLabel path={"equipment="+selectedDirectoryEquipment.id} label={value(selectedDirectoryEquipment,"name")}/>
              <dl>
                <div><dt>Assigned vehicle</dt><dd>{apparatus ? value(apparatus, "name") : "Not recorded"}</dd></div>
                <div><dt>Exact location</dt><dd>{value(selectedDirectoryEquipment, "compartment_label") || "Not recorded"}</dd></div>
                <div><dt>Item / grouping type</dt><dd>{formatStatus(selectedDirectoryEquipment.item_type) || "Individual"}{parent ? ` · inside ${value(parent, "name")}` : ""}</dd></div>
                <div><dt>Service status</dt><dd>{formatStatus(selectedDirectoryEquipment.service_status) || "In Service"}</dd></div>
                <div><dt>Manufacturer / model</dt><dd>{[value(selectedDirectoryEquipment,"model_year"),value(selectedDirectoryEquipment, "manufacturer"), value(selectedDirectoryEquipment, "model")].filter(Boolean).join(" · ") || "Not recorded"}</dd></div>
                <div><dt>Serial number</dt><dd>{value(selectedDirectoryEquipment, "serial_number") || "Not recorded"}</dd></div>
                <div><dt>Barcode / asset tag</dt><dd>{value(selectedDirectoryEquipment, "barcode") || "Not assigned"}</dd></div>
                <div><dt>Required quantity</dt><dd>{value(selectedDirectoryEquipment, "quantity_required") || "1"}</dd></div>
                <div><dt>Required checks</dt><dd>{Array.isArray(selectedDirectoryEquipment.check_types) && selectedDirectoryEquipment.check_types.length ? selectedDirectoryEquipment.check_types.map(formatStatus).join(", ") : "Not assigned"}</dd></div>
                <div><dt>Check response</dt><dd>{formatStatus(selectedDirectoryEquipment.response_type) || "Pass Fail"}</dd></div>
                <div><dt>Purchase / in service</dt><dd>{[value(selectedDirectoryEquipment, "purchase_date"), value(selectedDirectoryEquipment, "in_service_date")].filter(Boolean).join(" · ") || "Not recorded"}</dd></div>
                {(selectedDirectoryEquipment.scba_asset_kind === "bottle" || selectedDirectoryEquipment.hydro_due_date) && <>
                  <div><dt>Last hydro test</dt><dd>{value(selectedDirectoryEquipment, "hydro_test_date") || "Not recorded"}</dd></div>
                  <div><dt>Next hydro test due</dt><dd>{value(selectedDirectoryEquipment, "hydro_due_date") || "Not recorded"}</dd></div>
                </>}
                <div><dt>Expiration</dt><dd>{value(selectedDirectoryEquipment, "expiration_date") || "Not tracked"}</dd></div>
                <div><dt>Contained equipment</dt><dd>{containedItems.length ? `${containedItems.length} linked item${containedItems.length === 1 ? "" : "s"}` : "None"}</dd></div>
              </dl>
              <ServiceScheduleSummary item={selectedDirectoryEquipment} />
              <EquipmentContinuity key={value(selectedDirectoryEquipment,"id")} equipmentId={value(selectedDirectoryEquipment,"id")} orders={data.workOrders} documents={data.workOrderDocuments}/>{value(selectedDirectoryEquipment, "service_notes") ? <p className="equipment-service-note">{value(selectedDirectoryEquipment, "service_notes")}</p> : null}
              <div className="equipment-record-actions">
                {!selectedDirectoryEquipment.scba_asset_kind && (canSetup ? <button className="ops-primary" type="button" onClick={() => openEquipmentEditor(selectedDirectoryEquipment)}>Edit complete asset record</button> : null)}
                {canSetup && isInventoryContainer(selectedDirectoryEquipment,data.equipment) && <button type="button" onClick={()=>openEquipmentEditor(selectedDirectoryEquipment,'contents')}>Add / manage contents</button>}
                {canManageRepairs ? <button type="button" onClick={() => setRepairEquipment(selectedDirectoryEquipment)}>Create repair ticket</button> : null}
                {canManageRepairs && value(selectedDirectoryEquipment, "service_status") !== "out_of_service" ? <button type="button" onClick={() => void action(`oos-${value(selectedDirectoryEquipment, "id")}`, { action: "set_equipment_status", equipmentId: value(selectedDirectoryEquipment, "id"), serviceStatus: "out_of_service", serviceNotes: "Placed out of service from equipment directory" }).then((saved) => { if (saved) setSelectedDirectoryEquipment(null); })}>Place out of service</button> : null}
                {canManageRepairs && value(selectedDirectoryEquipment, "service_status") === "out_of_service" ? <button type="button" onClick={() => void action(`return-${value(selectedDirectoryEquipment, "id")}`, { action: "set_equipment_status", equipmentId: value(selectedDirectoryEquipment, "id"), serviceStatus: "in_service", serviceNotes: "Returned to service from equipment directory" }).then((saved) => { if (saved) setSelectedDirectoryEquipment(null); })}>Return to service</button> : null}
              </div>
            </article>;
          })() : null}
        </section>
      ) : null}

      {view === "reports" ? <InventoryReports initialReportId={initialReportId} apparatus={data.apparatus} canReview={canSetup} busy={Boolean(busy)}
        onReview={(checkId, decision, reviewNotes) => action(`review-${checkId}`, { action: "review_check", checkId, decision, reviewNotes })}>
          <section className="ops-card inventory-lifecycle-report">
            <header><div><span>ASSET LIFECYCLE</span><h2>Repairs and retired equipment</h2></div><b>{data.workOrders.length + data.retiredEquipment.length} records</b></header>
            <div className="lifecycle-report-grid"><article><strong>{data.workOrders.filter((item) => value(item, "status") !== "closed").length}</strong><span>Open repair tickets</span></article><article><strong>{data.workOrders.filter((item) => value(item, "status") === "closed").length}</strong><span>Completed repairs</span></article><article><strong>{data.retiredEquipment.length}</strong><span>Retired equipment records</span></article><article><strong>{data.equipment.filter((item) => value(item, "service_status") === "out_of_service").length}</strong><span>Items out of service</span></article></div>
          </section>

      </InventoryReports> : null}

      {view === "check" && !submittedCheck ? (
        <section className={`ops-card unit-inspection-hub${checkIsOpen ? " crew-check-runner" : ""}`}>
          {!checkIsOpen && <header>
            <div><span>FLEET / APPARATUS RECORD</span><h2>{selectedApparatus ? value(selectedApparatus, "name") : "Choose an apparatus"}</h2></div>
          </header>}
          {!checkIsOpen && (!data.apparatus.length ? (
            <div className="ops-empty"><strong>No apparatus added</strong><p>Build the fleet before starting inspections.</p><button onClick={onSetup}>Build Fleet &amp; Inventory</button></div>
          ) : (
            <label className="unit-picker">Apparatus
              <select value={selectedApparatusId} onChange={(event) => {
                if (!confirmLeavingWork()) return;
                setScbaDirty({}); setNumericReadings({}); setJourney(null);
                setSelectedApparatusId(event.target.value);
                setSelectedCheckId("");
                setInspectionMenuOpen(true);
                setCheckSearch("");
                setCheckResultFilter("pending");
                setCheckCompartmentFilter("all");
              }}>
                {data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")} · Fleet: {formatStatus(item.status)}</option>)}
              </select>
            </label>
          ))}
          {!inspectionMenuOpen && targetCheckId && !activeCheck && !submittedCheck && !refreshError && (
            <div className="ops-empty" role="status">
              <strong>This check is no longer open.</strong>
              <p>It may have been submitted by the crew or archived by an administrator. Check Saved reports before starting another inspection.</p>
              {onReports && <button type="button" onClick={() => onReports()}>Open saved reports</button>}
            </div>
          )}
          {selectedApparatus && inspectionMenuOpen ? (
            <div className="inspection-menu">
              <div className="inspection-menu-note" role="status">
                <strong>{recheckType ? "Recheck · "+rigCheckLabels[recheckType as CheckType] : "Choose a checklist"}</strong>
                {recheckType && <span>Use the marked checklist to verify the item. Starting a new check opens the full checklist. Completed reports stay unchanged.</span>}
                <span>Inspections save item by item. You can leave, answer a call, switch sections, and resume later.</span>
              </div>
              <div className="inspection-choice-grid" aria-label="Inspection choices">
                {inspectionTypes.map(([id, label]) => {
                  const inProgress = apparatusActiveChecks.find((check) => value(check, "check_type") === id);
                  const remaining = inProgress ? remainingForCheck(value(inProgress, "id")) : 0;
                  const configuredItems = configuredItemsFor(id);
                  const unavailable = !inProgress && configuredItems === 0;
                  const notNeeded = routineCheckNotNeeded(selectedApparatus, id);
                  return (
                    <button key={id} type="button" disabled={Boolean(busy) || unavailable || notNeeded || !canCheck} onClick={() => {
                      if (inProgress) {
                        setSubmittedCheck("");
                        setMessage("");
                        setSelectedCheckId(value(inProgress, "id"));
                        setInspectionMenuOpen(false);
                        return;
                      }
                      void action(`start-${id}`, { action: "start_check", apparatusId: selectedApparatusId, checkType: id }).then((saved) => {
                        if (saved) {
                          setInspectionMenuOpen(false);
                        }
                      });
                    }}>
                      {recheckType===id && <b>Recheck here ↓</b>}
                      <small className="inspection-choice-action">{notNeeded ? "Not required" : inProgress && !remaining ? "Review & submit" : inProgress ? "Tap to resume" : "Tap to open"}</small>
                      <strong>{inProgress ? `${remaining ? "Resume" : "Review"} ${label}` : label}</strong>
                      <span>{notNeeded
                        ? "Not needed — apparatus Out of Service"
                        : inProgress
                        ? `${remaining} items remaining · shared crew progress`
                        : unavailable
                          ? "Not configured for this apparatus"
                          : `${configuredItems} configured items · start checklist`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {activeCheck && !inspectionMenuOpen ? (
            <div className="check-worklist">
              <div className="crew-check-title">
                <div><p>{rigCheckLabels[activeCheckType as CheckType]}{activeCheck.weekly_engine_role === "frontline" ? " · First out" : activeCheck.weekly_engine_role === "reserve" ? " · Reserve" : ""}</p><h2>{value(selectedApparatus || {}, "name")}</h2></div>
                <button type="button" className="crew-refresh-check" disabled={Boolean(busy)} onClick={() => void load({ background: true, fresh: true })}><InventoryWorkIcon name="refresh" />Refresh</button>
              </div>
              {recheckType===activeCheckType && <div className="inspection-menu-note" role="note">
                <strong>{focusRow ? "Recheck · "+(value(focusRow,"equipment_name") || value(focusRow,"label")) : "This item is not on the current checklist."}</strong>
                <span>{focusRow ? "Verify the fix and save the actual result. If the issue remains, return to the alert and choose Send to Repairs." : "Confirm the rig and item with the officer. Do not use another item to clear this alert."}</span>
                <button type="button" onClick={()=>{setRecheck(null);setCheckResultFilter("all");}}>Show full checklist</button>
              </div>}
              {originalWeeklyItems > 0 && <div className="inspection-menu-note" role="note" aria-label="Earlier weekly checklist"><strong>This open check uses an earlier checklist</strong><p>{originalWeeklyItems} original {originalWeeklyItems === 1 ? "item is" : "items are"} no longer assigned to the weekly template. Saved results and pending entries have been preserved.</p>{canSetup&&canCheck&&<details><summary>Replace with the current mechanical checklist</summary><p>Archive all {activeItems.length} original entries, including {completedItems} saved results, as a read-only unfinished record in Reports &amp; approvals. Open a new check with every result unanswered. The original is kept; it is not submitted or approved.</p><form key={activeCheckId} className="ops-form" onSubmit={event=>{event.preventDefault();void restartWeekly(activeCheck,String(new FormData(event.currentTarget).get('reason')||''));}}><label>Reason for replacing this check<textarea name="reason" required maxLength={2000} rows={3} defaultValue="Weekly checklist changed to mechanical condition, functional testing and maintenance. Preserve the earlier unfinished check and its results in history; keep carried inventory in separate checks."/></label><button type="submit" className="ops-primary" disabled={Boolean(busy)||unsavedCheck}>Archive original &amp; start mechanical check</button>{unsavedCheck&&<p>Save or discard unsaved item entries before replacing this check.</p>}</form></details>}</div>}
              {requiredDaily && currentSection !== "review" && <p className="inspection-menu-note" role="note">You can save Weekly entries now. Finish today’s Daily check for this rig before submitting Weekly.</p>}
              <section className="check-progress-summary crew-check-progress" aria-label="Inspection progress">
                <span className="rig-check-symbol"><InventoryWorkIcon name="check" /></span>
                <div className="crew-progress-count">
                  <strong>{completedItems} of {activeChecklistRows.length} saved</strong>
                  <span>{!activeChecklistRows.length || unsavedCheck || refreshError || busy ? submissionReview.heading : pendingItems ? `${pendingItems} remaining` : "All results recorded"}</span>
                  <div className="check-progress-track" role="progressbar" aria-label="Items saved" aria-valuemin={0} aria-valuemax={100} aria-valuenow={checkProgress}><i style={{ width: `${checkProgress}%` }} /></div>
                </div>
                {(Boolean(busy) || itemSaveError || error || unsavedCheck) && <SaveStatus state={busy ? "saving" : itemSaveError || error ? "failed" : "unsaved"} detail={unsavedCheck ? "Save changed entries before submitting." : undefined} />}
                {activeChecklistRows.length > 0 && !pendingItems && currentSection !== "review" && <button className="ops-primary" type="button" disabled={Boolean(busy)} onClick={() => changeCheckSection("review")}>Review check</button>}
              </section>
              <div className="sf-board">
                {data.viewer?.scope&&canCheck&&<ReadingRecovery key={data.viewer.scope+activeCheckId} scope={data.viewer.scope+":"+activeCheckId} items={activeItems} numeric={numericReadings} vehicle={vehicleReadings} dirty={unsavedReadings||unsavedVehicleReadings} restore={(n,v)=>{setNumericReadings(n);setVehicleReadings(v);changeCheckSection("all")}}/>}
                {data.workOrders.filter(o=>o.apparatus_id===selectedApparatusId&&o.verification==="pending").map(o=><RepairFollowup o={o} orders={data.workOrders} key={String(o.id)} canCheck={canCheck&&!refreshError}/>)}
                {activeCheckType!=="air_pack"&&<VisualRig storageLocations={storageLocations} key={activeCheckId} id={selectedApparatusId} data={data} jump={bay=>{
                  const item=activeItems.find(i=>equipmentById.get(value(i,"equipment_id"))?.compartment_id===bay)
                  if(!item)return false
                  changeCheckSection(sectionFor(item));return true
                }}/>}
                {!!pendingItems&&<details><summary>What’s left · {pendingItems} items</summary><div className="sf-tabs">{checkSections.filter(s=>s.pending>0).map(s=><button type="button" key={s.id} onClick={()=>changeCheckSection(s.id)}>{s.label} · {s.pending}</button>)}</div></details>}
              </div>
              {savedIssue && <section className="ops-save-receipt check-issue-receipt" aria-label="Saved item issue">
                <p role="status">Issue saved for {value(savedIssue, "equipment_name")}. {savedIssueRepair ? `Repair reference ${value(savedIssueRepair, "id")}.` : "The repair reference is pending confirmation."}</p>
                {savedIssueRepair && <a href={`/inventory?workOrder=${encodeURIComponent(value(savedIssueRepair, "id"))}`} target="_blank" rel="noopener">View open repair</a>}
                <button type="button" onClick={() => { setSavedIssueItemId(""); document.getElementById("check-step-heading")?.focus(); }}>Continue check</button>
              </section>}
              <div className="crew-check-section-head">
                <h3 id="check-step-heading" className="check-step-heading" tabIndex={-1}>{currentSection === "review" ? "Review this inspection" : currentSection === "all" ? "All inspection sections" : checkSections.find(section => section.id === currentSection)?.label}</h3>
                <InventoryCheckJourney sections={checkSections} current={currentSection} onChange={changeCheckSection} busy={Boolean(busy)} />
              </div>
              {activeCheckType === "daily" && <nav className="daily-steps" aria-label="Daily check sections">
                {checkSections.map(section => <button key={section.id} type="button" aria-pressed={currentSection === section.id} disabled={Boolean(busy)} onClick={() => changeCheckSection(section.id)}>
                  <strong>{section.label}</strong><span>{section.total - section.pending} of {section.total} saved</span>
                  <progress max={section.total} value={section.total - section.pending} aria-label={section.label} />
                </button>)}
              </nav>}
              <div hidden={currentSection === "review"}>
              {value(activeCheck, "check_type") === "air_pack" ? <div className="scba-check-worklist">
                <div className="scba-check-guidance"><strong>Weekly SCBA readiness</strong><span>Record the harness, cylinder, 4500-PSI reading, and operational result.</span></div>
                {checkSections.length ? <nav className="rig-check-section-links" aria-label="Air checklist sections">
                  {checkSections.map(section => <button key={section.id} type="button" aria-pressed={currentSection === section.id} disabled={Boolean(busy)} onClick={() => changeCheckSection(section.id)}>{section.label} ({section.total})</button>)}
                </nav> : <div className="ops-empty" role="status"><strong>This saved air check has no checklist rows.</strong><p>Return to Today’s checks to find the current checklist. Ask your apparatus administrator for help if this check still appears.</p>{onBackToDue && <button type="button" onClick={onBackToDue}>Back to today’s checks</button>}</div>}
                {checkSections.length > 0 && !checkSections.some(section => section.id === "spare") && <p>No spare bottles on this checklist.</p>}
                {(["pack", "rit", "spare"] as const).map((section) => {
                  const entries = activeScbaEntries.filter((entry) => value(entry, "section") === section && (!focusRow || entry.id===focusRow.id));
                  if (!entries.length) return null;
                  return <section className="scba-check-section" hidden={currentSection !== "all" && currentSection !== section} key={section}><header><div><span>SCBA CHECK</span><h3>{section === "pack" ? "SCBA packs" : section === "rit" ? "R.I.T. bag" : "Spare bottles"}</h3></div><b>{entries.filter((entry) => value(entry, "result") !== "pending").length} / {entries.length}</b></header><div className="scba-entry-list">{entries.map(entry => <ScbaEntryEditor key={value(entry, "id")} entry={entry} busy={Boolean(busy)} canCheck={canCheck} onDirty={(id, dirty) => setScbaDirty(current => ({ ...current, [id]: dirty }))} onSave={(payload) => recordScbaEntry(`scba-${value(entry, "id")}`, payload)} />)}</div></section>;
                })}
              </div> : <>
              <div className="check-worklist-tools" hidden={currentSection !== "all"}>
                <label>Find an item<input type="search" value={checkSearch} onChange={(event) => setCheckSearch(event.target.value)} placeholder="Search equipment or location" /></label>
                <label>Show<select value={checkResultFilter} onChange={(event) => setCheckResultFilter(event.target.value as typeof checkResultFilter)}><option value="pending">Pending</option><option value="all">All items</option><option value="completed">Completed</option><option value="failed">Issues</option></select></label>
                <label>Location<select value={checkCompartmentFilter} onChange={(event) => setCheckCompartmentFilter(event.target.value)}><option value="all">All locations</option>{checkCompartments.map((label) => <option key={label} value={label}>{label}</option>)}</select></label>
              </div>
              {canSetup ? <details className="ops-card cabinet-order-editor" hidden={currentSection !== "all"}>
                <summary>Edit cabinet names &amp; order</summary>
                <p>Set the order to match your walk around the apparatus. Lower numbers are checked first. Save each cabinet after editing. This applies to current and future checks; saved inspection results stay intact.</p>
                {selectedCompartments.map((cabinet) => <form key={`${value(cabinet, "id")}-${value(cabinet, "label")}-${value(cabinet, "sort_order")}`} className="ops-form" onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void (async () => {
                    setBusy("cabinet-order"); setError(""); setMessage("");
                    try {
                      const response = await fetch("/api/digital-twin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "update_compartment", compartmentId: value(cabinet, "id"), apparatusId: selectedApparatusId, label: form.get("label"), side: value(cabinet, "side"), sortOrder: Number(form.get("sortOrder")) }) });
                      const result = await response.json() as { error?: string };
                      if (!response.ok) throw new Error(result.error || "Cabinet could not be saved.");
                      setCheckCompartmentFilter("all");
                      await load({ background: true });
                      setMessage("Cabinet saved. The checklist now follows the saved cabinet order.");
                    } catch (caught) { setError(caught instanceof Error ? caught.message : "Cabinet could not be saved."); }
                    finally { setBusy(""); }
                  })();
                }}>
                  <label>Cabinet name<input name="label" defaultValue={value(cabinet, "label")} required maxLength={200} disabled={Boolean(busy)} /></label>
                  <label>Check order<input name="sortOrder" type="number" min="0" max="100000" step="1" defaultValue={Number(cabinet.sort_order || 0)} required disabled={Boolean(busy)} /></label>
                  <button className="ops-primary" disabled={Boolean(busy)}>Save cabinet</button>
                </form>)}
                {error ? <p role="alert">{error}</p> : null}
                {message ? <p role="status">{message}</p> : null}
              </details> : null}
              {groupedActiveItems.length ? groupedActiveItems.map(([label, items]) => {
                if (currentSection !== 'all' && currentSection !== label && !(mountedSections.checkId === checkId && (mountedSections.sections.includes(label) || mountedSections.sections.includes('all')))) return null;
                const pendingStandardItems = items.filter((item) => value(item, "result") === "pending" && visibleCheckItemIds.has(value(item, "id")) && !item.drug_schema && !item.meter_template && !isNumericReadingItem(item) && !isFluidLevelItem(item) && !vehicleReading(value(item, "equipment_id"), activeCheckType));
                return (
                  <section className="check-location-group" hidden={(currentSection !== "all" && currentSection !== label) || !items.some(item => visibleCheckItemIds.has(value(item, "id")))} key={label}>
                    {(currentSection === "all" || (activeCheckType === "inventory" && pendingStandardItems.length > 1)) && <header>
                      <div><span>{activeCheckType === "daily" ? "DAILY CHECK" : "LOCATION"}</span><h3>{label}</h3><small>{items.filter(item => visibleCheckItemIds.has(value(item, "id"))).length} shown</small></div>
                      {value(activeCheck, "check_type") === "inventory" && pendingStandardItems.length > 1 ? <button type="button" disabled={Boolean(busy) || !canCheck} onClick={() => setBulkPassGroup({ label, itemIds: pendingStandardItems.map((item) => value(item, "id")) })}>Review results for this location</button> : null}
                    </header>}
                    <div className="check-location-items"><InventoryGroupedChecklist key={activeCheckId} expandVisible={!!focusRow} items={items} equipment={data.equipment} groupJumpBag={groupJumpBag} visibleIds={visibleCheckItemIds} renderItem={item=>renderActiveItem(item)}/></div>
                  </section>
                );
              }) : null}
              {!filteredActiveItems.length && <div className="ops-empty check-filter-empty"><strong>{!pendingItems && activeChecklistRows.length ? "All items have a saved result" : "No items match these filters"}</strong><p>{!pendingItems && activeChecklistRows.length ? "Review your results, then submit this check for administrator review below." : "Change the search, status, or location to see more checklist items."}</p><button type="button" onClick={() => { setCheckSearch(""); setCheckResultFilter(!pendingItems ? "all" : "pending"); setCheckCompartmentFilter("all"); }}>{!pendingItems && activeChecklistRows.length ? "Review all results" : "Clear filters"}</button></div>}
              {currentSection !== "all" && !filteredActiveItems.some(item => sectionFor(item) === currentSection) && filteredActiveItems.length > 0 && <div className="ops-empty"><strong>This section has no remaining items.</strong><p>Continue to the next section, or review the saved results here.</p><button type="button" onClick={() => setCheckResultFilter("all")}>Show saved results in this section</button></div>}
              </>}
              </div>
              <div hidden={currentSection !== "review"}>
                <div className="check-review-sections">{checkSections.map(section => <button type="button" key={section.id} disabled={Boolean(busy)} onClick={() => changeCheckSection(section.id)}><strong>{section.label}</strong><span>{section.total - section.pending} of {section.total} recorded · {section.pending ? `${section.pending} remaining` : "Review saved results"}</span></button>)}</div>
                {unsavedCheck && <p role="alert" className="check-draft-warning">There are unsaved readings, meter inspections, or air-pack entries. Return to their sections and save them before submitting.</p>}
                {refreshError && <p role="alert" className="check-draft-warning">Refresh crew progress successfully before submitting so you can review the latest saved results.</p>}
                <div className="check-review-issues">{activeChecklistRows.filter(item => ["failed", "missing", "damaged"].includes(value(item, "result"))).map(item => {
                  const notices = data.exceptions.filter(notice => value(notice, "check_item_id") === value(item, "id"));
                  const names = [...new Set(notices.flatMap(notice => Array.isArray(notice.assigned_employee_names) ? notice.assigned_employee_names.map(String) : []))];
                  const repairs = repairsForFinding(item, data.exceptions, data.workOrders).filter(openRepair);
                  return <article key={value(item, "id")}><strong>{value(item, "equipment_name") || value(item, "label")} · {formatStatus(item.result)}</strong><p>{value(item, "notes") || "Review this issue in the saved report."}</p>{repairs.map(order => <p key={String(order.id)}><a href={`/inventory?workOrder=${encodeURIComponent(String(order.id))}`} target="_blank" rel="noopener">View open repair · {String(order.summary)}</a></p>)}<small>{names.length ? `Assigned in-app: ${names.join(", ")}` : "No named notice assignee is recorded on this result. The submitted check goes to the administrator review queue."} No email, text, or push delivery is confirmed.</small></article>;
                })}</div>
              <div className="check-completion-bar" id="check-completion">
                <div className="check-review-summary" aria-label="Submission review"><span>{value(selectedApparatus || {}, "name")} · {formatStatus(activeCheck.check_type)}</span><span>{completedItems} of {activeChecklistRows.length} saved</span><span>{activeChecklistRows.filter(item => ["failed", "missing", "damaged"].includes(value(item, "result"))).length} results with issues</span></div>
                <div role={activeChecklistRows.length === 0 ? "alert" : "status"}><strong>{submissionReview.heading}</strong><small>{submissionReview.detail}</small></div>
                {requiredDaily ? <p>Contact the officer separately about urgent problems.</p> : <p>Next: administrators review the saved report in Reports &amp; approvals. Submission does not change Fleet status or prove a repair is complete. Contact the officer separately about urgent problems.</p>}
                {pendingItems > 0 && <button type="button" onClick={() => changeCheckSection(initialCheckSection(checkSections))}>Show remaining items ↑</button>}
                {!canCheck && <span role="status">Check permission is required to record or submit results.</span>}
                {requiredDaily ? dailyActions : (
                  <button className="ops-primary" disabled={!canSubmitInspection(activeChecklistRows.length, pendingItems, unsavedCheck || Boolean(refreshError), Boolean(busy), canCheck)} onClick={() => { if (canSubmitInspection(activeChecklistRows.length, pendingItems, unsavedCheck || Boolean(refreshError), Boolean(busy), canCheck)) void action("complete", { action: "complete_check", checkId: value(activeCheck, "id") }); }}>Submit {formatStatus(activeCheck.check_type)} check</button>
                )}
              </div>
              </div>
              {(pendingItems > 0 || currentSection === "review") && <InventoryCheckJourney footer sections={checkSections} current={currentSection} onChange={changeCheckSection} busy={Boolean(busy)} />}
            </div>
          ) : null}
        </section>
      ) : null}

      {view === "builder" && canSetup && setupSection === "settings" && <section className="ops-card"><header><h2>Fleet settings</h2></header>{engineRolesCard || <p>Fleet settings are unavailable. Refresh to check again.</p>}</section>}
      {view === "builder" && canSetup && setupSection !== "settings" ? (
        <>
        {!setupSection && engineRolesCard}
        {compartmentMode ? !selectedDirectoryEquipment && builderTask !== "preview" && (
          <section ref={builderTopRef} className="ops-card compartment-items">
            {builderTask === "add"
              ? <button className="setup-back" type="button" disabled={Boolean(busy)} onClick={() => selectSetupTask("items")}>← Back to items</button>
              : <button className="setup-back" type="button" onClick={onSetup}>← Back to compartments</button>}
            {!compartmentReady ? <p role="alert">This compartment could not be verified. Refresh or return to compartments.</p> : <>
              <header>
                <h2>{value(selectedApparatus, "name")} · {value(currentCompartment, "label")}</h2>
                {builderTask === "items" && <button type="button" className="ops-primary" onClick={() => startSetupEntry(initialSetupCompartment)}>+ Add equipment</button>}
              </header>
              {builderTask === "items" && <div ref={resultRef}>
                {directoryId && <p role="alert">That item is no longer in this compartment.</p>}
                {!compartmentItems.length && <p>No equipment in this compartment yet.</p>}
                {inventoryAdminGroups(compartmentItems, compartmentItems).map(({item, children}) =>
                  [item, ...children].map(row => <button type="button" className="compartment-item" key={value(row, "id")}
                    data-record={value(row, "id")} onClick={() => selectDirectoryId(value(row, "id"))}>
                    <span><strong>{value(row, "name")}</strong>
                      {row !== item && <small>Inside {value(item, "name")}</small>}
                      {(row.barcode || row.serial_number) ? <small>{value(row, "barcode") || value(row, "serial_number")}</small> : null}
                    </span>
                    <span>Qty {value(row, "quantity_required") || "1"}</span><span aria-hidden="true">›</span>
                  </button>))}
              </div>}
            </>}
          </section>
        ) : <section ref={builderTopRef} className="ops-card inventory-builder-toolbar">
          {builderTask === "alerts" && <header><h3>Department-wide rules</h3></header>}
          {builderTask !== "alerts" && <div className="inventory-builder-context"><label>Rig<select value={selectedApparatusId} onChange={event => { if(confirmLeavingWork()) { setSetupEntryDirty(false); setSelectedApparatusId(event.target.value); onRigSelected?.(event.target.value); setSetupLocation({rigId:event.target.value,locationId:'',containerId:''}); setSetupLimit(24); } }}>{data.apparatus.map(item => <option key={value(item,"id")} value={value(item,"id")}>{value(item,"name")}</option>)}</select></label>{setupSection !== "equipment" && builderTask !== "library" && <label>Checklist<select value={templateType} onChange={event => {if(confirmLeavingWork()){setSetupEntryDirty(false);setTemplateType(event.target.value);setShowAllTemplateItems(false);setSetupLimit(24);}}}>{inspectionTypes.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>}</div>}
          <nav className="inventory-task-nav setup-task-options" aria-label="Checklist administration tasks">
            {setupTasks.map(([id,label]) => <button type="button" key={id} aria-pressed={builderTask === id} onClick={() => selectSetupTask(id)}>{label}</button>)}
            {adminWorkspace && <label>Task<select value={builderTask} onChange={event => selectSetupTask(event.target.value)}>
              {setupTasks.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>}
          </nav>
        </section>}
        {builderTask==="alerts"&&<ChecklistAlerts types={inspectionTypes} onDirty={setSetupEntryDirty}/>}
        {!compartmentMode&&setupSection==="equipment"&&builderTask!=="alerts"&&builderTask!=="kits"&&builderTask!=="add"&&!refreshError&&selectedApparatusId&&<RigTools key={selectedApparatusId} data={{...data, compartments:storageLocations}} rig={selectedApparatusId}/>}
        {setupSection === "checks" && builderTask === "library" && selectedApparatus && <InventoryChecklistLibrary
          rig={value(selectedApparatus, "name")}
          rows={inspectionTypes.map(([id, name]) => {
            const windows = data.inspectionSchedules.filter(row => row.apparatus_id === selectedApparatusId && row.check_type === id);
            const items = id === "air_pack" ? (selectedScbaTemplate && selectedScbaTemplate.active !== false
              ? airCheckLines(selectedScbaTemplate, data.equipment, selectedApparatusId, engineWeeklyRole(selectedApparatus?.name, roles)).length : 0)
              : inventoryPreviewItems(selectedEquipment.filter(item => matchesWeeklyRole(item, id, engineWeeklyRole(selectedApparatus.name, roles))), data.compartments, selectedApparatusId, id).length;
            return { id, name, items, activeWindows: windows.filter(row => row.active !== false).length, savedWindows: windows.length };
          })}
          onEdit={type => openChecklist(type, type === "air_pack" ? "scba" : "items")}
          onSchedule={type => openChecklist(type, "schedules")}
        />}
        {setupSection === "equipment" && builderTask === "kits" && <section className="ops-card setup-kit-directory">
          <header><h3>Bags, kits, cases &amp; toolboxes</h3>
            <button type="button" className="ops-primary" onClick={()=>startSetupEntry("", "", "bag")}>Build a bag, kit, case or toolbox</button>
          </header>
          <label>Find a container<input type="search" value={setupSearch} onChange={event => setSetupSearch(event.target.value)} placeholder="Name or compartment" /></label>
          <div className="setup-library-rows">{listedKits.map(item => {
            const id = value(item, "id");
            const contents = selectedEquipment.filter(child => child.parent_equipment_id === id);
            const flagged = contents.filter(child=>kitStatus(child).warnings.length).length;
            return <article key={id} className="setup-library-row">
              <div><h4>{value(item, "name")}</h4><p>{value(item, "compartment_label") || "Location not recorded"} · {kitPouches(item).length+1} {kitPouches(item).length?"compartments":"compartment"} · {contents.length} {contents.length===1?"item":"items"}</p>{flagged>0&&<strong className="kit-warning">{flagged} {flagged===1?"needs":"need"} attention</strong>}</div>
              <div className="setup-library-actions">
                <button type="button" className="ops-primary" onClick={() => openEquipmentEditor(item, "contents")} aria-label={`Manage contents of ${value(item, "name")}`}>Open contents</button>
              </div>
            </article>;
          })}</div>
          {!listedKits.length && <p role="status">No containers match this rig and search.</p>}
        </section>}
        {setupSection !== "equipment" && templateType === "weekly" && builderTask === "items" && selectedEquipment.some(item => meterTemplate(item.meter_template)) && <details className="ops-card"><summary>Gas meter checklist templates</summary>{selectedEquipment.filter(item => meterTemplate(item.meter_template)).map(item => <MeterTemplateEditor key={value(item,"id")} item={item} apparatus={value(selectedApparatus || {},"name")} onSave={saveMeterTemplate} />)}</details>}
        {builderTask === "preview" && !refreshError ? <section className="ops-card inventory-member-preview" aria-label="Read-only member checklist preview"><header><div><span>MEMBER PREVIEW · NO RECORDS CREATED</span><h2>{selectedApparatus ? value(selectedApparatus,"name") : "Apparatus"} · {formatStatus(templateType)}{templateType === "weekly" && roles && (selectedApparatus?.name === "1201" || selectedApparatus?.name === "1203") ? ` · ${roleLabel(selectedApparatus.name)}` : ""}</h2><p>Shows the saved template using the member checklist layout. Unsaved edits are not included. Result controls are disabled; this does not start or complete a check.</p></div><button type="button" onClick={() => changeBuilderTask(templateType === "air_pack" ? "scba" : "items")}>Back to editing</button></header>
          {templateType === "air_pack" ? <div>{selectedScbaTemplate && value(selectedScbaTemplate,"apparatus_id") === selectedApparatusId && selectedScbaTemplate.active !== false ? <fieldset disabled className="inventory-preview-fieldset">{airCheckLines(selectedScbaTemplate, data.equipment, selectedApparatusId, engineWeeklyRole(selectedApparatus?.name, roles)).map((entry, index) => ({ ...entry, id: `preview-air-${index}`, result: "pending" })).map(entry => <ScbaEntryEditor key={entry.id} entry={entry} busy={false} canCheck={false} onSave={async()=>false} />)}</fieldset> : <p>No saved air pack template for this apparatus.</p>}</div> : (() => { const items = inventoryPreviewItems(data.equipment.filter(item => matchesWeeklyRole(item, templateType, engineWeeklyRole(selectedApparatus?.name, roles))),data.compartments,selectedApparatusId,templateType); if (templateType === "daily" && items.length) return Object.values(dailySections).map(label => {
            const rows = items.filter(item => dailySection(item) === label);
            return rows.length ? <section className="check-location-group" key={label}>
              <h3>{label} · {rows.length}</h3><div className="check-location-items"><InventoryGroupedChecklist items={rows} equipment={data.equipment} groupJumpBag={false} preview renderItem={item=>renderActiveItem(item,true)}/></div>
            </section> : null;
          });
          return items.length ? <div className="check-location-items"><InventoryGroupedChecklist items={items} equipment={data.equipment} groupJumpBag={ambulanceJumpBagChecklist(selectedApparatus?.name, templateType)} preview renderItem={item=>renderActiveItem(item,true)}/></div> : <div className="ops-empty"><strong>No items on this saved checklist.</strong><p>Add an item or change its Required check parameters.</p></div>; })()}
        </section> : null}
        <section className="ops-card location-approval-card" hidden={builderTask !== "approvals"}>
          <header><div><span>ADMIN · WRONG-LOCATION APPROVALS</span><h2>Confirm or deny reported equipment placements</h2></div><b>{pendingLocationChanges.length} pending</b></header>
          {pendingLocationChanges.length ? <div className="location-approval-list">{pendingLocationChanges.map((request) => {
            const requestId = value(request, "id");
            return <article key={requestId}>
              <div className="location-change-route"><span>{value(request, "from_apparatus_name")} · {value(request, "from_compartment_label")}</span><b>→</b><span>{value(request, "proposed_apparatus_name")} · {value(request, "proposed_compartment_label")}</span></div>
              <h3>{value(request, "equipment_name")}</h3>
              <p>Requested by {value(request, "requested_by_email")} · {formatDate(request.requested_at)}</p>
              {value(request, "request_notes") ? <blockquote>{value(request, "request_notes")}</blockquote> : null}
              <label>Administrator review note<textarea rows={2} value={locationReviewNotes[requestId] || ""} onChange={(event) => setLocationReviewNotes((current) => ({ ...current, [requestId]: event.target.value }))} placeholder="Optional approval or denial note" /></label>
              <div className="location-review-actions"><button type="button" disabled={Boolean(busy)} onClick={() => void action(`deny-location-${requestId}`, { action: "review_location_change", requestId, decision: "denied", reviewNotes: locationReviewNotes[requestId] || "" })}>Deny</button><button className="ops-primary" type="button" disabled={Boolean(busy)} onClick={() => void action(`approve-location-${requestId}`, { action: "review_location_change", requestId, decision: "approved", reviewNotes: locationReviewNotes[requestId] || "" })}>Approve and move equipment</button></div>
            </article>;
          })}</div> : <div className="ops-empty due-clear"><strong>No location changes are waiting.</strong><p>Crew requests submitted during Inventory checks will appear here for approval.</p></div>}
        </section>
        <section className="ops-card scba-template-card" hidden={builderTask !== "scba"}>
          <header><div><span>ADMIN · WEEKLY SCBA CHECKLISTS</span><h2>Air pack positions, RIT bag, and spare bottles by rig</h2></div><b>{data.scbaTemplates.length} configured</b></header>
          <p className="scba-template-note">Every configured rig is included except the UTV and 1211. Changes apply to future weekly air-pack checks; saved reports keep the values recorded at the time of inspection.</p>
          {selectedScbaApparatus ? <>
            <label className="unit-picker">Apparatus<select value={value(selectedScbaApparatus, "id")} onChange={(event) => { if (confirmLeavingWork()) { setSelectedApparatusId(event.target.value); onRigSelected?.(event.target.value); } }}>{eligibleScbaApparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")} · {value(item, "asset_type")}</option>)}</select></label>
            <ScbaTemplateEditor key={`${value(selectedScbaApparatus, "id")}-${value(selectedScbaTemplate || {}, "updated_at")}`} apparatus={selectedScbaApparatus} template={selectedScbaTemplate} busy={Boolean(busy)} onSave={(payload) => action(`scba-template-${value(selectedScbaApparatus, "id")}`, payload)} />
          </> : <div className="ops-empty"><strong>This apparatus does not use the weekly SCBA template.</strong><p>Choose an eligible rig above. The UTV and 1211 are excluded.</p></div>}
        </section>
        <section className="ops-card" hidden={builderTask !== "add"}>
          <header><h2>{containerKinds.includes(entryKind)?"Build a bag, kit, case or toolbox":"Add inventory by compartment"}</h2>
            {!compartmentMode&&containerKinds.includes(entryKind)&&<button type="button" onClick={()=>changeBuilderTask("kits")}>Back to kits</button>}</header>
          {!selectedCompartments.length ? <div className="ops-empty"><strong>No compartments configured for this apparatus</strong><p>Create a compartment for {selectedApparatus ? value(selectedApparatus, "name") : "the selected apparatus"} before adding equipment.</p></div> : <form key={`${selectedApparatusId}-${templateType}`} ref={equipmentFormRef} className="ops-form ops-form-wide inventory-setup-entry" onInput={() => setSetupEntryDirty(true)} onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const fields = new FormData(form);
            if (compartmentMode && (!compartmentReady || entryLocation !== initialSetupCompartment)) {
              setError("Refresh to verify this compartment before adding equipment.");
              return;
            }
            const requireExpiration = fields.has("requireExpiration") || Boolean(fields.get("expirationDate"));
            const payload = {
              action: "create_equipment", compartmentId: entryLocation, parentEquipmentId: entryParent || null,
              name: String(fields.get("name") || "").trim(), itemType: entryKind, quantityRequired: Number(fields.get("quantityRequired")),
              equipmentGroup: fields.get("equipmentGroup"), equipmentCategory: fields.get("equipmentCategory"), manufacturer: fields.get("manufacturer"),
              model: fields.get("model"), modelYear:fields.get("modelYear"), serialNumber: fields.get("serialNumber"), barcode: fields.get("barcode"),
              expirationDate: fields.get("expirationDate"), checkTypes: fields.getAll("checkTypes"), dailySetup: JSON.parse(String(fields.get("dailySetup") || "null")),
              responseType: requireExpiration && fields.get("responseType") !== "medication" ? "equipment_readings" : fields.get("responseType"),
              ...(requireExpiration && fields.get("responseType") !== "medication" ? { requiredFields: ["expiration_date"] } : {}),
            };
            const draft = JSON.stringify(payload);
            if (setupCreateAttempt.current?.draft !== draft) setupCreateAttempt.current = { draft, id: crypto.randomUUID() };
            const id = setupCreateAttempt.current.id;
            if (!await action("equipment", { ...payload, createAttemptId: id })) return;
            setupCreateAttempt.current = null;
            form.reset();
            setSetupEntryDirty(false);
            if (containerKinds.includes(entryKind)) {
              setRecentSetupContainer({ id, name: payload.name, item_type: entryKind, compartment_id: entryLocation, apparatus_id: selectedApparatusId });
              const savedKit = savedEquipment.current.find(row=>row.id===id);
              if (savedKit) {
                setSetupEntry({rig:selectedApparatusId,compartment:entryLocation,parent:"",kind:"individual"});
                if(setupSection==="equipment") setBuilderTask(compartmentMode ? "items" : "kits");
                openEquipmentEditor(savedKit,"contents");
                return;
              }
              setSetupEntry({ rig: selectedApparatusId, compartment: entryLocation, parent: id, kind: "individual" });
            }
            if (compartmentMode) changeBuilderTask("items");
            else form.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
          }}>
            <fieldset className="ops-form ops-form-wide ops-span-2" disabled={Boolean(busy)}>
              <legend>Where is it stored?</legend>
              <label>Compartment<select name="compartmentId" required disabled={compartmentMode} value={entryLocation} onChange={(event) => setSetupEntry({ rig: selectedApparatusId, compartment: event.target.value, parent: "", kind: entryKind })}><option value="">Choose a compartment</option>{selectedCompartments.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{[value(item, "label"), value(item, "side")].filter(Boolean).join(" · ")}</option>)}</select></label>
              {!containerKinds.includes(entryKind)&&<label>Inside a kit, bag or container<select name="parentEquipmentId" value={entryParent} disabled={!entryLocation} onChange={(event) => setSetupEntry({ rig: selectedApparatusId, compartment: entryLocation, parent: event.target.value, kind: "individual" })}><option value="">Loose in this compartment</option>{setupContainers.map(item => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>}
            </fieldset>
            <fieldset className="ops-form ops-form-wide ops-span-2" disabled={Boolean(busy)}>
              <legend>What are you adding?</legend>
              <label>Item kind<select name="itemType" value={entryKind} disabled={Boolean(entryParent)} onChange={(event) => setSetupEntry({ rig: selectedApparatusId, compartment: entryLocation, parent: "", kind: event.target.value })}><option value="individual">Individual item</option><option value="kit">Kit</option><option value="bag">Bag</option><option value="toolbox">Toolbox</option><option value="container">Case / other container</option></select></label>
              <label>Item name<input name="name" required maxLength={180} placeholder="e.g. 1¾-inch fog nozzle" /></label>
              <EquipmentGroupField />
              <label>Required quantity<input name="quantityRequired" type="number" min="1" step="1" defaultValue="1" required /></label>
              {containerKinds.includes(entryKind) ? <p className="ops-help">Save to open the main compartment. Add more compartments, equipment and supplies there.</p> : <>
                <label>Expiration date (if known)<input name="expirationDate" type="date" aria-describedby="setup-expiration-help" /></label>
                <label className="inventory-setup-expiration-toggle"><input type="checkbox" name="requireExpiration" /> Require expiration date entry on each assigned check</label>
                <p className="ops-help" id="setup-expiration-help">Adding a date also requires an expiration entry on checks. Only enter a full date from the label; don’t guess a day.</p>
              </>}
              <DailyEditor initial={templateType === "daily"} />
              <details className="ops-span-2">
                <summary>More settings: barcode, asset details and checklists</summary>
                <div className="ops-form ops-form-wide">
                  <label>Issue category<select name="equipmentCategory" defaultValue="equipment"><option value="equipment">Equipment</option><option value="vehicle">Vehicle</option><option value="air_pack">Air pack</option></select></label>
                  <label>Manufacturer<input name="manufacturer" /></label>
                  <label>Model<input name="model" /></label><label>Model year<input name="modelYear" type="number" min={1900} max={2100}/></label>
                  <label>Serial number<input name="serialNumber" /></label>
                  <label>Barcode / asset tag<input name="barcode" /></label>
                  <label>Logging method<select name="responseType" defaultValue={templateType==="drug"?"medication":"pass_fail"}><option value="pass_fail">Pass / fail</option><option value="medication">Medication count, expirations &amp; locations</option><option value="quantity">Quantity count</option><option value="numeric">Numeric reading</option><option value="mileage">Mileage / odometer</option><option value="text">Text entry</option></select></label>
                  <fieldset className="ops-check-grid ops-span-2"><legend>Include on these checklists</legend>{inspectionTypes.filter(([id]) => id !== "daily").map(([id, label]) => <label key={id}><input type="checkbox" name="checkTypes" value={id} defaultChecked={id === templateType} /> {label}</label>)}</fieldset>
                  <button className="ops-scan-button" type="button" onClick={() => { setScannerTarget("create"); setScannerOpen(true); }}>Scan barcode</button>
                </div>
              </details>
            </fieldset>
            <button className="ops-primary" disabled={Boolean(busy) || !entryLocation || (compartmentMode && !compartmentReady)}>{busy === "equipment" ? "Saving…" : containerKinds.includes(entryKind) ? "Save and add contents" : entryParent ? "Add to container" : "Add item"}</button>
          </form>}
        </section>
        <section className="ops-card inventory-admin-list" hidden={compartmentMode || builderTask !== "items"}>
          <header><h2>{setupSection === "checks" ? "Checklist items by location" : "Inventory items"}</h2></header>
          <div className="setup-search-row">
          <label>Find an item<input type="search" value={setupSearch} onChange={event => { setSetupSearch(event.target.value); setSetupLimit(24); }} placeholder="Name, group, location or barcode" /></label>
          <div className="inventory-location-filters">
            <label>Compartment / location<select value={setupLocationFilter.locationId} onChange={event=>{setSetupLocation({rigId:selectedApparatusId,locationId:event.target.value,containerId:''});setSetupLimit(24);}}><option value="">All compartments / locations</option>{setupLocationFilter.locations.map(location=><option key={location.id} value={location.id}>{location.label}</option>)}{setupLocationFilter.hasUnassigned&&<option value="unassigned">Location not assigned</option>}</select></label>
            <label>Bag, kit, case or toolbox<select value={setupLocationFilter.containerId} disabled={!setupLocationFilter.locationId} onChange={event=>{setSetupLocation({rigId:selectedApparatusId,locationId:setupLocationFilter.locationId,containerId:event.target.value});setSetupLimit(24);}}><option value="">{setupLocationFilter.locationId?'All items in this location':'Choose a compartment / location first'}</option><option value="loose">Not inside another item</option>{setupLocationFilter.containers.map(container=><option key={value(container,'id')} value={value(container,'id')}>{value(container,'name')} · {['bag','kit','toolbox','container'].includes(value(container,'item_type'))?formatStatus(container.item_type):'Contains items'}</option>)}</select></label>
          </div>
          </div>
          {setupLocationFilter.locationId&&<p className="ops-help">{setupLocationFilter.containers.length?'Choose a bag, kit, case or toolbox to see its contents.':'No bags, kits, cases or toolboxes are saved in this location.'}</p>}
          {setupLocationFilter.locations.some(location => location.id === setupLocationFilter.locationId) && setupSection !== "checks" && <button type="button" onClick={() => startSetupEntry(setupLocationFilter.locationId)}>Add item in this compartment</button>}
          <label className="inventory-group-filter">Equipment group<select value={groupFilter} onChange={event=>{setGroupFilter(event.target.value);setSetupLimit(24);}}>
            <option value="">All groups</option>
            <option value="unassigned">Unassigned</option>
            {equipmentGroups.map(([id,label])=><option value={id} key={id}>{label}</option>)}
          </select></label>
          <details className="inventory-admin-filters"><summary>Item filters</summary>
            {setupSection !== "equipment" && <label><input type="checkbox" checked={showAllTemplateItems} onChange={event => { setShowAllTemplateItems(event.target.checked); setSetupLimit(24); }} /> Include items from other checklists</label>}
            <label><input type="checkbox" checked={duplicatesOnly} onChange={event => { setDuplicatesOnly(event.target.checked); setSetupLimit(24); }} /> Matching names in the same compartment</label>
          </details>
          <div className="inventory-filter-summary"><p role="status">{setupItems.length} {setupItems.length===1?'item':'items'} match</p><button type="button" onClick={()=>{setSetupLocation({rigId:selectedApparatusId,locationId:'',containerId:''});setSetupSearch('');setGroupFilter('');setDuplicatesOnly(false);setShowAllTemplateItems(false);setSetupLimit(24);}}>Clear item filters</button></div>
          <div className="inventory-admin-item-list">
            {setupGroups.slice(0, setupLimit).map(({item, children, total}) => <article key={value(item, "id")} aria-labelledby={`setup-item-${value(item,"id")}`}>
              <div className="setup-item-identity"><h3 id={`setup-item-${value(item,"id")}`}>{value(item, "name")}</h3><p>{value(item, "compartment_label") || "Location not assigned"}{item.equipment_group && " · " + equipmentGroupLabel(item.equipment_group)} · Qty {value(item, "quantity_required") || "1"}</p></div>
              <div className="setup-item-actions">
                {!item.scba_asset_kind && <button type="button" onClick={() => openEquipmentEditor(item, "checks")}>{dailyBadge(item)}</button>}
                {setupSection === "equipment" && <a className="record-link" href={"/inventory?equipment=" + encodeURIComponent(value(item,"id"))}
                  onClick={event => { if (!confirmLeavingWork()) event.preventDefault(); }}>View record</a>}
                <button type="button" aria-label={`Edit ${value(item, "name")}`} onClick={() => openEquipmentEditor(item, setupSection === "checks" ? "checks" : "basics")}>Edit</button>
              </div>
              {isInventoryContainer(item,data.equipment) && <div className="setup-container-tools">
                {children.length > 0 ? <details open={expandContents}>
                  <summary>{children.length === total
                    ? `${total} ${total === 1 ? "item" : "items"} inside`
                    : `${children.length} of ${total} items shown`}</summary>
                  <ul aria-label={`Inside ${value(item, "name")}`}>
                    {children.map(child => {
                      const pocket = kitPouches(item).find(p => p.id === child.kit_pouch_id);
                      return <li key={value(child,"id")}>
                        <div><strong>{value(child,"name")}</strong>
                          <p>{pocket ? pocket.name + " · " : ""}{child.equipment_group && equipmentGroupLabel(child.equipment_group) + " · "}Qty {value(child,"quantity_required") || "1"}</p>
                        </div>
                        {!child.scba_asset_kind && <button type="button" onClick={() => openEquipmentEditor(child, "checks")}>{dailyBadge(child)}</button>}
                        <button type="button" aria-label={`Edit ${value(child,"name")}`} onClick={() => openEquipmentEditor(child, setupSection === "checks" ? "checks" : "basics")}>Edit</button>
                      </li>;
                    })}
                  </ul>
                </details> : <span>{total ? `${total} inside · hidden by filters` : "No items inside"}</span>}
                <button type="button" aria-label={`Manage contents of ${value(item,'name')}`} onClick={()=>openEquipmentEditor(item,'contents')}>{total ? "Manage contents" : "Add contents"}</button>
              </div>}
            </article>)}
          </div>
          {!setupItems.length && <p>No items match this rig and these filters.</p>}
          {setupGroups.length > setupLimit && <button type="button" onClick={() => setSetupLimit(limit => limit + 24)}>Show more items ({setupGroups.length - setupLimit})</button>}
        </section>
        </>
      ) : null}

      {view === "legacy_check" ? (
        <>
          <section className="ops-card">
            <header><div><span>APPARATUS CHECK</span><h2>{activeCheck ? value(activeCheck, "apparatus_name") : "Start a shift check"}</h2></div>{activeCheck ? <b>{pendingItems} remaining</b> : null}</header>
            {!data.apparatus.length ? (
              <div className="ops-empty"><strong>No apparatus added</strong><p>Add the first real department unit before starting checks.</p><button onClick={onSetup}>Add apparatus</button></div>
            ) : activeCheck ? (
              <div className="check-worklist">
                <InventoryGroupedChecklist key={activeCheckId} items={activeItems} equipment={data.equipment} renderItem={item=>renderActiveItem(item)}/>
                {requiredDaily ? <div className="inspection-menu-note"><p>Finish today’s Daily check for this rig before submitting Weekly.</p>{dailyActions}</div> : (
                  <button className="ops-primary" disabled={!canSubmitInspection(activeChecklistRows.length, pendingItems, unsavedCheck || Boolean(refreshError), Boolean(busy), canCheck)} onClick={() => void action("complete", { action: "complete_check", checkId: value(activeCheck, "id") })}>Submit apparatus check for approval</button>
                )}
              </div>
            ) : (
              <form className="ops-form" onSubmit={(event) => {
                const form = new FormData(event.currentTarget);
                submit(event, "start", { action: "start_check", apparatusId: form.get("apparatusId"), checkType: form.get("checkType"), shiftId: form.get("shiftId") });
              }}>
                <label>Apparatus<select name="apparatusId" defaultValue={initialApparatusId || ""} required><option value="">Choose a rig</option>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")} · Fleet: {formatStatus(item.status)}</option>)}</select></label>
                <label>Check type<select name="checkType" required>{inspectionTypes.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
                <label>Shift or assignment<input name="shiftId" placeholder="Optional shift identifier" /></label>
                <button className="ops-primary" disabled={Boolean(busy)}>Start check</button>
              </form>
            )}
          </section>

          <section className="ops-card">
            <header><div><span>EQUIPMENT SETUP</span><h2>Add real equipment to an apparatus compartment</h2></div><b>{data.equipment.length} items</b></header>
            {!storageLocations.length ? <div className="ops-empty"><strong>No compartments configured</strong><p>Create apparatus compartments before adding equipment.</p><button onClick={onSetup}>Manage apparatus setup</button></div> : <form ref={equipmentFormRef} className="ops-form ops-form-wide" onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              submit(event, "equipment", { action: "create_equipment", compartmentId: form.get("compartmentId"), name: form.get("name"), manufacturer: form.get("manufacturer"), model: form.get("model"), modelYear:form.get("modelYear"), serialNumber: form.get("serialNumber"), barcode: form.get("barcode"), quantityRequired: form.get("quantityRequired") });
            }}>
              <label>Compartment<select name="compartmentId" required>{storageLocations.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "label")} · {value(item, "side")}</option>)}</select></label>
              <label>Equipment name<input name="name" required /></label>
              <label>Manufacturer<input name="manufacturer" /></label>
              <label>Model<input name="model" /></label><label>Model year<input name="modelYear" type="number" min={1900} max={2100}/></label>
              <label>Serial number<input name="serialNumber" /></label>
              <label>Barcode / asset tag<input name="barcode" /></label>
              <label>Required quantity<input name="quantityRequired" type="number" min="1" defaultValue="1" /></label>
              <button className="ops-scan-button" type="button" onClick={() => setScannerOpen(true)}>
                Scan barcode
              </button>
              <button className="ops-primary" disabled={Boolean(busy)}>Add equipment</button>
            </form>}
          </section>
        </>
      ) : null}

      {view === "readiness" ? (
        <section className="ops-card">
          <header><div><span>OPEN READINESS EXCEPTIONS</span><h2>Missing and damaged equipment</h2></div><b>{data.exceptions.length} open</b></header>
          {data.exceptions.length ? <div className="ops-list">{data.exceptions.map((item) => <article key={value(item, "id")}><div><strong>{value(item, "equipment_name") || "Equipment issue"}</strong><small>{value(item, "apparatus_name")} · Fleet: {formatStatus(item.apparatus_status)} · Reported {formatDate(item.opened_at)}</small></div><span className={`priority-${value(item, "priority")}`}>{value(item, "result")} · {value(item, "priority")}</span><p>{value(item, "notes")}</p></article>)}</div> : <div className="ops-empty"><strong>No open readiness exceptions</strong><p>Missing or damaged check results will appear here automatically.</p></div>}
        </section>
      ) : null}

      {view==="service"&&!maintenanceMode&&<div className="sf-board">{data.workOrders.filter(o=>initialWorkOrderId?o.id===initialWorkOrderId:o.verification==="pending"||(!canManageRepairs&&openRepair(o)&&(!initialApparatusId||o.apparatus_id===initialApparatusId))).map(o=><RepairFollowup key={String(o.id)} o={o} orders={data.workOrders} canCheck={canCheck&&!refreshError&&(openRepair(o)||o.verification==="pending")}/>)}</div>}
      {view === "service" && canCheck && !canManageRepairs && !initialWorkOrderId && <InventoryCrewProblem
        rigs={data.apparatus.map(row => ({ id: value(row,"id"), name: value(row,"name") }))}
        equipment={data.equipment.map(row => ({ id: value(row,"id"), name: value(row,"name"), apparatus_id: value(row,"apparatus_id"), compartment_label: value(row,"compartment_label"), asset_number: value(row,"asset_number") }))}
        stock={Array.from(new Map(data.stock.map(row => [value(row,"id"), { id: value(row,"id"), name: value(row,"name") }])).values())}
        rigId={initialApparatusId} busy={Boolean(busy)} onSave={payload => action("report-problem", payload)}
      />}
      {view === "service" && (canManageRepairs || !canCheck || Boolean(initialWorkOrderId)) ? (
        <>
          {maintenanceMode && <section className="ops-card maintenance-home">
            <div className="maintenance-home-toolbar">
              <label>Choose a rig<select value={maintenanceApparatusId} onChange={event => { if (confirmLeavingWork()) { setMaintenanceApparatusId(event.target.value);if(event.target.value!=="all")onRigSelected?.(event.target.value); setWorkOrderDirty(false); } }}>
                <option value="all">All rigs</option>
                {data.apparatus.map(item => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}
              </select></label>
              <button type="button" className="ops-primary" aria-pressed={repairPath === "work"} onClick={() => changeRepairPath(repairPath === "work" ? null : "work")}>Plan service</button>
            </div>
            <nav className="inventory-task-nav" aria-label="Maintenance sections">
              {([["history", "History"], ["open", "Open work"], ["reminders", "Equipment reminders"]] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={repairPath !== "work" && maintenanceSection === id} onClick={() => { if (confirmLeavingWork()) { setMaintenanceSection(id); setRepairPath(null); setWorkOrderDirty(false); } }}>{label}</button>)}
            </nav>
            {canManageRepairs&&!refreshError&&(maintenanceApparatusId==="all"?<small>Choose a rig to set up recurring vehicle service.</small>:data.apparatus.filter(rig=>rig.id===maintenanceApparatusId).map(rig=><VehiclePlans key={String(rig.id)} rig={rig} orders={data.workOrders}/>))}
          </section>}
          {maintenanceMode && repairPath !== "work" && maintenanceSection === "open" && <section className="ops-card">
            <header><h2>Open work</h2></header>
            <div className="maintenance-open-list">{maintenanceOrders.filter(openRepair).map(item => <article key={value(item, "id")}>
              <h3>{value(item, "summary")}</h3><p>{value(item, "apparatus_name")} · {formatStatus(normalizedRepairStatus(item))}</p>
              {item.details && <p>{value(item, "details")}</p>}<CheckRepairNotes item={item}/>
              <RepairStatusControl item={item} busy={Boolean(busy)} onUpdate={action} />
              {repairButton(item)}
            </article>)}</div>
            {!maintenanceOrders.some(openRepair) && <p>No open work for this selection.</p>}
          </section>}
          {maintenanceMode && repairPath !== "work" && maintenanceSection === "reminders" && <section className="ops-card">
            <header><h2>Equipment service reminders</h2>{canSetup && <button type="button" onClick={onSetup}>{adminWorkspace ? "Equipment & kits" : "Inventory setup"}</button>}</header>
            <p>{canSetup ? `Open an item in ${adminWorkspace ? "Equipment & kits" : "Inventory setup"} to add a reminder.` : "Inventory admins can add and edit equipment reminders."}</p>
            <div className="maintenance-open-list">{maintenanceSchedules.map(({item, due, reminder, status}) => <article key={value(item, "id")}>
              <h3>{value(item, "name")}</h3>
              <p>{value(apparatusById.get(value(item, "apparatus_id")) || {}, "name")} · {status === "overdue" ? "Overdue" : status === "due" ? "Due today" : "Upcoming"} · {serviceDateLabel(due)}</p>
              <small>Reminder started {serviceDateLabel(reminder)}</small>
              {canSetup && <button type="button" onClick={() => openEquipmentEditor(item, "asset")}>{item.scba_asset_kind ? "Open Air Packs & Bottles" : "Edit service schedule"}</button>}
            </article>)}</div>
            {!maintenanceSchedules.length && <p>No equipment service schedules for this selection.</p>}
          </section>}
          {!canManageRepairs && <section className="ops-card"><h2>Need to report a problem?</h2><p>{canCheck ? "During a check, choose Issue on the affected item, add the required note and photo, and choose the employees to assign the in-app notice to." : "You have read-only access. Contact your officer or an inventory administrator to record the problem."} Standalone repair notices and maintenance changes require repair-management access. For urgent safety problems, contact the officer directly using department procedure.</p></section>}
          {adminWorkspace && canManageRepairs && !maintenanceMode && <nav className="inventory-task-nav setup-local-nav" aria-label="Work order setup sections">
            <button type="button" aria-pressed={!repairPath} onClick={() => changeRepairPath(null)}>Repair board</button>
            <button type="button" aria-pressed={repairPath === "notice"} onClick={() => changeRepairPath("notice")}>New report</button>
            <button type="button" aria-pressed={repairPath === "work"} onClick={() => changeRepairPath("work")}>Plan service</button>
          </nav>}
          {canManageRepairs && !adminWorkspace && !initialRepairNotice && !maintenanceMode && <section className="ops-card"><h2>Start a repair or service request</h2><p>Report a new deficiency to assign employees and create its repair record. Use a work order for planned service or maintenance. For an issue already reported by an inspection, update its existing record below instead.</p><div className="repair-start-actions"><button type="button" className="ops-primary" aria-pressed={repairPath === "notice"} onClick={() => changeRepairPath(repairPath === "notice" ? null : "notice")}>Report a problem</button><button type="button" aria-pressed={repairPath === "work"} onClick={() => changeRepairPath(repairPath === "work" ? null : "work")}>Plan service / maintenance</button>{onMaintenance && <button type="button" onClick={onMaintenance}>Maintenance history &amp; reminders</button>}</div></section>}
          {canManageRepairs && repairPath === "notice" ? <section className={`ops-card${initialRepairNotice ? " crew-writeup-form" : ""}`}>
            <header><h2>Write up a problem</h2></header>
            {!data.apparatus.length ? <div className="ops-empty"><strong>No apparatus added</strong><button onClick={onSetup}>Build Fleet &amp; Inventory</button></div> : <form className="ops-form ops-form-wide" onChange={() => setNoticeSaveState("unsaved")} onSubmit={(event) => {
              event.preventDefault();
              const element = event.currentTarget;
              const form = new FormData(element);
              const employeeIds = repairNoticeAssignees;
              const employeeNames = employeeIds.map((id) => employees.find((employee) => employee.id === id)?.name || "").filter(Boolean);
              const photo = form.get("photo");
              void (async () => {
                try {
                  setBusy("notice");
                  setNoticeSaveState("saving");
                  const evidencePhotoId = photo instanceof File && photo.size > 0 ? await uploadEvidence(String(form.get("apparatusId")), photo) : "";
                  const saved = await action("notice", { action: "create_notice", apparatusId: form.get("apparatusId"), priority: form.get("priority"), notes: form.get("notes"), issueCategories: form.getAll("issueCategories"), assignedEmployeeIds: employeeIds, assignedEmployeeNames: employeeNames, evidencePhotoId });
                  setNoticeSaveState(saved ? "saved" : "failed");
                  if (saved) {
                    element.reset();
                    setRepairNoticeAssignees([]);
                  }
                } catch (caught) {
                  setError(caught instanceof Error ? caught.message : "The notice could not be saved.");
                  setNoticeSaveState("failed");
                } finally {
                  setBusy("");
                }
              })();
            }}>
              <label>Rig<select name="apparatusId" defaultValue={initialApparatusId || undefined} required>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")} · Fleet: {formatStatus(item.status)}</option>)}</select></label>
              <label>Priority<select name="priority"><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option><option value="routine">Routine</option></select></label>
              <label className="ops-span-2">What’s wrong?<textarea name="notes" rows={4} required /></label>
              <fieldset className="ops-check-grid ops-span-2"><legend>Notice type</legend>{categoryOptions.map(([id, label]) => <label key={id}><input type="checkbox" name="issueCategories" value={id} /> {label}</label>)}</fieldset>
              <EmployeeNotifyPicker className="ops-span-2" employees={employees} selectedIds={repairNoticeAssignees} onChange={setRepairNoticeAssignees} emptyText="Employee selection is available to an authorized officer or administrator." />
              <label className="ops-span-2">Attach photo (optional)<input name="photo" type="file" accept="image/*" capture="environment" /></label>
              {noticeSaveState && <SaveStatus state={noticeSaveState} detail={noticeSaveState === "saved" ? "Repair notice saved. Follow it in All repair records." : noticeSaveState === "failed" ? "Details are retained. Retry when connected." : "This creates a repair record; it does not mark the repair completed."} />}
              <button className="ops-primary" disabled={Boolean(busy)}>{noticeSaveState === "failed" ? "Retry save" : noticeSaveState === "saving" ? "Saving…" : "Assign repair notice"}</button>
            </form>}
            {initialRepairNotice && noticeSaveState === "saved" && <button type="button" onClick={onRepairs}>View repairs</button>}
          </section> : null}
          {!initialRepairNotice && <>
          {canManageRepairs && repairPath === "work" ? <section className="ops-card maintenance-work-order-create">
            <header><h2>Plan service</h2>{maintenanceMode && <button type="button" onClick={() => changeRepairPath(null)}>Cancel</button>}</header>
            <form key={maintenanceMode ? maintenanceApparatusId : "service"} className="ops-form ops-form-wide" onChange={() => setWorkOrderDirty(true)} onSubmit={event => {
              event.preventDefault();
              const element = event.currentTarget;
              const form = new FormData(element);
              void action("apparatus-work-order", { action: "create_work_order", apparatusId: form.get("apparatusId"), priority: form.get("priority"), serviceType: form.get("serviceType"), odometer: form.get("odometer"), summary: form.get("summary"), details: form.get("details"), assignedTo: form.get("assignedTo") }).then(saved => {
                if (!saved) return;
                setWorkOrderDirty(false);
                element.reset();
                if (maintenanceMode) { setRepairPath(null); setMaintenanceSection("open"); }
              });
            }}>
              <label>Rig<select name="apparatusId" defaultValue={maintenanceMode && maintenanceApparatusId !== "all" ? maintenanceApparatusId : undefined} required>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>
              <label>Service type<select name="serviceType" defaultValue="preventive"><option value="inspection">Inspection</option><option value="preventive">Preventive maintenance</option><option value="repair">Repair</option><option value="recall">Recall</option><option value="tires">Tires</option><option value="fluids">Fluids</option><option value="electrical">Electrical</option><option value="body">Body</option><option value="other">Other</option></select></label>
              <label>Priority<select name="priority" defaultValue="routine"><option value="routine">Routine</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
              <label>Current mileage / odometer<input name="odometer" type="number" min="0" step="1" /></label>
              <label className="ops-span-2">Summary<input name="summary" required placeholder="Example: Annual pump service" /></label>
              <label className="ops-span-2">Requested work<textarea name="details" rows={3} /></label>
              <label>Assigned shop or employee<input name="assignedTo" /></label>
              <button className="ops-primary" disabled={Boolean(busy)}>Open work order</button>
            </form>
          </section> : null}
          {!maintenanceMode && (!adminWorkspace || !repairPath) && <>{!adminWorkspace && <section className="ops-card assigned-repairs">
            <header><div><span>MY ASSIGNED REPAIRS</span><h2>Repairs assigned to this employee</h2></div><b>{myOpenRepairs.length} open</b></header>
            {myOpenRepairs.length ? <div className="ops-list">{myOpenRepairs.map((item) => <article key={value(item, "id")}><div><strong>{value(item, "summary")}</strong><small>{value(item, "apparatus_name")} · Opened {formatDate(item.opened_at)}</small></div><span className={`priority-${value(item, "priority")}`}>{value(item, "priority")} · {formatStatus(normalizedRepairStatus(item))}</span><p>{value(item, "details")}</p><CheckRepairNotes item={item}/>{canManageRepairs ? <><RepairStatusControl item={item} busy={Boolean(busy)} onUpdate={action} />{repairButton(item)}</> : null}</article>)}</div> : <div className="ops-empty"><strong>No repairs assigned to you</strong><p>Open notices assigned to this employee will appear here and on the home page.</p></div>}
          </section>}
          <section className="ops-card repair-workspace">
            <header><div><span>ALL REPAIR RECORDS</span><h2>Repair board</h2><p>Find the vehicle or problem, then update its existing repair. {adminWorkspace ? "Find service history and documents in Preventive maintenance." : "Find completed records in Maintenance history."}</p></div><b>{openRepairs.length} open</b></header>
            <nav className="inventory-attention-cards" aria-label="Repair overview">
              <button type="button" aria-pressed={!unassignedOnly && repairFilter === "open" && repairPriority === "all"} onClick={() => { setUnassignedOnly(false); setRepairFilter("open"); setRepairPriority("all"); }}><strong>{openRepairs.length}</strong><span>Open repairs</span></button>
              <button type="button" aria-pressed={!unassignedOnly && repairFilter === "waiting_parts"} onClick={() => { setUnassignedOnly(false); setRepairFilter("waiting_parts"); setRepairPriority("all"); }}><strong>{data.workOrders.filter(item => normalizedRepairStatus(item) === "waiting_parts").length}</strong><span>Waiting for parts</span></button>
              <button type="button" aria-pressed={!unassignedOnly && repairFilter === "closed"} onClick={() => { setUnassignedOnly(false); setRepairFilter("closed"); setRepairPriority("all"); }}><strong>{data.workOrders.filter(item => normalizedRepairStatus(item) === "closed").length}</strong><span>Completed repairs</span></button>
            </nav>
            {adminWorkspace && <button className="setup-unassigned" type="button" aria-pressed={unassignedOnly} onClick={() => { setUnassignedOnly(!unassignedOnly); setRepairFilter("open"); }}>Unassigned work ({unassignedRepairs.length})</button>}
            <p className="inventory-filter-help">Overview counts cover all apparatus. The filters below narrow the board.</p>
            <div className="inventory-filter-toolbar">
              <label>Find a repair<input type="search" value={repairSearch} onChange={event => setRepairSearch(event.target.value)} placeholder="Problem, unit, assignee, shop or invoice" /></label>
              <label>Repair apparatus<select value={repairApparatus} onChange={event => setRepairApparatus(event.target.value)}><option value="all">All apparatus</option>{data.apparatus.map(item => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>
              <label>Repair status<select value={repairFilter} onChange={event => { setUnassignedOnly(false); setRepairFilter(event.target.value); }}><option value="open">All open repairs</option><option value="all">All records</option>{repairStages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
              <label>Repair priority<select value={repairPriority} onChange={event => setRepairPriority(event.target.value)}><option value="all">All priorities</option>{["critical", "high", "medium", "routine"].map(priority => <option key={priority} value={priority}>{formatStatus(priority)}</option>)}</select></label>
              <button type="button" onClick={() => { setUnassignedOnly(false); setRepairSearch(""); setRepairApparatus("all"); setRepairFilter("open"); setRepairPriority("all"); }}>Reset to open repairs</button>
            </div>
            {linkedRepairId&&<p role="status">Showing the repair opened from its saved record link. <button type="button" onClick={()=>setLinkedRepairId('')}>Show all repairs</button></p>}
            <p role="status">{filteredRepairs.length} of {data.workOrders.length} repair records shown</p>
            {filteredRepairs.length ? <div className="repair-board repair-board-filtered">{repairStages.filter(([stage]) => repairFilter === "all" || (repairFilter === "open" ? stage !== "closed" : repairFilter === stage)).map(([stage, label]) => {
              const stageItems = filteredRepairs.filter((item) => normalizedRepairStatus(item) === stage);
              return <section key={stage} className={`repair-column stage-${stage}`}><header><strong>{label}</strong><span>{stageItems.length}</span></header>{stageItems.length ? stageItems.map((item) => <article key={value(item, "id")}><div><strong>{value(item, "summary")}</strong><small>{value(item, "apparatus_name")} · Opened {formatDate(item.opened_at)}</small></div><span className={`priority-${value(item, "priority")}`}>{formatStatus(item.priority)}</span>{value(item, "details") ? <p>{value(item, "details")}</p> : null}<CheckRepairNotes item={item}/>{Array.isArray(item.assigned_employee_names) && item.assigned_employee_names.length ? <small>Assigned to {item.assigned_employee_names.join(", ")}</small> : stage !== "closed" && !item.assigned_to ? <small>Unassigned</small> : null}{stage === "closed" ? <p>Repaired {value(item, "repair_date")} · Cost {recordedRepairCost(item.repair_cost)}{value(item, "vendor") ? ` · ${value(item, "vendor")}` : ""}<br />{value(item, "resolution_notes")}</p> : canManageRepairs ? <><RepairStatusControl item={item} busy={Boolean(busy)} onUpdate={action} />{repairButton(item)}</> : null}</article>) : <p className="repair-column-empty">No repairs</p>}</section>;
            })}</div> : <div className="ops-empty"><strong>{data.workOrders.length ? "No repairs match these filters" : "No repair records yet"}</strong><p>{data.workOrders.length ? "Change the apparatus, status, or priority, or reset to open repairs." : "Failed inspections and assigned repair notices create records automatically."}</p></div>}
          </section>
          </>}
          {canManageRepairs && repairToComplete && <RepairCompletionForm
            item={repairToComplete}
            documents={documentsForOrder(value(repairToComplete,"id"))}
            onAttach={uploadMaintenanceDocument}
            busy={Boolean(busy)}
            error={error}
            onComplete={action}
            onDismiss={() => setRepairToComplete(null)}
          />}
          {canManageRepairs && ((!adminWorkspace && !maintenanceMode) || maintenanceMode && maintenanceSection === "history" && repairPath !== "work") && <section className="ops-card apparatus-maintenance-history">
            <header><div><span>PERMANENT APPARATUS RECORD</span><h2>Maintenance history</h2><p>Filter by apparatus to review every repair, who performed it, costs, parts, mileage, and uploaded documents.</p></div><b>{visibleMaintenanceHistory.length} records</b></header>
            {!maintenanceMode && <label className="maintenance-apparatus-filter">Apparatus<select value={maintenanceApparatusId} onChange={(event) => setMaintenanceApparatusId(event.target.value)}><option value="all">All apparatus</option>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>}
            {visibleMaintenanceHistory.length ? <div className="maintenance-timeline">{visibleMaintenanceHistory.map((item) => {
              const orderId = value(item, "id");
              const documents = documentsForOrder(orderId);
              return <details key={orderId} className="maintenance-record-details" open={maintenanceMode ? undefined : true}><summary>{value(item, "summary")}<small>{value(item, "apparatus_name")} · {item.repair_date ? serviceDateLabel(value(item, "repair_date")) : formatDate(item.opened_at)}</small>{item.next_service_due_date && <small>Next service {serviceDateLabel(value(item, "next_service_due_date"))}</small>}</summary><article className={value(item, "status") === "closed" ? "completed" : "open"}>
                <header><div><span>{formatStatus(item.service_type) || "Repair"}</span><h3>{value(item, "apparatus_name")} · {value(item, "summary")}</h3><small>Opened {formatDate(item.opened_at)} by {value(item, "opened_by") || "Not recorded"}</small></div><b>{formatStatus(item.status)}</b></header>
                <p>{value(item, "details") || value(item, "resolution_notes") || "No service detail recorded."}</p>
                <dl><div><dt>Work performed by</dt><dd>{value(item, "performed_by") || value(item, "vendor") || value(item, "assigned_to") || "Not recorded"}</dd></div><div><dt>Service date</dt><dd>{value(item, "repair_date") || "Open"}</dd></div><div><dt>Odometer</dt><dd>{value(item, "odometer") ? Number(item.odometer).toLocaleString() : "Not recorded"}</dd></div><div><dt>Labor</dt><dd>{value(item, "labor_hours") ? `${value(item, "labor_hours")} hours` : "Not recorded"}</dd></div><div><dt>Cost</dt><dd>{recordedRepairCost(item.repair_cost)}</dd></div><div><dt>Invoice / PO</dt><dd>{value(item, "invoice_number") || "Not recorded"}</dd></div><div><dt>Next service</dt><dd>{value(item, "next_service_due_date") || "Not scheduled"}{value(item, "next_service_due_mileage") ? ` · ${Number(item.next_service_due_mileage).toLocaleString()} miles` : ""}</dd></div></dl>
                {value(item, "parts_used") ? <p><strong>Parts/materials:</strong> {value(item, "parts_used")}</p> : null}
                <div className="maintenance-documents"><strong>Documents</strong>{documents.length ? documents.map((document) => <a key={value(document, "id")} href={value(document, "url")} target="_blank" rel="noreferrer" download><span>{formatStatus(document.document_type)}</span><b>{value(document, "note") || value(document, "original_filename")}</b>{value(document, "note") && <small>{value(document, "original_filename")}</small>}<small>{formatDate(document.uploaded_at)}</small></a>) : <span>No service tickets or receipts uploaded.</span>}</div>
                <div className="maintenance-actions"><button type="button" onClick={() => printMaintenanceTicket(item)}>Print service ticket</button>{canManageRepairs && openRepair(item) ? <button type="button" onClick={()=>setRepairToComplete(item)} disabled={Boolean(busy)}>Open repair &amp; attachments</button> : canManageRepairs ? <form onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const file = form.get("file");
                  if (!(file instanceof File) || !file.size) return setError("Choose a service ticket, receipt, invoice, or photo.");
                  setBusy(`document-${orderId}`);
                  const formElement = event.currentTarget;
                  void uploadMaintenanceDocument(orderId, file, String(form.get("documentType") || "other"), String(form.get("note") || "")).then(() => formElement.reset()).catch((caught) => setError(caught instanceof Error ? caught.message : "The service document could not be saved.")).finally(() => setBusy(""));
                }}><select name="documentType" aria-label="Document type"><option value="service_ticket">Service ticket</option><option value="receipt">Receipt</option><option value="invoice">Invoice</option><option value="warranty">Warranty</option><option value="inspection">Inspection</option><option value="photo">Photo</option><option value="other">Other</option></select><input name="file" type="file" accept="application/pdf,image/*" aria-label="Choose service document" required /><input name="note" placeholder="Attachment label" aria-label="Attachment label" maxLength={500} required /><button disabled={Boolean(busy)}>Upload document</button></form> : null}</div>
              </article></details>;
            })}</div> : <div className="ops-empty"><strong>No maintenance history for this apparatus.</strong><p>Create a repair or preventive maintenance work order to begin its permanent record.</p></div>}
          </section>}
          {selectedMaintenanceOrder ? <section className="ops-card maintenance-ticket-print-host">
            <header><div><span>STICKNEY FIRE DEPARTMENT · APPARATUS SERVICE TICKET</span><h2>{value(selectedMaintenanceOrder, "apparatus_name")} · {value(selectedMaintenanceOrder, "summary")}</h2></div><button type="button" onClick={() => setSelectedMaintenanceOrder(null)}>Close</button></header>
            <div className="report-metadata"><span><b>Ticket ID</b>{value(selectedMaintenanceOrder, "id")}</span><span><b>Service type</b>{formatStatus(selectedMaintenanceOrder.service_type)}</span><span><b>Status</b>{formatStatus(selectedMaintenanceOrder.status)}</span><span><b>Opened</b>{formatDate(selectedMaintenanceOrder.opened_at)}</span><span><b>Service date</b>{value(selectedMaintenanceOrder, "repair_date") || "Pending"}</span><span><b>Performed by</b>{value(selectedMaintenanceOrder, "performed_by") || value(selectedMaintenanceOrder, "vendor") || "Not recorded"}</span><span><b>Odometer</b>{value(selectedMaintenanceOrder, "odometer") || "Not recorded"}</span><span><b>Labor</b>{value(selectedMaintenanceOrder, "labor_hours") ? `${value(selectedMaintenanceOrder, "labor_hours")} hours` : "Not recorded"}</span><span><b>Cost</b>{recordedRepairCost(selectedMaintenanceOrder.repair_cost)}</span><span><b>Invoice / PO</b>{value(selectedMaintenanceOrder, "invoice_number") || "Not recorded"}</span></div>
            <h3>Reported condition</h3><p>{value(selectedMaintenanceOrder, "details") || "Not recorded"}</p><h3>Work completed</h3><p>{value(selectedMaintenanceOrder, "resolution_notes") || "Pending"}</p><h3>Parts and materials</h3><p>{value(selectedMaintenanceOrder, "parts_used") || "None recorded"}</p>
            <footer><span>Closed by: {value(selectedMaintenanceOrder, "closed_by") || "Pending"}</span><span>Next service: {value(selectedMaintenanceOrder, "next_service_due_date") || "Not scheduled"}</span><span>Generated {formatDate(Date.now())}</span></footer>
            <button type="button" onClick={() => window.print()}>Print / Save PDF</button>
          </section> : null}
          </>}
        </>
      ) : null}

      {view === "legacy_service" ? (
        <>
          <section className="ops-card">
            <header><div><span>NEW WORK ORDER</span><h2>Record maintenance that needs attention</h2></div></header>
            {!data.apparatus.length ? <div className="ops-empty"><strong>No apparatus added</strong><button onClick={onSetup}>Add apparatus</button></div> : <form className="ops-form ops-form-wide" onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              submit(event, "work-order", { action: "create_work_order", apparatusId: form.get("apparatusId"), priority: form.get("priority"), summary: form.get("summary"), details: form.get("details"), assignedTo: form.get("assignedTo") });
            }}>
              <label>Apparatus<select name="apparatusId" required>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")} · Fleet: {formatStatus(item.status)}</option>)}</select></label>
              <label>Priority<select name="priority"><option value="routine">Routine</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
              <label className="ops-span-2">Summary<input name="summary" required /></label>
              <label className="ops-span-2">Details<textarea name="details" rows={3} /></label>
              <label>Assigned to<input name="assignedTo" /></label>
              <button className="ops-primary" disabled={Boolean(busy)}>Open work order</button>
            </form>}
          </section>
          <section className="ops-card">
            <header><div><span>WORK ORDERS</span><h2>Maintenance history</h2></div><b>{data.workOrders.filter((item) => value(item, "status") !== "closed").length} open</b></header>
            {data.workOrders.length ? <div className="ops-list">{data.workOrders.map((item) => <article key={value(item, "id")}><div><strong>{value(item, "summary")}</strong><small>{value(item, "apparatus_name")} · Fleet: {formatStatus(item.apparatus_status)} · Opened {formatDate(item.opened_at)}</small></div><span className={`priority-${value(item, "priority")}`}>{value(item, "priority")} · {value(item, "status")}</span>{value(item, "details") ? <p>{value(item, "details")}</p> : null}{value(item, "status") !== "closed" ? <button disabled={Boolean(busy)} onClick={() => void action(`close-${value(item, "id")}`, { action: "close_work_order", workOrderId: value(item, "id") })}>Close work order</button> : null}</article>)}</div> : <div className="ops-empty"><strong>No work orders recorded</strong><p>New work orders and closed maintenance history will appear here.</p></div>}
          </section>
        </>
      ) : null}

      {view === "stock" ? (
        <>
          {adminWorkspace && <nav className="inventory-task-nav setup-local-nav" aria-label="Stock setup sections">
            {([["supplies", "Supplies & lots"], ["add", "Add supply"], ["requests", "Restock requests"]] as const).map(([id, label]) =>
              <button type="button" key={id} aria-pressed={stockWorkspace === id} onClick={() => {
                if (id !== stockWorkspace && confirmLeavingWork()) { setLocationDraft(null); setStockWorkspace(id); }
              }}>{label}</button>)}
          </nav>}
          <section className="ops-card stock-workspace" hidden={adminWorkspace && stockWorkspace !== "supplies"}><header><div><span>MEDS &amp; STATION STOCK</span><h2>Find supply → Choose lot → Record use or receipt</h2></div></header>
            <p>Use the actual package lot and location. Restock requests go to administrators for approval; requesting or approving stock does not add it to the shelf. No external notification is sent from this screen.</p>
            <nav className="inventory-attention-cards" aria-label="Supply overview">
              {([["all", stockRows.length, "All supplies"], ["low", stockStatusCounts.low, "At reorder point"], ["expired", stockStatusCounts.expired, "Have expired stock"], ["expiring", stockStatusCounts.expiring, "Expire within 30 days"]] as const).map(([id, count, label]) => <button type="button" key={id} aria-pressed={stockFilter === id} onClick={() => { setStockFilter(id); setStockLocation("all"); setStockSearch(""); }}><strong>{count}</strong><span>{label}</span></button>)}
            </nav>
            <p className="inventory-filter-help">Counts are supply records across all locations, not a sum of boxes, vials, or other units. Expiration uses the department calendar date.</p>
            <div className="inventory-filter-toolbar stock-workflow-tools">
              <label>Find a supply, barcode, lot or location<input type="search" value={stockSearch} onChange={event => setStockSearch(event.target.value)} placeholder="Search supplies" /></label>
              <div className="stock-location-picker">
                {canSetup && <button type="button" aria-expanded={locationDraft !== null} disabled={Boolean(busy)} onClick={() => {
                  setLocationDraft(draft => draft ?? "");
                  requestAnimationFrame(() => locationNameRef.current?.focus());
                }}>+ Add supply location</button>}
                <label>Supply location<select aria-label="Supply location" value={stockLocation} onChange={event => chooseStockLocation(event.target.value)}><option value="all">All locations</option>{stockLocations.map(location => <option key={location} value={location}>{location || "Location not recorded"}</option>)}</select></label>
              </div>
              <label>Show supplies<select value={stockFilter} onChange={event => setStockFilter(event.target.value as StockFilter)}><option value="all">All supplies</option><option value="attention">Any stock or expiration alert</option><option value="unknown">Expiration dates to verify</option><option value="low">At / below reorder point</option><option value="expired">Have expired stock</option><option value="expiring">Expire today / within 30 days</option></select></label>
              <button type="button" onClick={() => { setStockFilter("all"); setStockSearch(""); chooseStockLocation("all"); }}>Clear supply filters</button>
            </div>
            {data.supplyLocations === null && <p role="alert">Saved locations could not be loaded. Only locations from existing lots are shown. Refresh to retry.</p>}
            {canSetup && locationDraft !== null && <form className="stock-add-location" onSubmit={saveLocation}>
              <label>New supply location<input ref={locationNameRef} value={locationDraft} required maxLength={120}
                disabled={Boolean(busy)} placeholder="Room, cabinet or shelf" onChange={event => setLocationDraft(event.target.value)} /></label>
              <button type="button" disabled={Boolean(busy)} onClick={() => { setLocationDraft(null); setError(""); }}>Cancel</button>
              <button className="ops-primary" disabled={Boolean(busy) || !locationDraft.trim()}>{busy === "supply-location" ? "Saving…" : "Save location"}</button>
            </form>}
          </section>
          <datalist id="saved-supply-locations">{stockLocations.filter(Boolean).map(name => <option key={name} value={name} />)}</datalist>
          {canSetup ? <details className="ops-card" hidden={adminWorkspace && stockWorkspace !== "add"} open={adminWorkspace || undefined}>
            <summary>Add a supply record</summary>
            <header><div><h2>New station supply</h2></div></header>
            <form className="ops-form ops-form-wide" onChange={() => setStockSetupDirty(true)} onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              submit(event, "stock", { action: "create_stock_item", name: form.get("name"), sku: form.get("sku"), barcode: form.get("barcode"), unit: form.get("unit"), parLevel: form.get("parLevel"), reorderPoint: form.get("reorderPoint"), quantity: form.get("quantity"), locationId: form.get("locationId"), lotNumber: form.get("lotNumber"), expiresAt: form.get("expiresAt"), expirationTracked: Boolean(form.get("expirationTracked")) });
            }}>
              <label>Supply name<input name="name" required /></label>
              <label>Unit<input name="unit" required placeholder="each, box, roll..." /></label>
              <label>SKU<input name="sku" /></label>
              <label>Barcode<input name="barcode" /></label>
              <label>Par level<input name="parLevel" type="number" min="0" defaultValue="0" /></label>
              <label>Reorder point<input name="reorderPoint" type="number" min="0" defaultValue="0" /></label>
              <label>Starting quantity<input name="quantity" type="number" min="0" defaultValue="0" /></label>
              <label>Location<input ref={supplyLocationRef} name="locationId" list="saved-supply-locations" maxLength={120} defaultValue="Main station" /></label>
              <label>Lot number<input name="lotNumber" /></label>
              <label>Expiration date<input name="expiresAt" type="date" /></label>
              <label className="stock-expiration-toggle"><input name="expirationTracked" type="checkbox" /> Track expiration alerts</label>
              <button className="ops-primary" disabled={Boolean(busy)}>Add supply</button>
            </form>
          </details> : null}
          <section className="ops-card" hidden={adminWorkspace && stockWorkspace !== "supplies"}>
            <header><div><span>STATION STOCK</span><h2>Current quantities</h2><p>Totals include all recorded lots. A location filter finds supplies held there; each card keeps its department-wide total.</p></div><b role="status">{visibleStockRows.length} of {stockRows.length} supplies</b></header>
            {visibleStockRows.length ? <div className="stock-grid">{visibleStockRows.map((item) => {
              const selectedLot = selectedStockLots[value(item.row, "id")] || (item.lots.length === 1 ? value(item.lots[0], "lot_id") : "");
              const lot = item.lots.find(row => value(row, "lot_id") === selectedLot);
              const stockState = stockAttentionState(item);
              const belowPar = stockState.low;
              const daysToExpiration = stockExpiryDays(lot?.expires_at);
              const expirationAlert = daysToExpiration !== null && daysToExpiration <= 30;
              const lotsNeedingAttention = item.lots.filter(row => { const days = stockExpiryDays(row.expires_at); return Number(row.quantity_on_hand) > 0 && days !== null && days <= 30; });
              const expiredQuantity = stockAttentionState(item).expired.reduce((sum, row) => sum + Number(row.quantity_on_hand || 0), 0);
              const openRequest = data.restockRequests.find((request) => value(request, "stock_item_id") === value(item.row, "id") && value(request, "transaction_type") !== "restock_fulfilled");
              return <article key={value(item.row, "id")} className={`${belowPar ? "stock-low" : ""} ${expirationAlert ? "stock-expiring" : ""}`}>
                <div><strong>{value(item.row, "name")}</strong><small>{value(item.row, "sku") || "No SKU"} · {value(item.row, "unit")}</small></div><b>{item.total} recorded</b><span>{belowPar ? "REORDER" : `PAR ${value(item.row, "par_level")}`}</span>
                <p className="stock-lot-detail">{stockState.usable} {value(item.row, "unit")} within recorded expiration dates · {item.total} physically on hand. This count does not authorize use.</p>{stockState.unknown.length > 0 && <p className="stock-lot-warning">Expiration dates missing for {stockState.unknown.length} stocked lot(s). Verify before use.</p>}{expiredQuantity > 0 && <p className="stock-lot-warning">Includes {expiredQuantity} {value(item.row, "unit")} with a past expiration date. The total is a physical count, not confirmation that stock can be used.</p>}
                {lotsNeedingAttention.length > 0 && <p className="stock-lot-warning">{lotsNeedingAttention.length} lot(s) expired or expiring within 30 days. Check the lot dates before use.</p>}
                <label className="stock-lot-picker">Lot &amp; location<select value={selectedLot} disabled={Boolean(busy)} onChange={event => setSelectedStockLots(current => ({ ...current, [value(item.row, "id")]: event.target.value }))}><option value="">Choose the actual lot</option>{item.lots.map(row => <option key={value(row, "lot_id")} value={value(row, "lot_id")}>{value(row, "lot_number") || "Lot not recorded"} · {value(row, "location_id") || "Location not recorded"} · {value(row, "quantity_on_hand")} on hand · Exp {value(row, "expires_at") || "not recorded"}</option>)}</select></label>
                {lot ? <><p className="stock-lot-detail">Selected lot: {value(lot, "quantity_on_hand")} {value(item.row, "unit")} · Expires {value(lot, "expires_at") || "not recorded"}</p>{expirationAlert && <p className="stock-lot-warning">{daysToExpiration! < 0 ? "EXPIRED" : `Expires in ${daysToExpiration} days`} — follow department policy; this screen does not authorize use.</p>}<div className="stock-actions">{([-1, 1] as const).map(delta => <button key={delta} type="button" disabled={Boolean(busy) || !canCheck || (delta < 0 && Number(lot.quantity_on_hand || 0) <= 0)} onClick={() => { if (window.confirm(`${delta < 0 ? "Record use of" : "Receive"} 1 ${value(item.row, "unit")} of ${value(item.row, "name")}, lot ${value(lot, "lot_number") || "not recorded"}, at ${value(lot, "location_id") || "unrecorded location"}? Only confirm if this physical movement occurred.`)) void action(`stock-${value(lot, "lot_id")}`, { action: "adjust_stock", lotId: value(lot, "lot_id"), delta, reason: delta < 0 ? "Used from station stock" : "Received into station stock" }); }}>{delta < 0 ? "− Use 1" : "+ Receive 1"}</button>)}</div><form className="stock-restock-form" onSubmit={event => {
                  event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form);
                  void action(`stock-${value(lot, "lot_id")}`, { action: "adjust_stock", lotId: value(lot, "lot_id"), delta: Number(fields.get("quantity")) * (fields.get("movement") === "use" ? -1 : 1), reason: fields.get("reason") }).then(saved => { if (saved) form.reset(); });
                }}><label>Movement<select name="movement" disabled={Boolean(busy) || !canCheck}><option value="receive">Receive stock</option><option value="use">Use / remove stock</option></select></label><label>Actual quantity ({value(item.row, "unit")})<input name="quantity" type="number" min="1" step="1" required disabled={Boolean(busy) || !canCheck} /></label><label>Reason<input name="reason" maxLength={300} required disabled={Boolean(busy) || !canCheck} /></label><button disabled={Boolean(busy) || !canCheck}>Record lot movement</button><small>Records a physical movement at the selected lot and location. Expired disposal may be recorded as removal.</small></form></> : <p className="stock-lot-detail">Choose a lot before recording a quantity change.</p>}
                {canSetup && <details className="stock-new-lot"><summary>Receive a new lot</summary><form className="stock-restock-form" onSubmit={event => {
                  const fields = new FormData(event.currentTarget);
                  submit(event, `lot-${value(item.row, "id")}`, { action: "create_stock_lot", stockItemId: value(item.row, "id"), quantity: Number(fields.get("quantity")), locationId: fields.get("locationId"), lotNumber: fields.get("lotNumber"), expiresAt: fields.get("expiresAt") });
                }}><label>Actual receipt quantity ({value(item.row, "unit")})<input name="quantity" type="number" min="1" step="1" required /></label><label>Lot number<input name="lotNumber" required maxLength={120} /></label><label>Station location<input name="locationId" list="saved-supply-locations" required maxLength={120} /></label><label>Expiration date<input name="expiresAt" type="date" required={Boolean(item.row.expiration_tracked)} /></label><button disabled={Boolean(busy)}>Save received lot</button><small>Creates a separate lot under this supply. Prior dates, quantities and lot IDs stay intact.</small></form></details>}
                <form className="stock-restock-form" onSubmit={event => { event.preventDefault(); const fields = new FormData(event.currentTarget); void action(`restock-${value(item.row, "id")}`, { action: "request_restock", stockItemId: value(item.row, "id"), quantity: Number(fields.get("quantity")), reason: `Restock requested for ${value(item.row, "name")}` }); }}>
                  <label>Restock quantity ({value(item.row, "unit")})<input name="quantity" type="number" min="1" step="1" required defaultValue={openRequest ? Number(openRequest.quantity) : Math.max(1, Number(item.row.par_level || 1) - stockState.usable)} disabled={Boolean(busy) || !canCheck || Boolean(openRequest)} /></label>
                  <button className="restock-request-button" disabled={Boolean(busy) || !canCheck || Boolean(openRequest)}>{openRequest ? formatStatus(openRequest.transaction_type) : "Request restock"}</button>
                  <small>Request only. Stock changes when the actual receipt is recorded.</small>
                </form>
              </article>;
            })}</div> : <div className="ops-empty"><strong>{stockRows.length ? "No supplies match these filters" : "No stock records yet"}</strong><p>{stockRows.length ? "Clear the search or show All supplies to see more records." : "An administrator can add the first supply and its actual on-hand quantity."}</p></div>}
          </section>
          {canSetup ? <section className="ops-card restock-approval-card" hidden={adminWorkspace && stockWorkspace !== "requests"}>
            <header><div><span>RESTOCK APPROVALS</span><h2>Request to fulfillment</h2></div><b>{data.restockRequests.filter((item) => value(item, "transaction_type") !== "restock_fulfilled").length} open</b></header>
            {data.restockRequests.length ? <div className="ops-list">{data.restockRequests.map((request) => <article key={value(request, "id")}><div><strong>{value(request, "stock_item_name")}</strong><small>{value(request, "quantity")} {value(request, "unit")} requested · {formatDate(request.performed_at)}</small></div><span>{formatStatus(request.transaction_type)}</span><p>{value(request, "reason")}</p>{value(request, "transaction_type") === "restock_requested" ? <button disabled={Boolean(busy)} onClick={() => void action(`approve-${value(request, "id")}`, { action: "approve_restock", requestId: value(request, "id") })}>Approve request</button> : value(request, "transaction_type") === "restock_approved" ? <button disabled={Boolean(busy)} onClick={() => void action(`fulfill-${value(request, "id")}`, { action: "fulfill_restock", requestId: value(request, "id") })}>Mark fulfilled</button> : null}</article>)}</div> : <div className="ops-empty"><strong>No restock requests</strong><p>Crew supply requests will appear here for approval and fulfillment.</p></div>}
          </section> : null}
          <aside className="controlled-medication-note"><strong>Controlled medications</strong><p>Narcotics are intentionally excluded from ordinary stock. Custody signatures, immutable audit history, and discrepancy handling require a separate protected module.</p></aside>
        </>
      ) : null}
      {bulkPassGroup && activeCheck ? (
        <div className="camera-overlay" role="presentation">
          <InventoryBulkReview items={activeChecklistRows.filter(i=>bulkPassGroup.itemIds.includes(value(i,'id')))} onCancel={()=>setBulkPassGroup(null)} onSave={async d=>{let evidencePhotoId:string|undefined;if(d.result==='failed'&&d.photo)evidencePhotoId=await uploadEvidence(selectedApparatusId,d.photo,d.id);return recordCheckItems('bulk-'+d.id,{action:'record_check_item',checkItemId:d.id,result:d.result,notes:d.notes,...(evidencePhotoId?{evidencePhotoId,issueCategories:['equipment'],assignedEmployeeIds:[],assignedEmployeeNames:[]}:{})});}}/>

        </div>
      ) : null}
      {relocationItem && activeCheck && activeAllowsRelocation ? (
        <div className="camera-overlay" role="presentation">
          <form className="camera-panel relocation-panel" role="dialog" aria-modal="true" aria-label="Request an equipment location change" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void action("location-change", {
              action: "request_location_change",
              checkItemId: value(relocationItem, "id"),
              proposedApparatusId: relocationApparatusId,
              proposedCompartmentId: relocationCompartmentId,
              requestNotes: form.get("requestNotes"),
            }).then((saved) => { if (saved) setRelocationItem(null); });
          }}>
            <header><div><span>WRONG LOCATION</span><h3>{value(relocationItem, "equipment_name")}</h3></div><button type="button" onClick={() => setRelocationItem(null)}>Cancel</button></header>
            <p>This starts on the vehicle you are checking. Confirm the vehicle where you physically found the item, then choose one of that vehicle&apos;s configured compartments. An administrator must approve the placement before the equipment record and future inventories change.</p>
            <div className="relocation-current-location"><span>Currently assigned</span><strong>{relocationCurrentApparatus ? value(relocationCurrentApparatus, "name") : "Current vehicle"} · {value(relocationItem, "compartment_label") || "Location not assigned"}</strong></div>
            <label>Vehicle where item was found<select value={relocationApparatusId} onChange={(event) => {
              const apparatusId = event.target.value;
              const firstCompartment = storageLocations.find((item) => value(item, "apparatus_id") === apparatusId);
              setRelocationApparatusId(apparatusId);
              setRelocationCompartmentId(firstCompartment ? value(firstCompartment, "id") : "");
            }}>{data.apparatus.map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "name")}</option>)}</select></label>
            <label>Compartment where item was found<select value={relocationCompartmentId} onChange={(event) => setRelocationCompartmentId(event.target.value)} required><option value="" disabled>Choose a configured compartment</option>{storageLocations.filter((item) => value(item, "apparatus_id") === relocationApparatusId).map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(item, "label")} · {formatStatus(item.side)}</option>)}</select></label>
            <label>Note for the administrator<textarea name="requestNotes" rows={3} placeholder="Optional: where you found it or why it was moved" /></label>
            <button className="ops-primary" disabled={Boolean(busy) || !relocationApparatusId || !relocationCompartmentId}>Submit wrong location for approval</button>
          </form>
        </div>
      ) : null}
      {deficiencyItem && activeCheck ? (
        <div className="camera-overlay" role="presentation">
          <form className="camera-panel deficiency-panel" role="dialog" aria-modal="true" aria-label="Record failed inspection item" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const photo = form.get("photo");
            const employeeIds = deficiencyAssignees;
            const employeeNames = employeeIds.map((id) => employees.find((employee) => employee.id === id)?.name || "").filter(Boolean);
            const observation = vehicleReading(value(deficiencyItem, "equipment_id"), activeCheckType);
            const tool = dailyTool(deficiencyItem, activeCheckType);
            const priorNotes = tool ? toolNotes(tool, savedToolLevel(tool, value(deficiencyItem, "notes")), String(form.get("issueResult") || "failed")) : observation ? value(deficiencyItem, "notes") : isFluidLevelItem(deficiencyItem) ? value(deficiencyItem, "notes").split("\n")[0] : "";
            if (!(photo instanceof File) || !photo.size) {
              setError("Attach a photo of the failed item.");
              return;
            }
            void (async () => {
              try {
                setBusy("deficiency");
                const evidencePhotoId = await uploadEvidence(selectedApparatusId, photo, value(deficiencyItem, "id"));
                const saved = await recordCheckItems("deficiency", { action: "record_check_item", checkItemId: value(deficiencyItem, "id"), result: form.get("issueResult") || "failed", notes: [priorNotes, form.get("notes")].filter(Boolean).join("\n"), issueCategories: form.getAll("issueCategories"), assignedEmployeeIds: employeeIds, assignedEmployeeNames: employeeNames, evidencePhotoId });
                if (saved) {
                  if (observation || tool) clearVehicleReading(value(deficiencyItem, "id"));
                  setDeficiencyAssignees([]);
                  setDeficiencyItem(null);
                }
              } catch (caught) {
                setError(caught instanceof Error ? caught.message : "The deficiency could not be saved.");
              } finally {
                setBusy("");
              }
            })();
          }}>
            <header><div><span>FAILED INSPECTION ITEM</span><h3>{value(deficiencyItem, "equipment_name")}</h3></div><button type="button" onClick={() => { setDeficiencyAssignees([]); setDeficiencyItem(null); }}>Cancel</button></header>
            <p>{value(selectedApparatus || {}, "name")} · {value(deficiencyItem, "compartment_label") || "Location not assigned"}</p>
            {deficiencyRepairs.length > 0 && <div className="check-known-issue"><strong>Open repair already recorded</strong>{deficiencyRepairs.map(order => <p key={String(order.id)}><a href={`/inventory?workOrder=${encodeURIComponent(String(order.id))}`} target="_blank" rel="noopener">View open repair · {String(order.summary)}</a></p>)}</div>}
            <p>{deficiencyRepairs.length ? "Open the saved repair to see its status. Save here to record the result of this check." : "Describe the issue and attach a photo. You’ll return to this check after saving."}</p>
            <fieldset className="ops-check-grid"><legend>Issue type</legend>{categoryOptions.map(([id, label]) => <label key={id}><input type="checkbox" name="issueCategories" value={id} defaultChecked={(value(activeCheck, "check_type") === "air_pack" ? id === "air_pack" : id === "equipment")} /> {label}</label>)}</fieldset>
            {(dailyTool(deficiencyItem, activeCheckType) || isFluidLevelItem(deficiencyItem) || vehicleReading(value(deficiencyItem, "equipment_id"), activeCheckType)) && <p>{value(deficiencyItem, "notes").split("\n")[0].replace(/: Fail$/, "")}</p>}
            {!isFluidLevelItem(deficiencyItem) && !vehicleReading(value(deficiencyItem,"equipment_id"),activeCheckType) && <label>Check result<select name="issueResult" defaultValue="failed"><option value="failed">Failed check</option><option value="missing">Missing</option><option value="damaged">Broken / damaged</option></select></label>}
            <label>Failure notes<textarea name="notes" rows={4} required placeholder="What failed, where it is located, and whether the unit is impaired" /></label>
            <label>Required photo<input name="photo" type="file" accept="image/*" capture="environment" required /></label>
            <EmployeeNotifyPicker employees={employees} selectedIds={deficiencyAssignees} onChange={setDeficiencyAssignees} emptyText="An officer can assign this repair from the Repairs section." />
            <footer className="deficiency-save-actions">
              <button className="ops-primary" disabled={Boolean(busy)}>{deficiencyRepairs.length ? "Save current check finding" : "Save failed item and create repair"}</button>
            </footer>
          </form>
        </div>
      ) : null}
      {repairEquipment ? (
        <div className="camera-overlay" role="presentation">
          <form className="camera-panel equipment-repair-panel" role="dialog" aria-modal="true" aria-label="Create equipment repair ticket" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void action(`repair-${value(repairEquipment, "id")}`, { action: "create_work_order", apparatusId: value(repairEquipment, "apparatus_id"), equipmentId: value(repairEquipment, "id"), priority: form.get("priority"), serviceType: form.get("serviceType"), odometer: form.get("odometer"), summary: form.get("summary"), details: form.get("details") }).then((saved) => { if (saved) { setRepairEquipment(null); setSelectedDirectoryEquipment(null); } });
          }}>
            <header><div><span>NEW REPAIR TICKET</span><h3>{value(repairEquipment, "name")}</h3></div><button type="button" onClick={() => setRepairEquipment(null)}>Cancel</button></header>
            <p>This item will be marked In Repair and the ticket will appear in the Repairs board.</p>
            <label>Priority<select name="priority" defaultValue="routine"><option value="routine">Routine</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label>
            <label>Service type<select name="serviceType" defaultValue="repair"><option value="inspection">Inspection</option><option value="preventive">Preventive maintenance</option><option value="repair">Repair</option><option value="recall">Recall</option><option value="tires">Tires</option><option value="fluids">Fluids</option><option value="electrical">Electrical</option><option value="body">Body</option><option value="other">Other</option></select></label>
            <label>Current mileage / odometer<input name="odometer" type="number" min="0" step="1" /></label>
            <label>Repair summary<input name="summary" defaultValue={`Repair ${value(repairEquipment, "name")}`} required /></label>
            <label>Problem and work needed<textarea name="details" rows={5} required placeholder="Describe the problem, current condition, and required work" /></label>
            <button className="ops-primary" disabled={Boolean(busy)}>Create repair ticket</button>
          </form>
        </div>
      ) : null}
      {editingEquipment ? (
        <div className="camera-overlay" role="presentation">
          <form ref={equipmentEditorRef} className={`camera-panel equipment-editor${editingContainer ? ' container-editor' : ''}`} role="dialog" aria-modal="true" aria-label="Edit inventory item" onKeyDown={event => {
            if (event.key === "Escape" && !busy) { event.preventDefault(); closeEquipmentEditor(); }
            if (event.key === "Tab") {
              const fields = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex='0']")).filter(field => field.getClientRects().length);
              const first = fields[0], last = fields[fields.length-1];
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
            }
          }} onChangeCapture={event=>{if(!(event.target as HTMLElement).closest('.inventory-container-contents'))setEquipmentDraft({id:value(editingEquipment,'id'),dirty:true});}} noValidate onSubmit={(event) => {
            event.preventDefault();
            if(showingContents)return;
            if(containerDraftDirty){setError('Save or cancel the contents draft before saving container details.');return;}
            const invalid = Array.from(event.currentTarget.elements).find((field): field is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement => (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) && !field.checkValidity());
            if (invalid) {
              setEditorSection(invalid.closest<HTMLElement>("[data-editor-section]")?.dataset.editorSection || "basics");
              requestAnimationFrame(() => { invalid.focus(); invalid.reportValidity(); });
              return;
            }
            const previewAfterSave = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-preview") === "true";
            const form = new FormData(event.currentTarget);
            const parentId = form.get("parentEquipmentId");
            if (parentId && !data.equipment.some(row=>row.id===parentId && row.compartment_id===form.get("compartmentId")) &&
              (parentId!==editingEquipment.parent_equipment_id || form.get("compartmentId")!==editingEquipment.compartment_id)) {
              setEditorSection("basics");setError("Choose a container in the selected compartment or leave the item loose.");return;
            }
            const checkAlert=JSON.parse(String(form.get("checkAlert")||"null"));
            const problem=checkAlertProblem(checkAlert,form.get("responseType"),form.getAll("checkFields"),form.getAll("checkTypes"));
            if(problem){setEditorSection("alerts");setError(problem);return;}
            const photo = form.get("photo");
            void (async () => {
              try {
                setBusy("edit-equipment");
                const schedule = serviceScheduleInput(Object.fromEntries(form.entries()));
                const saved = await action("edit-equipment", { action: "update_equipment", checkAlert, serviceSchedule: schedule, expectedUpdatedAt: editingEquipment.updated_at ?? null, equipmentId: value(editingEquipment, "id"), compartmentId: form.get("compartmentId"), name: form.get("name"), manufacturer: form.get("manufacturer"), model: form.get("model"), modelYear:form.get("modelYear"), serialNumber: form.get("serialNumber"), barcode: form.get("barcode"), quantityRequired: form.get("quantityRequired"), equipmentGroup: form.get("equipmentGroup"), equipmentCategory: form.get("equipmentCategory"), checkTypes: form.getAll("checkTypes"), dailySetup: JSON.parse(String(form.get("dailySetup") || "null")), itemType: form.get("itemType"), parentEquipmentId: form.get("parentEquipmentId"), purchaseDate: form.get("purchaseDate"), inServiceDate: form.get("inServiceDate"), expirationDate: form.get("expirationDate"), responseType: form.get("responseType"), requiredFields: form.getAll("checkFields"), weeklyRecurrence: form.get("weeklyRecurrence"), serviceStatus: form.get("serviceStatus"), serviceNotes: form.get("serviceNotes"), retirementReason: form.get("retirementReason") });
                if (saved && photo instanceof File && photo.size > 0) {
                  await uploadEquipmentPhoto(editingEquipment, photo);
                  await load();
                }
                if (saved) {
                  setEquipmentDraft({id:'',dirty:false}); setEditingEquipment(null); setSelectedDirectoryEquipment(null);
                  if (previewAfterSave) {
                    const location = data.compartments.find(item => value(item,"id") === form.get("compartmentId"));
                    if (location) setSelectedApparatusId(value(location,"apparatus_id"));
                    const types = form.getAll("checkTypes").map(String);
                    if (types.includes("daily") && editorSection === "checks" && setupSection === "equipment") setTemplateType("daily");
                    else if (!types.includes(templateType)) setTemplateType(types[0] || "inventory");
                    changeBuilderTask("preview");
                  }
                }
              } catch (caught) {
                setError(caught instanceof Error ? caught.message : "The equipment could not be saved.");
              } finally {
                setBusy("");
              }
            })();
          }}>
            <header><div><span>{editingContainer ? "EDIT CONTAINER" : "EDIT INVENTORY ITEM"}</span><h3>{value(editingEquipment, "name")}</h3></div><button type="button" disabled={Boolean(busy)} onClick={closeEquipmentEditor}>{showingContents ? "Close" : "Cancel"}</button></header>
            <nav className="inventory-task-nav" aria-label="Equipment editing sections">{[
              ...(editingContainer ? [["contents","Contents"]] : []),
              ["basics","Item & location"],["checks","Checklists"],["alerts","Notifications"],["asset","Service & details"],
            ].map(([id,label]) => <button key={id} type="button" aria-pressed={editorSection === id} disabled={Boolean(busy)} onClick={() => {setEditorSection(id); equipmentEditorRef.current?.querySelector(".editor-body")?.scrollTo(0,0);}}>{label}</button>)}</nav>
            <div className="editor-body">
            {showingContents && equipmentDraft.dirty && <p role="status">Container details have unsaved changes. Use Save container from Item &amp; location, Checklists, or Service &amp; details.</p>}
            {!showingContents && containerDraftDirty && <p role="status">An item in Contents has unsaved changes. Return to Contents to save or cancel its edit.</p>}
            {editorSection === "asset" && value(editingEquipment, "photo_url") ? <img className="equipment-editor-photo" src={value(editingEquipment, "photo_url")} alt={value(editingEquipment, "name")} /> : null}
            <div className="ops-form ops-form-wide inventory-editor-group" data-editor-section="basics" hidden={editorSection !== "basics"}>
              <div className="editor-guide"><h4>Identify the item</h4><p>Use the name crews look for, including size or capacity. Keep the rig and location in the storage fields below.</p></div>
              <label>Item name (required)<input name="name" defaultValue={value(editingEquipment, "name")} placeholder="e.g. 1¾-inch fog nozzle" required /></label>
              <EquipmentGroupField group={value(editingEquipment,"equipment_group")} />
              <label>Required quantity<input name="quantityRequired" type="number" min="1" step="1" required defaultValue={value(editingEquipment, "quantity_required")} /></label>
              <label>Item kind<select name="itemType" defaultValue={value(editingEquipment, "item_type") || "individual"}><option value="individual">Individual item</option><option value="kit">Kit</option><option value="bag">Bag</option><option value="toolbox">Toolbox</option><option value="container">Case / other container</option><option value="consumable">Consumable</option></select></label>
              <label>Issue category<select name="equipmentCategory" defaultValue={value(editingEquipment, "equipment_category") || "equipment"}>{categoryOptions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
              <p>Equipment group helps you find similar items. Issue category distinguishes vehicle, air pack and equipment problems.</p>
              <div className="editor-guide"><h4>Where it’s stored</h4><p>Select the rig and compartment first. For a loose item, leave the container unselected.</p></div>
              <label>Apparatus and compartment<select name="compartmentId" value={editorLocation} required onChange={event=>setEditorLocation(event.target.value)}>
                {!data.compartments.some(c=>c.id===editorLocation) && <option value="">Choose a compartment</option>}{data.apparatus.flatMap((apparatus) => data.compartments.filter(item => item.apparatus_id === apparatus.id && (item.id === editingEquipment.compartment_id || setupLocations.includes(item))).map((item) => <option key={value(item, "id")} value={value(item, "id")}>{value(apparatus, "name")} · {value(item, "label")}</option>))}</select></label>
              <EquipmentContainerPicker location={editorLocation} key={value(editingEquipment, "id")} item={editingEquipment} equipment={data.equipment} apparatus={data.apparatus} busy={Boolean(busy)} onCreate={async (name, itemType) => {
                const form = equipmentEditorRef.current;
                if (!form) throw new Error("Reopen the item editor and try again.");
                const fields = new FormData(form);
                setBusy("create-container");
                try {
                  const response = await fetch("/api/operations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create_equipment", name, itemType, compartmentId: fields.get("compartmentId"), equipmentCategory: "equipment", quantityRequired: 1, checkTypes: fields.getAll("checkTypes") }) });
                  const result = await response.json() as { equipment?: Row; error?: string };
                  if (!response.ok || !result.equipment) throw new Error(result.error || "The container could not be created.");
                  const container = result.equipment;
                  setData((current) => ({ ...current, equipment: [...current.equipment, container] }));
                  return value(container, "id");
                } finally { setBusy(""); }
              }} />
            </div>
            <div className="ops-form ops-form-wide inventory-editor-group" data-editor-section="asset" hidden={editorSection !== "asset"}>
              <div className="editor-guide"><h4>Identification and service</h4><p>Copy details from the equipment label or purchase record. Leave unknown dates blank. Use the serial number for the manufacturer’s ID and the barcode for the department tag.</p></div>
              <label>Manufacturer<input name="manufacturer" defaultValue={value(editingEquipment, "manufacturer")} /></label>
              <label>Model<input name="model" defaultValue={value(editingEquipment, "model")} /></label>
              <label>Model year<input name="modelYear" type="number" min={1900} max={2100} defaultValue={value(editingEquipment,"model_year")}/></label>
              <label>Serial number<input name="serialNumber" defaultValue={value(editingEquipment, "serial_number")} /></label>
              <label>Barcode / asset tag<input name="barcode" defaultValue={value(editingEquipment, "barcode")} /></label>
              <label>Purchase date<input name="purchaseDate" type="date" defaultValue={value(editingEquipment, "purchase_date")} /></label>
              <label>Placed in service<input name="inServiceDate" type="date" defaultValue={value(editingEquipment, "in_service_date")} /></label>
              <label>Expiration date<input name="expirationDate" type="date" readOnly={Boolean(editingEquipment.supply_batches)} defaultValue={value(editingEquipment, "expiration_date")} />{editingEquipment.supply_batches&&<small>Edit batches in the container contents.</small>}</label>
              <label>Service status<select name="serviceStatus" defaultValue={value(editingEquipment, "service_status") || "in_service"}><option value="in_service">In service</option><option value="out_of_service">Out of service</option><option value="in_repair">In repair</option><option value="retired">Retired</option></select></label>
              <label>Retirement reason<input name="retirementReason" defaultValue={value(editingEquipment, "retirement_reason")} placeholder="Required if retired" /></label>
              <label className="ops-span-2">Asset and service notes<textarea name="serviceNotes" rows={3} defaultValue={value(editingEquipment, "service_notes")} placeholder="Condition, warranty or repair history" /></label>
              <ServiceScheduleFields key={value(editingEquipment, "id")} item={editingEquipment} />
              <label className="ops-span-2">Take or attach item photo<input name="photo" type="file" accept="image/*" capture="environment" /></label>
            </div>
            <div className="ops-form ops-form-wide inventory-editor-group" data-editor-section="checks" hidden={editorSection !== "checks"}>
              <div className="editor-guide"><h4>Choose the checks and crew response</h4><p>Select where crews should see this item. Changes apply to new checks. Saved results and checks in progress stay intact.</p></div>
              <DailyEditor key={String(editingEquipment.id)} item={editingEquipment} initial={Array.isArray(editingEquipment.check_types) && editingEquipment.check_types.includes("daily")}
                specialized={Boolean(vehicleReading(value(editingEquipment,"id"), "daily") || isNumericReadingItem({...editingEquipment, equipment_name: editingEquipment.name}) || isFluidLevelItem({...editingEquipment, equipment_name: editingEquipment.name}) || (editingEquipment.response_type && editingEquipment.response_type !== "pass_fail"))} />
              <fieldset className="ops-check-grid ops-span-2"><legend>Include on these checklists</legend>{inspectionTypes.filter(([id]) => id !== "daily").map(([id, label]) => <label key={id}><input type="checkbox" name="checkTypes" value={id} defaultChecked={Array.isArray(editingEquipment.check_types) && editingEquipment.check_types.includes(id)} /> {label}</label>)}</fieldset>
              {meterTemplate(editingEquipment.meter_template) && <p className="weekly-hint ops-span-2"><strong>Weekly meter inspection</strong> · The weekly check uses Aladtec Form 458 for the MSA Altair 5 and Sensit. The daily check uses the separate response below.</p>}
              <label>Weekly frequency<select name="weeklyRecurrence" defaultValue={value(editingEquipment, "weekly_recurrence") || "every_week"}><option value="every_week">Every weekly check</option><option value="first_third_saturday">First and third Saturdays of the month</option></select></label>
              <label>Check response<select name="responseType" defaultValue={value(editingEquipment, "response_type") || "pass_fail"}>{checkEntryOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
              <fieldset className="container-required-fields"><legend>Readings per item</legend><p>Choosing a reading also requires a quantity count.</p>{itemCheckFields.map(([key,label])=><label key={key}><input type="checkbox" name="checkFields" value={key} onChange={event=>{const select=event.currentTarget.form?.elements.namedItem('responseType') as HTMLSelectElement|null;if(select)select.value='equipment_readings';}} defaultChecked={Array.isArray(editingEquipment.check_fields)&&editingEquipment.check_fields.includes(key)}/>{label}</label>)}</fieldset>
              <p className="weekly-hint">Weekly frequency applies only to Weekly mechanical inspection, using Chicago time.</p>
            </div>
            {editorSection==="alerts" && <div className="editor-guide"><h4>Item notifications</h4><p>Choose who sees an alert and which check results trigger it. Use Admin master settings to cover a whole checklist.</p></div>}
            <ItemAlerts key={value(editingEquipment,"id")} initial={editingEquipment.check_alert} active={editorSection==="alerts"}/>
            {editingContainer && <div hidden={!showingContents}>
              <InventoryContainerContents key={value(editingEquipment,"id")} container={data.equipment.find(row=>row.id===editingEquipment.id) || editingEquipment} detailsDirty={equipmentDraft.dirty} equipment={data.equipment} busy={Boolean(busy)} onAction={action} message={message} onDraftChange={reportContainerDraft} onRefresh={() => load({background:true,fresh:true})} />
            </div>}
            </div>
            <div className="inventory-editor-footer" hidden={showingContents && !error}>
              <button className="ops-scan-button" type="button" hidden={showingContents} onClick={() => { setScannerTarget("edit"); setScannerOpen(true); }}>Scan barcode</button>
              <button className="ops-primary" hidden={showingContents} disabled={Boolean(busy)}>{editingContainer ? "Save container" : "Save item"}</button>
              {view === "builder" && <button data-preview="true" hidden={showingContents || compartmentMode} disabled={Boolean(busy)}>Save &amp; preview</button>}
              {canSetup ? <button type="button" hidden={showingContents} disabled={Boolean(busy)} style={{ color: "#b42318", borderColor: "#b42318", background: "#fff" }} onClick={() => {
                if(containerDraftDirty){setError('Save or cancel the contents draft before deleting the container.');return;}
                if (!window.confirm(`Delete "${value(editingEquipment, "name")}" from active inventory? Inspection and service history will be retained.`)) return;
                void action("delete-equipment", { action: "delete_equipment", equipmentId: value(editingEquipment, "id"), confirmed: true }).then((saved) => {
                  if (saved) { setEditingEquipment(null); setSelectedDirectoryEquipment(null); setMessage("Item deleted from active inventory. History retained."); }
                });
              }}>{busy === "delete-equipment" ? "Deleting…" : editingContainer ? "Delete container" : "Delete item"}</button> : null}
              {error ? <p className="ops-span-2" role="alert">{error}</p> : null}
            </div>
          </form>
        </div>
      ) : null}
      {scannerOpen ? <InventoryCapture title="Equipment barcode scanner" mode="equipment" onClose={closeScanner} onCode={code => {
        fillEquipmentForm(parseScannedEquipment(code));
        setMessage(scannerTarget === 'search' ? 'Barcode scanned. Matching department equipment is shown below.' : 'Barcode scanned. Review the filled equipment fields, then save.');
        closeScanner();
      }} /> : null}
    </div>
  );
}

function EquipmentGroupField({group = ""}: {group?: string}) {
  return <label>Equipment group<select name="equipmentGroup" defaultValue={group}>
    <option value="">Unassigned</option>
    {equipmentGroups.map(([id,label])=><option value={id} key={id}>{label}</option>)}
  </select></label>;
}

function EquipmentContainerPicker({ item, equipment, apparatus, location, busy, onCreate }: {
  location: string;
  item: Row;
  equipment: Row[];
  apparatus: Row[];
  busy: boolean;
  onCreate: (name: string, itemType: string) => Promise<string>;
}) {
  const [selected, setSelected] = useState(value(item, "parent_equipment_id"));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("bag");
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  return <div className="ops-span-2">
    <label>Stored inside (optional)<select name="parentEquipmentId" value={selected} disabled={busy} onChange={(event) => {
      setSelected(event.target.value);
    }}>
      <option value="">Loose in the selected compartment</option>
      {equipment.filter((entry) => value(entry, "id") !== value(item, "id") && (selected === entry.id || (!entry.retired_at && entry.compartment_id === location && !entry.parent_equipment_id)) && ["kit", "bag", "toolbox", "container"].includes(value(entry, "item_type"))).map((entry) => <option key={value(entry, "id")} value={value(entry, "id")}>{value(apparatus.find((rig) => value(rig, "id") === value(entry, "apparatus_id")) || {}, "name")} · {value(entry, "name")}</option>)}
      {selected && !equipment.some(row=>row.id===selected) && <option value={selected}>Saved container unavailable</option>}
    </select></label>
    {selected && !equipment.some(row=>row.id===selected && row.compartment_id===location) && <p role="alert">Review the container. Choose one in the selected compartment or leave the item loose.</p>}
    {!creating ? <button type="button" disabled={busy} onClick={() => { setCreating(true); setNotice(""); }}>Create a bag, kit, case or toolbox</button> : <fieldset>
      <legend>Create container</legend>
      <p>The container will be saved in the apparatus and compartment selected above.</p>
      <label>Container name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Tool box, Hydrant bag, High-rise bag…" maxLength={120} disabled={busy} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} /></label>
      <label>Container type<select value={kind} onChange={(event) => setKind(event.target.value)} disabled={busy}><option value="bag">Bag</option><option value="kit">Kit</option><option value="toolbox">Tool box</option><option value="container">Case / other container</option></select></label>
      <button type="button" className="ops-primary" disabled={busy || !name.trim()} onClick={() => {
        setNotice(""); setFailed(false);
        void onCreate(name.trim(), kind).then((id) => { setSelected(id); setCreating(false); setName(""); setNotice("Container created and selected. Click Save item to put this tool inside it."); }).catch((error: unknown) => { setFailed(true); setNotice(error instanceof Error ? error.message : "Container could not be created."); });
      }}>{busy ? "Creating…" : "Create and select"}</button>
      <button type="button" disabled={busy} onClick={() => setCreating(false)}>Cancel container</button>
    </fieldset>}
    {notice ? <p role={failed ? "alert" : "status"}>{notice}</p> : null}
  </div>;
}

function CheckRepairNotes({item}:{item:Row}) {
  if(!Array.isArray(item.crew_log))return null;
  const notes=(item.crew_log as unknown as Row[]).filter(entry=>entry?.action==="check handoff");
  return <>{notes.map((entry,index)=><p key={index} style={{overflowWrap:"anywhere",whiteSpace:"pre-wrap"}}>
    <strong>Check write-up</strong> · {formatDate(entry.at)} · {value(entry,"by")}<br/>{value(entry,"note")}
  </p>)}</>;
}

function RepairStatusControl({
  item,
  busy,
  onUpdate,
}: {
  item: Row;
  busy: boolean;
  onUpdate: (name: string, payload: Record<string, unknown>) => Promise<boolean>;
}) {
  const status = normalizedRepairStatus(item);
  return (
    <label className="repair-status-control">Repair stage
      <select value={status} disabled={busy} onChange={(event) => void onUpdate(`status-${value(item, "id")}`, { action: "update_work_order_status", workOrderId: value(item, "id"), expectedStatus: value(item, "status"), status: event.target.value })}>
        {repairStages.filter(([id]) => id !== "closed").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}

function RepairCompletionForm({
  item, documents, busy, error, onComplete, onDismiss, onAttach,
}: {
  item: Row;
  busy: boolean;
  error: string;
  onComplete: (name: string, payload: Record<string, unknown>) => Promise<boolean>;
  onDismiss: () => void;
  documents: Row[];
  onAttach: (orderId: string, file: File, type: string, label: string, uploadId: string) => Promise<void>;
}) {
  const [attachment, setAttachment] = useState<{file: File; id: string} | null>(null);
  const [docType, setDocType] = useState("receipt");
  const [docLabel, setDocLabel] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploaded, setUploaded] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [dirty, setDirty] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = uploading || busy;
  const pending = Boolean(attachment || docLabel.trim());
  useUnsavedWork(dirty || pending, locked);

  function clearAttachment() {
    if (fileInput.current) fileInput.current.value = "";
    setAttachment(null);
    setDocLabel("");
    setUploadError("");
  }

  async function attach() {
    if (locked) return;
    if (!attachment || !docLabel.trim()) {
      setUploadError(attachment ? "Give this attachment a label." : "Choose a file first.");
      (attachment ? labelInput : fileInput).current?.focus();
      return;
    }
    setUploading(true);
    setUploadError("");
    setUploaded("");
    try {
      await onAttach(value(item,"id"), attachment.file, docType, docLabel.trim(), attachment.id);
      setUploaded(docLabel.trim());
      clearAttachment();
    } catch (caught) {
      setUploadError(caught instanceof Error && caught.name === "Error" ? caught.message : "Upload unconfirmed. Retry this attachment before choosing another.");
    } finally {
      setUploading(false);
    }
  }

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  function cancel() {
    if (!locked && (!(dirty || pending) || window.confirm("Discard unsaved details? Documents already attached stay on the work order."))) onDismiss();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    if (pending) {
      setUploadError("Attach the file or clear the selection before completing the repair.");
      fileInput.current?.focus();
      return;
    }
    setFailed(false);
    const form = new FormData(event.currentTarget);
    const saved = await onComplete(`close-${value(item, "id")}`, {
      action: "close_work_order", workOrderId: value(item, "id"),
      repairDate: form.get("repairDate"),
      repairCost: form.get("repairCost"),
      serviceType: form.get("serviceType"),
      odometer: form.get("odometer"),
      laborHours: form.get("laborHours"),
      vendor: form.get("vendor"),
      performedBy: form.get("performedBy"),
      invoiceNumber: form.get("invoiceNumber"),
      partsUsed: form.get("partsUsed"),
      nextServiceDueDate: form.get("nextServiceDueDate"),
      nextServiceDueMileage: form.get("nextServiceDueMileage"),
      resolutionNotes: form.get("resolutionNotes")
    });
    if (saved) onDismiss();
    else setFailed(true);
  }

  return (
    <dialog ref={dialog} className="repair-dialog" aria-labelledby="repair-title"
      onCancel={event => { event.preventDefault(); cancel(); }}>
      <form onChange={e => {if (!(e.target as HTMLElement).closest(".repair-files")) setDirty(true);}} onSubmit={submit}>
        <header>
          <h2 id="repair-title">Record completed repair</h2>
          <button type="button" disabled={locked} onClick={cancel}>Cancel</button>
        </header>
        <div className="repair-body">
          <div className="repair-context">
            <strong>{value(item, "apparatus_name")} · {value(item, "summary")}</strong>
            {value(item, "details") && <p>{value(item, "details")}</p>}
            <CheckRepairNotes item={item} />
          </div>
          <fieldset disabled={locked}>
            <legend>Repair record</legend>
            <label>Repair date (required)<input name="repairDate" type="date" required /></label>
            <label>Service type<select name="serviceType" defaultValue={value(item, "service_type") || "repair"}><option value="inspection">Inspection</option><option value="preventive">Preventive maintenance</option><option value="repair">Repair</option><option value="recall">Recall</option><option value="tires">Tires</option><option value="fluids">Fluids</option><option value="electrical">Electrical</option><option value="body">Body</option><option value="other">Other</option></select></label>
            <label>Cost ($, required)<input name="repairCost" type="number" min="0" step="0.01" defaultValue="0.00" required /></label>
            <label className="repair-wide">Repair details (required)<textarea name="resolutionNotes" rows={3} required /></label>
          </fieldset>
          <fieldset className="repair-files" disabled={locked}>
            <legend>Attachments (optional)</legend>
            <p className="repair-wide">Attach one receipt, invoice, parts list or photo at a time. Each file saves immediately to this work order and stays in Maintenance history even if you cancel the repair form.</p>
            {documents.map(doc => <a className="repair-wide" key={value(doc,"id")} href={value(doc,"url")} target="_blank" rel="noreferrer" download>
              {formatStatus(doc.document_type)} · {value(doc,"note") || value(doc,"original_filename")}
            </a>)}
            <label>Document type<select value={docType} onChange={e=>setDocType(e.target.value)}>
              <option value="receipt">Receipt</option><option value="invoice">Invoice</option>
              <option value="service_ticket">Service ticket</option><option value="warranty">Warranty</option>
              <option value="inspection">Inspection</option><option value="photo">Photo</option>
              <option value="other">Parts list or other record</option>
            </select></label>
            <label className="repair-file-label">Attachment label<input ref={labelInput} value={docLabel} maxLength={500} placeholder="e.g. Backup alarm parts receipt" onChange={e=>setDocLabel(e.target.value)} /></label>
            <label className="repair-wide">PDF or photo<input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={e=>{
              const file=e.target.files?.[0];
              setAttachment(file ? {id:crypto.randomUUID(),file} : null);
              setUploadError("");
              setUploaded("");
            }}/></label>
            {uploadError && <p className="repair-wide" role="alert">{uploadError}</p>}
            {uploaded && <p className="repair-wide" role="status">Attached to this work order · {uploaded}</p>}
            {pending && <div className="repair-wide">
              <button type="button" disabled={locked} onClick={()=>void attach()}>{uploading?"Attaching…":"Attach to work order"}</button>
              <button type="button" disabled={locked} onClick={clearAttachment}>Clear selection</button>
            </div>}
          </fieldset>
          <fieldset disabled={locked}>
            <legend>Additional details (optional)</legend>
            <label>Current mileage<input name="odometer" type="number" min="0" step="1" defaultValue={value(item, "odometer")} /></label>
            <label>Labor hours<input name="laborHours" type="number" min="0" step="0.25" /></label>
            <label>Technician<input name="performedBy" /></label>
            <label>Vendor / shop<input name="vendor" /></label>
            <label>Invoice / PO<input name="invoiceNumber" /></label>
            <label className="repair-wide">Parts and materials<textarea name="partsUsed" rows={2} /></label>
            <label>Next service date<input name="nextServiceDueDate" type="date" /></label>
            <label>Next service mileage<input name="nextServiceDueMileage" type="number" min="0" step="1" /></label>
          </fieldset>
        </div>
        <footer>
          {failed && <p role="alert">{error || "Save could not start. Wait for other changes to finish and try again."}</p>}
          <button className="ops-primary" disabled={locked}>{busy ? "Saving…" : "Save completed work"}</button>
        </footer>
      </form>
    </dialog>
  );
}
