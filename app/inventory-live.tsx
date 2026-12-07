"use client";

import Image from "next/image";
import EverydayGuide from "./everyday-guide";
import Link from "next/link";
import PortalModuleMenu from "./components/PortalModuleMenu";
import InventoryOperations from "./inventory-operations";
import InventoryWorkspaceNavigation from "./inventory-workspace-navigation";
import { inventoryWorkspaceUrl, type InventoryWorkspaceView } from "./inventory-workspace-model";
import TaskQueueReturn from './task-queue-return';
import { WorkspaceViewMemory } from "./workspace-view-state";
import { confirmLeavingWork } from "./use-unsaved-work";
import { RequiredConfirmation } from './required-confirmation';
import InventoryVinProfile from "./inventory-vin-profile";
import InventoryCapture from './inventory-capture';
import { usePermissions, refreshPermissions } from "./use-permissions";
import { portalPageUrl } from "./portal-navigation";
import type { CheckType } from "./inventory-rig-queue";
import { InventoryWorkIcon } from "./inventory-work-icon";
import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type View = InventoryWorkspaceView;
type LoadState = "loading" | "ready" | "unavailable";
type FleetFilter = "all" | "in-service" | "out-impaired" | "digital-twins";

function replaceCheckAddress(apparatusId: string, type?: CheckType, resume?: string) {
  const url = new URL(window.location.href);
  for (const key of ["apparatus", "check", "resume", "view", "report", "equipment", "workOrder", "adminTask"]) url.searchParams.delete(key);
  if (apparatusId) url.searchParams.set("apparatus", apparatusId);
  if (type) url.searchParams.set("check", type);
  if (resume) url.searchParams.set("resume", resume);
  window.history.replaceState(null, "", url);
}

const inventorySections: Array<[View, string]> = [
  ["due", "Due Now"],
  ["fleet", "Apparatus checks"],
  ["inventory", "Inventory counts"],
  ["equipment", "Find equipment"],
  ["air", "Air Packs & Bottles"],
  ["reports", "Reports & approvals"],
  ["service", "Repairs"],
  ["stock", "Meds & Stock"],
];

const workspaceCopy: Record<View, { eyebrow: string; title: string; description: string }> = {
  apparatus: { eyebrow: "APPARATUS STATUS", title: "Apparatus status", description: "Saved service status, apparatus details, and check progress." },
  due: { eyebrow: "OPERATIONAL RECORDS", title: "Apparatus & checks", description: "Start or resume a required apparatus check below." },
  fleet: { eyebrow: "INVENTORY WORKSPACE", title: "Operational checks", description: "Daily, weekly, inventory, and air-pack checks by apparatus." },
  inventory: { eyebrow: "APPARATUS INVENTORY", title: "Inventory checks", description: "Start or resume the saved inventory for each apparatus." },
  check: { eyebrow: "ACTIVE WORK", title: "Complete this check", description: "Work one location at a time. Every result saves to the department record." },
  equipment: { eyebrow: "EQUIPMENT RECORDS", title: "Find equipment", description: "Search by name, apparatus, compartment, barcode, or serial number." },
  air: { eyebrow: "AIR EQUIPMENT", title: "Air Packs & Bottles", description: "Individual IDs, locations, weekly checks, and maintenance history." },
  reports: { eyebrow: "COMPLETED WORK", title: "Reports & approvals", description: "Review, approve, print, or email completed checks." },
  readiness: { eyebrow: "READINESS EXCEPTIONS", title: "Items needing attention", description: "Review saved equipment problems and connected inventory updates." },
  maintenance: { eyebrow: "ADMINISTRATION", title: "Maintenance", description: "Plan work, review history, and manage equipment service reminders by rig." },
  service: { eyebrow: "SERVICE & REPAIRS", title: "Repair records", description: "Report, assign, document, and close fleet repairs." },
  stock: { eyebrow: "MEDICATIONS & SUPPLIES", title: "Meds & stock", description: "Track quantities, lots, expiration dates, and restocking." },
  setup: { eyebrow: "ADMINISTRATION", title: "Build & templates", description: "Manage apparatus, compartments, equipment, schedules, and check templates." },
};

type SuiteDepartment = {
  id: string;
  name: string;
  slug?: string;
};

type SuiteApparatus = {
  id: string;
  unit_name: string;
  unit_type: string;
  call_sign: string;
  station: string;
  cad_unit_id: string;
  status: string;
  notes: string;
  updated_at: string;
};

type SuiteEvent = {
  id: string;
  source: string;
  event_type: string;
  record_id: string;
  status: string;
  occurred_at: string;
  created_at: string;
};

type SuiteContext = {
  configured: boolean;
  department: SuiteDepartment | null;
  apparatus: SuiteApparatus[];
  events: SuiteEvent[];
  error?: string;
};

type TwinApparatus = {
  id: string;
  name: string;
  asset_type: string;
  status: string;
  vin?: string;
  manufacturer?: string;
  model?: string;
  year?: number;
  weekly_due_day?: number | null;
  vin_decoded_json?: Record<string, unknown>;
  vin_decoded_at?: string;
  vin_source?: string;
  oil_specification?: string;
  oil_capacity?: string;
  transmission_fluid_specification?: string;
  coolant_specification?: string;
  front_tire_size?: string;
  rear_tire_size?: string;
  tire_pressure_notes?: string;
  fuel_capacity?: string;
  battery_specification?: string;
  filter_part_numbers?: string;
  maintenance_schedule?: string;
  owner_manual_url?: string;
  service_manual_url?: string;
  parts_catalog_url?: string;
  preferred_vendor?: string;
  ordering_notes?: string;
  service_profile_verified_at?: string;
};

type TwinCompartment = {
  id: string;
  apparatus_id: string;
  label: string;
  side: string;
  sort_order: number;
};

type TwinPhoto = {
  id: string;
  apparatus_id: string;
  compartment_id?: string;
  view_key: string;
  view_level: string;
  door_state: string;
  version_number: number;
  approval_status: string;
  captured_at: number;
  url: string;
};

type TwinHotspot = {
  id: string;
  photo_view_id: string;
  compartment_id: string;
  label: string;
  x_basis_points: number;
  y_basis_points: number;
};

type TwinData = {
  configured: boolean;
  apparatus: TwinApparatus[];
  compartments: TwinCompartment[];
  photos: TwinPhoto[];
  hotspots: TwinHotspot[];
  error?: string;
};

type FleetOperationsSummary = {
  equipment: Array<{ apparatus_id?: string; check_types?: string[] }>;
  checks: Array<{ id?: string; apparatus_id?: string; check_type?: string; status?: string }>;
  checkItems: Array<{ check_id?: string; result?: string }>;
};

const emptyTwin: TwinData = {
  configured: false,
  apparatus: [],
  compartments: [],
  photos: [],
  hotspots: [],
};

const emptyFleetOperations: FleetOperationsSummary = { equipment: [], checks: [], checkItems: [] };

const requiredPhotoViews = [
  ["driver", "closed", "Driver side - doors closed"],
  ["driver", "open", "Driver side - doors open"],
  ["officer", "closed", "Officer side - doors closed"],
  ["officer", "open", "Officer side - doors open"],
  ["front", "not_applicable", "Front / cab"],
  ["cab", "open", "Cab interior"],
  ["rear", "not_applicable", "Rear"],
  ["pump", "not_applicable", "Pump panel"],
  ["roof", "not_applicable", "Roof / ladder bed"],
] as const;

function text(value: unknown, limit = 300) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function records(value: unknown) {
  return Array.isArray(value)
    ? value.map(record).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
}

function apparatusRows(value: unknown): SuiteApparatus[] {
  return records(value).flatMap((item) => {
    const id = text(item.id, 80);
    if (!id) return [];
    return [{
      id,
      unit_name: text(item.unit_name),
      unit_type: text(item.unit_type, 100),
      call_sign: text(item.call_sign, 100),
      station: text(item.station, 160),
      cad_unit_id: text(item.cad_unit_id, 160),
      status: text(item.status, 80),
      notes: text(item.notes, 500),
      updated_at: text(item.updated_at, 80),
    }];
  });
}

