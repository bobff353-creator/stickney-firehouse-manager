"use client";

import { searchScore, searchExcerpt } from "./search-matching";
import { EmployeeAccountBadge, EmployeeAccountSetup, useEmployeeAccounts } from "./employee-account-setup";
import { employmentStatus } from "./employment-status";
/* eslint-disable @next/next/no-img-element -- direct static assets avoid runtime image-proxy failures for the department patch. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { portalNeedsPayroll } from "./portal-data-needs";
import { SaveStatus } from "./save-status";
import { payrollReviewIssues, type ReviewStaffing } from "./payroll-review";
import { timekeepingReview, validatePayrollReference, validatePayrollExportInputs } from './payroll-timekeeping-review';
import { PayrollTimekeepingPanel } from './payroll-timekeeping-panel';
import PayrollCorrections from "./payroll-corrections";
import PayrollSubmissions, { type SubmissionState } from "./payroll-submissions";
import { submittedPayrollReference, withApprovedAdjustments, submittedExportRows, adjustmentExportRows } from "./payroll-submission-export";
import TaskQueueReturn from './task-queue-return';
import {validQueueDate} from './task-queue-model';
import { portalPageFromSearch, portalPageLabel, portalPageUrl, type PortalPage, type PortalRecord } from "./portal-navigation";
import { featuredNavItems, portalToolGroups, portalNavigationForPermissions } from "./portal-menu-items";
import PortalToolDirectory from "./components/PortalToolDirectory";
import { confirmLeavingWork, useUnsavedWork } from "./use-unsaved-work";
import { WorkspaceViewMemory, restoreWorkspaceScroll } from "./workspace-view-state";
import { portalParentPage } from "./portal-navigation";
import { WorkspaceReturn } from "./portal-wayfinding";
import AdminTools from "./admin-tools";
import { inventoryAdminDestination } from "./admin-tasks";
import { portalWorkflows } from "./portal-workflows";
import { matchesWorkspace } from "./workspace-help";
import { portalConnectionState, readPortalJson } from "./portal-status";
const DailyLog = dynamic(() => import("./daily-log"), { loading: () => <ModuleLoading /> });
const CallbackReviews = dynamic(() => import("./callback-reviews"), { loading: () => <ModuleLoading /> });
const PayrollHolidayManager = dynamic(() => import("./payroll-holiday-manager"), { loading: () => <ModuleLoading /> });
const HolidayPolicy = dynamic(() => import("./holiday-policy"), { loading: () => <ModuleLoading /> });
const PhoneNumbers = dynamic(() => import("./phone-numbers"), { loading: () => <ModuleLoading /> });
const EmployeeDirectory = dynamic(() => import("./employee-directory"), { loading: () => <ModuleLoading /> });
import { usePermissions, refreshPermissions, permissionsChanged } from "./use-permissions";
const EmsDocuments = dynamic(() => import("./ems-documents"), { loading: () => <ModuleLoading /> });
const BoxCardsPage = dynamic(() => import("./resource-pages").then(module => module.BoxCardsPage), { loading: () => <ModuleLoading /> });
const PoliciesPage = dynamic(() => import("./resource-pages").then(module => module.PoliciesPage), { loading: () => <ModuleLoading /> });
const TodayDashboard = dynamic(() => import("./today-dashboard"), { loading: () => <ModuleLoading /> });
const MyAccount = dynamic(() => import("./my-account"), { loading: () => <ModuleLoading /> });
const EmployeeLocker = dynamic(() => import("./locker/employee-locker"), { loading: () => <ModuleLoading /> });
const CrewGroups = dynamic(() => import("./crew-groups"), { loading: () => <ModuleLoading /> });
import { crewCommands } from "./crew-commands";
import "./today-dashboard.css";
import ConfirmDialog from "./confirm-dialog";
import { RecordCredibility, type Revision } from "./record-credibility";
import OperationsBoard from "./operations-board";
import { CheckRepairProvider } from "./check-repair-dialog";
const ActivityTimeline = dynamic(() => import("./activity-timeline"), { loading: () => <ModuleLoading /> });
const TaskQueue = dynamic(() => import("./task-queue"), { loading: () => <ModuleLoading /> });
import SmartAlerts from "./smart-alerts";
const CommandCenter = dynamic(() => import("./command-center"), { loading: () => <ModuleLoading /> });
const DailyDuties = dynamic(() => import("./daily-duties"), { loading: () => <ModuleLoading /> });
import { compareEmployeeNames, employeeNameFromParts, formatEmployeeName, splitEmployeeName } from "./employee-names";
import { roundPayrollToCent } from "./payroll-rounding";
import { formatPhoneNumber } from "./phone-format";
import { ACTING_OFFICER_STIPEND_PER_HOUR, summarizePayroll } from "./payroll-calculation";
import PayrollPayBreakdown from "./payroll-pay-breakdown";
import { buildPayrollReference, payrollReferenceCsv } from "./payroll-reference-export";
import EmployeePayScale, { payScaleLabel } from "./employee-pay-scale";
const WorkDetails = dynamic(() => import("./work-details"), { loading: () => <ModuleLoading /> });
const ShiftBoard = dynamic(() => import("./scheduling/ui/workspace"), { loading: () => <ModuleLoading /> });
const StationScheduler = dynamic(() => import("./scheduler-workspace"), { loading: () => <ModuleLoading /> });
import { RequiredConfirmation } from './required-confirmation';
const PermissionSettings = dynamic(() => import("./permission-settings"), { loading: () => <ModuleLoading /> });
const FieldPreplans = dynamic(() => import("./arrival/workspace"), { loading: () => <ModuleLoading /> });
const CadIntegrationSettings = dynamic(() => import("./cad-integration-settings"), { loading: () => <ModuleLoading /> });
import Respond from "./respond";
const IncidentCommandBoard = dynamic(() => import("./incident-command-board"), { loading: () => <ModuleLoading /> });
const RespondDeviceSettingsPage = dynamic(() => import("./respond-device-settings"), { loading: () => <ModuleLoading /> });
const SystemHealth = dynamic(() => import("./system-health"), { loading: () => <ModuleLoading /> });
const RoadClosures = dynamic(() => import("./road-closures"), { loading: () => <ModuleLoading /> });
const FireInspectionsWorkspace = dynamic(() => import("./fire-inspections/workspace"), { loading: () => <ModuleLoading /> });
const DisciplinaryWorkspace = dynamic(() => import("./disciplinary/workspace"), { loading: () => <ModuleLoading /> });
const NerisWorkspace = dynamic(() => import("./neris/workspace"), { loading: () => <ModuleLoading /> });
const TrainingWorkspace = dynamic(() => import("./training/workspace"), { loading: () => <ModuleLoading /> });
const SafetyInspections = dynamic(() => import("./safety-inspections"), { loading: () => <ModuleLoading /> });
import { defaultRespondDeviceSettings, readRespondDeviceSettings, RESPOND_ALERT_DURATION_SECONDS, STICKNEY_BOARD_SECONDS, stickneyBoard, shouldOpenBoardRespondAlert, type RespondDeviceSettings } from "./respond-device";

type Category = "shift" | "drill" | "workDetail" | "callback" | "actingOfficer" | "holiday" | "dpw";
type PayScale = { id: string; label: string; regularRate: number; overtimeRate: number; holidayRate: number };
type PayRateHistory = PayScale & { payScaleId: string; effectiveDate: string; createdBy?: string; createdAt?: string };
type Employee = PayScale & {
  id: string; name: string; payScaleId: string; rank: string; active: number;
  employeeNumber?: string | null; startDate?: string | null; endDate?: string | null; dateOfBirth?: string | null;
  phone?: string | null; email?: string | null; secondaryEmail?: string | null; addressLine1?: string | null; city?: string | null;
  state?: string | null; postalCode?: string | null; employmentType?: string | null; isDpw?: number | boolean; driverStatus?: string | null; singleRole?: number | boolean; actingOfficerEligible?: number | boolean; scheduleSmsOptIn?: number | boolean; isAdmin?: number | boolean;
  emergencyName?: string | null; emergencyRelationship?: string | null; emergencyPhone?: string | null; photoUpdatedAt?: string | null; notes?: string | null;
};
type EmployeeForm = {
  id?: string; lastName: string; firstName: string; payScaleId: string; employeeNumber: string; startDate: string; endDate: string;
  dateOfBirth: string; phone: string; email: string; secondaryEmail: string; addressLine1: string; city: string; state: string;
  postalCode: string; employmentType: string; isDpw: boolean; driverStatus: string; singleRole: boolean; actingOfficerEligible: boolean; scheduleSmsOptIn: boolean; isAdmin: boolean; emergencyName: string; emergencyRelationship: string;
  emergencyPhone: string; notes: string;
};
type Entry = { id?: string; employeeId: string; workDate: string; category: Category; hours: number };
type PayrollData = {
  period: { startDate: string; endDate: string; status: "draft" | "reviewed" | "finalized"; createdBy?: string; createdAt?: string; updatedBy?: string; updatedAt?: string; finalizedBy?: string; finalizedAt?: string; revisions?: Revision[] };
  employees: Employee[];
  entries: Entry[];
  reviewStaffing?: ReviewStaffing[];
  payScales: PayScale[];
  rateHistory: PayRateHistory[];
  settings: { overtimeThreshold: number; actingOfficerPremium: number; dpwMultiplier: number };
  viewer: { email: string; isAdmin: boolean; canManageEmployees: boolean; canManagePayroll: boolean; employeeId: string | null; displayName: string };
};
type GlobalSearchItem = { id: string; type: "Employee" | "Contact" | "Policy" | "Box Card" | "Important Number" | "Preplan" | "Screen" | "Action" | "Hydrant" | "Equipment" | "Inspection" | "Training" | "Incident"; title: string; detail: string; page: NavItem; record?: PortalRecord };

function SearchResultButtons({ items, onNavigate, query = "" }: { items: GlobalSearchItem[]; query?: string; onNavigate: (page: NavItem, record?: PortalRecord) => void }) {
  return items.map(item => <button data-search-result key={item.id} onKeyDown={event => { if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return; event.preventDefault(); const controls=Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[data-search-result]')||[]); const index=controls.indexOf(event.currentTarget); controls[event.key==='Home'?0:event.key==='End'?controls.length-1:(index+(event.key==='ArrowDown'?1:-1)+controls.length)%controls.length]?.focus(); }} onClick={() => onNavigate(item.page, item.record)}><span className={`search-type ${item.type.toLowerCase().replace(" ", "-")}`}>{item.type}</span><strong>{item.title}</strong><small>{searchExcerpt(item.detail, query) || `Open ${item.page}`}</small><b aria-hidden="true"><Icon name="chevron" size={18}/></b></button>);
}
type IconName = "home" | "log" | "box" | "users" | "phone" | "payroll" | "clock" | "rates" | "document" | "holiday" | "settings" | "search" | "bell" | "menu" | "close" | "filter" | "export" | "back" | "next" | "save" | "warning" | "chevron";

type NavItem = PortalPage;
const adminNavItems: NavItem[] = ["Dashboard", "Command Center", "Operations Board", "Activity Timeline", "Respond", "Command Board", "Field Preplans", "Road Closures", "Safety Inspections", "Scheduling", "Payroll", "Work Details", "Daily Log", "Timesheets", "Callback Reviews", "My Timesheet", "Employees", "Disciplinary Reports", "Employee Contacts", "Policies", "Box Cards", "Holiday Policy", "EMS", "Daily Duties", "Inventory", "Phone Numbers", "Rates & Rules", "System Health", "Permissions", "CAD Integration", "Respond Device Modes", "Test View"];
const navIcons: Record<NavItem, IconName> = { "NERIS Reporting": "document", "Fire Inspections": "document", Training: "document", Dashboard: "home", "Command Center": "rates", "Operations Board": "log", "Activity Timeline": "clock", "Task Queue": "document", Respond: "log", "Command Board": "warning", "Field Preplans": "search", "Road Closures": "warning", "Safety Inspections": "document", Scheduling: "clock", Payroll: "payroll", "Work Details": "document", "Daily Log": "log", Timesheets: "clock", "Callback Reviews": "log", "My Account": "users", "My Timesheet": "clock", Employees: "users", "Disciplinary Reports": "document", "Employee Contacts": "phone", Policies: "document", "Box Cards": "box", "Holiday Policy": "holiday", EMS: "document", "Daily Duties": "clock", Inventory: "box", "Phone Numbers": "phone", "Rates & Rules": "rates", "System Health": "warning", Permissions: "settings", "CAD Integration": "settings", "Respond Device Modes": "settings", "Test View": "users" };
function navigationForViewer(_viewer: PayrollData["viewer"] | undefined, permissions: string[] | null, canTestMember = false) {
  return portalNavigationForPermissions(permissions, canTestMember);
}
const emptyEmployee: EmployeeForm = {
  lastName: "", firstName: "", payScaleId: "firefighter", employeeNumber: "", startDate: "", endDate: "", dateOfBirth: "",
  phone: "", email: "", secondaryEmail: "", addressLine1: "", city: "", state: "IL", postalCode: "", employmentType: "Part-time", isDpw: false, driverStatus: "", singleRole: false, actingOfficerEligible: false, scheduleSmsOptIn: false, isAdmin: false,
  emergencyName: "", emergencyRelationship: "", emergencyPhone: "", notes: "",
};
const categoryColumns: Array<{ key: Category; short: string; label: string }> = [
  { key: "shift", short: "Shift", label: "Shift" },
  { key: "drill", short: "Drill", label: "Drill" },
  { key: "workDetail", short: "Detail", label: "Work Detail" },
  { key: "callback", short: "Callback", label: "Call Back" },
  { key: "actingOfficer", short: "AO", label: "Acting Officer" },
  { key: "holiday", short: "Holiday", label: "Holiday" },
  { key: "dpw", short: "DPW", label: "DPW Assignment" },
];

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function currentPeriodStart() {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const day = today.getDate();
  if (day >= 26) return isoDate(year, month, 26);
  if (day >= 11) return isoDate(year, month, 11);
  const previous = new Date(year, month - 1, 26);
  return isoDate(previous.getFullYear(), previous.getMonth(), 26);
}

function shiftPeriod(start: string, direction: -1 | 1) {
  const date = new Date(`${start}T12:00:00`);
  const day = date.getDate();
  if (direction === 1) {
    if (day === 11) return isoDate(date.getFullYear(), date.getMonth(), 26);
    const next = new Date(date.getFullYear(), date.getMonth() + 1, 11);
    return isoDate(next.getFullYear(), next.getMonth(), 11);
  }
  if (day === 26) return isoDate(date.getFullYear(), date.getMonth(), 11);
  const previous = new Date(date.getFullYear(), date.getMonth() - 1, 26);
  return isoDate(previous.getFullYear(), previous.getMonth(), 26);
}

function listDates(start: string, end: string) {
  const dates: string[] = [];
  const cursor = new Date(`${start}T12:00:00`);
  const finish = new Date(`${end}T12:00:00`);
  while (cursor <= finish) {
    dates.push(isoDate(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function periodLabel(start: string, end: string) {
  const a = new Date(`${start}T12:00:00`);
  const b = new Date(`${end}T12:00:00`);
  const monthA = a.toLocaleDateString("en-US", { month: "long" });
  const monthB = b.toLocaleDateString("en-US", { month: "long" });
  return a.getMonth() === b.getMonth()
    ? `${monthA} ${a.getDate()}–${b.getDate()}, ${b.getFullYear()}`
    : `${monthA} ${a.getDate()}–${monthB} ${b.getDate()}, ${b.getFullYear()}`;
}

function dayLabel(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

const displayName = formatEmployeeName;

function formatMoney(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function safeNumber(value: string | number) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return <svg className="line-icon" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...common}>
    {name === "home" && <><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/></>}
    {name === "log" && <><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3h6v4H9zM9 11h6M9 15h6"/></>}
    {name === "box" && <><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="m4 7 0 10 8 4 8-4V7M12 11v10"/></>}
    {name === "users" && <><circle cx="9" cy="8" r="3"/><path d="M3.5 20v-2.5A4.5 4.5 0 0 1 8 13h2a4.5 4.5 0 0 1 4.5 4.5V20M16 5.5a3 3 0 0 1 0 5.8M17 13a4 4 0 0 1 3.5 4v3"/></>}
    {name === "phone" && <path d="M5 3h4l2 5-2.5 1.8a15 15 0 0 0 5.7 5.7L16 13l5 2v4c0 1.1-.9 2-2 2C10.2 21 3 13.8 3 5c0-1.1.9-2 2-2Z"/>}
    {name === "payroll" && <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h4M7 13h2M15 9v6M13 11h4M13 15h4"/></>}
    {name === "clock" && <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>}
    {name === "rates" && <><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></>}
    {name === "document" && <><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 12h6M9 16h6"/></>}
    {name === "holiday" && <><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/><circle cx="12" cy="12" r="3"/></>}
    {name === "settings" && <><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.4 1A7 7 0 0 0 15 6.2L14.7 3h-4L10 6.2a7 7 0 0 0-1.5.9l-2.4-1-2 3.4L6.1 11a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 1.5.9l.7 3.2h4l.3-3.2a7 7 0 0 0 1.5-.9l2.4 1 2-3.4-2-1.5c.1-.3.1-.7.1-1Z"/></>}
    {name === "search" && <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>}
    {name === "bell" && <><path d="M6 9a6 6 0 0 1 12 0c0 7 3 7 3 8H3c0-1 3-1 3-8M10 21h4"/></>}
    {name === "menu" && <path d="M4 7h16M4 12h16M4 17h16"/>}
    {name === "close" && <path d="m6 6 12 12M18 6 6 18"/>}
    {name === "filter" && <path d="M4 5h16l-6 7v6l-4 2v-8z"/>}
    {name === "export" && <><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 14v6h14v-6"/></>}
    {name === "back" && <path d="m15 5-7 7 7 7"/>}{name === "next" && <path d="m9 5 7 7-7 7"/>}
    {name === "save" && <path d="m5 12 4 4L19 6"/>}
    {name === "warning" && <><path d="M12 3 2.8 20h18.4L12 3Z"/><path d="M12 9v5M12 17h.01"/></>}
    {name === "chevron" && <path d="m9 7 5 5-5 5"/>}
  </svg>;
}

function ModuleLoading() {
  return <section className="content-card" role="status" aria-busy="true">Opening this tool… Your department records will load next.</section>;
}

function PortalSkeleton({ page }: { page: NavItem }) {
  const tableLike = ["Payroll", "Timesheets", "My Timesheet", "Employees", "Employee Contacts"].includes(page);
  return <div className="portal-skeleton" aria-label={`Loading ${page}`} aria-busy="true"><div className="skeleton-heading"><span/><strong/></div>{tableLike ? <><div className="skeleton-metrics">{[1,2,3,4].map((item) => <span key={item}/>)}</div><div className="skeleton-table"><i/><i/><i/><i/><i/></div></> : <><div className="skeleton-hero"/><div className="skeleton-cards">{[1,2,3].map((item) => <span key={item}/>)}</div></>}</div>;
}

export default function PayrollApp({
  accountEmail,
  department,
  onSignOut,
  initialPage = "Dashboard",
}: {
  accountEmail: string;
  department?: { id: string; name: string; slug: string; isolated: boolean };
  onSignOut: () => void;
  initialPage?: "Dashboard" | "Inventory";
}) {
  const departmentName = department?.name ?? 'Stickney Fire Department';
  const [activeNav, setActiveNav] = useState<NavItem>(initialPage);
  const [tvMode, setTvMode] = useState(false);
  const [routeReady, setRouteReady] = useState(false);
  const [periodStart, setPeriodStart] = useState(currentPeriodStart);
  const [data, setData] = useState<PayrollData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [inventoryError, setInventoryError] = useState("");
  const [openingInventory, setOpeningInventory] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [timesheetDay, setTimesheetDay] = useState("");
  const [allTimesheetDays, setAllTimesheetDays] = useState(false);
  const [savingCells, setSavingCells] = useState<Set<string>>(new Set());
  const savingCellIds = useRef(new Set<string>());
  const originalCellValues = useRef(new Map<string, number>());
  const [dirtyCellCount, setDirtyCellCount] = useState(0);
  const [failedCells, setFailedCells] = useState<Record<string, { hours: number; message: string }>>({});
  const [toast, setToast] = useState("");
  const [rulesDraft, setRulesDraft] = useState<PayrollData["settings"] | null>(null);
  const [scaleDraft, setScaleDraft] = useState<PayScale[]>([]);
  const [rulesSaving, setRulesSaving] = useState(false);
  const rulesSaveInFlight = useRef(false);
  const [rulesSaveError, setRulesSaveError] = useState("");
  const [rateEffectiveDate, setRateEffectiveDate] = useState(currentPeriodStart);
  const [employeeRateContext, setEmployeeRateContext] = useState<{ name: string; scaleId: string } | null>(null);
  const [employeeDraft, setEmployeeDraft] = useState<EmployeeForm>(emptyEmployee);
  const [profileOpen, setProfileOpen] = useState(false);
  const employeeAccounts = useEmployeeAccounts(activeNav === "Employees");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeeSaving, setEmployeeSaving] = useState(false);
  const [employeeSaveError, setEmployeeSaveError] = useState("");
  const [employeeBaseline, setEmployeeBaseline] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const [workspaceTrail, setWorkspaceTrail] = useState<Array<{ page: NavItem; record: PortalRecord; search: string; scroll: number }>>([]);
  const restoreScrollRef = useRef<(() => void) | null>(null);
  const [navigationNotice, setNavigationNotice] = useState("");
  const [adminSaveNotice, setAdminSaveNotice] = useState("");
  const [permissionSelection, setPermissionSelection] = useState<{ editor: "rank" | "member"; rank: string; employeeId: string; search: string; group: string }>({ editor: "rank", rank: "", employeeId: "", search: "", group: "" });
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const mobileMenuTrigger = useRef<HTMLButtonElement | null>(null);
  const mobileMenuClose = useRef<HTMLButtonElement>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [searchCategory, setSearchCategory] = useState("All");
  const [sharedSearchItems, setSharedSearchItems] = useState<GlobalSearchItem[]>([]);
  const [operationalSearchItems,setOperationalSearchItems]=useState<GlobalSearchItem[]>([]);
  const [operationalSearchLimited,setOperationalSearchLimited]=useState(false);
  const [operationalSearchBusy,setOperationalSearchBusy]=useState(false);
  const [operationalSearchError,setOperationalSearchError]=useState("");
  const [operationalSearchRetry,setOperationalSearchRetry]=useState(0);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchError, setGlobalSearchError] = useState("");
  const searchDialogRef = useRef<HTMLElement>(null);
  const searchTriggerRef = useRef<HTMLElement | null>(null);
  const lastPageUrlRef = useRef("");
  const pushSettingsButton = useRef<HTMLButtonElement>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [finalizeConfirmOpen, setFinalizeConfirmOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [exportingPayroll, setExportingPayroll] = useState(false);
  const payrollExportInFlight = useRef(false);
  const [submissionState, setSubmissionState] = useState<{ period: string; state: SubmissionState } | null>(null);
  const handleSubmissionSaved = useCallback((period: string, state: SubmissionState) => setSubmissionState({ period, state }), []);
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState(false);
  const [invitingEmail, setInvitingEmail] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [employeePhotoFile, setEmployeePhotoFile] = useState<File | null>(null);
  const [employeePhotoPreview, setEmployeePhotoPreview] = useState("");
  const [removeEmployeePhoto, setRemoveEmployeePhoto] = useState(false);
  const [previewMember, setTestMember] = useState<{ id: string; name: string; rank: string; effectivePermissions: string[] } | null>(null);
  const access = usePermissions();
  const testMember = access.verified && access.canTestMember ? previewMember : null;
  const viewerPermissions = useMemo(() => access.verified ? access.permissions : [], [access.verified,access.permissions]);
  const confirmationCleared = access.confirmation?.required === false;
  const [respondDeviceSettings, setRespondDeviceSettings] = useState<RespondDeviceSettings>(defaultRespondDeviceSettings);
  const [respondAlertCallId, setRespondAlertCallId] = useState("");
  const stationBoard = stickneyBoard(department?.id);
  const alertDuration = stationBoard ? STICKNEY_BOARD_SECONDS : RESPOND_ALERT_DURATION_SECONDS;
  const [respondAlertSeconds, setRespondAlertSeconds] = useState<number>(alertDuration);
  const employeeDirty = profileOpen && (JSON.stringify(employeeDraft) !== employeeBaseline || Boolean(employeePhotoFile) || removeEmployeePhoto);
  useUnsavedWork(employeeDirty, employeeSaving);
  const rulesDirty = Boolean(data && rulesDraft && (JSON.stringify(rulesDraft) !== JSON.stringify(data.settings) || JSON.stringify(scaleDraft) !== JSON.stringify(data.payScales)));
  useUnsavedWork(activeNav === "Rates & Rules" && rulesDirty, rulesSaving);

  const payrollLoadRequest = useRef(0);
  const loadPayroll = useCallback(async (start: string) => {
    if (savingCellIds.current.size || originalCellValues.current.size) return;
    const request = ++payrollLoadRequest.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/payroll?period=${start}`);
      const payload = await response.json() as PayrollData & { error?: string };
      if (request !== payrollLoadRequest.current) return;
      if (!response.ok) throw new Error(payload.error || "Unable to load payroll");
      if (savingCellIds.current.size || originalCellValues.current.size) return;
      setData(payload);
      setRulesDraft(payload.settings);
      setScaleDraft(payload.payScales);
      setRateEffectiveDate(start);
      setLastSynced(new Date());
      setSelectedEmployeeId((current) => current || payload.employees[0]?.id || "");


    } catch (caught) {
      if (request !== payrollLoadRequest.current) return;
      setError(caught instanceof Error ? caught.message : "Unable to load payroll");
    } finally {
      if (request === payrollLoadRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const update = () => setIsOnline(window.navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRouteReady(true);
      const settings = readRespondDeviceSettings(window.localStorage);
      setRespondDeviceSettings(settings);
      const params = new URLSearchParams(window.location.search);
      const requestedDisplay = params.get("display");
      if (requestedDisplay === "portal") window.localStorage.removeItem("stickney-operations-tv-mode");
      if (requestedDisplay === "tv" || (requestedDisplay !== "portal" && window.localStorage.getItem("stickney-operations-tv-mode") === "true")) {
        setActiveNav("Operations Board");
        setTvMode(true);
        if (requestedDisplay !== "tv") {
          params.set("display", "tv");
          window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}${window.location.hash}`);
        }
        window.dispatchEvent(new CustomEvent("firehouse:tv-mode", { detail: { enabled: true } }));
        return;
      }
      const requestedPage = portalPageFromSearch(window.location.search);
      if (requestedPage) {
        setActiveNav(requestedPage);
        setEmployeeSearch(params.get("query") || "");
        return;
      }
      if (settings.mode === "apparatus") setActiveNav("Respond");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!respondAlertCallId) return;
    const deadline = Date.now() + alertDuration * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRespondAlertSeconds(remaining);
      if (!remaining) setRespondAlertCallId("");
    }, 1000);
    return () => window.clearInterval(timer);
  }, [respondAlertCallId, alertDuration]);

  const canLoadPayroll = routeReady && access.verified && confirmationCleared && portalNeedsPayroll(activeNav) && navigationForViewer(undefined, viewerPermissions).includes(activeNav);
  useEffect(() => {
    if (!canLoadPayroll) return;
    const timer = window.setTimeout(() => { void loadPayroll(periodStart); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPayroll, periodStart, canLoadPayroll]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const openGlobalSearch = useCallback(async () => {
    searchTriggerRef.current = document.activeElement as HTMLElement;
    setGlobalSearchOpen(true);
    setSearchCategory("All");
    if (globalSearchLoading) return;
    setGlobalSearchLoading(true);
    setGlobalSearchError("");
    try {
      const searchableScreens = testMember
        ? adminNavItems.filter((item) => item !== "Training" && (portalNavigationForPermissions(testMember.effectivePermissions).includes(item)))
        : navigationForViewer(data?.viewer, viewerPermissions, access.canTestMember);
      const sources = [
        { url: "/api/employee-directory?contacts=1", page: "Employee Contacts" }, { url: "/api/resources?type=policy", page: "Policies" }, { url: "/api/resources?type=boxCard", page: "Box Cards" },
        { url: "/api/phone-numbers", page: "Phone Numbers" }, { url: "/api/field-preplans", page: "Field Preplans" },
      ];
      type SearchPayload = { employees?: Array<Record<string,string>>; items?: Array<Record<string,string>>; numbers?: Array<Record<string,string>>; preplans?: Array<Record<string,string>> };
      const results = await Promise.allSettled(sources.map(source => searchableScreens.includes(source.page as NavItem)
        ? readPortalJson<SearchPayload>(source.url, "Search source unavailable") : Promise.resolve({} as SearchPayload)));
      const [directory, policies, boxCards, numbers, preplans] = results.map(result => result.status === "fulfilled" ? result.value : {} as SearchPayload);
      if (results.some(result => result.status === "rejected")) setGlobalSearchError("Some records could not be loaded. Screen shortcuts and available results still work.");
      setSharedSearchItems([
        ...(directory.employees ?? []).map(item=>({id:`contact-${item.id}`,type:'Contact' as const,title:displayName(item.name),detail:[item.rank,item.phone,item.email].filter(Boolean).join(' · '),page:'Employee Contacts' as const,record:{query:item.name}})),
        ...(policies.items ?? []).map((item) => ({ id: `policy-${item.id}`, type: "Policy" as const, title: item.title, detail: [item.policyNumber, item.category, item.body].filter(Boolean).join(" · "), page: "Policies" as const, record: { policy: item.id } })),
        ...(boxCards.items ?? []).map((item) => ({ id: `box-${item.id}`, type: "Box Card" as const, title: item.title, detail: [item.boxNumber, item.address, item.accessNotes, item.details].filter(Boolean).join(" · "), page: "Box Cards" as const, record: { boxCard: item.id } })),
        ...(numbers.numbers ?? []).map((item) => ({ id: `phone-${item.id}`, type: "Important Number" as const, title: item.name, detail: [item.emergencyNumber, item.nonEmergencyNumber, item.notes].filter(Boolean).join(" · "), page: "Phone Numbers" as const, record: { query: item.name } })),
        ...(preplans.preplans ?? []).map((item) => ({ id: `preplan-${item.id}`, type: "Preplan" as const, title: item.businessName || item.address, detail: [item.address, item.status].filter(Boolean).join(" · "), page: "Field Preplans" as const, record: { preplan: item.id } })),
      ]);
    } catch { setGlobalSearchError("Record search is unavailable. You can still open a screen below."); }
    finally { setGlobalSearchLoading(false); }
  }, [access.canTestMember, data, globalSearchLoading, testMember, viewerPermissions]);

  useEffect(() => {
    if (!globalSearchOpen) return;
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = searchDialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,a[href]');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", trapFocus);
    return () => { window.removeEventListener("keydown", trapFocus); searchTriggerRef.current?.focus(); };
  }, [globalSearchOpen]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        void openGlobalSearch();
      } else if (event.key === "Escape") {
        setGlobalSearchOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [openGlobalSearch]);

  const entryValue = useCallback((employeeId: string, workDate: string, category: Category) => {
    return data?.entries.find((entry) => entry.employeeId === employeeId && entry.workDate === workDate && entry.category === category)?.hours ?? 0;
  }, [data]);

  const summaryFor = useCallback((employee: Employee) => {
    if (!data) return { ...summarizePayroll(employee, [], { overtimeThreshold: 0, actingOfficerPremium: 0, dpwMultiplier: 1.5 }), status: "Not started" as const, issues: [] as string[] };
    const employeeEntries = data.entries.filter((entry) => entry.employeeId === employee.id);
    const calculation = summarizePayroll(employee, employeeEntries, data.settings);
    const issues = payrollReviewIssues(employeeEntries, (data.reviewStaffing || []).filter(row => row.employeeId === employee.id), { from: data.period.startDate, through: data.period.endDate });
    const status = issues.length ? "Review" as const : employeeEntries.length === 0 ? "Not started" as const : "Entered" as const;
    return { ...calculation, status, issues };
  }, [data]);

  const payrollEmployees = useMemo(() => (data?.employees ?? []).filter((employee) => {
    if (!data) return false;
    const started = !employee.startDate || employee.startDate <= data.period.endDate;
    const notEnded = !employee.endDate || employee.endDate >= data.period.startDate;
    return started && notEnded;
  }), [data]);
  const employeeSummaries = useMemo(() => payrollEmployees.map((employee) => ({ employee, ...summaryFor(employee) })), [payrollEmployees, summaryFor]);
  const timekeepingFlags = useMemo(() => data ? timekeepingReview(payrollEmployees, data.entries, data.reviewStaffing || [], data.period.startDate, data.period.endDate) : [], [data, payrollEmployees]);
  const reviewCount = employeeSummaries.filter((row) => row.status === "Review").length;
  const readyCount = employeeSummaries.filter((row) => row.status === "Entered").length;
  const grossPayroll = employeeSummaries.reduce((sum, row) => sum + row.gross, 0);
  const ownTimesheetEmployeeId = testMember?.id ?? data?.viewer.employeeId;
  const activeEmployeeId = activeNav === "My Timesheet" ? ownTimesheetEmployeeId : selectedEmployeeId;
  const selectedEmployee = payrollEmployees.find((employee) => employee.id === activeEmployeeId) ?? (activeNav === "My Timesheet" ? undefined : payrollEmployees[0]);
  const selectedSummary = selectedEmployee ? summaryFor(selectedEmployee) : null;

  const filteredRows = useMemo(() => employeeSummaries.filter((row) => {
    const matchesSearch = row.employee.name.toLowerCase().includes(search.toLowerCase()) || row.employee.rank.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === "all" || row.status.toLowerCase().replace(" ", "-") === statusFilter;
    return matchesSearch && matchesStatus;
  }), [employeeSummaries, search, statusFilter]);

  useEffect(()=>{
    const controller=new AbortController();
    setOperationalSearchItems([]);setOperationalSearchLimited(false);setOperationalSearchError('');setOperationalSearchBusy(false);
    const term=globalSearch.trim();
    if(!globalSearchOpen||term.length<2||testMember)return()=>controller.abort();
    const timer=window.setTimeout(()=>{
      setOperationalSearchBusy(true);
      void fetch(`/api/portal-search?q=${encodeURIComponent(term)}`,{cache:'no-store',signal:controller.signal}).then(async response=>{
        const result=await response.json() as {items?:GlobalSearchItem[];unavailable?:string[];limited?:string[];error?:string};
        if(!response.ok)throw Error(result.error||'Operational search unavailable.');
        if(controller.signal.aborted)return;
        setOperationalSearchItems(Array.isArray(result.items)?result.items:[]);setOperationalSearchLimited(Boolean(result.limited?.length));
        if(result.unavailable?.length)setOperationalSearchError('Some permitted operational records could not be searched. Other results remain available.');
      }).catch(()=>{if(!controller.signal.aborted)setOperationalSearchError('Operational search unavailable. Retry your search; screen shortcuts still work.');}).finally(()=>{if(!controller.signal.aborted)setOperationalSearchBusy(false);});
    },250);
    return()=>{controller.abort();window.clearTimeout(timer);};
  },[globalSearch,globalSearchOpen,testMember,viewerPermissions,operationalSearchRetry]);

  const globalSearchResults = useMemo(() => {
    const permittedPages = testMember ? adminNavItems.filter(page => page !== "Training" && (portalNavigationForPermissions(testMember.effectivePermissions).includes(page))) : portalNavigationForPermissions(viewerPermissions, access.canTestMember);
    const screens: GlobalSearchItem[] = [
      ...crewCommands(permittedPages, testMember?.effectivePermissions ?? viewerPermissions).map(command => ({ id: `action-${command.id}`, type: "Action" as const, title: command.title, detail: command.detail, page: command.page, record: command.record })),
      ...permittedPages.map(page => ({ id: `screen-${page}`, type: "Screen" as const, title: portalPageLabel(page), detail: portalWorkflows[page].purpose, page })),
    ];
    const employeeItems: GlobalSearchItem[] = (data?.employees ?? []).flatMap((employee) => [
      ...(data?.viewer.isAdmin ? [{ id: `employee-${employee.id}`, type: "Employee" as const, title: displayName(employee.name), detail: [employee.rank, employee.employeeNumber, employee.driverStatus].filter(Boolean).join(" · "), page: "Employees" as const, record: { query: employee.name } }] : []),
      { id: `contact-${employee.id}`, type: "Contact" as const, title: displayName(employee.name), detail: [employee.phone, employee.rank, employee.driverStatus].filter(Boolean).join(" · "), page: "Employee Contacts" as const, record: { query: employee.name } },
    ]);
    const term = globalSearch.trim().toLowerCase();
    if (!term) {
      const destinations = screens.filter((item, index) =>
        item.record || screens.findIndex(other => !other.record && other.page === item.page) === index
      );
      return searchCategory === "All" || searchCategory === "Tools" ? destinations.slice(0, 12) : [];
    }
    const ranked = [...operationalSearchItems, ...screens, ...employeeItems, ...sharedSearchItems].filter(item => permittedPages.includes(item.page)).map(item => ({item, score: searchScore(item.title,item.detail,term,item.type) || (operationalSearchItems.includes(item) ? 20 : item.type==='Screen' && matchesWorkspace(item.page,term) ? 30 : 0)})).filter(result => result.score>0).sort((a,b)=>b.score-a.score || a.item.title.localeCompare(b.item.title) || a.item.id.localeCompare(b.item.id));
    // Prefer the highest-ranked label for a destination. Keep record and setup links distinct.
    const unique: GlobalSearchItem[] = [];
    const seen = new Set<string>();
    for (const { item } of ranked) {
      const key = item.type === "Screen" || item.type === "Action"
        ? JSON.stringify([item.page, item.record]) : item.id;
      if (!seen.has(key)) { seen.add(key); unique.push(item); }
    }
    return unique.filter(item => searchCategory==='All' || (searchCategory==='People' ? ['Employee','Contact'].includes(item.type) : searchCategory==='Tools' ? ['Screen','Action'].includes(item.type) : searchCategory==='Reports' ? ['Inspection','Training','Incident'].includes(item.type) : searchCategory==='Properties' ? ['Preplan','Hydrant','Box Card'].includes(item.type) : searchCategory==='Equipment' ? item.type==='Equipment' : ['Policy','Important Number'].includes(item.type))).slice(0,30);
  }, [access.canTestMember, data?.employees, data?.viewer, globalSearch, sharedSearchItems, operationalSearchItems, searchCategory, testMember, viewerPermissions]);

  async function post(payload: Record<string, unknown>) {
    const response = await fetch("/api/payroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const result = await response.json() as { error?: string; id?: string; openedShifts?: number };
    if (!response.ok) throw new Error(result.error || "Unable to save");
    return result;
  }

  function changeEntry(employeeId: string, workDate: string, category: Category, hours: number) {
    const cell = `${employeeId}-${workDate}-${category}`;
    if (savingCellIds.current.has(cell)) return;
    if (!originalCellValues.current.has(cell)) originalCellValues.current.set(cell, entryValue(employeeId, workDate, category));
    setDirtyCellCount(originalCellValues.current.size);
    setData((current) => {
      if (!current) return current;
      const remaining = current.entries.filter((entry) => !(entry.employeeId === employeeId && entry.workDate === workDate && entry.category === category));
      return { ...current, entries: hours > 0 ? [...remaining, { employeeId, workDate, category, hours }] : remaining };
    });
  }

  async function saveEntry(employeeId: string, workDate: string, category: Category, hours: number) {
    const cell = `${employeeId}-${workDate}-${category}`;
    if (savingCellIds.current.has(cell)) return;
    savingCellIds.current.add(cell);
    const original = originalCellValues.current.get(cell) ?? entryValue(employeeId, workDate, category);
    setSavingCells((current) => new Set(current).add(cell));
    try {
      await post({ action: "saveEntry", periodStart, employeeId, workDate, category, hours });
      setData((current) => current?.period.startDate === periodStart ? { ...current, entries: [...current.entries.filter((entry) => !(entry.employeeId === employeeId && entry.workDate === workDate && entry.category === category)), { employeeId, workDate, category, hours }] } : current);
      setFailedCells((current) => { const next = { ...current }; delete next[cell]; return next; });
      setLastSynced(new Date());
      setToast("Hours saved");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Unable to save hours";
      setData((current) => current?.period.startDate === periodStart ? { ...current, entries: [...current.entries.filter((entry) => !(entry.employeeId === employeeId && entry.workDate === workDate && entry.category === category)), { employeeId, workDate, category, hours: original }] } : current);
      setFailedCells((current) => ({ ...current, [cell]: { hours, message } }));
      setToast("Hours not confirmed. The last loaded value has been restored; review the highlighted cell.");
    } finally {
      savingCellIds.current.delete(cell);
      originalCellValues.current.delete(cell);
      setDirtyCellCount(originalCellValues.current.size);
      setSavingCells((current) => { const next = new Set(current); next.delete(cell); return next; });
    }
  }

  function openTimesheet(employeeId?: string) {
    if (employeeId) setSelectedEmployeeId(employeeId);
    navigate("Timesheets");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function exportPayroll(format: "xlsx" | "csv") {
    if (!data || payrollExportInFlight.current) return;
    if (loading || data.period.startDate !== periodStart || savingCellIds.current.size || originalCellValues.current.size || Object.keys(failedCells).length) {
      setError("Finish loading and resolve unsaved hours before exporting payroll.");
      return;
    }
    payrollExportInFlight.current = true;
    setExportingPayroll(true);
    try {
      const response = await fetch(`/api/payroll-submissions?period=${data.period.startDate}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
      const delivery: SubmissionState & { error?: string } = await response.json();
      if (!response.ok) throw new Error(delivery.error || "Unable to verify submitted payroll.");
      let exportData = data;
      if (!delivery.submission) {
        const freshResponse = await fetch(`/api/payroll?period=${data.period.startDate}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        const fresh = await freshResponse.json() as PayrollData & { error?: string };
        if (!freshResponse.ok || fresh.period?.startDate !== data.period.startDate || fresh.period?.endDate !== data.period.endDate || !fresh.viewer?.canManagePayroll) throw new Error(fresh.error || 'Current payroll could not be confirmed. Retry before exporting.');
        exportData = fresh;
      }
      const exportMembers = exportData.employees.filter(employee => (!employee.startDate || employee.startDate <= exportData.period.endDate) && (!employee.endDate || employee.endDate >= exportData.period.startDate));
      if (!delivery.submission) validatePayrollExportInputs(exportMembers, exportData.entries, exportData.settings, exportData.period.startDate, exportData.period.endDate);
      const report = delivery.submission ? submittedPayrollReference(delivery.submission.document) : withApprovedAdjustments(buildPayrollReference(exportData.period, exportMembers.map(employee => ({
        employee,
        entries: exportData.entries.filter(entry => entry.employeeId === employee.id),
      })), exportData.settings), delivery.incoming);
      const detailRows = delivery.submission ? submittedExportRows(delivery.submission.document) : adjustmentExportRows(delivery.incoming);
      validatePayrollReference(report);
      const filename = `Stickney-${delivery.submission ? "Submitted-" : ""}Payroll-${data.period.startDate}-to-${data.period.endDate}.${format}`;
      let blob: Blob;
      if (format === "xlsx") {
        const { payrollExcelBytes } = await import("./payroll-excel");
        blob = new Blob([await payrollExcelBytes(report, detailRows)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      } else {
        blob = new Blob([payrollReferenceCsv(report)], { type: "text/csv;charset=utf-8" });
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setToast(`${format === "xlsx" ? "Excel" : "CSV"} download started · ${delivery.submission ? "fixed submitted copy" : `${report.employeeCount} employees`}`);
    } catch (caught) {
      setError(caught instanceof Error ? `Payroll export failed: ${caught.message}` : "Payroll export failed. Try again.");
    } finally {
      payrollExportInFlight.current = false;
      setExportingPayroll(false);
    }
  }

  async function setPeriodStatus(status: PayrollData["period"]["status"]) {
    if (savingCellIds.current.size || originalCellValues.current.size || Object.keys(failedCells).length) {
      setError("Resolve unsaved hours before reviewing or finalizing payroll.");
      return;
    }
    await post({ action: "setPeriodStatus", periodStart, status });
    setData((current) => current ? { ...current, period: { ...current.period, status } } : current);
    setLastSynced(new Date());
    setToast(status === "finalized" ? "Payroll finalized" : "Status updated");
  }

  async function finalizePayroll() {
    setFinalizing(true);
    try { await setPeriodStatus("finalized"); setFinalizeConfirmOpen(false); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to finalize payroll"); }
    finally { setFinalizing(false); }
  }

  async function saveRules() {
    if (!rulesDraft || rulesSaveInFlight.current) return;
    rulesSaveInFlight.current = true;
    setRulesSaving(true);
    setRulesSaveError("");
    try {
      await post({ action: "saveRules", ...rulesDraft, effectiveDate: rateEffectiveDate, payScales: scaleDraft });
      setData(current => current ? { ...current, settings: rulesDraft, payScales: scaleDraft } : current);
      await loadPayroll(periodStart);
      setToast(`Rates saved effective ${rateEffectiveDate}`);
    } catch (caught) { setRulesSaveError(caught instanceof Error ? caught.message : "Unable to save rules"); }
    finally { rulesSaveInFlight.current = false; setRulesSaving(false); }
  }

  function changeRateEffectiveDate(value: string) {
    if (rulesDirty && !confirmLeavingWork()) return;
    setRateEffectiveDate(value);
    if (!data) return;
    setScaleDraft(data.payScales.map((scale) => {
      const rate = data.rateHistory.find((item) => item.payScaleId === scale.id && item.effectiveDate <= value);
      return rate ? { id: scale.id, label: scale.label, regularRate: rate.regularRate, overtimeRate: rate.overtimeRate, holidayRate: rate.holidayRate } : scale;
    }));
  }

  function changeBaseRate(index: number, value: number) {
    const calculated = roundPayrollToCent(value * 1.5);
    setScaleDraft((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, regularRate: value, overtimeRate: calculated, holidayRate: calculated } : item));
  }

  function editEmployee(employee?: Employee) {
    if (!confirmLeavingWork()) return;
    setEmployeeSaveError("");
    setEmployeePhotoFile(null);
    setRemoveEmployeePhoto(false);
    if (!employee) {
      setEmployeeDraft(emptyEmployee);
      setEmployeeBaseline(JSON.stringify(emptyEmployee));
      setEmployeePhotoPreview("");
    } else {
      const nextDraft: EmployeeForm = {
        id: employee.id, ...splitEmployeeName(employee.name), payScaleId: employee.payScaleId, employeeNumber: employee.employeeNumber ?? "",
        startDate: employee.startDate ?? "", endDate: employee.endDate ?? "", dateOfBirth: employee.dateOfBirth ?? "",
        phone: formatPhoneNumber(employee.phone), email: employee.email ?? "", secondaryEmail: employee.secondaryEmail ?? "", addressLine1: employee.addressLine1 ?? "",
        city: employee.city ?? "", state: employee.state ?? "IL", postalCode: employee.postalCode ?? "",
        employmentType: employee.employmentType ?? "Part-time", isDpw: Boolean(employee.isDpw), driverStatus: employee.driverStatus ?? "", singleRole: Boolean(employee.singleRole), actingOfficerEligible: Boolean(employee.actingOfficerEligible), scheduleSmsOptIn: Boolean(employee.scheduleSmsOptIn), isAdmin: Boolean(employee.isAdmin), emergencyName: employee.emergencyName ?? "",
        emergencyRelationship: employee.emergencyRelationship ?? "", emergencyPhone: formatPhoneNumber(employee.emergencyPhone), notes: employee.notes ?? "",
      };
      setEmployeeDraft(nextDraft);
      setEmployeeBaseline(JSON.stringify(nextDraft));
      setEmployeePhotoPreview(employee.photoUpdatedAt ? `/api/employee-photo/${employee.id}?v=${encodeURIComponent(employee.photoUpdatedAt)}` : "");
    }
    setProfileOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveEmployeeProfile(event: React.FormEvent) {
    event.preventDefault();
    if (employeeSaving) return;
    setEmployeeSaving(true);
    setEmployeeSaveError("");
    let recordSaved = false;
    try {
      const result = await post({ action: "saveEmployee", ...employeeDraft, name: employeeNameFromParts(employeeDraft.lastName, employeeDraft.firstName) });
      const employeeId = result.id || employeeDraft.id;
      if (!employeeId) throw new Error("The employee record was saved without an ID.");
      recordSaved = true;
      // Keep the saved ID if a subsequent photo request fails; retry must not add another employee.
      setEmployeeDraft(current => ({ ...current, id: employeeId }));
      if (removeEmployeePhoto && employeeDraft.id) {
        const response = await fetch(`/api/employee-photo/${employeeDraft.id}`, { method: "DELETE" });
        const payload = await response.json() as { error?: string };
        if (!response.ok) throw new Error(payload.error || "Unable to remove employee photo");
      }
      if (employeePhotoFile) {
        const form = new FormData();
        form.set("photo", employeePhotoFile);
        const response = await fetch(`/api/employee-photo/${employeeId}`, { method: "POST", body: form });
        const payload = await response.json() as { error?: string };
        if (!response.ok) throw new Error(payload.error || "Unable to upload employee photo");
      }
      setEmployeeDraft(emptyEmployee);
      setEmployeePhotoFile(null);
      setEmployeePhotoPreview("");
      setRemoveEmployeePhoto(false);
      setProfileOpen(false);
      await loadPayroll(periodStart);
      const savedMessage = employeeDraft.id ? "Employee information updated" : "Employee added";
      const opened = result.openedShifts;
      setToast(opened ? `${savedMessage}. ${opened} future ${opened === 1 ? "position is" : "positions are"} now open in Schedule.` : savedMessage);
    } catch (caught) { setEmployeeSaveError(`${recordSaved ? "Employee details saved, but the photo change was not completed. " : "Employee not saved. "}${caught instanceof Error ? caught.message : "Unable to save employee"} Your edits remain here; retry when ready.`); }
    finally { setEmployeeSaving(false); if (recordSaved) void permissionsChanged(); }
  }

  function closeEmployeeEditor() {
    if (!confirmLeavingWork()) return;
    setProfileOpen(false);
    setEmployeeSaveError("");
  }

  async function markPayrollReviewed() {
    if (reviewSaving) return;
    setReviewSaving(true);
    try { await setPeriodStatus("reviewed"); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Review status was not saved. Retry when ready."); }
    finally { setReviewSaving(false); }
  }

  async function sendEmployeeInvite(employee: Employee) {
    const email = employee.email?.trim().toLowerCase() ?? "";
    if (!email) {
      setInviteMessage(`Add a login email to ${displayName(employee.name)} before sending an invite.`);
      return;
    }
    setInvitingEmail(email);
    setInviteMessage(`Sending a secure app invitation to ${email}...`);
    try {
      const response = await fetch("/api/auth/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "The invitation could not be sent.");
      setInviteMessage(`Invitation sent to ${email}. They must confirm the email and create a 4 to 6 digit PIN.`);
      void employeeAccounts.refresh();
    } catch (caught) {
      setInviteMessage(caught instanceof Error ? caught.message : "The invitation could not be sent.");
    } finally {
      setInvitingEmail("");
    }
  }

  function chooseEmployeePhoto(file: File | null) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Use a JPG, PNG, or WebP employee photo.");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError("Employee photos must be smaller than 3 MB.");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => setEmployeePhotoPreview(String(reader.result || "")), { once: true });
    reader.readAsDataURL(file);
    setEmployeePhotoFile(file);
    setRemoveEmployeePhoto(false);
    setError("");
  }

  async function deleteEmployee() {
    if (!viewerPermissions.includes("permissions.manage")) {
      setError("Manage permissions access is required to remove an employee account.");
      setEmployeeToDelete(null);
      return;
    }
    if (!employeeToDelete) return;
    setDeletingEmployee(true);
    try {
      await post({ action: "deleteEmployee", employeeId: employeeToDelete.id });
      const deletedId = employeeToDelete.id;
      setEmployeeToDelete(null);
      setProfileOpen(false);
      setEmployeeDraft(emptyEmployee);
      if (selectedEmployeeId === deletedId) setSelectedEmployeeId("");
      await loadPayroll(periodStart);
      setToast("Employee deleted");
    } catch (caught) {
      setEmployeeToDelete(null);
      setError(caught instanceof Error ? caught.message : "Unable to delete employee");
    } finally {
      setDeletingEmployee(false);
    }
  }

  const statusLabel = data?.period.status ? data.period.status[0].toUpperCase() + data.period.status.slice(1) : "Draft";
  const connection = portalConnectionState(isOnline, portalNeedsPayroll(activeNav) && loading, portalNeedsPayroll(activeNav) ? error : "", portalNeedsPayroll(activeNav) ? Boolean(lastSynced) : access.verified, savingCells.size > 0);
  const isPayrollManagerView = Boolean(data?.viewer.canManagePayroll && !testMember);
  const canEditTimesheet = activeNav === "Timesheets" && isPayrollManagerView && data?.period.status !== "finalized";
  const visibleNav = useMemo(() => testMember ? adminNavItems.filter((item) => portalNavigationForPermissions(testMember.effectivePermissions).includes(item)) : navigationForViewer(data?.viewer, viewerPermissions, access.canTestMember), [access.canTestMember, data?.viewer, testMember, viewerPermissions]);
  const visibleFeaturedNav = useMemo(() => featuredNavItems.filter((item) => visibleNav.includes(item.page)), [visibleNav]);
  const toolGroups = useMemo(() => portalToolGroups(visibleNav), [visibleNav]);
  const canOpenAccount = visibleNav.includes("My Account");
  const homePage = visibleFeaturedNav[0]?.page ?? visibleNav[0] ?? "My Timesheet";
  const parentPage = portalParentPage(activeNav, homePage, visibleNav);
  const priorWorkspace = workspaceTrail.at(-1);
  const returnWorkspace = priorWorkspace && priorWorkspace.page !== activeNav &&
    (priorWorkspace.page === "Task Queue" || Object.keys(priorWorkspace.record).length > 0)
    ? priorWorkspace : null;
  useEffect(() => () => restoreScrollRef.current?.(), []);
  useEffect(() => {
    lastPageUrlRef.current = window.location.href;
    const fromHistory = (event: PopStateEvent) => {
      if (!confirmLeavingWork()) {
        event.stopImmediatePropagation();
        window.history.pushState({}, "", lastPageUrlRef.current);
        return;
      }
      const page = portalPageFromSearch(window.location.search) ?? homePage;
      setWorkspaceTrail([]);
      setNavigationVersion(value => value + 1);
      const query = new URLSearchParams(window.location.search).get("query");
      if (query !== null) setEmployeeSearch(query);
      setActiveNav(visibleNav.includes(page) ? page : homePage);
      setTvMode(new URLSearchParams(window.location.search).get("display") === "tv");
      setMobileMenuOpen(false); setGlobalSearchOpen(false);
      lastPageUrlRef.current = window.location.href;
      restoreScrollRef.current?.();
      restoreScrollRef.current = restoreWorkspaceScroll(Number(event.state?.workspaceScroll) || 0);
    };
    window.addEventListener("popstate", fromHistory, { capture: true });
    return () => window.removeEventListener("popstate", fromHistory, { capture: true });
  }, [homePage, visibleNav]);
  useEffect(() => {
    if (sidebarCollapsed) return;
    const outsideMenu = (event: Event) => {
      // A search result or Clear button may unmount before this listener runs.
      const insideMenu = event.composedPath().some(node =>
        node instanceof Element && node.matches("#desktop-navigation, .desktop-sidebar-toggle")
      );
      if (!insideMenu) {
        setSidebarCollapsed(true);
      }
    };
    const escapeMenu = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSidebarCollapsed(true);
      document.querySelector<HTMLButtonElement>(".desktop-sidebar-toggle")?.focus();
    };
    document.addEventListener("click", outsideMenu);
    document.addEventListener("focusin", outsideMenu);
    document.addEventListener("keydown", escapeMenu);
    return () => {
      document.removeEventListener("click", outsideMenu);
      document.removeEventListener("focusin", outsideMenu);
      document.removeEventListener("keydown", escapeMenu);
    };
  }, [sidebarCollapsed]);
  useEffect(() => { setSidebarCollapsed(true); }, [activeNav]);
  useEffect(() => {
    if (routeReady && access.verified && !visibleNav.includes(activeNav)) {
      if (activeNav === "Operations Board") {
        setTvMode(false);
        setRespondAlertCallId("");
        window.localStorage.removeItem("stickney-operations-tv-mode");
        window.dispatchEvent(new CustomEvent("firehouse:tv-mode", { detail: { enabled: false } }));
        setNavigationNotice("Live Operations needs individual access. Ask an administrator to add it under Permissions → Member exceptions.");
      }
      setActiveNav(homePage);
    }
  }, [activeNav, access.verified, routeReady, homePage, testMember, viewerPermissions, visibleNav]);
  useEffect(() => {
    if (mobileMenuOpen) mobileMenuClose.current?.focus({ preventScroll: true });
  }, [mobileMenuOpen]);
  function closeMobileMenu() {
    setMobileMenuOpen(false);
    mobileMenuTrigger.current?.focus({ preventScroll: true });
  }
  function toggleMobileMenu(trigger: HTMLButtonElement) {
    if (mobileMenuOpen) { closeMobileMenu(); return; }
    mobileMenuTrigger.current = trigger;
    setMobileMenuOpen(true);
  }
  function setDesktopMenuHidden(hidden: boolean) {
    setSidebarCollapsed(hidden);
    if (hidden && document.activeElement?.closest("#desktop-navigation")) {
      document.querySelector<HTMLButtonElement>(".desktop-sidebar-toggle")?.focus();
    }
  }
  async function openInventory(adminTask?: string, equipment?: string) {
    if (testMember) {
      setInventoryError("This portal preview cannot open the separate apparatus workspace as a member. Exit test view, open Apparatus Checks, then use Build & templates → Member preview.");
      return;
    }
    if (openingInventory) return;
    setInventoryError("");
    setOpeningInventory(true);
    setMobileMenuOpen(false);
    setGlobalSearchOpen(false);
    const response = await fetch("/api/auth/pin", { method: "PATCH", cache: "no-store" }).catch(() => null);
    setOpeningInventory(false);
    if (response?.ok) {
      const destination=new URL(inventoryAdminDestination(adminTask),window.location.origin);if(equipment)destination.searchParams.set("equipment",equipment);window.location.assign(destination.pathname+destination.search);
      return;
    }
    if (response?.status === 423) {
      window.dispatchEvent(new Event("firehouse:session-lock"));
      return;
    }
    if (response?.status === 401) {
      const destination=new URL(inventoryAdminDestination(adminTask),window.location.origin);if(equipment)destination.searchParams.set("equipment",equipment);window.location.assign(destination.pathname+destination.search);
      return;
    }
    setInventoryError("Apparatus Checks could not verify secure access. Retry, or dismiss this message to keep working here.");
  }
  useEffect(()=>{if(activeNav!=='Payroll')return;const period=new URLSearchParams(window.location.search).get('payrollPeriod');if(period&&validQueueDate(period)&&['11','26'].includes(period.slice(-2)))void Promise.resolve().then(()=>setPeriodStart(period));},[activeNav,navigationVersion]);
  function selectTool(page: NavItem) {
    if (page !== activeNav) return navigate(page);
    // Re-selecting the current tool closes navigation without resetting a draft.
    setDesktopMenuHidden(true);
    if (mobileMenuOpen) closeMobileMenu();
  }
  function navigate(page: NavItem, record?: PortalRecord, fromBack = false) {
    if (!visibleNav.includes(page)) { setNavigationNotice("This account does not have access to that tool. Choose a tool from Home or contact your administrator."); return; }
    if (!confirmLeavingWork()) return;
    setDesktopMenuHidden(true);
    if (mobileMenuOpen) closeMobileMenu();
    setNavigationNotice("");
    setAdminSaveNotice("");
    if (page === "Respond" && record?.adminTask === "respond-device-setup" && visibleNav.includes("Respond Device Modes")) return navigate("Respond Device Modes", undefined, fromBack);
    if (page === "Respond" && record?.adminTask === "respond-cad-setup" && visibleNav.includes("CAD Integration")) return navigate("CAD Integration", undefined, fromBack);
    if (record?.adminTask === "rank-access" || record?.adminTask === "member-access") setPermissionSelection(current => ({ ...current, editor: record.adminTask === "member-access" ? "member" : "rank", search: "", group: "" }));
    setProfileOpen(false);
    setInventoryError("");
    if (page !== "Rates & Rules") setEmployeeRateContext(null);
    if (page === "Inventory") {
      void openInventory(record?.adminTask,record?.equipment);
      return;
    }
    if (tvMode) {
      setTvMode(false);
      window.localStorage.removeItem("stickney-operations-tv-mode");
      window.dispatchEvent(new CustomEvent("firehouse:tv-mode", { detail: { enabled: false } }));
    }
    const priorVisit = fromBack ? workspaceTrail[workspaceTrail.length - 1] : undefined;
    const url = priorVisit ? `${window.location.pathname}${priorVisit.search}` : portalPageUrl(window.location.pathname, window.location.search, page, record);
    if (`${window.location.pathname}${window.location.search}` !== url) {
      if (!fromBack) {
        const current = new URLSearchParams(window.location.search);
        const priorRecord = Object.fromEntries(["preplan", "hydrant", "policy", "boxCard", "query", "adminTask"].flatMap(key => current.get(key) ? [[key, current.get(key)!]] : []));
        const priorSearch = window.location.search, priorScroll = window.scrollY;
        setWorkspaceTrail(trail => [...trail.slice(-19), { page: activeNav, record: priorRecord, search: priorSearch, scroll: priorScroll }]);
      } else setWorkspaceTrail(trail => trail.slice(0, -1));
      window.history.replaceState({ ...window.history.state, workspaceScroll: window.scrollY }, "");
      window.history.pushState({ workspaceScroll: priorVisit?.scroll ?? 0 }, "", url);
    }
    if (record?.query !== undefined) setEmployeeSearch(record.query);
    setNavigationVersion(value => value + 1);
    lastPageUrlRef.current = window.location.href;
    setActiveNav(page);
    setMobileMenuOpen(false);
    setGlobalSearchOpen(false);
    setGlobalSearch("");
    restoreScrollRef.current?.();
    restoreScrollRef.current = restoreWorkspaceScroll(priorVisit?.scroll ?? 0);
  }
  function navigateFromRespond(page: "Daily Log" | "Field Preplans" | "Box Cards" | "Command Board", record?: PortalRecord) {
    const params = new URLSearchParams(window.location.search);
    navigate(page, page === "Command Board" ? record : page === "Field Preplans" ? (record?.preplan ? record : { preplan: params.get("preplan") || undefined, hydrant: params.get("hydrant") || undefined }) : undefined);
  }
  function changeTestMember(member: { id: string; name: string; rank: string; effectivePermissions: string[] } | null) {
    if (member && !access.canTestMember) return;
    setTestMember(member);
    if (member) {
      setSelectedEmployeeId(member.id);
      const firstPermitted = adminNavItems.find((item) => portalNavigationForPermissions(member.effectivePermissions).includes(item));
      setActiveNav(firstPermitted ?? "My Timesheet");
    } else setActiveNav("Test View");
  }
  const lastPermissionRevision = useRef<string | null>(null);
  useEffect(() => {
    if (!access.verified) return;
    const changed = lastPermissionRevision.current !== null && lastPermissionRevision.current !== access.revision;
    lastPermissionRevision.current = access.revision;
    setData(current => current ? { ...current, viewer: { ...current.viewer,
      canManageEmployees: access.permissions.includes("employees.manage"),
      canManagePayroll: access.permissions.includes("payroll.manage"),
    } } : current);
    if (changed) {
      setTestMember(null);
      setProfileOpen(false);
      setNavigationVersion(current => current + 1);
      if (canLoadPayroll) void loadPayroll(periodStart);
    }
  }, [access, loadPayroll, periodStart, canLoadPayroll]);

  function permissionsSaved(payload: { viewerPermissions?: string[]; employees: Array<{ id: string; name: string; rank: string; effectivePermissions: string[] }> }) {
    setAdminSaveNotice("Last permission save verified. Any new edits still need to be saved.");
    if (testMember) {
      const refreshed = payload.employees.find((employee) => employee.id === testMember.id);
      if (refreshed) setTestMember(refreshed);
    }
  }

  if (!access.verified) return <main className="app-shell sidebar-collapsed"><section className="workspace"><article className="content-card"><h1>Verify your access</h1><p role="status">{access.error || "Checking your current department permissions…"}</p><button type="button" onClick={() => void refreshPermissions()}>Retry access check</button><button type="button" onClick={onSignOut}>Sign out</button></article></section></main>;

  if (!['Respond','Operations Board'].includes(activeNav) && (!access.confirmation || access.confirmation.required)) return <main className="app-shell sidebar-collapsed"><section className="workspace"><RequiredConfirmation status={access.confirmation} /><div className="required-confirmation-actions">{visibleNav.includes('Respond')&&<button onClick={()=>navigate('Respond')}>Open Respond</button>}{visibleNav.includes('Operations Board')&&<button onClick={()=>navigate('Operations Board')}>Open Live Operations</button>}<button onClick={onSignOut}>Sign out</button></div></section></main>;
  return (
    <WorkspaceViewMemory key={`${access.identity}:${testMember?.id ?? "self"}`}><main className={`app-shell${tvMode ? " tv-shell" : ""}${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside id="desktop-navigation" className="desktop-sidebar" aria-hidden={sidebarCollapsed} inert={sidebarCollapsed}>
        <button className="sidebar-brand" onClick={() => navigate(homePage)} aria-label={`${departmentName} Operations Portal home`} title="Dashboard">{department?.isolated ? <b className="department-brand-mark">FD</b> : <img className="brand-patch" src="/stickney-fd-patch.png?v=3" alt="Stickney Fire Department patch" width="64" height="64" />}<span><strong>{departmentName}</strong><small>Operations Portal</small></span></button>
        <nav className="sidebar-nav" aria-label="Primary navigation">
          <h2 className="portal-menu-shift-title">On shift</h2>
          <div className="sidebar-core-nav">
            {visibleFeaturedNav.map((item) => <button key={item.page} title={item.label} aria-current={activeNav === item.page ? "page" : undefined} className={`nav-featured nav-featured-${item.tone}${activeNav === item.page ? " current" : ""}`} onClick={() => selectTool(item.page)}><span className={`sidebar-feature-icon ${item.tone}`}><Icon name={navIcons[item.page]}/></span><span>{item.label}</span></button>)}
          </div>
          {canOpenAccount && <button type="button" className={activeNav === "My Account" ? "current" : ""} aria-current={activeNav === "My Account" ? "page" : undefined} onClick={() => selectTool("My Account")}><Icon name="users"/><span>My Account</span></button>}
          {!sidebarCollapsed && <PortalToolDirectory groups={toolGroups} shortcuts={visibleFeaturedNav} currentPage={activeNav} onNavigate={selectTool} renderIcon={page => <Icon name={navIcons[page]}/>}/>}
          <div className="account-session-bar">
            <span><b>Verified account</b>{accountEmail}</span>
            <button type="button" onClick={onSignOut}>Sign out</button>
          </div>
        </nav>
        <div className="sidebar-footer"><span className={`system-dot ${connection.tone}`}/>{connection.label === "Online" ? "Portal online" : connection.label}<small>Portal v1.0</small></div>
      </aside>
      <header className="topbar">
        <button className="desktop-sidebar-toggle" type="button" aria-expanded={!sidebarCollapsed} aria-controls="desktop-navigation" aria-label={sidebarCollapsed ? "Show navigation menu" : "Hide navigation menu"} title={sidebarCollapsed ? "Show menu" : "Hide menu"} onClick={() => setDesktopMenuHidden(!sidebarCollapsed)}><Icon name="menu" size={19}/><span>{sidebarCollapsed ? "Show menu" : "Hide menu"}</span></button>
        <button className="mobile-brand" onClick={() => navigate(homePage)} aria-label={`${departmentName} Operations Portal home`}>{department?.isolated ? <b className="department-brand-mark">FD</b> : <img src="/stickney-fd-patch.png?v=3" alt="Stickney Fire Department patch" width="44" height="44" />}<strong>{departmentName} Operations Portal</strong></button>
        <div className="topbar-context"><span>{departmentName}</span><strong>{portalPageLabel(activeNav)}</strong></div>
        <div className="topbar-utilities"><div className={`sync-indicator ${connection.tone}`} role="status" aria-label={`${connection.label}. ${connection.detail}`} title={connection.detail}><Icon name={connection.tone === "offline" ? "warning" : "save"} size={16}/><span><strong>{connection.label}</strong><small>Connection only</small></span></div><button className="global-search-trigger" aria-label="Search the portal" onClick={() => void openGlobalSearch()}><Icon name="search"/><span>Search</span><kbd>Ctrl / ⌘ K</kbd></button>{!tvMode && <SmartAlerts pushSettingsRef={pushSettingsButton} icon={<Icon name="bell"/>} onNavigate={(page) => navigate(page as NavItem, page === "My Account" ? { adminTask: "gear-work" } : undefined)} onReminderSettings={viewerPermissions.includes("scheduling.manage") && viewerPermissions.includes("scheduling.setup.manage") ? () => navigate("Scheduling", { adminTask: "reminders" }) : undefined} />}<div className="profile"><span className="avatar">{(testMember?.name ?? data?.viewer.displayName ?? "").split(/[ ,]/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "FD"}</span><span className="profile-copy"><strong>{testMember ? displayName(testMember.name) : data ? displayName(data.viewer.displayName) : accountEmail}</strong><small>{testMember ? `Test view · ${testMember.rank}` : data ? (data.viewer.isAdmin ? "Administrator" : "Employee") : "Verified account"}</small></span></div><button className="mobile-menu-toggle" aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" onClick={event => toggleMobileMenu(event.currentTarget)} aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"}><Icon name={mobileMenuOpen ? "close" : "menu"}/></button></div>
      </header>
      {mobileMenuOpen && <nav id="mobile-navigation" className="mobile-nav-panel" aria-label="Mobile navigation" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); closeMobileMenu(); } }}>
          <div className="portal-mobile-menu-heading"><strong>Menu</strong><button ref={mobileMenuClose} type="button" aria-label="Close menu" onClick={closeMobileMenu}><Icon name="close"/></button></div>
          <section className="mobile-core-nav"><h2>On shift</h2>{visibleFeaturedNav.map((item) => <button key={item.page} aria-current={activeNav === item.page ? "page" : undefined} className={activeNav === item.page ? "current" : ""} onClick={() => selectTool(item.page)}><span className={`sidebar-feature-icon ${item.tone}`}><Icon name={navIcons[item.page]}/></span>{item.label}</button>)}</section>
          {canOpenAccount && <button type="button" className={activeNav === "My Account" ? "current" : ""} aria-current={activeNav === "My Account" ? "page" : undefined} onClick={() => selectTool("My Account")}><Icon name="users"/><span>My Account</span></button>}
          <PortalToolDirectory groups={toolGroups} shortcuts={visibleFeaturedNav} currentPage={activeNav} onNavigate={selectTool} renderIcon={page => <Icon name={navIcons[page]}/>}/>
          <div className="account-session-bar mobile-account-session">
            <span><b>Verified account</b>{accountEmail}</span>
            <button type="button" onClick={onSignOut}>Sign out</button>
          </div>
      </nav>}

      <nav className="mobile-bottom-tabs" aria-label="Primary mobile navigation">
        {([
          ["Dashboard", "Today", "home"],
          ["Respond", "Response", "warning"],
          ["Inventory", "Apparatus & checks", "box"],
          ["Scheduling", "Schedule", "clock"],
        ] as Array<[NavItem, string, IconName]>).filter(([page]) => visibleNav.includes(page)).map(([page,label,icon]) => <button key={page} aria-current={activeNav===page?"page":undefined} className={activeNav===page?"current":""} onClick={() => selectTool(page)}><Icon name={icon}/><span>{label}</span></button>)}
        <button className={mobileMenuOpen?"current":""} aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" onClick={event => toggleMobileMenu(event.currentTarget)}><Icon name="menu"/><span>Menu</span></button>
      </nav>

      {globalSearchOpen && <div className="global-search-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) setGlobalSearchOpen(false); }}><section ref={searchDialogRef} className="global-search-dialog" role="dialog" aria-modal="true" aria-labelledby="global-search-title"><div className="global-search-head"><div><p className="eyebrow">Department-wide search</p><h2 id="global-search-title">Find anything</h2></div><button aria-label="Close search" onClick={() => setGlobalSearchOpen(false)}><Icon name="close"/></button></div><label className="global-search-input"><Icon name="search"/><input autoFocus maxLength={80} value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} aria-label="Search department records" onKeyDown={event=>{if(event.key==='ArrowDown'){event.preventDefault();searchDialogRef.current?.querySelector<HTMLButtonElement>('[data-search-result]')?.focus();}}} placeholder="Name, address, serial number, topic, or tool…" /></label><div className="search-category-choices" role="group" aria-label="Filter search results">{['All','People','Equipment','Properties','Reports','Policies & numbers','Tools'].map(category=><button type="button" key={category} aria-pressed={searchCategory===category} onClick={()=>setSearchCategory(category)}>{category}</button>)}</div><p className="search-result-summary" role="status">{globalSearch.trim() ? `Showing ${globalSearchResults.length===30?'the top 30':globalSearchResults.length} matching results.` : 'Choose a tool or type at least two characters to search saved records.'}</p><div className="global-search-results">{operationalSearchLimited&&<p role="status">Some sources have more matches. Add a name, address or serial number to narrow your search.</p>}{globalSearchError && <div className="global-search-notice" role="status">{globalSearchError}<button onClick={() => void openGlobalSearch()} disabled={globalSearchLoading}>Retry records</button></div>}{operationalSearchBusy&&<p role="status">Searching operational records…</p>}{operationalSearchError&&<p role="status">{operationalSearchError} <button type="button" onClick={()=>setOperationalSearchRetry(n=>n+1)}>Retry search</button></p>}{globalSearchLoading && <p className="global-search-notice" role="status">Loading record results… Screen shortcuts are available now.</p>}{globalSearchResults.length ? <SearchResultButtons items={globalSearchResults} query={globalSearch} onNavigate={navigate} /> : !operationalSearchBusy && !globalSearchLoading ? <div className="global-search-empty">{globalSearch.trim() ? `No matching results in ${searchCategory}. Try fewer words, another category, or a serial number.` : 'Type a search above to find saved records.'}</div> : null}</div></section></div>}
      <ConfirmDialog open={finalizeConfirmOpen} title="Finalize this payroll period?" description={`This will lock payroll for ${data ? periodLabel(data.period.startDate, data.period.endDate) : "the selected period"}. Timesheets will become read only and additional changes will require an administrator workflow.`} confirmLabel="Finalize Payroll" tone="warning" busy={finalizing} onCancel={() => setFinalizeConfirmOpen(false)} onConfirm={() => void finalizePayroll()} />
      <ConfirmDialog open={Boolean(employeeToDelete)} title={`Delete ${employeeToDelete ? displayName(employeeToDelete.name) : "employee"}?`} description="This permanently deletes the employee record. This cannot be undone. Employees with payroll or Daily Log history cannot be deleted." confirmLabel="Confirm Delete" tone="danger" busy={deletingEmployee} onCancel={() => setEmployeeToDelete(null)} onConfirm={() => void deleteEmployee()} />

      <a className="portal-skip-link" href="#portal-workspace">Skip to workspace</a>
      <CheckRepairProvider enabled={!testMember && !tvMode && !department?.isolated && viewerPermissions.includes("inventory.check") && viewerPermissions.includes("inventory.view")}>
      <section key={`${access.identity}:${access.revision}:${access.permissions.join(",")}:${activeNav}`} id="portal-workspace" data-page={activeNav} tabIndex={-1} className={`workspace${!["Dashboard", "Operations Board", "Respond", "Daily Log", "Scheduling", "Field Preplans", "Road Closures", "Command Board"].includes(activeNav) ? " bento-rest" : ""}${testMember ? " testing-member-view" : ""}`} onClickCapture={(event) => { if (testMember && (event.target as HTMLElement).closest("button,input,select,textarea") && !(event.target as HTMLElement).closest(".test-view-banner,[data-test-safe],[data-test-interactive]")) { event.preventDefault(); event.stopPropagation(); } }} onSubmitCapture={(event) => { if (testMember && !(event.target as HTMLElement).closest("[data-test-interactive]")) { event.preventDefault(); event.stopPropagation(); } }} onChangeCapture={(event) => { if (testMember && !(event.target as HTMLElement).closest(".test-view-banner,[data-test-safe],[data-test-interactive]")) { event.preventDefault(); event.stopPropagation(); } }}>
        {!tvMode && sidebarCollapsed && activeNav !== "Dashboard" && <nav className="crew-primary-nav" aria-label="Primary crew navigation" data-test-safe>{visibleFeaturedNav.map(item => <button key={item.page} type="button" aria-current={activeNav === item.page ? "page" : undefined} onClick={() => selectTool(item.page)}>{item.label}</button>)}{visibleNav.includes("Daily Log") && <button type="button" aria-current={activeNav === "Daily Log" ? "page" : undefined} onClick={() => selectTool("Daily Log")}>Daily Log</button>}</nav>}
        {!tvMode && <WorkspaceReturn page={activeNav} returnLabel={returnWorkspace ? portalPageLabel(returnWorkspace.page) : undefined} onReturn={() => { if (returnWorkspace) navigate(returnWorkspace.page, returnWorkspace.record, true); }} />}
        {!tvMode && !testMember && !["Dashboard", "Scheduling", "Field Preplans", "Safety Inspections", "Command Board"].includes(activeNav) && <AdminTools page={activeNav} permissions={viewerPermissions} allowedPages={visibleNav} onNavigate={navigate} />}

        {navigationNotice && <div className="error-banner" role="alert">{navigationNotice}</div>}
        {department?.isolated && data && !data.payScales.some(scale => scale.regularRate > 0) && <div className="phone-message" role="status">This is a separate department workspace. No employees or operating records were copied. Configure your department’s pay rates and payroll rules before entering payroll.</div>}
        {adminSaveNotice && <div className="phone-message" role="status">{adminSaveNotice}<button type="button" className="quiet-button" onClick={() => setAdminSaveNotice("")}>Dismiss</button></div>}
        {testMember && <div className="test-view-banner"><div><b>TEST VIEW</b><span>Previewing as {displayName(testMember.name)} · {testMember.rank}</span><small>No identity or approval authority has changed.</small></div><button onClick={() => changeTestMember(null)}>Exit test view</button></div>}
        {portalNeedsPayroll(activeNav) && error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => { setError(""); void loadPayroll(periodStart); }}>Retry</button></div>}
        {Object.keys(failedCells).length > 0 && <div className="error-banner" role="alert"><span>{Object.keys(failedCells).length} hour entry save(s) remain unconfirmed. Use the highlighted timesheet cells to retry, or reload the saved hours before continuing.</span><button disabled={savingCells.size > 0} onClick={() => {
          if (!window.confirm("Discard the failed retry attempts and reload the saved hours?")) return;
          setFailedCells({}); void loadPayroll(periodStart);
        }}>Reload saved hours</button></div>}
        {!isOnline && <div className="portal-offline-notice" role="alert"><strong>Connection lost</strong><span>Displayed information may be out of date. Keep unfinished work open; a save is not confirmed until that screen reports success.</span></div>}
        {inventoryError && <div className="error-banner inventory-access-error" role="alert" data-test-safe><span>{inventoryError}</span>{testMember ? <button onClick={() => { setInventoryError(""); changeTestMember(null); }}>Exit test view</button> : <button disabled={openingInventory} onClick={() => void openInventory()}>{openingInventory ? "Checking…" : "Retry Apparatus Checks"}</button>}<button onClick={() => setInventoryError("")}>Dismiss</button></div>}
        {toast && <div className="toast" role="status"><Icon name="save" /> {toast}</div>}
        {activeNav === "Operations Board" && visibleNav.includes("Operations Board") && <OperationsBoard stationBoard={stationBoard} canManageRespondDevices={!testMember && visibleNav.includes("Respond Device Modes")} tvMode={tvMode} onTvModeChange={(enabled) => {
          setTvMode(enabled);
          const url = new URL(window.location.href);
          if (enabled) { url.searchParams.set("display", "tv"); window.localStorage.setItem("stickney-operations-tv-mode", "true"); }
          else { url.searchParams.set("display", "portal"); window.localStorage.removeItem("stickney-operations-tv-mode"); }
          window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
          window.dispatchEvent(new CustomEvent("firehouse:tv-mode", { detail: { enabled } }));
        }} onNewActiveCall={(call) => {
          if (shouldOpenBoardRespondAlert(activeNav, visibleNav, respondDeviceSettings, call)) { setRespondAlertSeconds(alertDuration); setRespondAlertCallId(call.reportNumber); }
        }} />}
        {activeNav === "Respond" && visibleNav.includes("Respond") && <Respond apparatus={respondDeviceSettings.mode === "apparatus" ? respondDeviceSettings.apparatus : ""} onNavigate={navigateFromRespond} canOpenCommandBoard={visibleNav.includes("Command Board")} />}
        {respondAlertCallId && activeNav === "Operations Board" && visibleNav.includes("Operations Board") && visibleNav.includes("Respond") && <dialog ref={node => { if (node && !node.open) node.showModal(); }} onCancel={event => { event.preventDefault(); setRespondAlertCallId(""); }} className={stationBoard ? "respond-auto-alert station-takeover" : "respond-auto-alert"} role="dialog" aria-modal="true" aria-label="New active call Respond view">
          <header><div><strong>NEW ACTIVE CALL · RESPOND</strong><span>Returning to Live Operations in {respondAlertSeconds} seconds</span></div><button type="button" onClick={() => setRespondAlertCallId("")}>Return now</button></header><Respond key={respondAlertCallId} initialReportNumber={respondAlertCallId} apparatus={respondDeviceSettings.mode === "apparatus" ? respondDeviceSettings.apparatus : ""} boardTakeover={stationBoard} onNavigate={navigateFromRespond} canOpenCommandBoard={visibleNav.includes("Command Board")} />
        </dialog>}
        {visibleNav.includes(activeNav) && <>
          {activeNav === "Dashboard" && <TodayDashboard departmentName={departmentName} onNavigate={navigate} allowedPages={visibleNav} showPersonalShift={!testMember}
          renderIcon={page => <Icon name={page === "Respond" ? "warning" : page === "Daily Duties" ? "document" : page === "My Timesheet" ? "payroll" : navIcons[page]} />}
          adminTools={!testMember && !tvMode && <AdminTools page={activeNav} permissions={viewerPermissions} allowedPages={visibleNav} onNavigate={navigate} />} />}
          {activeNav === "My Account" && !testMember && <MyAccount key={navigationVersion} email={accountEmail} allowedPages={visibleNav} onNavigate={navigate} onPushSettings={() => {
            pushSettingsButton.current?.focus();
            pushSettingsButton.current?.click();
          }} onSignOut={onSignOut} />}
          {activeNav === "Inventory" && <section className="content-card action-empty-state"><div><h1>Apparatus &amp; checks</h1><p>Open the dedicated workspace to choose an apparatus, complete checks, and find equipment.</p></div><button type="button" className="primary-action" disabled={openingInventory} onClick={() => void openInventory()}>{openingInventory ? "Checking access…" : "Open Apparatus & checks"}</button></section>}
          {activeNav === "Command Center" && <CommandCenter onNavigate={navigate} preview={Boolean(testMember)} />}
          {activeNav === "Work Details" && <WorkDetails onPayrollChanged={(approvedPeriodStart) => { setPeriodStart(approvedPeriodStart); }} />}
          {activeNav === "Scheduling" && (!testMember && department?.id === "14a76771-4c24-481b-8def-e6cce005c17b" ? <ShiftBoard key={navigationVersion} /> : <StationScheduler key={`StationScheduler:${navigationVersion}`} canViewSystemHealth={!testMember && visibleNav.includes("System Health")} testMember={testMember} />)}

          {activeNav !== "Task Queue" && <TaskQueueReturn key={`TaskQueueReturn:${navigationVersion}`}/>}
          {activeNav === "Activity Timeline" && <ActivityTimeline />}
          {activeNav === "Task Queue" && !testMember && <TaskQueue />}
          {activeNav === "Command Board" && <IncidentCommandBoard embedded onExit={() => navigate(parentPage)} />}
          {activeNav === "Field Preplans" && <FieldPreplans department={department} inspectionPilot={viewerPermissions.includes("inspections.pilot")} readOnly={Boolean(testMember)} />}
          {activeNav === "Road Closures" && <RoadClosures />}
          {activeNav === "NERIS Reporting" && !testMember && <NerisWorkspace />}
          {activeNav === "Training" && !testMember && <TrainingWorkspace />}
          {activeNav === "Fire Inspections" && !testMember && <FireInspectionsWorkspace />}
          {activeNav === "Disciplinary Reports" && !testMember && <DisciplinaryWorkspace onManageAccess={visibleNav.includes("Permissions") ? ()=>navigate("Permissions",{adminTask:"rank-access"}) : undefined}/>}
          {activeNav === "Safety Inspections" && <SafetyInspections readOnly={Boolean(testMember)} />}
          {activeNav === "Respond Device Modes" && !testMember && <RespondDeviceSettingsPage duration={alertDuration} onSaved={(settings) => {
            setRespondDeviceSettings(settings);
            if (settings.mode === "apparatus") navigate("Respond");
          }} />}

          {activeNav === "Callback Reviews" && <CallbackReviews />}

          {activeNav === "Holiday Policy" && <HolidayPolicy />}
          {activeNav === "EMS" && <EmsDocuments readOnly={Boolean(testMember)} />}
          {activeNav === "Daily Duties" && <DailyDuties />}
          {activeNav === "Phone Numbers" && <PhoneNumbers key={`PhoneNumbers:${navigationVersion}`} />}
          {activeNav === "CAD Integration" && !testMember && <CadIntegrationSettings canManageRespondDevices={visibleNav.includes("Respond Device Modes")} />}
          {activeNav === "System Health" && !testMember && <SystemHealth permissions={viewerPermissions} isolated={department?.isolated} />}

          {activeNav === "Employee Contacts" && <EmployeeDirectory key={`EmployeeDirectory:${navigationVersion}`} contacts initialSearch={employeeSearch} />}

          {activeNav === "Policies" && <PoliciesPage key={`PoliciesPage:${navigationVersion}`} />}

          {activeNav === "Box Cards" && <BoxCardsPage key={`BoxCardsPage:${navigationVersion}`} />}

          {(activeNav === "Permissions" || activeNav === "Test View") && !testMember && viewerPermissions.includes("permissions.manage") && <PermissionSettings canTestMember={access.canTestMember} key={`PermissionSettings:${navigationVersion}`} initialSelection={permissionSelection} onSelectionChange={setPermissionSelection} initialTab={activeNav === "Test View" ? "test" : "permissions"} onTestEmployee={changeTestMember} onPermissionsSaved={permissionsSaved} />}

        </>}
        {portalNeedsPayroll(activeNav) && visibleNav.includes(activeNav) && (loading && !data ? <PortalSkeleton page={activeNav} /> : data && <>
          {["Payroll", "Timesheets", "My Timesheet"].includes(activeNav) && <div className="period-row">
            <div>
              <p className="eyebrow">{activeNav === "Payroll" ? "Current pay period" : activeNav}</p>
              <div className="title-line">
                <button className="period-arrow" aria-label="Previous pay period" onClick={() => { if (confirmLeavingWork()) setPeriodStart(shiftPeriod(periodStart, -1)); }}><Icon name="back" /></button>
                <h1>{periodLabel(data.period.startDate, data.period.endDate)}</h1>
                <button className="period-arrow" aria-label="Next pay period" onClick={() => { if (confirmLeavingWork()) setPeriodStart(shiftPeriod(periodStart, 1)); }}><Icon name="next" /></button>
                <span className={`period-badge ${data.period.status}`}><Icon name="document" size={16}/> {statusLabel}</span>
              </div>
            </div>
            {activeNav === "Payroll" && <button className="primary-action" onClick={() => openTimesheet()}><Icon name={data.period.status === "finalized" ? "document" : "clock"}/> {data.period.status === "finalized" ? "View Timesheets" : "Enter Hours"}</button>}
            {activeNav === "Timesheets" && data.viewer.canManagePayroll && <button className="primary-action secondary-red" onClick={() => navigate("Payroll")}>Review Payroll</button>}
          </div>}

          {(activeNav === "Payroll" || activeNav === "Timesheets" || activeNav === "My Timesheet") && <RecordCredibility audit={{ recordNumber: `PAY-${data.period.startDate.replaceAll("-", "")}`, status: statusLabel, createdBy: data.period.createdBy, createdAt: data.period.createdAt, updatedBy: data.period.updatedBy, updatedAt: data.period.updatedAt, closedBy: data.period.finalizedBy, closedAt: data.period.finalizedAt, revisions: data.period.revisions }} />}

          {!testMember && ((activeNav === "Payroll" && data.viewer.canManagePayroll) || activeNav === "My Timesheet") && <PayrollCorrections key={`${data.period.startDate}-${activeNav}`} period={data.period.startDate} end={data.period.endDate} mode={activeNav === "Payroll" ? "manager" : "member"} />}
          {!testMember && activeNav === "Payroll" && data.viewer.canManagePayroll && <PayrollSubmissions key={data.period.startDate} period={data.period.startDate} end={data.period.endDate} finalized={data.period.status === "finalized"} disabled={savingCells.size > 0 || dirtyCellCount > 0 || Object.keys(failedCells).length > 0} onSaved={handleSubmissionSaved} />}
          {activeNav === "Payroll" && submissionState?.period === data.period.startDate && submissionState.state.submission && <p className="helper-note">The table below shows working actuals, not the fixed submitted copy. Export CSV downloads the submitted copy above. Continue recording actual work, then reconcile from the receiving period.</p>}
          {!testMember && activeNav === "Payroll" && data.viewer.isAdmin && data.viewer.canManagePayroll && <PayrollHolidayManager initialYear={Number(data.period.startDate.slice(0,4))} />}
          {activeNav === 'Payroll' && data.viewer.canManagePayroll && <PayrollTimekeepingPanel flags={timekeepingFlags} from={data.period.startDate} through={data.period.endDate} onMember={id => openTimesheet(id)} />}
          {activeNav === "Payroll" && <div className={data.period.status === "finalized" ? "record-finalized" : "record-editable"}>
            {data.period.status === "finalized" && <div className="record-state-banner finalized"><span className="state-lock" aria-hidden="true">✓</span><div><strong>Finalized payroll · Read only</strong><span>This pay period is closed. Hours and payroll totals can no longer be changed.</span></div></div>}
            <section className="kpi-grid" aria-label="Payroll summary">
              <article className="kpi-card"><span className="kpi-icon blue"><Icon name="users" size={28}/></span><div><strong>{payrollEmployees.length}</strong><span>On This Payroll</span></div></article>
              <article className="kpi-card"><span className="kpi-icon blue"><Icon name="clock" /></span><div><strong>{data.settings.overtimeThreshold} <small>hr</small></strong><span>OT Threshold</span></div></article>
              <article className="kpi-card"><span className="kpi-icon blue"><Icon name="document" /></span><div><strong>{formatMoney(grossPayroll)}</strong><span>Calculated Gross</span></div></article>
              <article className="kpi-card alert"><span className="kpi-icon red"><Icon name="warning" /></span><div><strong>{reviewCount}</strong><span>Need Review</span></div></article>
            </section>
            <section className="payroll-panel">
              <div className="toolbar">
                <label className="search-box"><Icon name="search" /><span className="sr-only">Search employees</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employees…" /></label>
                <div className="toolbar-actions">
                  <label className="select-button"><Icon name="filter" /><span className="sr-only">Filter status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="entered">Entered (not approval)</option><option value="review">Needs review</option><option value="not-started">Not started</option></select></label>
                  <button className="payroll-excel-button" disabled={exportingPayroll || loading} onClick={() => void exportPayroll("xlsx")}><Icon name="export" /> {exportingPayroll ? "Preparing download…" : "Export Excel"}</button>
                  <button disabled={exportingPayroll || loading} onClick={() => void exportPayroll("csv")}>CSV</button>
                </div>
              </div>
<p className="payroll-export-help">Excel matches the department payroll sheets, with colored pay rows and totals. Downloads include everyone on this payroll.</p>
<div className="review-bar workflow-payroll-review"><span><strong>{readyCount}</strong> entered · <strong>{reviewCount}</strong> need review · <strong>{payrollEmployees.length - readyCount - reviewCount}</strong> not started</span><div>{data.period.status !== "finalized" ? <><button className="quiet-button" disabled={reviewSaving} onClick={() => void markPayrollReviewed()}>{reviewSaving ? "Saving review…" : "Mark Reviewed"}</button>{submissionState?.period === data.period.startDate && (submissionState.state.submission || submissionState.state.incoming.length > 0) ? <span>Use the submitted-copy workflow above; actual attendance remains open.</span> : <button className="finalize-button" disabled={reviewCount > 0} onClick={() => setFinalizeConfirmOpen(true)}>Finalize Payroll</button>}</> : <span className="closed-confirmation">✓ Payroll closed</span>}</div></div>
              <div className="table-wrap payroll-table">
                <table><thead><tr><th>Employee</th><th>Rank</th><th className="number">Hours</th><th className="number">Gross Pay</th><th>Status</th></tr></thead><tbody>
                  {filteredRows.map((row) => <tr key={row.employee.id} onClick={() => openTimesheet(row.employee.id)}>
                    <td data-label="Employee"><span className="person-icon"><Icon name="users"/></span><button type="button" className="payroll-open-timesheet" onClick={(event) => { event.stopPropagation(); openTimesheet(row.employee.id); }}><strong>{displayName(row.employee.name)}</strong><span className="sr-only"> — Open timesheet</span></button></td><td data-label="Rank">{row.employee.rank}</td><td data-label="Hours" className="number tabular">{row.hours.toFixed(1)} hrs</td><td data-label="Gross Pay" className="number tabular">{formatMoney(row.gross)}</td><td data-label="Status"><span className={`status-pill ${row.status.toLowerCase().replace(" ", "-")}`}>{row.status === "Review" ? "◷" : "–"} {row.status}</span>{row.issues.length > 0 && <ul className="payroll-review-reasons">{row.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}</td>
                  </tr>)}
                </tbody></table>
              </div>
              {filteredRows.length === 0 && <div className="action-empty-state"><Icon name="search" size={28}/><div><strong>No payroll records match</strong><p>Clear the search or status filter to see employees on this payroll.</p></div><button className="quiet-button" onClick={() => { setSearch(""); setStatusFilter("all"); }}>Clear Filters</button></div>}
              <p className="helper-note">Entered means hours are recorded, not approved. Automated warnings do not replace review of attendance and pay rules.</p>
            </section>
          </div>}


          {(activeNav === "Timesheets" || activeNav === "My Timesheet") && selectedEmployee && selectedSummary && <div className={data.period.status === "finalized" ? "record-finalized" : "record-editable"}>{data.period.status === "finalized" && <div className="record-state-banner finalized"><span className="state-lock" aria-hidden="true">🔒</span><div><strong>Finalized timesheet · Read only</strong><span>This timesheet belongs to a closed payroll period.</span></div></div>}<section className="content-card timesheet-card">
            <div className="section-header"><div>{activeNav === "Timesheets" && isPayrollManagerView ? <><label htmlFor="employee-select">Employee</label><select id="employee-select" value={selectedEmployee.id} onChange={(event) => setSelectedEmployeeId(event.target.value)}>{payrollEmployees.map((employee) => <option value={employee.id} key={employee.id}>{displayName(employee.name)} — {employee.rank}</option>)}</select></> : <><p className="eyebrow">My timesheet</p><h2>{displayName(selectedEmployee.name)}</h2><p>{selectedEmployee.rank} · Read only</p></>}</div><span className={`status-pill ${selectedSummary.status.toLowerCase().replace(" ", "-")}`}>{selectedSummary.status}</span></div>
            <SaveStatus state={savingCells.size ? "saving" : Object.keys(failedCells).length ? "failed" : dirtyCellCount ? "unsaved" : "saved"} detail={!canEditTimesheet ? "This timesheet is read only. Contact an administrator to request a correction." : Object.keys(failedCells).length ? "Retry the highlighted hour entries below. Finalization is separate from saving." : "Hours save when you leave an edited cell. Review and finalization are separate actions."} /><div className="mini-summary"><div><span>Worked hours</span><strong>{selectedSummary.hours.toFixed(2)}</strong></div><div><span>Hourly rate</span><strong>{formatMoney(selectedEmployee.regularRate)}<small>/hr</small></strong></div><div><span>Overtime</span><strong>{selectedSummary.overtimeHours.toFixed(2)}</strong></div><div><span>Holiday</span><strong>{selectedSummary.holidayHours.toFixed(2)}</strong></div><div><span>Gross pay</span><strong>{formatMoney(selectedSummary.gross)}</strong></div></div>
            <PayrollPayBreakdown lines={selectedSummary.lines} gross={selectedSummary.gross} baseRate={selectedEmployee.regularRate} overtimeThreshold={data.settings.overtimeThreshold} isDpw={Boolean(selectedEmployee.isDpw)} />
            {selectedSummary.issues.length > 0 && <div className="validation-box"><strong>Check these entries</strong>{selectedSummary.issues.map((issue) => <span key={issue}>• {issue}</span>)}</div>}
            <div className="timesheet-phone-day"><label><span>Day to review</span><input type="date" min={data.period.startDate} max={data.period.endDate} value={timesheetDay >= data.period.startDate && timesheetDay <= data.period.endDate ? timesheetDay : data.period.startDate} onChange={event => { setTimesheetDay(event.target.value); setAllTimesheetDays(false); }} /></label><button type="button" className="quiet-button" aria-pressed={allTimesheetDays} onClick={() => setAllTimesheetDays(value => !value)}>{allTimesheetDays ? "Show selected day" : "Show whole period"}</button></div>
            <div className="entry-grid-wrap"><table className="entry-grid"><thead><tr><th>Date</th>{categoryColumns.map((column) => <th key={column.key} title={column.label}>{column.short}</th>)}<th>Total</th></tr></thead><tbody>
              {listDates(data.period.startDate, data.period.endDate).map((date) => {
                const rowTotal = categoryColumns.filter((column) => column.key !== "actingOfficer").reduce((sum, column) => sum + entryValue(selectedEmployee.id, date, column.key), 0);
                return <tr key={date} data-day-visible={allTimesheetDays || date === (timesheetDay >= data.period.startDate && timesheetDay <= data.period.endDate ? timesheetDay : data.period.startDate)}><td>{dayLabel(date)}</td>{categoryColumns.map((column) => {
                  const cell = `${selectedEmployee.id}-${date}-${column.key}`;
                  const value = entryValue(selectedEmployee.id, date, column.key);
                  const canEditEntry = activeNav === "Timesheets" && isPayrollManagerView && data.period.status !== "finalized";
                  return <td key={column.key} data-label={column.label}><input aria-label={`${column.label} hours for ${dayLabel(date)}`} aria-invalid={Boolean(failedCells[cell])} type="number" min="0" max="48" step="0.25" value={value || ""} readOnly={!canEditEntry || savingCells.has(cell)} className={`${savingCells.has(cell) ? "saving" : ""}${canEditEntry ? "" : " timesheet-readonly"}`} onChange={(event) => { if (canEditEntry) changeEntry(selectedEmployee.id, date, column.key, safeNumber(event.target.value)); }} onBlur={(event) => { if (canEditEntry && originalCellValues.current.has(cell)) void saveEntry(selectedEmployee.id, date, column.key, safeNumber(event.target.value)); }} />{failedCells[cell] && <div role="alert"><small>{failedCells[cell].message} Last loaded value shown. Attempted: {failedCells[cell].hours} hours.</small>{canEditEntry && <button disabled={savingCells.has(cell)} onClick={() => void saveEntry(selectedEmployee.id, date, column.key, failedCells[cell].hours)}>Retry {failedCells[cell].hours} hours</button>}</div>}</td>;
                })}<td data-label="Daily total">{rowTotal.toFixed(2)}</td></tr>;
              })}
            </tbody><tfoot><tr><td>Period totals</td>{categoryColumns.map((column) => <td key={column.key} data-label={column.label}>{data.entries.filter((entry) => entry.employeeId === selectedEmployee.id && entry.category === column.key).reduce((sum, entry) => sum + entry.hours, 0).toFixed(2)}</td>)}<td data-label="Paid hours">{selectedSummary.hours.toFixed(2)}</td></tr></tfoot></table></div>
            <p className="helper-note">{data.period.status === "finalized" ? "This finalized timesheet is read only. Reopening a closed payroll period requires a separate administrator workflow." : activeNav === "Timesheets" && isPayrollManagerView ? `Acting Officer pay is a straight $${data.settings.actingOfficerPremium.toFixed(2)} per AO hour and never receives overtime or holiday multipliers. DPW hours receive 1.5× once, without an additional overtime or holiday multiplier. Daily totals over 24 hours are allowed for callbacks and overlapping pay categories. Entries save when you leave a field.` : "This timesheet is read only. Contact an administrator with payroll access if an entry needs to be corrected."}</p>
          </section></div>}

          {activeNav === "My Timesheet" && !selectedEmployee && <div className="content-card action-empty-state"><div><h2>No timesheet available for this period</h2><p>Your account may not be linked to an employee on this payroll. Try another pay period or ask a payroll administrator to check the account link.</p></div></div>}
          {activeNav === "Daily Log" && <DailyLog canManage={viewerPermissions.includes("daily_log.manage")} employees={data.employees} onHome={() => navigate(homePage)} onPayrollSynced={() => { void loadPayroll(periodStart); }} />}
          {activeNav === "Employees" && !data.viewer.canManageEmployees && <EmployeeDirectory key={`EmployeeDirectory:${navigationVersion}`} initialSearch={employeeSearch} />}
          {activeNav === "Employees" && data.viewer.canManageEmployees && <section className="employee-page">
            <div className="standard-page-header"><div><span className="page-icon"><Icon name="users" size={25}/></span><div><p className="eyebrow">Personnel administration</p><h1>Employees</h1><p>Manage employment, contact, access, driver status, and emergency information.</p></div></div>{!profileOpen && <button type="button" className="primary-action" disabled={!access.permissions.includes("permissions.manage")} title="Creating an account requires Manage permissions access." onClick={() => editEmployee()}>Add Employee</button>}</div>
            {inviteMessage && <div className="employee-invite-message" role="status">{inviteMessage}<button type="button" aria-label="Dismiss invitation message" onClick={() => setInviteMessage("")}>×</button></div>}
            {profileOpen && <form className="content-card employee-profile-form" onSubmit={(event) => void saveEmployeeProfile(event)}>
              <div className="section-header"><div><h2>{employeeDraft.id ? `Edit ${employeeNameFromParts(employeeDraft.lastName, employeeDraft.firstName)}` : "Add employee"}</h2><p>Personnel, payroll eligibility, and emergency contact information.</p></div><div className="employee-form-actions">{employeeDraft.id && access.permissions.includes("permissions.manage") && <button type="button" className="quiet-button" onClick={() => editEmployee()}>New Employee</button>}<button type="button" className="quiet-button" disabled={employeeSaving} onClick={closeEmployeeEditor}>Cancel · Back to roster</button><button className="primary-action compact" disabled={employeeSaving} type="submit">{employeeSaving ? "Saving…" : employeeDraft.id ? "Save Changes" : "Add Employee"}</button></div></div>
              <nav className="admin-form-sections" aria-label="Employee form sections">{[["employment", "Employment"], ["pay", "Rank & pay"], ["eligibility", "Role eligibility"], ["contact", "Contact"], ["emergency", "Emergency"], ["locker", "Locker"], ["notes", "Notes"]].map(([id, label]) => <button type="button" key={id} onClick={() => { const section = document.getElementById(`employee-${id}`); section?.scrollIntoView({ block: "start", behavior: "instant" }); section?.focus({ preventScroll: true }); }}>{label}</button>)}</nav>
              {employeeSaveError && <div className="error-banner" role="alert">{employeeSaveError}</div>}
              <fieldset disabled={employeeSaving} className="employee-save-fields">
              <fieldset id="employee-employment" tabIndex={-1}><legend>Employment</legend><div className="employee-photo-editor"><div className="employee-photo-preview">{employeePhotoPreview ? <img src={employeePhotoPreview} alt="Employee photo preview" /> : <span>{employeeNameFromParts(employeeDraft.lastName, employeeDraft.firstName).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "FD"}</span>}</div><div><strong>Employee photo</strong><p>Used for new-member announcements and personnel displays.</p><div><label className="employee-photo-upload"><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseEmployeePhoto(event.target.files?.[0] ?? null)} /><span>{employeePhotoPreview ? "Choose a different photo" : "Choose photo"}</span></label>{employeePhotoPreview && <button type="button" className="quiet-button" onClick={() => { setEmployeePhotoFile(null); setEmployeePhotoPreview(""); setRemoveEmployeePhoto(Boolean(employeeDraft.id)); }}>Remove photo</button>}</div><small>JPG, PNG, or WebP · maximum 3 MB</small></div></div><div className="employee-fields three-col">
                <label><span>Last name *</span><input required autoComplete="family-name" value={employeeDraft.lastName} onChange={(event) => setEmployeeDraft((current) => ({ ...current, lastName: event.target.value }))} /></label>
                <label><span>First name *</span><input required autoComplete="given-name" value={employeeDraft.firstName} onChange={(event) => setEmployeeDraft((current) => ({ ...current, firstName: event.target.value }))} /></label>
                <label><span>Employee number</span><input disabled={!access.permissions.includes("permissions.manage")} placeholder="Example: 1203-17" value={employeeDraft.employeeNumber} onChange={(event) => setEmployeeDraft((current) => ({ ...current, employeeNumber: event.target.value }))} /></label>
                <label><span>Employment type</span><select value={employeeDraft.employmentType} onChange={(event) => setEmployeeDraft((current) => ({ ...current, employmentType: event.target.value }))}><option>Part-time</option><option>Full-time</option><option>Paid-on-call</option><option>Temporary</option><option>Contract</option></select></label>
                <label><span>Driver status</span><select value={employeeDraft.driverStatus} onChange={(event) => setEmployeeDraft((current) => ({ ...current, driverStatus: event.target.value }))}><option value="">Not entered</option><option>Cleared</option><option>Ambulance Only</option><option>Not Cleared</option></select><small>Cleared: engine, ambulance and attendant. Ambulance Only: ambulance and attendant.</small></label>
                <label><span>Single-role / extra member only</span><input type="checkbox" checked={employeeDraft.singleRole} onChange={(event) => setEmployeeDraft((current) => ({ ...current, singleRole: event.target.checked }))} /><small>Only additional staffing. Cannot fill Officer/AO, Engine Driver, Ambulance Driver or FF/Attendant, even if other clearances are checked.</small></label>
                <label className="dpw-employee-check"><input type="checkbox" checked={employeeDraft.isDpw} onChange={(event) => setEmployeeDraft((current) => ({ ...current, isDpw: event.target.checked }))} /><span><strong>DPW employee</strong><small>Daily Log hours go to the DPW column. No holiday or overtime increase; Acting Officer pay still applies when selected.</small></span></label>
                <label className="admin-employee-check"><input disabled={!access.permissions.includes("permissions.manage")} type="checkbox" checked={employeeDraft.isAdmin} onChange={(event) => setEmployeeDraft((current) => ({ ...current, isAdmin: event.target.checked }))} /><span><strong>Portal administrator</strong><small>Controls app access, separately from rank and pay. Starts with access to every timesheet and payroll editing. Use Permissions → Employee exceptions to remove payroll access from a specific administrator.</small></span></label>
                <EmployeePayScale scales={data.payScales} value={employeeDraft.payScaleId} period={periodLabel(data.period.startDate, data.period.endDate)} canChangeScale={access.permissions.includes("permissions.manage")} canManageRates={isPayrollManagerView} employeeDirty={employeeDirty} onChange={payScaleId => setEmployeeDraft(current => ({ ...current, payScaleId }))} onEditRates={() => { if (employeeDirty || !isPayrollManagerView) return; navigate("Rates & Rules"); setEmployeeRateContext({ name: employeeNameFromParts(employeeDraft.lastName, employeeDraft.firstName), scaleId: employeeDraft.payScaleId }); }} />
                <label><span>Start date</span><input type="date" value={employeeDraft.startDate} onChange={(event) => setEmployeeDraft((current) => ({ ...current, startDate: event.target.value }))} /></label>
                <label><span>Last day of work</span><input type="date" value={employeeDraft.endDate} min={employeeDraft.startDate || undefined} onChange={(event) => setEmployeeDraft((current) => ({ ...current, endDate: event.target.value }))} /><small>Save to open this employee’s upcoming assignments scheduled after their last day. Past shifts stay in history.</small></label>
              </div><p className="field-help">The employee appears on payroll beginning with their start date. After their last day, they are automatically removed from future payrolls while all history stays saved.</p></fieldset>
              <fieldset id="employee-eligibility" tabIndex={-1} className="acting-officer-profile"><legend>Acting Officer</legend><label className="acting-officer-eligible-check"><input type="checkbox" checked={employeeDraft.actingOfficerEligible} onChange={(event) => setEmployeeDraft((current) => ({ ...current, actingOfficerEligible: event.target.checked }))} /><span><strong>Eligible to work Acting Officer shifts</strong><small>Scheduling will allow this employee to be assigned to, notified about, trade into, or request an Officer/AO shift. Commissioned officer ranks remain eligible by rank.</small></span></label><p className="field-help">This controls scheduling eligibility only. Acting Officer payroll remains a separate manual selection in the Daily Log for the employee and hours actually worked.</p></fieldset>
              <fieldset id="employee-contact" tabIndex={-1}><legend>Contact & personal information</legend><div className="employee-fields three-col">
                <label><span>Date of birth</span><input type="date" value={employeeDraft.dateOfBirth} onChange={(event) => setEmployeeDraft((current) => ({ ...current, dateOfBirth: event.target.value }))} /></label>
                <label><span>Phone number</span><input type="tel" inputMode="tel" autoComplete="tel" placeholder="(708) 555-0123" value={employeeDraft.phone} onChange={(event) => setEmployeeDraft((current) => ({ ...current, phone: event.target.value }))} onBlur={() => setEmployeeDraft((current) => ({ ...current, phone: formatPhoneNumber(current.phone) }))} /><small className="input-help">Type the digits. Formatting is added when you leave this field.</small></label>
                <label><span>Login email</span><input disabled={!access.permissions.includes("permissions.manage")} type="email" placeholder="name@example.com" value={employeeDraft.email} onChange={(event) => setEmployeeDraft((current) => ({ ...current, email: event.target.value }))} /><small className="input-help">Must match this member’s department portal login. Changing login identity requires Manage permissions access.</small></label>
                <label><span>Secondary email (personal)</span><input type="email" placeholder="Optional personal email" autoComplete="off" maxLength={254} value={employeeDraft.secondaryEmail} onChange={(event) => setEmployeeDraft((current) => ({ ...current, secondaryEmail: event.target.value }))} /><small className="input-help">An additional contact address. Signing in and automatic notifications use the login email.</small></label>
                <label className="admin-employee-check"><input type="checkbox" checked={employeeDraft.scheduleSmsOptIn} onChange={(event) => setEmployeeDraft((current) => ({ ...current, scheduleSmsOptIn: event.target.checked }))} /><span><strong>Employee elected to receive scheduling texts</strong><small>Text alerts are queued only when this is checked and a phone number is saved.</small></span></label>
                <label className="span-two"><span>Home address</span><input placeholder="Street address" value={employeeDraft.addressLine1} onChange={(event) => setEmployeeDraft((current) => ({ ...current, addressLine1: event.target.value }))} /></label>
                <label><span>City</span><input value={employeeDraft.city} onChange={(event) => setEmployeeDraft((current) => ({ ...current, city: event.target.value }))} /></label>
                <label><span>State</span><input maxLength={2} value={employeeDraft.state} onChange={(event) => setEmployeeDraft((current) => ({ ...current, state: event.target.value.toUpperCase() }))} /></label>
                <label><span>ZIP code</span><input inputMode="numeric" value={employeeDraft.postalCode} onChange={(event) => setEmployeeDraft((current) => ({ ...current, postalCode: event.target.value }))} /></label>
              </div></fieldset>
              <fieldset id="employee-emergency" tabIndex={-1}><legend>Emergency contact</legend><div className="employee-fields three-col">
                <label><span>Contact name</span><input value={employeeDraft.emergencyName} onChange={(event) => setEmployeeDraft((current) => ({ ...current, emergencyName: event.target.value }))} /></label>
                <label><span>Relationship</span><input placeholder="Spouse, parent, friend…" value={employeeDraft.emergencyRelationship} onChange={(event) => setEmployeeDraft((current) => ({ ...current, emergencyRelationship: event.target.value }))} /></label>
                <label><span>Emergency phone</span><input type="tel" inputMode="tel" placeholder="(708) 555-0123" value={employeeDraft.emergencyPhone} onChange={(event) => setEmployeeDraft((current) => ({ ...current, emergencyPhone: event.target.value }))} onBlur={() => setEmployeeDraft((current) => ({ ...current, emergencyPhone: formatPhoneNumber(current.emergencyPhone) }))} /></label>
              </div></fieldset>
              <fieldset id="employee-locker" tabIndex={-1}><legend>Locker</legend>
                {testMember ? <p>Locker is unavailable in member preview.</p> : employeeDraft.id ?
                  <EmployeeLocker key={employeeDraft.id} employee={employeeDraft.id} /> :
                  <p>Save this employee first, then open Locker to issue gear.</p>}
              </fieldset>
              <fieldset id="employee-notes" tabIndex={-1}><legend>Administrative notes</legend><label className="notes-field"><span>Internal notes</span><textarea rows={3} placeholder="Restrictions, payroll notes, rehire eligibility, or other important information" value={employeeDraft.notes} onChange={(event) => setEmployeeDraft((current) => ({ ...current, notes: event.target.value }))} /></label></fieldset>
              </fieldset><div className="employee-form-footer"><button type="button" className="quiet-button" disabled={employeeSaving} onClick={closeEmployeeEditor}>Cancel · Back to roster</button><button type="submit" className="primary-action" disabled={employeeSaving}>{employeeSaving ? "Saving…" : "Save employee"}</button></div>
            </form>}
            <CrewGroups preview={Boolean(testMember)} />
            <EmployeeAccountSetup employees={data.employees} {...employeeAccounts} canLink={access.permissions.includes("permissions.manage")} /><section className="content-card employee-roster-card"><div className="section-header"><div><h2>Employee roster</h2><p>Ended employees remain here for payroll history and can be updated or rehired.</p></div><div className="employee-form-actions"><span className="count-badge">{data.employees.length} records</span></div></div>
              {data.employees.length === 0 && <div className="action-empty-state"><Icon name="users" size={28}/><div><strong>No employees yet</strong><p>Add the first employee to begin staffing, timesheets, and payroll.</p></div></div>}
              <label className="portal-roster-search"><span>Find an employee</span><input type="search" value={employeeSearch} onChange={event => setEmployeeSearch(event.target.value)} placeholder="Name, employee number, rank, or phone…" /></label>
              {employeeSearch && <p className="portal-inline-status"><button type="button" className="quiet-button" onClick={() => setEmployeeSearch("")}>Clear employee search</button></p>}
              <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Employee #</th><th>Rank / pay scale</th><th>Driver</th><th>Acting Officer</th><th>Phone</th><th>Start</th><th>Last Day</th><th>Status</th><th>App account</th><th></th></tr></thead><tbody>{data.employees.filter(employee => `${employee.name} ${employee.employeeNumber ?? ""} ${employee.rank} ${employee.phone ?? ""}`.toLowerCase().includes(employeeSearch.trim().toLowerCase())).sort((a, b) => compareEmployeeNames(a.name, b.name)).map((employee) => {
                const payrollStatus = employmentStatus(employee);
                return <tr key={employee.id}><td data-label="Employee"><span className="person-icon employee-list-photo">{employee.photoUpdatedAt ? <img src={`/api/employee-photo/${employee.id}?v=${encodeURIComponent(employee.photoUpdatedAt)}`} alt="" /> : <Icon name="users"/>}</span><strong>{displayName(employee.name)}</strong></td><td data-label="Employee #">{employee.employeeNumber || "—"}</td><td data-label="Rank / pay scale">{employee.rank}{isPayrollManagerView && <small className="employee-roster-rate">{formatMoney(employee.regularRate)}/hr</small>}</td><td data-label="Driver">{employee.driverStatus || "—"}</td><td data-label="Acting Officer"><span className={`ao-eligibility ${employee.actingOfficerEligible ? "eligible" : ""}`}>{employee.actingOfficerEligible ? "Eligible" : "Not eligible"}</span></td><td data-label="Phone">{formatPhoneNumber(employee.phone) || "—"}</td><td data-label="Start">{employee.startDate || "—"}</td><td data-label="Last Day">{employee.endDate || "—"}</td><td data-label="Status"><span className={`employment-status ${payrollStatus.toLowerCase()}`}>{payrollStatus}</span></td><td data-label="App account"><EmployeeAccountBadge employee={employee} setup={employeeAccounts.setup} /></td><td data-label="Actions"><div className="employee-row-actions"><button className="invite-employee" title={!employee.email ? "Edit this employee and add a login email before sending an invitation." : "Send a login invitation"} disabled={!employee.email || Boolean(invitingEmail)} onClick={() => void sendEmployeeInvite(employee)}>{invitingEmail === employee.email?.trim().toLowerCase() ? "Sending..." : "Invite"}</button><button className="edit-employee" onClick={() => editEmployee(employee)}>Edit</button><button className="delete-employee" onClick={() => setEmployeeToDelete(employee)}>Delete</button></div></td></tr>;
              })}</tbody></table></div>
            </section>
          </section>}

          {activeNav === "Rates & Rules" && rulesDraft && <fieldset className="settings-layout payroll-rules-fields" disabled={rulesSaving}>
              <legend className="sr-only">Payroll rates and rules</legend>
              {employeeRateContext && <section className="employee-rate-context" aria-label="Selected employee pay scale"><div><strong>Pay scale for {employeeRateContext.name}</strong><p>{data.payScales.find(scale => scale.id === employeeRateContext.scaleId)?.label} · The matching scale is highlighted below. Review the effective date before saving.</p><small>Changing a scale affects every employee assigned to it. Administrator access stays separate.</small></div><button type="button" className="quiet-button" onClick={() => navigate("Employees", { query: employeeRateContext.name })}>Back to employee roster</button></section>}
              <SaveStatus state={rulesSaving ? "saving" : rulesSaveError ? "failed" : rulesDirty ? "unsaved" : "saved"} detail={rulesSaveError || "Review the effective date, then save all rates together."} onRetry={() => void saveRules()} />
              <article className="content-card rules-card"><div className="section-header"><div><h2>Payroll rules</h2><p>Set the rules used to calculate payroll. Review the effective date before saving.</p></div></div><div className="settings-grid"><label><span>Overtime threshold</span><div className="input-unit"><input type="number" min="0" step="1" value={rulesDraft.overtimeThreshold} onChange={(event) => setRulesDraft({ ...rulesDraft, overtimeThreshold: safeNumber(event.target.value) })} /><b>hours</b></div></label><label><span>Acting Officer stipend</span><div className="input-unit"><b>$</b><input type="number" value={ACTING_OFFICER_STIPEND_PER_HOUR.toFixed(2)} readOnly aria-readonly="true" /><b>/ AO hr</b></div><small>Straight stipend only—never multiplied for overtime or holidays.</small></label><label><span>DPW multiplier</span><div className="input-unit"><input type="number" value={1.5} readOnly aria-readonly="true" /><b>× rate</b></div></label></div></article>
            <article className="content-card"><div className="section-header"><div><h2>Pay rates</h2><p>Rates apply from the selected date forward. Backdated changes can affect calculated payroll; review historical periods before changing an earlier date.</p></div></div><div className="rate-effective-control"><label><span>Effective pay-period date *</span><input type="date" required value={rateEffectiveDate} onChange={(event) => changeRateEffectiveDate(event.target.value)} /></label><small>Select the first day of a payroll period: the 11th or 26th. Existing history before this date remains unchanged.</small></div><div className="rate-list"><div className="rate-head"><span>Pay scale</span><span>Straight Time / Normal</span><span>Overtime · 1.5×</span><span>Holiday · 1.5×</span></div>{scaleDraft.map((scale, index) => <div className={`rate-row${employeeRateContext?.scaleId === scale.id ? " selected-employee-scale" : ""}`} key={scale.id}><div><strong>{payScaleLabel(scale, true)}</strong><small className="rate-scale-members">Assigned to: {data.employees.filter(employee => employee.payScaleId === scale.id).slice(0, 3).map(employee => displayName(employee.name)).join(", ") || "No employees"}{data.employees.filter(employee => employee.payScaleId === scale.id).length > 3 ? ` and ${data.employees.filter(employee => employee.payScaleId === scale.id).length - 3} more` : ""}</small>{visibleNav.includes("Employees") && access.permissions.includes("permissions.manage") && <details className="rate-assignment-editor"><summary>Edit employees assigned to {scale.label}</summary><p>Choose a member, then select Edit and change their pay scale in Employment. Save the employee profile to confirm the assignment. Changing a pay scale can affect payroll calculations and rank permissions; review before saving.</p>{data.employees.filter(employee => employee.payScaleId === scale.id).map(employee => <button type="button" className="quiet-button" key={employee.id} onClick={() => navigate("Employees", { query: employee.name })}>Edit assignment for {displayName(employee.name)} →</button>)}<button type="button" className="quiet-button" onClick={() => navigate("Employees")}>Choose another employee to assign →</button></details>}</div><label><span className="mobile-rate-label">Straight Time / Normal</span><b>$</b><input aria-label={`${scale.label} Straight Time / Normal Rate`} type="number" min="0" step="0.01" value={scale.regularRate} onChange={(event) => changeBaseRate(index, safeNumber(event.target.value))} /></label><label className="calculated-rate"><span className="mobile-rate-label">Overtime · 1.5×</span><b>$</b><input aria-label={`${scale.label} Overtime Rate`} readOnly value={scale.overtimeRate.toFixed(2)} /><em>Auto</em></label><label className="calculated-rate"><span className="mobile-rate-label">Holiday · 1.5×</span><b>$</b><input aria-label={`${scale.label} Holiday Rate`} readOnly value={scale.holidayRate.toFixed(2)} /><em>Auto</em></label></div>)}</div><button className="primary-action save-rules" onClick={() => void saveRules()}>Save Rates Effective {rateEffectiveDate}</button><div className="rate-history"><h3>Rate history</h3>{data.rateHistory.filter((rate, index, rows) => rows.findIndex((item) => item.effectiveDate === rate.effectiveDate) === index).slice(0, 8).map((rate) => <div key={rate.effectiveDate}><strong>{rate.effectiveDate}</strong><span>{data.rateHistory.filter((item) => item.effectiveDate === rate.effectiveDate).length} pay scales</span></div>)}</div></article>
          </fieldset>}
        </>)}
      </section>
      </CheckRepairProvider>
      <footer className="portal-footer"><div className="footer-identity">{!department?.isolated && <img src="/stickney-fd-patch.png?v=3" alt="Official Stickney Fire Department patch" width="56" height="56" />}<div><strong>{departmentName} Operations Portal</strong>{!department?.isolated && <><span>Stickney, Illinois</span><a href="tel:+17089747721">Cicero Consolidated Dispatch · (708) 974-7721</a></>}</div></div><div className="footer-links">{homePage !== "Dashboard" && homePage !== activeNav && <button onClick={() => navigate(homePage)}>{portalPageLabel(homePage)}</button>}{visibleNav.includes("Employee Contacts") && <button onClick={() => navigate("Employee Contacts")}>Employee contacts</button>}{visibleNav.includes("Phone Numbers") && <button onClick={() => navigate("Phone Numbers")}>Important phone numbers</button>}<span>For portal help, contact your department administrator.</span></div><p>© {new Date().getFullYear()} {departmentName} · Authorized use only</p></footer>
    </main></WorkspaceViewMemory>
  );
}