function eventRows(value: unknown): SuiteEvent[] {
  return records(value).flatMap((item) => {
    const id = text(item.id, 80);
    if (!id) return [];
    return [{
      id,
      source: text(item.source, 80),
      event_type: text(item.event_type, 160),
      record_id: text(item.record_id, 160),
      status: text(item.status, 80),
      occurred_at: text(item.occurred_at, 80),
      created_at: text(item.created_at, 80),
    }];
  });
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchingTwin(
  unit: SuiteApparatus | undefined,
  twins: TwinApparatus[],
) {
  if (!unit) return undefined;
  const identifiers = new Set(
    [unit.id, unit.call_sign, unit.unit_name]
      .map(normalize)
      .filter(Boolean),
  );
  return twins.find((twin) => (
    identifiers.has(normalize(twin.id))
    || identifiers.has(normalize(twin.name))
  ));
}

function titleCase(value: string, fallback = "Not recorded") {
  if(value==="drug")return "Drug inventory";
  if (!value) return fallback;
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusTone(status: string) {
  const normalized = normalize(status);
  if (["inservice", "active", "ready"].includes(normalized)) return "success";
  if (normalized.includes("outofservice") || normalized.includes("impaired")) {
    return "danger";
  }
  if (normalized) return "warning";
  return "neutral";
}

function formatDate(value: string | number | undefined) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hourCycle: "h23",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function Icon({ children }: { children: React.ReactNode }) {
  return <span className="icon" aria-hidden="true">{children}</span>;
}

function InventoryNavIcon({ view }: { view: Exclude<View, "setup" | "readiness" | "check" | "maintenance"> }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return <svg className="inventory-nav-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" {...common}>
    {view === "due" ? <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2M8 3l-2 2M16 3l2 2"/></> : null}
    {view === "fleet" ? <><path d="M3 15V8h11l4 4h3v3"/><path d="M5 15h14M7 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM17 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM14 8v4h4"/></> : null}
    {view === "inventory" ? <><path d="M7 4h10v17H7z"/><path d="M9 4V2h6v2M10 9h4M10 13h4M10 17h4"/></> : null}
    {view === "equipment" ? <><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/></> : null}
    {view === "reports" ? <><path d="M6 3h9l3 3v15H6z"/><path d="M15 3v4h4M9 11h6M9 15h6M9 19h4"/></> : null}
    {view === "service" ? <><path d="m14 6 4-3 3 3-3 4-4-4ZM14 6 4 16v4h4L18 10"/><path d="m4 20-1 1"/></> : null}
    {view === "stock" ? <><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/></> : null}
  </svg>;
}

function StatePill({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <span className={`state-pill ${tone}`}>{children}</span>;
}

function OperationalState({
  title,
  kind = "empty",
  children,
  action,
}: {
  title: string;
  kind?: "empty" | "loading" | "unavailable";
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className={`operational-state ${kind}`} role={kind === "unavailable" ? "alert" : "status"}>
      <span>{kind === "loading" ? "LOADING" : kind === "unavailable" ? "UNAVAILABLE" : "NO RECORDS"}</span>
      <h2>{title}</h2>
      <p>{children}</p>
      {action ? <div>{action}</div> : null}
    </section>
  );
}

export default function Inventory360({
  departmentId,
  departmentName,
  initialView = "",
  initialApparatusId = "",
  initialCheckType = "",
  initialResumeId = "",
  initialAdminTask = "",
  initialEquipmentId = "",
  initialWorkOrderId = "",initialReportId="",initialReportsView=false,
  permissions: initialPermissions,
}: {
  departmentId: string;
  departmentName: string;
  initialView?: InventoryWorkspaceView | "";
  initialApparatusId?: string;
  initialCheckType?: "daily" | "weekly" | "inventory" | "air_pack" | "drug" | "";
  initialResumeId?: string;
  initialAdminTask?: string;
  initialEquipmentId?: string;
  initialWorkOrderId?: string;initialReportId?:string;initialReportsView?:boolean;
  permissions: string[];
}) {
  void initialPermissions; // Server gate controls initial access; live grants are reverified below.
  const access = usePermissions();
  const permissions = access.verified ? access.permissions : [];
  const accessAllowed = access.verified && permissions.includes("inventory.view");
  useEffect(() => {
    // A connection gate can replace a deeply scrolled checklist. Keep its
    // explanation and recovery controls in view instead of above the viewport.
    if (!accessAllowed) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [accessAllowed]);
  const [view, setViewState] = useState<View>(() => initialReportId||initialReportsView?"reports":initialWorkOrderId ? "service" : initialEquipmentId ? "equipment" : initialApparatusId && initialCheckType ? "check" : initialView || "due");
  const [selectedApparatusId, setSelectedApparatusId] = useState(initialApparatusId);
  const [selectedCheckType, setSelectedCheckType] = useState(initialCheckType);
  const [selectedResumeId, setSelectedResumeId] = useState(initialResumeId);
  const [selectedReportId, setSelectedReportId] = useState(initialReportId);
  const [startRepairNotice, setStartRepairNotice] = useState(false);
  const setView = useCallback((next: View, reportId = "") => {
    if (!confirmLeavingWork()) return;
    window.history.replaceState(null, "", inventoryWorkspaceUrl(window.location.href, next, selectedApparatusId, reportId));
    setSelectedReportId(reportId);
    setStartRepairNotice(false);
    setViewState(next);
  }, [selectedApparatusId]);

  function openRigCheck(apparatusId: string, checkType: CheckType, resumeId = "") {
    if (!confirmLeavingWork()) return;
    setSelectedApparatusId(apparatusId);
    setSelectedCheckType(checkType);
    setSelectedResumeId(resumeId);
    replaceCheckAddress(apparatusId, checkType, resumeId);
    setViewState("check");
  }

  function reportRigProblem() {
    if (!confirmLeavingWork()) return;
    setStartRepairNotice(canManageRepairs);
    setViewState("service");
  }
  const [fleetFilter, setFleetFilter] = useState<FleetFilter>("all");
  const [suiteState, setSuiteState] = useState<LoadState>("loading");
  const [suite, setSuite] = useState<SuiteContext>({
    configured: false,
    department: {
      id: departmentId,
      name: departmentName,
    },
    apparatus: [],
    events: [],
  });
  const [twinState, setTwinState] = useState<LoadState>("loading");
  const [twinData, setTwinData] = useState<TwinData>(emptyTwin);
  const [fleetOperations, setFleetOperations] = useState<FleetOperationsSummary>(emptyFleetOperations);
  const [fleetSummaryReady, setFleetSummaryReady] = useState(false);
  const receiveOperations = useCallback((records: unknown) => {
    const payload = records as FleetOperationsSummary | null;
    setFleetSummaryReady(Boolean(payload));
    if (payload) setFleetOperations({ equipment: payload.equipment, checks: payload.checks, checkItems: payload.checkItems });
  }, []);
  const [toast, setToast] = useState("");
  const [scanRequest, setScanRequest] = useState(0);
  const [setupWorkspace, setSetupWorkspace] = useState<"apparatus" | "equipment" | "checks">("checks");
  const workspaceHeadingRef = useRef<HTMLElement>(null);
  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current !== view && window.matchMedia("(max-width: 980px)").matches) workspaceHeadingRef.current?.scrollIntoView({block:"start"});
    previousView.current = view;
  }, [view]);
  const canCheck = permissions.includes("inventory.check");
  const canManageRepairs = permissions.includes("inventory.repairs.manage");
  const canSetup = permissions.includes("inventory.setup.manage");
  const adminDestinationApplied = useRef(false);
  useEffect(() => {
    if (!access.verified || adminDestinationApplied.current) return;
    adminDestinationApplied.current = true;
    if (canSetup && (initialAdminTask === "checks" || initialAdminTask === "apparatus" || initialAdminTask === "equipment")) {
      setSetupWorkspace(initialAdminTask);
      setView("setup");
    } else if (canManageRepairs && initialAdminTask === "service") setView("service");
    else if (canManageRepairs && initialAdminTask === "maintenance") setView("maintenance");
  }, [access.verified, canSetup, canManageRepairs, initialAdminTask, setView]);

  const loadTwin = useCallback(async (
    apparatusId?: string,
    signal?: AbortSignal,
  ) => {
    try {
      const query = apparatusId
        ? `?apparatusId=${encodeURIComponent(apparatusId)}`
        : "";
      const response = await fetch(`/api/digital-twin${query}`, {
        cache: "no-store",
        signal,
      });
      const data = await response.json().catch(() => ({})) as Partial<TwinData>;
      if (!response.ok || data.configured !== true) {
        setTwinData({
          ...emptyTwin,
          error: text(data.error, 500)
            || "Inventory storage is unavailable.",
        });
        setTwinState("unavailable");
        return;
      }
      setTwinData({
        configured: true,
        apparatus: Array.isArray(data.apparatus) ? data.apparatus : [],
        compartments: Array.isArray(data.compartments) ? data.compartments : [],
        photos: Array.isArray(data.photos) ? data.photos : [],
        hotspots: Array.isArray(data.hotspots) ? data.hotspots : [],
      });
      setTwinState("ready");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setTwinData({
        ...emptyTwin,
        error: "Inventory storage is unavailable.",
      });
      setTwinState("unavailable");
    }
  }, []);

  const loadSuite = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/suite-context", {
        cache: "no-store",
        signal,
      });
        const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
        if (!response.ok || payload.configured !== true) {
          throw new Error(
            text(payload.error, 500)
              || "Department apparatus could not be loaded.",
          );
        }
        const departmentRecord = record(payload.department);
        const apparatus = apparatusRows(payload.apparatus);
        setSuite({
          configured: true,
          department: departmentRecord ? {
            id: text(departmentRecord.id, 80) || departmentId,
            name: text(departmentRecord.name) || departmentName,
            slug: text(departmentRecord.slug, 160),
          } : {
            id: departmentId,
            name: departmentName,
          },
          apparatus,
          events: eventRows(payload.events),
        });
      setSuiteState("ready");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setSuite((current) => ({
        ...current,
        configured: false,
        error: error instanceof Error
          ? error.message
          : "Department apparatus could not be loaded.",
      }));
      setSuiteState("unavailable");
    }
  }, [departmentId, departmentName]);

  const loadFleetOperations = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/operations", { cache: "no-store", signal });
      const payload = await response.json().catch(() => ({})) as Partial<FleetOperationsSummary> & { configured?: boolean };
      if (!response.ok || payload.configured !== true) { setFleetSummaryReady(false); return; }
      setFleetOperations({
        equipment: Array.isArray(payload.equipment) ? payload.equipment : [],
        checks: Array.isArray(payload.checks) ? payload.checks : [],
        checkItems: Array.isArray(payload.checkItems) ? payload.checkItems : [],
      });
      setFleetSummaryReady(true);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setFleetSummaryReady(false);
    }
  }, []);

  useEffect(() => {
    if (access.confirmation?.required !== false) return;
    const controller = new AbortController();
    void loadSuite(controller.signal);
    return () => controller.abort();
  }, [loadSuite,access.confirmation?.required]);

  useEffect(() => {
    if (!accessAllowed || access.confirmation?.required !== false || !["apparatus", "setup"].includes(view) || view === "setup" && !canSetup) return;
    const controller = new AbortController();
    void loadTwin(undefined, controller.signal);
    // All other workspaces receive the already-loaded child records below.
    if (view === "apparatus") void loadFleetOperations(controller.signal);
    return () => controller.abort();
  }, [view, accessAllowed, access.confirmation?.required, canSetup, loadTwin, loadFleetOperations]);

  const linkedTwinCount = suite.apparatus.filter((unit) => (
    Boolean(matchingTwin(unit, twinData.apparatus))
  )).length;
  const inService = suite.apparatus.filter((unit) => (
    normalize(unit.status) === "inservice"
  )).length;
  const outOfService = suite.apparatus.filter((unit) => (
    normalize(unit.status).includes("outofservice")
    || normalize(unit.status).includes("impaired")
  ));
  const inventoryEvents = useMemo(() => suite.events.filter((event) => {
    const eventType = normalize(event.event_type);
    return event.source === "inventory"
      || ["inventory", "apparatus", "equipment", "maintenance", "workorder", "stock"]
        .some((term) => eventType.includes(term));
  }), [suite.events]);
  const visibleApparatus = suite.apparatus.filter((unit) => {
    if (fleetFilter === "in-service") return normalize(unit.status) === "inservice";
    if (fleetFilter === "out-impaired") {
      return normalize(unit.status).includes("outofservice")
        || normalize(unit.status).includes("impaired");
    }
    if (fleetFilter === "digital-twins") return Boolean(matchingTwin(unit, twinData.apparatus));
    return true;
  });
  const fleetFilterLabel = fleetFilter === "in-service"
    ? "In-service apparatus"
    : fleetFilter === "out-impaired"
      ? "Out-of-service or impaired apparatus"
      : fleetFilter === "digital-twins"
        ? "Apparatus with digital twins"
        : "All apparatus";

  function openFleetFilter(filter: FleetFilter) {
    setFleetFilter(filter);
    setView("apparatus");
  }

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }

  async function openUnit(unit: SuiteApparatus) {
    setSelectedApparatusId(unit.id);
    setSelectedCheckType("");
    setSelectedResumeId("");
    const twin = matchingTwin(unit, twinData.apparatus);
    if (twin && twinState === "ready") await loadTwin(twin.id);
    setView("check");
  }

  const activeDepartmentName = suite.department?.name || departmentName;
  const activeWorkspace = workspaceCopy[view];
  const crewWriteup = view === "service" && startRepairNotice && canManageRepairs;
  const adminFlow = view === "setup" && canSetup || view === "maintenance" && canManageRepairs;
  const crewFlow = true;
  const today = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" }).format(new Date());
  const checksInProgress = fleetOperations.checks.filter((check) => check.status === "in_progress").length;

  function refreshWorkspace() {
    void loadSuite();
    if (["apparatus", "setup"].includes(view)) void loadTwin(selectedApparatusId || undefined);
    if (view === "apparatus") void loadFleetOperations();
    window.dispatchEvent(new Event("firehouse:inventory-refresh"));
    showToast("Refresh requested. Check each section’s connection status before relying on its records.");
  }
  const departmentSummary = <details className="inventory-status-details" open={view === "fleet"}>
    <summary>Department summary · apparatus &amp; unfinished checks</summary>
    <div className="inventory-status-strip" aria-label="Inventory status summary">
      <button type="button" onClick={() => openFleetFilter("in-service")}><strong>{inService}</strong><span>In service</span></button>
      <button type="button" onClick={() => openFleetFilter("out-impaired")}><strong>{outOfService.length}</strong><span>Out / impaired</span></button>
      <button type="button" onClick={() => setView("readiness")}><strong>{inventoryEvents.length}</strong><span>Readiness updates</span></button>
      <button type="button" onClick={() => setView("fleet")}><strong>{fleetSummaryReady ? checksInProgress : "—"}</strong><span>All unfinished checks</span><small>All dates · includes Inventory counts</small></button>
    </div>
  </details>;
  const moreInventoryTools = <details className="inventory-more-tools" open={['inventory','air','reports','stock','setup'].includes(view)}><summary>More tools</summary><nav className="inventory-section-nav" aria-label="More inventory tools">{[...inventorySections.filter(([id]) => ['inventory','air','reports','stock'].includes(id) || (view === "due" && ['fleet','equipment','service'].includes(id))), ...(canSetup ? [["setup","Setup"]] as Array<[View,string]> : [])].map(([id,label])=><button type="button" key={id} className={view===id?'active':''} aria-current={view===id?'page':undefined} onClick={()=>setView(id)}>{label}</button>)}</nav></details>;

  if (!accessAllowed) return (
    <main className="inventory-app-shell inventory-access-shell">
      <section className="content-card inventory-access-card" aria-labelledby="inventory-access-title">
        <span className="eyebrow">Inventory &amp; Apparatus Checks</span>
        <h1 id="inventory-access-title">{access.checking ? "Checking your access…" : "Inventory access"}</h1>
        <p role="status">{access.error || (access.verified ? "Inventory access is not enabled for your account. Ask an administrator to review your permissions." : "Verifying your current sign-in and permissions.")}</p>
        {access.error ? <p>{access.checking ? "Retrying the connection automatically…" : "Retry to resume your check. Previously saved results will reload; nothing is marked passed by retrying."}</p> : null}
        <div className="inventory-access-actions">
          <button type="button" disabled={access.checking} onClick={() => void refreshPermissions()}>{access.checking ? "Checking…" : "Retry access check"}</button>
          <Link href="/">← Back to portal</Link>
        </div>
      </section>
    </main>
  );

  if (!access.confirmation || access.confirmation.required) return <main className="inventory-app-shell"><RequiredConfirmation status={access.confirmation}/><Link href="/?page=respond&display=portal">Open Respond</Link></main>;
  return (
    <WorkspaceViewMemory key={access.identity}><main className={`inventory-app-shell inventory-portal-refresh inventory-watchline${crewFlow ? " inventory-crew-flow" : ""}${adminFlow ? " inventory-admin-flow" : ""}${view === "check" ? " inventory-task-focused" : ""}${view === "due" ? " inventory-due-focused" : ""}`}><TaskQueueReturn/>
      <header className="topbar">
        <PortalModuleMenu permissions={permissions} currentPage="Inventory" departmentName={activeDepartmentName} canTestMember={access.verified && access.canTestMember}/>
        <button className="brand" onClick={() => setView("due")}>
          {crewFlow && departmentName === "Stickney Fire Department" && <Image className="crew-patch" unoptimized src="/stickney-fd-patch.png?v=3" width={42} height={42} alt="" />}
          <span>
            <small>{activeDepartmentName}</small>
            <b>Apparatus &amp; checks</b>
          </span>
        </button>
        <div className="top-actions">
          {!crewFlow && <button className="inventory-scan-global" onClick={() => { setView("equipment"); setScanRequest((current) => current + 1); }}>
            <Icon>▦</Icon> Scan Barcode
          </button>}
          {inventoryEvents.length > 0 ? (
            <button
              className="alerts"
              onClick={() => setView("readiness")}
              aria-label={`${inventoryEvents.length} connected inventory updates`}
            >
              <Icon>!</Icon><span>{inventoryEvents.length}</span>
            </button>
          ) : null}
          <span className={`connection ${suiteState === "unavailable" ? "unavailable" : ""}`}>
            <i />
            {suiteState === "loading"
              ? "LOADING DEPARTMENT"
              : suiteState === "unavailable"
                ? "DEPARTMENT DATA UNAVAILABLE"
                : `${activeDepartmentName} - ${suite.apparatus.length} UNIT${suite.apparatus.length === 1 ? "" : "S"}`}
          </span>
        </div>
      </header>

      <InventoryWorkspaceNavigation current={view} canSetup={canSetup} canManageRepairs={canManageRepairs} onNavigate={setView} />
      <section ref={workspaceHeadingRef} className="inventory-command-header" aria-labelledby="inventory-workspace-title">
        {view === "due" && <div className="inventory-due-toolbar crew-due-title">
          <div><p>{today}</p><h1 id="inventory-workspace-title">Today’s checks</h1></div>
          <button type="button" onClick={refreshWorkspace}><InventoryWorkIcon name="refresh" />Refresh</button>
        </div>}
        {(view === "check" || crewWriteup) && <>
          <h1 id="inventory-workspace-title" className="crew-visually-hidden">{crewWriteup ? "Repair notice" : "Apparatus check"}</h1>
          <button className="rig-check-back" type="button" onClick={() => setView("due")}>← Back to due checks</button>
        </>}
        {adminFlow && <div className="inventory-due-toolbar crew-due-title">
          <div><button type="button" className="rig-check-back" onClick={() => setView("due")}>← Back to checks</button><h1 id="inventory-workspace-title">{view === "setup" ? "Inventory setup" : "Maintenance"}</h1></div>
          <button type="button" onClick={refreshWorkspace}><InventoryWorkIcon name="refresh" />Refresh</button>
        </div>}
        {!adminFlow && !["due", "check"].includes(view) && <>
          <button className="inventory-command-back" type="button" onClick={() => setView("due")}>← Back to apparatus &amp; checks</button>
          <div className="inventory-command-hero">
            <div>
              <span>{activeWorkspace.eyebrow}</span>
              <h1 id="inventory-workspace-title">{activeWorkspace.title}</h1>
              <p>{activeWorkspace.description}</p>
              <small><i /> Saved department records · refresh to check for changes</small>
            </div>
            <button type="button" onClick={refreshWorkspace}>Refresh</button>
          </div>
        </>}
        {view === "due" && suiteState !== "ready" && <div className="inventory-priority-notice" role="status"><strong>{suiteState === "loading" ? "Apparatus service status is loading" : "Apparatus service status could not be refreshed"}</strong><span>{suite.apparatus.length ? "Last received apparatus records may be out of date." : "No apparatus service status has been verified in this view."} Required checks have their own connection status below.</span></div>}
        {view === "due" && outOfService.length > 0 && <div className="inventory-priority-notice" role="status"><div><strong>{outOfService.length} apparatus out of service or impaired{suiteState !== "ready" ? " · last received" : ""}</strong><span>{outOfService.map(unit => unit.call_sign || unit.unit_name).join(" · ")}</span></div><button type="button" onClick={() => openFleetFilter("out-impaired")}>Review apparatus status →</button></div>}
        {view === "apparatus" ? departmentSummary : null}
        {!crewFlow && <>
        <label className="inventory-mobile-destination">What do you need to do?<select aria-label="Inventory workspace" value={view} onChange={event => setView(event.target.value as View)}>{inventorySections.map(([id,label]) => <option key={id} value={id}>{label}</option>)}{view === "readiness" && <option value="readiness">Items needing attention</option>}{canSetup && <option value="setup">Setup</option>}</select></label>
        <nav className="inventory-section-nav" aria-label="Inventory sections">
          {[
            ...inventorySections.filter(([id]) => ['due','fleet','equipment','service'].includes(id)),
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={view === id ? "active" : ""}
              aria-current={view === id ? "page" : undefined}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {moreInventoryTools}
        </>}
      </section>

      {view !== "due" && view !== "check" && <EverydayGuide inventoryView={view}/>}

      {view === "due" ? (
        <section className="page due-now-page">
          <InventoryOperations
            view="due"
            initialDueRigId={selectedApparatusId}
            onRigSelected={id => { setSelectedApparatusId(id); replaceCheckAddress(id); }}
            onOpenUnit={openRigCheck}
            onNavigate={setView}
            onReports={id => setView("reports", id)}
            onRepairs={() => setView("service")}
            onRecords={receiveOperations}
            onAir={() => setView("air")}
            onSetup={() => setView("setup")}
            duePrimaryAction={<button className="rig-check-writeup" type="button" onClick={reportRigProblem}>
              <InventoryWorkIcon name="repair" />{canManageRepairs ? "Write up a problem" : "Report a problem or view repairs"}
            </button>}
            afterDueChecks={<>
              <nav className="rig-check-links" aria-label="Shift tools">
                {permissions.includes("daily_log.view") && <a href={portalPageUrl("/", "", "Daily Log")}>Daily Log · Officer sign-in/out</a>}
                {permissions.includes("operations_board.view") && <a href={portalPageUrl("/", "", "Operations Board")}>Live Operations Board</a>}
                <a href={portalPageUrl("/", "", "Dashboard")}>Portal home</a>
              </nav>
              {(canSetup || canManageRepairs) && <nav className="inventory-admin-shortcuts" aria-label="Inventory administration">
                {canSetup && <button type="button" onClick={() => setView("setup")}>Setup</button>}
                {canManageRepairs && <button type="button" onClick={() => setView("maintenance")}>Maintenance</button>}
              </nav>}
              <div className="inventory-secondary-tools">{departmentSummary}{moreInventoryTools}</div>
            </>}
            canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup}
          />
        </section>
      ) : null}

      {view === "inventory" ? (
        <section className="page inventory-checks-page">
          <div className="page-heading compact crew-heading">
            <div>
              <span className="eyebrow">APPARATUS INVENTORY</span>
              <h1>Inventory checks by apparatus.</h1>
              <p>Each apparatus has its own inventory check, progress, and completion record.</p>
            </div>
          </div>
          <InventoryOperations onRecords={receiveOperations} view="inventory" onSetup={() => setView("setup")} onOpenUnit={openRigCheck} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "fleet" && <section className="page due-now-page"><InventoryOperations view="due" showAllChecks initialDueRigId={selectedApparatusId} onRigSelected={id => { setSelectedApparatusId(id); window.history.replaceState(null, "", inventoryWorkspaceUrl(window.location.href, "fleet", id)); }} onOpenUnit={openRigCheck} onRecords={receiveOperations} onSetup={() => setView("setup")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} /></section>}

      {view === "apparatus" ? (
        <section className="page fleet-page">
          <div className="page-heading compact crew-heading">
            <div>
              <span className="eyebrow">FLEET READINESS</span>
              <h1>Choose a unit and start work.</h1>
              <p>Apparatus status, check progress, and direct inspection buttons are grouped on each unit.</p>
            </div>
          </div>

          <div className="metrics inventory-metrics">
            <button type="button" onClick={() => openFleetFilter("all")}>
              <span>Apparatus records</span>
              <strong>{suite.apparatus.length}</strong>
              <small>Saved for this department</small>
            </button>
            <button type="button" onClick={() => openFleetFilter("in-service")}>
              <span>In service</span>
              <strong>{inService}</strong>
              <small>From saved department status</small>
            </button>
            <button type="button" onClick={() => openFleetFilter("out-impaired")}>
              <span>Out / impaired</span>
              <strong className={outOfService.length ? "danger-text" : ""}>
                {outOfService.length}
              </strong>
              <small>No inferred conditions</small>
            </button>
            <button type="button" onClick={() => openFleetFilter("digital-twins")}>
              <span>Digital twins linked</span>
              <strong>{twinState === "ready" ? linkedTwinCount : "-"}</strong>
              <small>Saved apparatus records only</small>
            </button>
            <button type="button" onClick={() => setView("readiness")}>
              <span>Inventory events</span>
              <strong>{inventoryEvents.length}</strong>
              <small>Connected event records</small>
            </button>
          </div>

          {suiteState === "ready" && suite.apparatus.length > 0 ? (
            <div className="fleet-filter-summary" role="status">
              <span>{fleetFilterLabel} · {visibleApparatus.length} shown</span>
              {fleetFilter !== "all" ? <button type="button" onClick={() => setFleetFilter("all")}>Clear filter</button> : null}
            </div>
          ) : null}

          {suiteState === "loading" ? (
            <OperationalState title="Loading department apparatus" kind="loading">
              Reading the verified department inventory.
            </OperationalState>
          ) : null}
          {suiteState === "unavailable" ? (
            <OperationalState
              title="Department apparatus is unavailable"
              kind="unavailable"
              action={<button className="secondary" onClick={() => window.location.reload()}>Try again</button>}
            >
              {suite.error || "The connected apparatus roster could not be loaded. No substitute units are displayed."}
            </OperationalState>
          ) : null}
          {suiteState === "ready" && suite.apparatus.length === 0 ? (
            <OperationalState
              title="No apparatus has been added"
              action={canSetup ? <button className="primary" onClick={() => setView("setup")}>Add apparatus</button> : undefined}
            >
              Add the department&apos;s first unit. Apparatus appears only after
              an authorized member saves the record.
            </OperationalState>
          ) : null}

          {suiteState === "ready" && suite.apparatus.length > 0 ? (
            <div className="fleet-grid">
              {visibleApparatus.map((unit) => {
                const twin = matchingTwin(unit, twinData.apparatus);
                return (
                  <article className="fleet-card" key={unit.id}>
                    <div className="fleet-visual real-source">
                      <span className="card-label">DEPARTMENT APPARATUS</span>
                      <div className="fleet-source-panel">
                        <span>{unit.call_sign || unit.unit_type || "UNIT"}</span>
                        <b>{unit.unit_name || "Unnamed apparatus"}</b>
                        <small>
                          {twinState === "unavailable"
                            ? "Inventory storage unavailable"
                            : twinState === "loading" ? "Checking inventory record…" : twin
                              ? "Digital twin record linked"
                              : "No digital twin record yet"}
                        </small>
                      </div>
                    </div>
                    <div className="fleet-card-body">
                      <div className="card-top">
                        <div>
                          <span>{unit.station || "Station not recorded"} - {unit.call_sign || unit.id}</span>
                          <h2>{unit.unit_name || "Unnamed apparatus"}</h2>
                          <p>{unit.unit_type || "Unit type not recorded"}</p>
                        </div>
                        <StatePill tone={statusTone(unit.status)}>
                          {titleCase(unit.status)}
                        </StatePill>
                      </div>
                      <div className="fleet-card-meta real">
                        <span><b>{unit.station || "-"}</b>Station</span>
                        <span><b>{unit.cad_unit_id || "-"}</b>CAD unit ID</span>
                        <span><b>{twinState === "ready" ? (twin ? "Ready" : "Setup needed") : twinState === "loading" ? "Checking…" : "Unavailable"}</b>Inventory record</span>
                      </div>
                      {unit.notes ? <p className="unit-notes">{unit.notes}</p> : null}
                      <div className="fleet-direct-actions" aria-label={`Checks for ${unit.unit_name}`}>
                        {(["daily", "weekly", "inventory", "air_pack", "drug"] as const).map((checkType) => {
                          const active = fleetOperations.checks.find((check) => check.apparatus_id === unit.id && check.check_type === checkType && check.status === "in_progress");
                          const items = active ? fleetOperations.checkItems.filter((item) => item.check_id === active.id) : [];
                          const remaining = items.filter((item) => item.result === "pending").length;
                          const configured = fleetOperations.equipment.filter((item) => item.apparatus_id === unit.id && Array.isArray(item.check_types) && item.check_types.includes(checkType)).length;
                          const unavailable = !active && configured === 0;
                          const notNeeded = normalize(unit.status) === "outofservice" && ["daily", "weekly"].includes(checkType);
                          return <button key={checkType} type="button" disabled={!canCheck || unavailable || notNeeded} onClick={() => openRigCheck(unit.id, checkType)}>
                            <strong>{checkType === "air_pack" ? "Air Pack" : titleCase(checkType)}</strong>
                            <small>{notNeeded ? "Not needed · Out of Service" : active ? `${remaining} left · Resume` : unavailable ? "Not configured" : `${configured} items · Start`}</small>
                          </button>;
                        })}
                      </div>
                      <button className="card-action" onClick={() => void openUnit(unit)}>
                        <span className="card-action-copy">
                          <strong>Open Apparatus Checks &amp; Inventory</strong>
                          <small>Daily · Weekly · Inventory · Air Pack</small>
                        </span>
                        <span className="card-action-arrow" aria-hidden="true">→</span>
                      </button>
                    </div>
                  </article>
                );
              })}
              {canSetup ? <button className="add-unit-card" onClick={() => setView("setup")}>
                <Icon>+</Icon>
                <b>Configure Inventory &amp; Apparatus Checks</b>
                <span>Locations - check parameters - photographs - hotspots</span>
              </button> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {view === "check" ? (
        <section className="page apparatus-page inventory-check-page">
          <InventoryOperations onRecords={receiveOperations} key={`${selectedApparatusId}-${selectedCheckType}-${selectedResumeId}`} view="check" onSetup={() => setView("setup")} onRepairs={() => setView("service")} onReports={id => setView("reports", id)} onBackToDue={() => setView("due")} initialApparatusId={selectedApparatusId} initialCheckType={selectedCheckType} initialResumeId={selectedResumeId} onCheckSubmitted={replaceCheckAddress} onCheckOpened={replaceCheckAddress} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}
      {(view === "due" || view === "check") && <EverydayGuide inventoryView={view}/>}

      {view === "air" ? <section className="page air-equipment-page"><InventoryOperations onRecords={receiveOperations} view="air" onSetup={() => setView("setup")} onRepairs={() => setView("service")} onOpenUnit={openRigCheck} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} /></section> : null}

      {view === "equipment" ? (
        <section className="page equipment-page">
          <div className="page-heading compact crew-heading"><div><span className="eyebrow">DEPARTMENT EQUIPMENT</span><h1>Find an asset, compartment, or kit.</h1><p>Search across every apparatus and scan an asset tag without guessing where it is stored.</p></div></div>
          <InventoryOperations onRecords={receiveOperations} view="equipment" initialEquipmentId={initialEquipmentId} onSetup={() => setView("setup")} onAir={() => setView("air")} scanRequest={scanRequest} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "reports" ? (
        <section className="page reports-page">
          <div className="page-heading compact crew-heading"><div><span className="eyebrow">CHECK REPORTS &amp; APPROVALS</span><h1>Review, print, and email completed work.</h1><p>Daily, weekly, inventory, and air-pack checks create permanent reports. Administrators approve new completions here.</p></div></div>
          <InventoryOperations onRecords={receiveOperations} view="reports" initialReportId={selectedReportId} onSetup={() => setView("setup")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "readiness" ? (
        <section className="page">
          <div className="page-heading compact">
            <div>
              <span className="eyebrow">READINESS EXCEPTIONS</span>
              <h1>Missing and damaged equipment that needs action.</h1>
              <p>Exceptions are created only from saved department apparatus checks.</p>
            </div>
          </div>
          <div className="truth-columns">
            <section className="truth-panel">
              <span className="eyebrow">OUT OF SERVICE / IMPAIRED</span>
              <h2>{suiteState === "ready" ? `${outOfService.length} apparatus record${outOfService.length === 1 ? "" : "s"}` : "Apparatus status unverified"}</h2>
              {suiteState !== "ready" && <p role="status">{suiteState === "loading" ? "Loading apparatus service records…" : "Apparatus service records could not refresh."} Any records below are last received; refresh before relying on their current status.</p>}
              {outOfService.length ? (
                <div className="truth-list">
                  {outOfService.map((unit) => (
                    <article key={unit.id}>
                      <div>
                        <b>{unit.unit_name || unit.call_sign || "Unnamed apparatus"}</b>
                        <p>{unit.station || "Station not recorded"} - {unit.notes || "No status note"}</p>
                      </div>
                      <StatePill tone="danger">{titleCase(unit.status)}</StatePill>
                    </article>
                  ))}
                </div>
              ) : (
                <p>
                  {suiteState === "ready" ? "No connected apparatus is marked out of service or impaired." : "No current apparatus service status has been verified."}
                  This does not assert that a shift check was completed.
                </p>
              )}
            </section>
            <section className="truth-panel">
              <span className="eyebrow">CONNECTED INVENTORY EVENTS</span>
              <h2>{suiteState === "ready" ? `${inventoryEvents.length} recent update${inventoryEvents.length === 1 ? "" : "s"}` : "Integration updates unverified"}</h2>
              {inventoryEvents.length ? (
                <div className="truth-list">
                  {inventoryEvents.map((event) => (
                    <article key={event.id}>
                      <div>
                        <b>{titleCase(event.event_type, "Inventory update")}</b>
                        <p>{event.record_id || "Record ID unavailable"} - {formatDate(event.occurred_at || event.created_at)}</p>
                      </div>
                      <StatePill tone={statusTone(event.status)}>{titleCase(event.status)}</StatePill>
                    </article>
                  ))}
                </div>
              ) : (
                <p>{suiteState === "ready" ? "No inventory-targeted integration events are available." : "Wait for a successful refresh to verify integration events."}</p>
              )}
            </section>
          </div>
          <InventoryOperations onRecords={receiveOperations} view="readiness" onSetup={() => setView("setup")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "service" ? (
        <section className={`page service-page${crewWriteup ? " inventory-check-page" : ""}`}>
          {!crewWriteup && <div className="page-heading compact">
            <div>
              <span className="eyebrow">ASSIGNED REPAIRS</span>
              <h1>Assign, document, and close fleet repairs.</h1>
              <p>Repair notices appear on assigned employee home pages and Live Ops until the repair is completed.</p>
            </div>
          </div>}
          <InventoryOperations onRecords={receiveOperations} key={crewWriteup ? "writeup" : "repairs"} view="service" initialApparatusId={selectedApparatusId} initialRepairNotice={crewWriteup} onMaintenance={canManageRepairs ? () => setView("maintenance") : undefined} onRepairs={() => setView("service")} initialWorkOrderId={initialWorkOrderId} onSetup={() => setView("setup")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "stock" ? (
        <section className="page">
          <div className="page-heading compact">
            <div>
              <span className="eyebrow">MEDS &amp; STOCK</span>
              <h1>Quantities, lots, expiration dates, and restocking.</h1>
              <p>Track real station supplies without treating controlled medications as ordinary stock.</p>
            </div>
          </div>
          <InventoryOperations onRecords={receiveOperations} view="stock" onSetup={() => setView("setup")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
        </section>
      ) : null}

      {view === "maintenance" && canManageRepairs && <section className="page inventory-check-page">
        <InventoryOperations view="service" maintenanceMode initialApparatusId={selectedApparatusId} onAir={() => setView("air")} onSetup={() => setView("setup")} onRepairs={() => setView("service")} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
      </section>}

      {(view === "setup" && !canSetup || view === "maintenance" && !canManageRepairs) && <section className="page"><OperationalState title="Administration access is required" kind="unavailable" action={<button type="button" onClick={() => setView("due")}>Back to Today</button>}>Your account can use the crew workspaces. Ask an authorized administrator to manage this setup.</OperationalState></section>}
      {view === "setup" && canSetup ? (
        <section className="setup-page">
          <header className="setup-intro">
            <nav className="setup-workspace-tabs" aria-label="Administrator configuration workspaces">
              <button type="button" className={setupWorkspace === "apparatus" ? "active" : ""} aria-current={setupWorkspace === "apparatus" ? "page" : undefined} onClick={() => { if (confirmLeavingWork()) setSetupWorkspace("apparatus"); }}>
                <b>Apparatus &amp; locations</b><small>Identity, status, VIN, compartments, photos, and hotspots</small>
              </button>
              <button type="button" className={setupWorkspace === "equipment" ? "active" : ""} aria-current={setupWorkspace === "equipment" ? "page" : undefined} onClick={() => { if (confirmLeavingWork()) setSetupWorkspace("equipment"); }}>
                <b>Equipment &amp; kits</b><small>Items, toolboxes, bags and location requests</small>
              </button>
              <button type="button" className={setupWorkspace === "checks" ? "active" : ""} aria-current={setupWorkspace === "checks" ? "page" : undefined} onClick={() => { if (confirmLeavingWork()) setSetupWorkspace("checks"); }}>
                <b>Checklists &amp; schedules</b><small>Due times, air pack setup and member preview</small>
              </button>
              {canManageRepairs && <button type="button" onClick={() => setView("maintenance")}><b>Repairs &amp; maintenance</b><small>History, work orders, and reminders</small></button>}
            </nav>
          </header>
          <div className="capture-workspace">
            <div className="setup-workspace-panel" hidden={setupWorkspace !== "apparatus"}>
              {twinState === "loading" ? (
                <OperationalState title="Checking Inventory storage" kind="loading">
                  Verifying the department&apos;s digital-twin database and media bindings.
                </OperationalState>
              ) : twinState === "unavailable" ? (
                <OperationalState title="Digital-twin storage is unavailable" kind="unavailable">
                  {twinData.error || "Inventory records and private photo storage are unavailable."}
                  {" "}No changes can be saved until department storage is available.
                </OperationalState>
              ) : (
                <DigitalTwinBuilder
                  data={twinData}
                  suiteApparatus={suite.apparatus}
                  onReload={loadTwin}
                  onFleetReload={loadSuite}
                  notify={showToast}
                />
              )}
            </div>
            <div className="setup-workspace-panel" hidden={setupWorkspace === "apparatus"}>
              <InventoryOperations key={setupWorkspace === "equipment" ? "equipment" : "checks"} setupSection={setupWorkspace === "equipment" ? "equipment" : "checks"} onRecords={receiveOperations} view="builder" onSetup={() => setView("setup")} onAir={() => setView("air")} initialApparatusId={selectedApparatusId} canCheck={canCheck} canManageRepairs={canManageRepairs} canSetup={canSetup} />
            </div>
          </div>
        </section>
      ) : null}

      <nav className="mobile-nav" aria-label="Mobile inventory sections">
        {(crewFlow ? [
          ["due", "Today"], ["fleet", "Checks"], ["service", "Repairs"], ["equipment", "Equipment"],
        ] as const : ([
          ["due", "Due"],
          ["fleet", "Checks"],
          ["inventory", "Inventory"],
          ["equipment", "Equipment"],
          ["service", "Repairs"],
          ["reports", "Reports"],
          ["stock", "Stock"],
        ] as [Exclude<View, "setup" | "readiness" | "check" | "maintenance">, string][])).map(([id, label]) => (
          <button
            key={id}
            className={view === id || (view === "check" && id === "fleet") ? "active" : ""}
            aria-current={view === id || (view === "check" && id === "fleet") ? "page" : undefined}
            onClick={() => setView(id)}
          >
            {crewFlow ? <InventoryWorkIcon name={id === "due" ? "home" : id === "fleet" ? "check" : id === "service" ? "repair" : "equipment"} /> : <InventoryNavIcon view={id} />}
            {label}
          </button>
        ))}
      </nav>
      {toast ? <div className="toast" role="status"><span>OK</span>{toast}</div> : null}
    </main></WorkspaceViewMemory>
  );
}

function DigitalTwinBuilder({
  data,
  suiteApparatus,
  onReload,
  onFleetReload,
  notify,
}: {
  data: TwinData;
  suiteApparatus: SuiteApparatus[];
  onReload: (apparatusId?: string) => Promise<void>;
  onFleetReload: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [apparatusId, setApparatusId] = useState("");
  const [sourceUnitId, setSourceUnitId] = useState("");
  const [viewKey, setViewKey] = useState("driver");
  const [doorState, setDoorState] = useState("closed");
  const [viewLevel, setViewLevel] = useState("exterior");
  const [photoDraft, setPhotoDraft] = useState<{ file: File; preview: string; apparatusId: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [hotspotPhotoId, setHotspotPhotoId] = useState("");
  const [hotspotCompartmentId, setHotspotCompartmentId] = useState("");
  const [photoCompartmentId, setPhotoCompartmentId] = useState("");
  const [editingCompartmentId, setEditingCompartmentId] = useState("");
  const [pendingHotspot, setPendingHotspot] = useState<{
    xBasisPoints: number;
    yBasisPoints: number;
  } | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [builderStep, setBuilderStep] = useState<"identity" | "compartments" | "photos" | "hotspots">("identity");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoFormRef = useRef<HTMLFormElement>(null);
  useEffect(() => () => { if (photoDraft) URL.revokeObjectURL(photoDraft.preview); }, [photoDraft]);

  const unlinkedUnits = suiteApparatus.filter((unit) => (
    !matchingTwin(unit, data.apparatus)
  ));
  const effectiveSourceUnitId = sourceUnitId || unlinkedUnits[0]?.id || "";
  const effectiveApparatusId = apparatusId || data.apparatus[0]?.id || "";
  const photoFile = photoDraft?.apparatusId === effectiveApparatusId ? photoDraft.file : null;
  const photoPreview = photoFile ? photoDraft?.preview : '';
  function setPhotoFile(file: File | null) {
    setPhotoDraft(file ? { file, preview: URL.createObjectURL(file), apparatusId: effectiveApparatusId } : null);
  }
  const selectedApparatus = data.apparatus.find((item) => (
    item.id === effectiveApparatusId
  ));
  const photos = data.photos.filter((photo) => photo.apparatus_id === effectiveApparatusId);
  const compartments = data.compartments.filter((item) => item.apparatus_id === effectiveApparatusId);
  const effectiveHotspotCompartmentId = (
    compartments.some((item) => item.id === hotspotCompartmentId)
      ? hotspotCompartmentId
      : compartments[0]?.id || ""
  );
  const captured = requiredPhotoViews.filter(([key, state]) => (
    photos.some((photo) => photo.view_key === key && photo.door_state === state)
  )).length;
  const approvedPhotos = photos.filter((photo) => photo.approval_status === "approved");
  const selectedHotspotPhoto = approvedPhotos.find((photo) => photo.id === hotspotPhotoId);
  const selectedPhotoIds = new Set(photos.map((photo) => photo.id));
  const hotspotCount = data.hotspots.filter((hotspot) => selectedPhotoIds.has(hotspot.photo_view_id)).length;

  async function jsonAction(payload: Record<string, unknown>) {
    const response = await fetch("/api/digital-twin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(text(result.error, 500) || "The change could not be saved.");
    }
    return result;
  }

  async function createApparatusFromSuite() {
    const source = suiteApparatus.find((unit) => unit.id === effectiveSourceUnitId);
    if (!source) {
      setError("Select a real department apparatus record.");
      return;
    }
    setBusy("apparatus");
    setError("");
    try {
      const result = await jsonAction({
        action: "create_apparatus",
        id: source.id,
        name: source.unit_name || source.call_sign,
        assetType: source.unit_type || "Not recorded",
      });
      const apparatus = record(result.apparatus);
      const id = text(apparatus?.id, 80) || source.id;
      setApparatusId(id);
      setPhotoFile(null); setCameraOpen(false); setPhotoCompartmentId('');
      setSourceUnitId("");
      await onReload(id);
      notify("Apparatus added to the department Inventory.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Apparatus could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function createStandaloneApparatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy("apparatus");
    setError("");
    try {
      await jsonAction({
        action: "create_apparatus",
        name: form.get("name"),
        assetType: form.get("assetType"),
        vin: form.get("vin"),
        manufacturer: form.get("manufacturer"),
        model: form.get("model"),
        year: form.get("year"),
      });
      notify("Apparatus added to the department inventory.");
      window.location.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Apparatus could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function updateFleetStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveApparatusId) return;
    const form = new FormData(event.currentTarget);
    setBusy("fleet-status");
    setError("");
    try {
      await jsonAction({
        action: "update_apparatus_status",
        apparatusId: effectiveApparatusId,
        status: form.get("status"),
      });
      await Promise.all([
        onReload(effectiveApparatusId),
        onFleetReload(),
      ]);
      notify("Fleet status updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Fleet status could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function updateWeeklyDueDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveApparatusId) return;
    const form = new FormData(event.currentTarget);
    setBusy("weekly-due-day");
    setError("");
    try {
      await jsonAction({
        action: "update_weekly_due_day",
        apparatusId: effectiveApparatusId,
        weeklyDueDay: form.get("weeklyDueDay"),
      });
      await onReload(effectiveApparatusId);
      notify("Weekly check due day updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Weekly check due day could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function createCompartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!effectiveApparatusId) {
      setError("Save the apparatus in Step 1 before adding a compartment.");
      window.document.getElementById("apparatus-name")?.focus();
      return;
    }
    const form = new FormData(event.currentTarget);
    setBusy("compartment");
    setError("");
    try {
      const result = await jsonAction({
        action: "create_compartment",
        apparatusId: effectiveApparatusId,
        label: form.get("label"),
        side: form.get("side"),
        sortOrder: compartments.length,
      });
      const compartment = record(result.compartment);
      const createdCompartmentId = text(compartment?.id, 80);
      if (createdCompartmentId) {
        setHotspotCompartmentId(createdCompartmentId);
      }
      await onReload(effectiveApparatusId);
      event.currentTarget.reset();
      notify("Compartment created with a stable ID.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Compartment could not be created.");
    } finally {
      setBusy("");
    }
  }

  async function updateCompartment(event: FormEvent<HTMLFormElement>, compartmentId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(`compartment-${compartmentId}`);
    setError("");
    try {
      await jsonAction({
        action: "update_compartment",
        apparatusId: effectiveApparatusId,
        compartmentId,
        label: form.get("label"),
        side: form.get("side"),
        sortOrder: form.get("sortOrder"),
      });
      await onReload(effectiveApparatusId);
      setEditingCompartmentId("");
      notify("Compartment updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Compartment could not be updated.");
    } finally {
      setBusy("");
    }
  }

  async function deleteCompartment(compartment: TwinCompartment) {
    if (!window.confirm(`Delete ${compartment.label}? Its hotspot markers will be removed. Saved photos will remain in the apparatus photo library.`)) return;
    setBusy(`compartment-${compartment.id}`);
    setError("");
    try {
      await jsonAction({ action: "delete_compartment", apparatusId: effectiveApparatusId, compartmentId: compartment.id });
      if (photoCompartmentId === compartment.id) setPhotoCompartmentId("");
      if (hotspotCompartmentId === compartment.id) setHotspotCompartmentId("");
      await onReload(effectiveApparatusId);
      notify("Compartment deleted. Saved photos were kept in the apparatus photo library.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Compartment could not be deleted.");
    } finally {
      setBusy("");
    }
  }

  async function uploadPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!photoFile || !effectiveApparatusId) {
      setError("Choose an apparatus and a real photograph.");
      return;
    }
    const payload = new FormData();
    payload.set("photo", photoFile);
    payload.set("apparatusId", effectiveApparatusId);
    payload.set("viewKey", viewKey);
    payload.set("doorState", doorState);
    payload.set("viewLevel", viewLevel);
    if (photoCompartmentId) payload.set("compartmentId", photoCompartmentId);
    setBusy("photo");
    setError("");
    try {
      const response = await fetch("/api/digital-twin", {
        method: "POST",
        body: payload,
      });
      const result = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(text(result.error, 500) || "Photo upload failed.");
      }
      await onReload(effectiveApparatusId);
      setPhotoFile(null);
      notify("Original photo preserved. Review it before operational use.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Photo upload failed.");
    } finally {
      setBusy("");
    }
  }

  function closeCamera() {
    setCameraOpen(false);
  }

  async function openCamera(nextViewKey?: string, nextDoorState?: string, nextCompartmentId?: string) {
    if (!effectiveApparatusId) {
      setError("Save the apparatus in Step 1 before taking photographs.");
      window.document.getElementById("apparatus-name")?.focus();
      return;
    }
    if (photoFile && !window.confirm('Replace the photo that has not been saved yet?')) return;
    setPhotoFile(null);
    if (nextViewKey) setViewKey(nextViewKey);
    if (nextDoorState) setDoorState(nextDoorState);
    if (nextCompartmentId !== undefined) setPhotoCompartmentId(nextCompartmentId);
    else if (nextViewKey) setPhotoCompartmentId('');
    if (nextViewKey) setViewLevel(nextCompartmentId ? 'interior' : 'exterior');
    setError("");
    setCameraOpen(true);
  }

  async function approvePhoto(photoId: string) {
    setBusy(photoId);
    setError("");
    try {
      await jsonAction({ action: "approve_photo", photoId });
      await onReload(effectiveApparatusId);
      notify("Photo approved for the apparatus walk-around.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Photo approval failed.");
    } finally {
      setBusy("");
    }
  }

  async function deletePhoto(photo: TwinPhoto) {
    if (!window.confirm(`Remove the ${photo.view_key} ${photo.door_state} photo from this apparatus?`)) return;
    setBusy(photo.id);
    setError("");
    try {
      await jsonAction({ action: "delete_photo", apparatusId: effectiveApparatusId, photoId: photo.id });
      if (hotspotPhotoId === photo.id) setHotspotPhotoId("");
      await onReload(effectiveApparatusId);
      notify("Photo removed from the active apparatus record.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Photo could not be removed.");
    } finally {
      setBusy("");
    }
  }

  function placeHotspot(event: React.MouseEvent<HTMLButtonElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const xBasisPoints = Math.round(((event.clientX - bounds.left) / bounds.width) * 10000);
    const yBasisPoints = Math.round(((event.clientY - bounds.top) / bounds.height) * 10000);
    setPendingHotspot({ xBasisPoints, yBasisPoints });
  }

  async function saveHotspot() {
    if (!selectedHotspotPhoto || !effectiveHotspotCompartmentId || !pendingHotspot) {
      setError("Select an approved photo and compartment, then tap the photo before saving.");
      return;
    }
    const compartment = compartments.find((item) => item.id === effectiveHotspotCompartmentId);
    setBusy("hotspot");
    setError("");
    try {
      await jsonAction({
        action: "create_hotspot",
        photoViewId: selectedHotspotPhoto.id,
        compartmentId: effectiveHotspotCompartmentId,
        label: compartment?.label || "Compartment",
        xBasisPoints: pendingHotspot.xBasisPoints,
        yBasisPoints: pendingHotspot.yBasisPoints,
      });
      await onReload(effectiveApparatusId);
      setPendingHotspot(null);
      notify("Hotspot connected to the saved compartment.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Hotspot could not be saved.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="builder-live">
      <div className="capture-head">
        <div>
          <span>APPARATUS ADMINISTRATION</span>
          <h2>
            {effectiveApparatusId
              ? `${selectedApparatus?.name || "Apparatus"} · details & locations`
              : "Add the first department apparatus"}
          </h2>
        </div>
        <div className="builder-status-pills">
          {selectedApparatus ? (
            <StatePill tone={statusTone(selectedApparatus.status)}>
              Fleet: {titleCase(selectedApparatus.status)}
            </StatePill>
          ) : null}
          <StatePill tone="success">DURABLE STORAGE READY</StatePill>
        </div>
      </div>
      {error ? (
        <div className="builder-error" role="alert">
          {error}<button onClick={() => setError("")}>Dismiss</button>
        </div>
      ) : null}

      <nav className="builder-section-nav" aria-label="Apparatus configuration steps">
        {([
          ["identity", "Apparatus", selectedApparatus ? selectedApparatus.name : "Add unit"],
          ["compartments", "Compartments", `${compartments.length} saved`],
          ["photos", "Photos", `${captured} of ${requiredPhotoViews.length}`],
          ["hotspots", "Hotspots", `${hotspotCount} mapped`],
        ] as const).map(([id, label, detail], index) => <button key={id} type="button" className={builderStep === id ? "active" : ""} aria-current={builderStep === id ? "step" : undefined} onClick={() => setBuilderStep(id)}><span>{index + 1}</span><b>{label}</b><small>{detail}</small></button>)}
      </nav>

      <section className="builder-section" hidden={builderStep !== "identity"}>
        <div>
          <span className="eyebrow">1 - APPARATUS IDENTITY</span>
          <h3>Add and manage department apparatus</h3>
          <p>Only real department apparatus entered here will be displayed. Operational status always comes from Fleet.</p>
        </div>
        {data.apparatus.length > 0 ? (
          <label className="builder-apparatus-picker">
            Working apparatus
            <select
              value={effectiveApparatusId}
              onChange={(event) => {
                if (photoFile && !window.confirm('Discard the unsaved photo and switch apparatus?')) return;
                setApparatusId(event.target.value);
                setPhotoFile(null); setCameraOpen(false); setPhotoCompartmentId('');
                setHotspotCompartmentId("");
                setHotspotPhotoId("");
                setPendingHotspot(null);
                void onReload(event.target.value);
              }}
            >
              {data.apparatus.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name} - {titleCase(unit.status)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {selectedApparatus ? (
          <div className="builder-fleet-settings">
          <form className="builder-form fleet-status-form" onSubmit={updateFleetStatus}>
            <label>
              Fleet status
              <select
                key={`${selectedApparatus.id}-${selectedApparatus.status}`}
                name="status"
                defaultValue={selectedApparatus.status}
              >
                <option value="in_service">In Service</option>
                <option value="out_of_service">Out of Service</option>
                {/trailer/i.test(selectedApparatus.asset_type) ? <option value="deployed">Deployed</option> : <option value="impaired">Impaired</option>}
              </select>
            </label>
            <button className="primary" disabled={busy === "fleet-status"}>
              {busy === "fleet-status" ? "Saving..." : "Save Fleet status"}
            </button>
          </form>
          {normalize(selectedApparatus.status) === "outofservice" ? <div className="fleet-check-exemption" role="status"><strong>Daily and weekly checks: Not needed</strong><span>This apparatus is Out of Service. Its saved schedules and check history are preserved, but it will not appear overdue or block officer sign-out.</span></div> : null}
          <form className="builder-form fleet-status-form" onSubmit={updateWeeklyDueDay}>
            <label>
              Weekly check due day
              <select
                key={`${selectedApparatus.id}-${selectedApparatus.weekly_due_day ?? "none"}`}
                name="weeklyDueDay"
                defaultValue={selectedApparatus.weekly_due_day ?? ""}
                disabled={normalize(selectedApparatus.status) === "outofservice"}
              >
                <option value="">No weekly check scheduled</option>
                <option value="0">Sunday</option>
                <option value="1">Monday</option>
                <option value="2">Tuesday</option>
                <option value="3">Wednesday</option>
                <option value="4">Thursday</option>
                <option value="5">Friday</option>
                <option value="6">Saturday</option>
              </select>
              <small>{normalize(selectedApparatus.status) === "outofservice" ? "Not needed while this apparatus is Out of Service." : "The weekly check appears in Duties and Live Operations on this day."}</small>
            </label>
            <button className="primary" disabled={busy === "weekly-due-day" || normalize(selectedApparatus.status) === "outofservice"}>
              {busy === "weekly-due-day" ? "Saving..." : "Save weekly due day"}
            </button>
          </form>
          </div>
        ) : null}
        {unlinkedUnits.length ? (
          <div className="builder-form identity-source-form">
            <label>
              Connected department apparatus
              <select
                value={effectiveSourceUnitId}
                onChange={(event) => setSourceUnitId(event.target.value)}
              >
                {unlinkedUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.unit_name || unit.call_sign || "Unnamed apparatus"}
                    {unit.call_sign ? ` - ${unit.call_sign}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="primary"
              type="button"
              onClick={() => void createApparatusFromSuite()}
              disabled={busy === "apparatus"}
            >
              {busy === "apparatus" ? "Saving..." : "Save apparatus to Inventory"}
            </button>
          </div>
        ) : suiteApparatus.length === 0 ? (
          <form className="builder-form apparatus-create-form" onSubmit={createStandaloneApparatus}>
            <label>Unit name<input id="apparatus-name" name="name" required placeholder="Example: Engine 1" /></label>
            <label>Apparatus type<input name="assetType" required placeholder="Engine, ambulance, truck..." /></label>
            <label>VIN<input name="vin" autoComplete="off" /></label>
            <label>Manufacturer<input name="manufacturer" /></label>
            <label>Model<input name="model" /></label>
            <label>Year<input name="year" type="number" min="1900" max="2100" /></label>
            <button className="primary" disabled={busy === "apparatus"}>
              {busy === "apparatus" ? "Saving..." : "Save apparatus"}
            </button>
          </form>
        ) : (
          <p>Every department apparatus has an Inventory record.</p>
        )}
        {selectedApparatus ? <InventoryVinProfile
          apparatus={selectedApparatus}
          onReload={() => onReload(effectiveApparatusId)}
          notify={notify}
        /> : null}
      </section>

      <section className="builder-section" hidden={builderStep !== "compartments"}>
        <div>
          <span className="eyebrow">2 - COMPARTMENTS</span>
          <h3>Create stable storage locations</h3>
          {!effectiveApparatusId ? (
            <p className="builder-prerequisite" role="status">
              Save the apparatus in Step 1 first. Every compartment must be attached to a saved unit.
            </p>
          ) : null}
        </div>
        <form className="builder-form" onSubmit={createCompartment}>
          <label>Compartment ID / label<input name="label" required placeholder="Compartment label" /></label>
          <label>
            Side
            <select name="side">
              <option>driver</option>
              <option>officer</option>
              <option>rear</option>
              <option>cab</option>
              <option>pump</option>
              <option>interior</option>
            </select>
          </label>
          <button
            className="primary"
            disabled={busy === "compartment"}
            onClick={(event) => {
              if (effectiveApparatusId) return;
              event.preventDefault();
              setError("Save the apparatus in Step 1 before adding a compartment.");
              window.document.getElementById("apparatus-name")?.focus();
            }}
          >
            {busy === "compartment"
              ? "Saving..."
              : effectiveApparatusId
                ? "Save compartment"
                : "Save apparatus first"}
          </button>
        </form>
        <div className="compartment-manager" aria-label="Saved compartments">
          {compartments.length ? compartments.map((item) => {
            const compartmentPhotos = photos.filter((photo) => photo.compartment_id === item.id);
            const closedPhoto = compartmentPhotos.find((photo) => photo.door_state === "closed");
            const openPhoto = compartmentPhotos.find((photo) => photo.door_state === "open");
            const editing = editingCompartmentId === item.id;
            return <article key={item.id}>
              {editing ? <form onSubmit={(event) => void updateCompartment(event, item.id)}>
                <label>Label<input name="label" defaultValue={item.label} required /></label>
                <label>Side<select name="side" defaultValue={item.side}>{["driver","officer","rear","cab","pump","interior"].map((side) => <option key={side}>{side}</option>)}</select></label>
                <label>Order<input name="sortOrder" type="number" min="0" defaultValue={item.sort_order} /></label>
                <div><button className="primary" disabled={busy === `compartment-${item.id}`}>{busy === `compartment-${item.id}` ? "Saving..." : "Save changes"}</button><button type="button" className="secondary" onClick={() => setEditingCompartmentId("")}>Cancel</button></div>
              </form> : <>
                <header><div><strong>{item.label}</strong><span>{titleCase(item.side)} · {[closedPhoto,openPhoto].filter(Boolean).length} of 2 required photos</span></div><b className={closedPhoto && openPhoto ? "complete" : "incomplete"}>{closedPhoto && openPhoto ? "PHOTO SET COMPLETE" : "PHOTOS NEEDED"}</b></header>
                <div className="compartment-photo-pair">
                  {([{"state":"closed","label":"Closed","photo":closedPhoto},{"state":"open","label":"Open","photo":openPhoto}] as const).map((slot) => <div className={slot.photo ? "saved" : "required"} key={slot.state}>
                    {slot.photo ? <Image src={slot.photo.url} alt={`${item.label} ${slot.label.toLowerCase()}`} width={240} height={150} unoptimized /> : <span>PHOTO REQUIRED</span>}
                    <strong>{slot.label} compartment</strong>
                    <button type="button" onClick={() => void openCamera("interior", slot.state, item.id)}>{slot.photo ? `Replace ${slot.label.toLowerCase()} photo` : `Take ${slot.label.toLowerCase()} photo`}</button>
                  </div>)}
                </div>
                <div className="compartment-actions"><button type="button" onClick={() => setEditingCompartmentId(item.id)}>Edit compartment</button><button type="button" className="danger" onClick={() => void deleteCompartment(item)} disabled={busy === `compartment-${item.id}`}>Delete compartment</button></div>
              </>}
            </article>;
          }) : <em>No compartments configured.</em>}
        </div>
      </section>

      <section className="builder-section" hidden={builderStep !== "photos"}>
        <div>
          <span className="eyebrow">3 - PHOTO CAPTURE</span>
          <h3>Capture matching closed and open views</h3>
          <p>On a phone or iPad, this opens the rear camera. Originals are preserved; replacements create a new version.</p>
        </div>
        <div className="required-photo-grid">
          {requiredPhotoViews.map(([key, state, label]) => {
            const photo = photos.find((item) => (
              item.view_key === key && item.door_state === state
            ));
            return (
              <button
                type="button"
                key={`${key}-${state}`}
                className={photo ? "captured" : ""}
                onClick={() => void openCamera(key, state)}
                aria-label={`Take ${label} photo with rear camera`}
              >
                <b>{photo ? "SAVED" : "PHOTO REQUIRED"}</b>
                <span>{label}</span>
                <small>{photo ? `v${photo.version_number} - ${photo.approval_status} - tap to replace` : "Tap to open camera"}</small>
              </button>
            );
          })}
        </div>
        <form ref={photoFormRef} className="builder-form photo-upload-form" onSubmit={uploadPhoto}>
          {photoFile && <div className="apparatus-photo-draft" role="status">
            {photoPreview && <Image src={photoPreview} alt="Unsaved apparatus photo preview" width={480} height={270} unoptimized />}
            <strong>Photo ready · not saved yet</strong><span>{titleCase(viewKey)} · {titleCase(doorState)}{photoCompartmentId ? ` · ${compartments.find(item => item.id === photoCompartmentId)?.label || 'Compartment'}` : ''}</span>
            <button type="button" className="secondary" onClick={() => { setPhotoFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}>Discard photo</button>
          </div>}
          <label>
            View
            <select value={viewKey} onChange={(event) => setViewKey(event.target.value)}>
              {["driver", "officer", "front", "rear", "cab", "pump", "roof", "interior", "spin"]
                .map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label>
            Door state
            <select value={doorState} onChange={(event) => setDoorState(event.target.value)}>
              <option value="closed">closed</option>
              <option value="open">open</option>
              <option value="not_applicable">not applicable</option>
            </select>
          </label>
          <label>
            Level
            <select value={viewLevel} onChange={(event) => setViewLevel(event.target.value)}>
              <option value="exterior">exterior</option>
              <option value="interior">interior / compartment</option>
              <option value="container">bag / kit</option>
              <option value="spin">full rotation frame</option>
            </select>
          </label>
          <label>
            Compartment
            <select value={photoCompartmentId} onChange={(event) => setPhotoCompartmentId(event.target.value)}>
              <option value="">Whole apparatus / exterior</option>
              {compartments.map((item) => <option key={item.id} value={item.id}>{item.label} - {item.side}</option>)}
            </select>
          </label>
          <label className="file-field">
            Choose existing apparatus photo
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              aria-label="Choose existing apparatus photo"
              onChange={(event) => setPhotoFile(event.target.files?.[0] || null)}
            />
            <small>
              {photoFile
                ? `${photoFile.name} ready to upload.`
                : "Use this only when selecting a photo already saved on the device."}
            </small>
          </label>
          <button
            type="button"
            className="secondary"
            disabled={!effectiveApparatusId}
            onClick={() => void openCamera()}
          >
            Open rear camera
          </button>
          <button
            className="primary"
            disabled={!effectiveApparatusId || !photoFile || busy === "photo"}
          >
            {busy === "photo" ? "Saving original..." : "Save photo for review"}
          </button>
        </form>
        <div className="photo-review-grid">
          {photos.map((photo) => (
            <article key={photo.id}>
              <Image
                src={photo.url}
                alt={`${photo.view_key} ${photo.door_state}`}
                width={640}
                height={420}
                unoptimized
              />
              <div>
                <b>{photo.view_key} - {photo.door_state}</b>
                <small>{photo.compartment_id ? compartments.find((item) => item.id === photo.compartment_id)?.label || "Saved compartment" : "Whole apparatus"} · Version {photo.version_number} - {photo.approval_status}</small>
                <div className="photo-review-actions">
                {photo.approval_status !== "approved" ? (
                  <button
                    onClick={() => void approvePhoto(photo.id)}
                    disabled={busy === photo.id}
                  >
                    Approve photo
                  </button>
                ) : null}
                  <button type="button" onClick={() => void openCamera(photo.view_key, photo.door_state, photo.compartment_id || "")}>Replace photo</button>
                  <button type="button" className="danger" onClick={() => void deletePhoto(photo)} disabled={busy === photo.id}>Remove photo</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="builder-section" hidden={builderStep !== "hotspots"}>
        <div>
          <span className="eyebrow">4 - HOTSPOTS</span>
          <h3>Connect a photograph to a saved compartment</h3>
          <p>Select an approved photo and compartment, then tap the storage area.</p>
        </div>
        <div className="builder-form">
          <label>
            Approved photo
            <select
              value={hotspotPhotoId}
              onChange={(event) => {
                setHotspotPhotoId(event.target.value);
                setPendingHotspot(null);
              }}
            >
              <option value="">Select photo</option>
              {approvedPhotos.map((photo) => (
                <option key={photo.id} value={photo.id}>
                  {photo.view_key} - {photo.door_state} - v{photo.version_number}
                </option>
              ))}
            </select>
          </label>
          <label>
            Compartment
            <select
              value={effectiveHotspotCompartmentId}
              onChange={(event) => {
                setHotspotCompartmentId(event.target.value);
                setPendingHotspot(null);
              }}
              disabled={!compartments.length}
            >
              {!compartments.length ? <option value="">No saved compartments</option> : null}
              {compartments.map((item) => (
                <option key={item.id} value={item.id}>{item.label} - {item.side}</option>
              ))}
            </select>
            <span>{compartments.length} saved compartment{compartments.length === 1 ? "" : "s"} available</span>
          </label>
        </div>
        {selectedHotspotPhoto ? (
          <button
            className="hotspot-builder-image"
            onClick={placeHotspot}
            type="button"
            aria-label="Place compartment hotspot"
          >
            <Image
              src={selectedHotspotPhoto.url}
              alt="Selected apparatus view for hotspot placement"
              width={900}
              height={600}
              unoptimized
            />
            {data.hotspots
              .filter((item) => item.photo_view_id === selectedHotspotPhoto.id)
              .map((item) => (
                <i
                  key={item.id}
                  style={{
                    left: `${item.x_basis_points / 100}%`,
                    top: `${item.y_basis_points / 100}%`,
                  }}
                >
                  {item.label}
                </i>
              ))}
            {pendingHotspot ? (
              <i
                className="pending"
                style={{
                  left: `${pendingHotspot.xBasisPoints / 100}%`,
                  top: `${pendingHotspot.yBasisPoints / 100}%`,
                }}
              >
                NEW
              </i>
            ) : null}
          </button>
        ) : (
          <div className="builder-photo-required">
            <b>APPROVED PHOTO REQUIRED</b>
            <span>Take or choose a photo, upload it, then approve it before placing hotspots.</span>
            <button
              type="button"
              className="primary"
              onClick={() => void openCamera()}
            >
              Take photo for hotspots
            </button>
          </div>
        )}
        <button
          type="button"
          className="primary hotspot-save"
          disabled={
            busy === "hotspot"
            || !selectedHotspotPhoto
            || !effectiveHotspotCompartmentId
            || !pendingHotspot
          }
          onClick={() => void saveHotspot()}
        >
          {busy === "hotspot" ? "Saving hotspot..." : "Save hotspot"}
        </button>
      </section>
      {cameraOpen ? <InventoryCapture title={`${titleCase(viewKey)} · ${titleCase(doorState)} photo`} mode="photo" onClose={closeCamera} onPhoto={file => {
        setPhotoFile(file); setBuilderStep('photos'); closeCamera();
        notify('Photo captured. Review the preview, then select Save photo for review.');
        requestAnimationFrame(() => photoFormRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
      }} /> : null}
    </div>
  );
}
