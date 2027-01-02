"use client";
import { availabilitySnapshot } from "./availability-snapshot";
import { distributionConsent } from "./station-distribution";
import { SaveStatus } from "./save-status";
import { isScheduleSetupScreen } from "./scheduler-navigation";
import { ScheduleSetup } from './schedule-setup';
import { scheduleMonthRange } from './schedule-setup-model';
import { scheduleSaveFeedback } from './scheduler-save-feedback';
import SavedAvailabilityList from './saved-availability-list';

import "./scheduler-member.css";
import { schedulerAdminTask } from "./admin-tasks";
import { reminderTimings, reminderAudience, reminderExplanation } from "./scheduler-reminders";
import { RequiredConfirmationAdmin } from './required-confirmation';
import { useWorkspaceViewState } from './workspace-view-state';
import { useWorkspaceTaskReturn } from './workspace-task-navigation';
import { confirmLeavingWork, useUnsavedWork } from './use-unsaved-work';
import { containDialogTab } from './dialog-keyboard';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { normalizeScheduleTime, scheduleTimeBlocks } from "./schedule-time";
import { distributionOverlaps, recurringShiftOccursOnDate } from "./station-scheduler-logic";
import { expandAvailabilityDates } from "./availability-repeat";
import { canRequestRole, memberShiftList, shiftTimeLabel, shiftHasNotStarted } from "./scheduler-member-view";
import { calendarDayShifts, calendarShiftText } from './scheduler-calendar-view';
import { SchedulerCoverage } from "./scheduler-coverage";
import { ScheduleSafetyPanel } from './schedule-safety-panel';
import ReadinessReview from './readiness-review';
import { validQueueDate } from './task-queue-model';
import type { SavedScheduleSafety } from './schedule-safety-store';
import { filterOpenPositions, scheduleDateOffset, type VacancyFilters } from "./scheduler-overview";

type TestMember = { id: string; name: string; rank: string; effectivePermissions: string[] };

type Employee = {
  id: string; name: string; rank: string; roles: string;
  otHours?: number; mandatoryHours?: number; hoursThisPeriod?: number;
  notifyEmail?: number; notifyText?: number; startDate?: string; actingOfficerEligible?: number;
};
type ShiftType = { id: string; name: string; startTime: string; endTime: string; anchorDate: string; repeatEveryDays: number; color: string; active: number; sortOrder: number };
type ShiftTypeRole = { id: string; shiftTypeId: string; role: string; count: number };
type Entry = { id: string; entryDate: string; shiftTypeId: string };
type Slot = { id: string; entryId: string; role: string; employeeId: string | null; employeeName?: string; status: string; sortOrder: number; startTime: string; endTime: string; hasTimeOverride: number; isExtra: number; staffingReason?: string; entryDate: string; shiftTypeId: string };
type Standing = { id: string; employeeId: string; employeeName: string; shiftTypeId: string; role: string; active: number };
type Trade = { id: string; slotId: string; returnSlotId: string | null; role: string; fromEmployeeId: string; fromEmployeeName: string; targetEmployeeId: string | null; targetEmployeeName?: string; acceptedByEmployeeId: string | null; note: string; status: string; createdAt: string; entryDate: string };
type Claim = { id: string; slotId: string; role: string; employeeId: string; employeeName: string; note: string; status: string; createdAt: string; entryDate: string };
type TimeOff = { id: string; employeeId: string; employeeName: string; type: string; approverEmployeeId: string; approverName?: string; note: string; status: string; createdAt: string };
type TimeOffDate = { requestId: string; offDate: string };
type Availability = { id: string; employeeId: string; employeeName: string; availabilityDate: string; status: "available" | "unavailable"; allDay: number; startTime: string; endTime: string; note: string; updatedAt: string };
type ReminderRule = { id: string; type: string; label: string; offsets: string; emailEnabled: number; textEnabled: number; pushEnabled?: number; target: string; enabled: number };
type OtSetting = { exemptOffDuty: boolean; exemptAlreadyScheduled: boolean; exemptDeclined: boolean; exemptRecentlyMandated: boolean; recentDays: number; exemptMaxConsecutive: boolean; maxConsecutive: number; priorityOrder: string[] };
type OtOffer = { id: string; slotId: string; employeeId: string; employeeName: string; mode: string; status: string; rank: number };
type OtInterest = { id: string; slotId: string; employeeId: string; response: string };
type Weights = { seniorityWeight: number; hoursWeight: number; customWeight: number; customLabel: string };
type Notice = { openShifts: number; overdueShifts: number; pendingTrades: number; pendingClaims: number; pendingTimeOff: number };

type Data = {
  scheduleSafety?: SavedScheduleSafety;
  pushConfigured?: boolean;
  requestDeadlines?: { id: string; deadline: string }[];
  viewer: { employeeId: string | null; isAdmin: boolean; canSetup?: boolean; rank: string; roles: string[]; actingOfficerEligible: boolean; name: string };
  today: string;
  roles: string[];
  dayPositionRoles?: string[];
  employees: Employee[];
  shiftTypes: ShiftType[];
  shiftTypeRoles: ShiftTypeRole[];
  entries: Entry[];
  slots: Slot[];
  standingAssignments: Standing[];
  trades: Trade[];
  claims: Claim[];
  timeOff: TimeOff[];
  timeOffDates: TimeOffDate[];
  availability: Availability[];
  reminderRules: ReminderRule[];
  otSettings: { voluntary: OtSetting; mandatory: OtSetting } | null;
  otTiming: { awardDaysOut: number; completeByDaysOut: number };
  distributionWeights: Weights;
  otInterest: OtInterest[];
  otOffers: OtOffer[];
  awardBySlot: Record<string, { daysUntil: number; window: string }>;
  otStandings: Record<string, { voluntary: string[]; mandatory: string[] }>;
  notice: Notice;
};

const OT_CRITERIA: Record<string, string> = {
  leastOT: "Least overtime worked",
  leastMandatory: "Least mandatory time",
  mostSeniority: "Most seniority",
  leastSeniority: "Least seniority",
};
const timeOffTypes = [
  { id: "vacation", label: "Vacation" }, { id: "recovery", label: "Recovery" }, { id: "floating", label: "Floating" },
  { id: "sick", label: "Sick" }, { id: "official_business", label: "Official Business" },
];
const parseRoles = (value: string): string[] => { try { const p = JSON.parse(value || "[]"); return Array.isArray(p) ? p.map(String) : []; } catch { return []; } };
const friendlyDate = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const windowLabel: Record<string, string> = { early: "Early interest", award: "Award window", overdue: "Overdue" };
const shiftColorHex: Record<string, string> = {
  red: "#ef3340", black: "#2d3744", gold: "#f0a51a", blue: "#3182bd",
  green: "#22a55b", purple: "#805ad5", orange: "#ed8936",
};
const shiftTextColor = (color: string) => ["gold", "orange", "green"].includes(color) ? "#111827" : "#ffffff";
const monthTitle = (value: string) => new Date(`${value.slice(0, 7)}-01T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const fourDigitTime = (value: string) => value.replace(":", "").slice(0, 4);
const calendarTimeBlocks = scheduleTimeBlocks.filter((block) => ["morning", "afternoon", "overnight"].includes(block.id));
const availabilityOverlaps = (row: Availability, startTime: string, endTime: string) => {
  if (row.status !== "unavailable") return false;
  if (row.allDay) return true;
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const rowStart = minutes(row.startTime);
  let rowEnd = minutes(row.endTime);
  const shiftStart = minutes(startTime);
  let shiftEnd = minutes(endTime);
  if (rowEnd <= rowStart) rowEnd += 1440;
  if (shiftEnd <= shiftStart) shiftEnd += 1440;
  return rowStart < shiftEnd && shiftStart < rowEnd;
};
const employeeEligibleForRole = (employee: Employee, role: string) => {
  if (role === "Extra member" || role === "Firefighter" || role === "Training/Orientation") return true;
  return parseRoles(employee.roles).includes(role);
};

export default function StationScheduler({ testMember = null, initialTask = "", embedded = false, initialMonth, initialDate, onNavigate, onMonthChange, refreshToken = 0, onSaved, onDateChange }: { testMember?: TestMember | null; initialTask?: string; embedded?: boolean; initialMonth?: string; initialDate?: string; onNavigate?: (task: string, date?: string) => void; onMonthChange?: (month: string) => void; refreshToken?: number; onSaved?: () => void; onDateChange?: (date: string) => void }) {
  void testMember;
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTabState] = useWorkspaceViewState("scheduler-tab", "myshifts");
  const [previewMember, setPreviewMember] = useState(false);
  const previewReturn = useRef("overview");
  const navigationRef = useRef<HTMLDivElement>(null);
  const [jobChooserOpen, setJobChooserOpen] = useState(true);
  const navigationRequested = useRef(false);
  const setTab = useCallback((next: string) => {
    if (embedded && onNavigate) { onNavigate(next); return; }
    if (!confirmLeavingWork()) return;
    navigationRequested.current = true;
    setTabState(next);
  }, [setTabState, embedded, onNavigate]);
  useEffect(() => {
    if (!navigationRequested.current) return;
    navigationRequested.current = false;
    if (window.matchMedia("(max-width: 700px)").matches) {
      navigationRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [tab]);
  const [schedulerView, setSchedulerView] = useWorkspaceViewState<"admin" | "employee">("scheduler-view", "employee");
  const [selectedDate, setSelectedDate] = useWorkspaceViewState("scheduler-date", todayIso);
  const [savedSetupMonth, setSetupMonth] = useWorkspaceViewState("scheduler-setup-month", () => todayIso().slice(0, 7));
  const [adminDayMode, setAdminDayMode] = useWorkspaceViewState("scheduler-day-mode", true);
  const setupMonth = initialMonth || savedSetupMonth;
  const [notice, setNotice] = useState("");
  const embeddedTask = useRef("");
  useEffect(() => {
    if (!embedded || !data?.viewer.isAdmin || !initialTask || embeddedTask.current === initialTask || (isScheduleSetupScreen(initialTask) && data.viewer.canSetup !== true)) return;
    embeddedTask.current = initialTask;
    setNotice("");
    setPreviewMember(false);
    setSchedulerView("admin");
    setTabState(initialTask);
    if (initialTask === "calendar") {
      setAdminDayMode(false);
      if (initialDate && validQueueDate(initialDate)) setSelectedDate(initialDate);
    }
  }, [embedded, initialTask, initialDate, data?.viewer.isAdmin, data?.viewer.canSetup, setSchedulerView, setTabState, setSelectedDate, setAdminDayMode]);
  const adminDestinationApplied = useRef(false);
  useEffect(() => {
    if (!data || embedded || adminDestinationApplied.current) return;
    adminDestinationApplied.current = true;
    const requestedParams = new URLSearchParams(window.location.search);
    const requested = initialTask || requestedParams.get("adminTask") || "";
    const reviewDate = requestedParams.get('scheduleDate') || '';
    if(!testMember&&data.viewer.isAdmin&&validQueueDate(reviewDate)){setSelectedDate(reviewDate);setAdminDayMode(true);}
    if (!testMember && data.viewer.isAdmin && (!isScheduleSetupScreen(requested) || data.viewer.canSetup === true) && (schedulerAdminTask(requested) || ["availability", "confirmation", "setupRules"].includes(requested))) {
      setSchedulerView("admin");
      setTab(requested);
    } else if (requested === "calendar") setTab("calendar");
  }, [data, testMember, initialTask, embedded, setTab, setSchedulerView, setSelectedDate, setAdminDayMode]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dayReturn, setDayReturn] = useState("overview");
  const openStaffingDay = (date: string) => { if (embedded && onNavigate) { onNavigate('day', date); return; } setDayReturn(tab === "openAdmin" ? "openAdmin" : "overview"); setSelectedDate(date); setAdminDayMode(true); setTab("calendar"); };
  const [tradeSlotId, setTradeSlotId] = useState("");
  const [loadedAt, setLoadedAt] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const writing = useRef(false);
  const readGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++readGeneration.current;
    setRefreshing(true);
    setError("");
    try {
      const response = await fetch("/api/station-scheduler", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Unable to load the scheduler.");
      if (generation !== readGeneration.current) return;
      setData(payload);
      setStale(false);
      setLoadedAt(new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }));
    } catch (loadError) {
      if (generation !== readGeneration.current) return;
      setStale(true);
      setError(loadError instanceof Error ? loadError.message : "Unable to load the scheduler.");
    } finally {
      if (generation === readGeneration.current) setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshToken]);

  const act = useCallback(async (body: Record<string, unknown>) => {
    if (previewMember || testMember) { setError("Read-only preview. Return to editing before making changes."); return null; }
    if (writing.current || refreshing) return null;
    if (stale) { setError("Refresh the saved schedule before making another change."); return null; }
    writing.current = true;
    setBusy(true); setError(""); setNotice("");
    let authoritativeResponse = false;
    try {
      const response = await fetch("/api/station-scheduler", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
      const payload = await response.json();
      authoritativeResponse = response.status >= 400 && response.status < 500;
      if (!response.ok) {
        if (response.status === 409) setStale(true);
        throw new Error(payload.error ?? "Unable to save.");
      }
      if (payload.ok !== true) { setStale(true); throw new Error("The server did not confirm the save. Refresh the saved schedule before trying again."); }
      const action = String(body.action);
      const message = action === 'saveAvailability' ? 'Available days and hours saved. Next: review Saved entries below. Existing assignments are unchanged.' : action === 'saveStandingAssignment' || action === 'removeStandingAssignment' ? 'Recurring crew change saved. Review the saved Standing assignments list.' : ['updateDaySlot','updateDaySlotTime','createEntry','deleteEntry','deleteDaySlot'].includes(action) ? 'Day staffing change saved. Review the saved positions and times below.' : scheduleSaveFeedback(body).message;
      setNotice(message + (payload.note ? ' ' + String(payload.note) : ''));
      await load();
      onSaved?.();
      return payload;
    } catch (actError) {
      if (!authoritativeResponse) {
        setStale(true);
        setError("Save confirmation was not received. Refresh and check the saved schedule before retrying. Your selections are still here.");
      } else setError(actError instanceof Error ? actError.message : "Unable to save.");
      return null;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }, [load, previewMember, testMember, onSaved, stale, refreshing]);

  const employeeName = useCallback((id: string | null | undefined) => data?.employees.find((e) => e.id === id)?.name ?? "", [data]);
  const shiftTypeName = useCallback((id: string) => data?.shiftTypes.find((s) => s.id === id)?.name ?? "", [data]);

  const accountIsAdmin = data?.viewer.isAdmin ?? false;
  const isAdmin = accountIsAdmin && (embedded || schedulerView === "admin") && !previewMember;
  const canSetup = isAdmin && data?.viewer.canSetup === true;
  const adminTabs = [
    ["setup", "Set up a month"],
    ["overview", "Admin home"], ["openAdmin", "Open positions"], ["safety", "Schedule review"],
    ["calendar", "Calendar"], ["shiftTypes", "Shift Builder"], ["roster", "Roster & Assignments"],
    ["trades", "Trades"], ["requests", "Requests"], ["distribution", "Auto-Distribution"],
    ["availability", "Availability"], ["reminders", "Reminders"], ["confirmation", "Required confirmation"], ["setupRules", "Review rules"],
  ] as const;
  const employeeTabs = [
    ["myshifts", "My shifts"], ["open", "Open shifts"], ["trades", "Offer a trade"], ["accepttrades", "Accept a trade"],
    ["availability", "My Availability"],
    ["myrequests", "My Requests"], ["calendar", "Calendar"],
  ] as const;
  const tabs = isAdmin ? adminTabs.filter(([id]) => canSetup || !isScheduleSetupScreen(id)) : employeeTabs;
  const taskGroups = [
    { label: "Daily staffing", ids: ["overview", "openAdmin", "calendar", "availability", "safety", "distribution"] },
    { label: "Requests & trades", ids: ["requests", "trades"] },
    ...(canSetup ? [{ label: "Schedule setup", ids: ["setup", "shiftTypes", "roster", "reminders", "confirmation", "setupRules"] }] : []),
  ];
  const activeGroup = taskGroups.find(group => group.ids.includes(tab)) ?? taskGroups[0];
  const visibleTabs = isAdmin ? tabs.filter(([id]) => activeGroup.ids.includes(id)) : tabs;
  const returnTab = isAdmin ? (tab === "calendar" ? dayReturn : "overview") : "myshifts";
  const returnLabel = isAdmin ? (returnTab === "openAdmin" ? "open positions" : "schedule tasks") : "my shifts";
  const managedReturn = useWorkspaceTaskReturn("Scheduling", data && !embedded && !previewMember && tab !== (isAdmin ? "overview" : "myshifts") ? returnLabel : null, () => setTab(returnTab), { task: tabs.find(([id]) => id === tab)?.[1], record: tab === "calendar" ? friendlyDate(selectedDate) : undefined, disabled: busy });

  if (error && !data) return <div className="scheduler"><p className="error" role="alert">{error}</p><button type="button" disabled={refreshing} onClick={() => void load()}>{refreshing ? "Retrying…" : "Retry schedule"}</button></div>;
  if (!data) return <div key="loading" className="scheduler scheduler-loading" aria-busy="true" aria-label="Loading station schedule"><p role="status">Loading the scheduler…</p><div className="scheduler-loading-panels" aria-hidden="true"><span /><span /><span /><span /></div></div>;

  return (
    <div key={`${isAdmin ? "admin" : "member"}:${tab}`} className={`scheduler${embedded ? " scheduler-embedded" : ""}`}>
      {!embedded && <>
      <header className="scheduler-brand">
        <div className="scheduler-brand-mark" aria-hidden="true">S</div>
        <div>
          <strong>Stickney Scheduler</strong>
          <span>Fire · EMS · Department staffing</span>
        </div>
        <button type="button" className="link" disabled={refreshing || busy} onClick={() => void load()}>{refreshing ? "Refreshing…" : "Refresh schedule"}</button>
      </header>
      <div className="scheduler-view-bar" aria-label="Choose scheduler view">
        {accountIsAdmin && <button type="button" className={isAdmin ? "current" : ""} aria-pressed={isAdmin} title="Open administrator scheduling tools" onClick={() => { if (!confirmLeavingWork()) return; setSchedulerView("admin"); navigationRequested.current = true; setTabState("overview"); setPreviewMember(false); }}>Admin</button>}
        <button type="button" className={!isAdmin ? "current" : ""} aria-pressed={!isAdmin} onClick={() => { if (!confirmLeavingWork()) return; setSchedulerView("employee"); navigationRequested.current = true; setTabState("myshifts"); setPreviewMember(false); }}>My Schedule</button>
        <strong>{data.viewer.name || "Department member"}</strong>
        {isAdmin && <button type="button" className="scheduler-preview-button" disabled={busy || refreshing || Boolean(error)} title={error ? "Reload the saved schedule before previewing." : "Preview the last successfully loaded schedule without changing it."} onClick={() => { if (!confirmLeavingWork()) return; previewReturn.current = tab; setPreviewMember(true); setTabState("calendar"); }}>Preview member layout</button>}
      </div>
      </>}
      {previewMember && <div className="workspace-preview-banner" role="status"><div><strong>Member layout preview · read only</strong><p>Saved schedule for {friendlyDate(selectedDate)}. This does not sign in as another member or test their permissions. No requests or assignments can be saved here.</p></div><button type="button" onClick={() => { setPreviewMember(false); setSchedulerView("admin"); setTabState(previewReturn.current); }}>← Back to editing</button></div>}
      <p className="muted">{stale ? "Schedule could not be confirmed. Refresh before relying on these assignments." : `Last loaded ${loadedAt} Central time. Refresh to check for changes.`}</p>
      {embedded && isAdmin && <button type="button" disabled={busy || refreshing || stale} onClick={() => { if (!confirmLeavingWork()) return; previewReturn.current = tab; setPreviewMember(true); setTabState('calendar'); }}>Preview member layout</button>}
      {error && <div className="error" role="alert"><p>{error}</p><p>Your unsaved inputs stay on this screen. Review the message, then retry the action.</p><button type="button" disabled={refreshing || busy} onClick={() => void load()}>Retry loading saved schedule</button></div>}
      {notice && <div className="success" role="status"><p>{notice}</p>{!isAdmin && !previewMember && <button type="button" onClick={() => setTab("myrequests")}>View my request status →</button>}</div>}
      {!embedded && <div ref={navigationRef} className="scheduler-navigation-anchor">
      <details className="scheduler-job-chooser" open={jobChooserOpen} onToggle={event => setJobChooserOpen(event.currentTarget.open)}>
      <summary>Schedule sections · {tabs.find(([id]) => id === tab)?.[1] || "Choose a task"}</summary>
      {isAdmin && <nav className="scheduler-task-groups" aria-label="Scheduling task groups">{taskGroups.map(group => <button type="button" key={group.label} aria-pressed={group === activeGroup} onClick={() => { if (!confirmLeavingWork()) return; setTabState(group.ids[0]); }}>{group.label}</button>)}</nav>}
      <label className="scheduler-mobile-picker"><span>{isAdmin ? "Admin tools" : "Scheduling"}</span><select aria-label="Choose scheduling screen" value={tab} onChange={(event) => setTab(event.target.value)}>
        {visibleTabs.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <nav className={`scheduler-tabs${!isAdmin ? " scheduler-member-tabs" : " scheduler-admin-tabs"}`} aria-label="Scheduling tasks">
        {visibleTabs.map(([id, label]) => (
          <button key={id} aria-current={tab === id ? "page" : undefined} className={tab === id ? "current" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      </details>
      </div>}
      {!embedded && tab !== (isAdmin ? "overview" : "myshifts") && !previewMember && <div className="scheduler-task-context">{!managedReturn && <button type="button" onClick={() => setTab(returnTab)}>← Back to {returnLabel}</button>}<strong>{tabs.find(([id]) => id === tab)?.[1]}{tab === "calendar" ? ` · ${friendlyDate(selectedDate)}` : ""}</strong></div>}
      {!embedded && canSetup && !previewMember && tab !== 'setup' && <p><button type="button" className="link" onClick={() => setTab('setup')}>Set up a month →</button></p>}
      <fieldset className="scheduler-workspace-fields" disabled={previewMember || Boolean(testMember) || refreshing || stale || busy}>
      {canSetup && tab === 'setup' && <ScheduleSetup data={data} month={setupMonth} onMonth={value => { setSetupMonth(value); onMonthChange?.(value); }} onOpen={screen => {
        const range = scheduleMonthRange(setupMonth);
        if (!range) return;
        if (embedded && onNavigate) { onNavigate(screen, range.from); return; }
        if (!confirmLeavingWork()) return;
        setSelectedDate(range.from);
        if (screen === 'calendar') setAdminDayMode(false);
        navigationRequested.current = true;
        setTabState(screen);
      }} />}

      {isAdmin && tab === "overview" && <section className="scheduler-admin-home">
        <h3>What needs attention?</h3>
        <p className="muted">Review staffing → choose a day → save each assignment. Requests and trades change the roster only after approval.</p>
        <div className="scheduler-task-choices">
          {canSetup && <button onClick={() => setTab('setup')}><strong>Set up a month</strong><span>Keep recurring crews, check availability, fill openings, then review.</span></button>}
          <button onClick={() => openStaffingDay(data.today)}><strong>Staff today</strong><span>See the crew, fill a position, or adjust one day’s schedule.</span></button>
          <button onClick={() => setTab("openAdmin")}><strong>Open positions · next 7 days: {filterOpenPositions(data.slots, data.today, { from: data.today, through: scheduleDateOffset(data.today, 6), role: "", shiftTypeId: "" }).length}</strong><span>Find a position to fill. Filter by date, role, or shift; all loaded future dates remain available.</span></button>
          <button onClick={() => setTab("requests")}><strong>Review shift requests · {data.claims.filter((claim) => claim.status === "pending").length}</strong><span>Approve or deny members asking to work an open position.</span></button>
          <button onClick={() => setTab("trades")}><strong>Review trades · {data.trades.filter((trade) => ["pending", "awaiting_acceptance"].includes(trade.status) && trade.acceptedByEmployeeId).length}</strong><span>Review accepted trades. Offers still waiting on a member stay separate.</span></button>
        </div>
        <SchedulerCoverage today={data.today} entries={data.entries} slots={data.slots} onDay={openStaffingDay} onBuild={canSetup ? () => setTab("shiftTypes") : undefined} />
        {canSetup && <details className="scheduler-setup-guide"><summary>Set up or change the schedule</summary><ol>
          <li><button type="button" className="link" onClick={() => setTab("shiftTypes")}>1. Build shifts & required positions</button><span>Set times, repeating days, and minimum seats.</span></li>
          <li><button type="button" className="link" onClick={() => setTab("roster")}>2. Review members & standing assignments</button><span>Check qualifications and recurring assignments.</span></li>
          <li><button type="button" className="link" onClick={() => setTab("availability")}>3. Review availability</button><span>Confirm the dates and hours members submitted.</span></li>
          <li><button type="button" className="link" onClick={() => setTab("distribution")}>4. Fill a date range</button><span>Use Auto-Distribution, then review the resulting calendar.</span></li>
          <li><button type="button" className="link" onClick={() => setTab("calendar")}>5. Review the saved calendar</button><span>Check saved assignments and remaining openings. Setup does not turn on automatic texts or emails.</span></li>
        </ol></details>}
      </section>}
      {isAdmin && tab === "openAdmin" && <AdminOpenPositions data={data} onDay={openStaffingDay} />}
      {isAdmin && (tab === "safety" || (canSetup && tab === "setupRules")) && <><ScheduleSafetyPanel slots={data.slots} members={data.employees} saved={data.scheduleSafety} today={data.today} canEdit={canSetup && !testMember && (!embedded || tab === "setupRules")} busy={busy || refreshing || Boolean(error)} onSave={act} onDay={openStaffingDay} />{!previewMember&&!testMember&&<ReadinessReview scope="staffing"/>}</>}

      {!isAdmin && !data.viewer.employeeId && <p role="status">Your login is not linked to a member record. Ask an administrator to link it before making personal requests. Administrator tools remain available above.</p>}
      {tab === "myshifts" && !isAdmin && <><div className="scheduler-member-shortcuts" aria-label="My scheduling actions"><button type="button" onClick={() => setTab("availability")}>Update my availability →</button><button type="button" onClick={() => setTab("myrequests")}>Track my requests →</button><button type="button" onClick={() => setTab("accepttrades")}>Trade offers · {incomingTradesFor(data).length} →</button></div><MemberShifts data={data} onOpen={() => setTab("open")} onTrade={(id) => { setTradeSlotId(id); setTab("trades"); }} /></>}
      {tab === "open" && !isAdmin && <MemberOpenShifts data={data} act={act} busy={busy || refreshing || Boolean(error)} />}
      {tab === "accepttrades" && !isAdmin && <MyRequestsScreen data={data} act={act} busy={busy} incomingOnly />}

      {tab === "calendar" && <CalendarScreen data={data} isAdmin={isAdmin} adminDayMode={adminDayMode} setAdminDayMode={setAdminDayMode} selectedDate={selectedDate} setSelectedDate={value => { setSelectedDate(value); onDateChange?.(value); onMonthChange?.(value.slice(0, 7)); }} act={act} busy={busy} employeeName={employeeName} shiftTypeName={shiftTypeName} onTrade={(id) => { setTradeSlotId(id); setTab("trades"); }} />}
      {tab === "shiftTypes" && canSetup && <ShiftBuilder data={data} act={act} busy={busy} />}
      {tab === "roster" && canSetup && <RosterScreen data={data} act={act} busy={busy} shiftTypeName={shiftTypeName} />}
      {tab === "requests" && isAdmin && <RequestsScreen data={data} act={act} busy={busy} employeeName={employeeName} mode="claims" />}
      {tab === "trades" && isAdmin && <RequestsScreen data={data} act={act} busy={busy} employeeName={employeeName} mode="trades" />}
      {tab === "trades" && !isAdmin && <TradeRequestScreen initialSlotId={tradeSlotId} data={data} act={act} busy={busy} />}
      {tab === "timeoff" && isAdmin && <TimeOffScreen data={data} isAdmin={isAdmin} act={act} busy={busy} />}
      {tab === "availability" && <AvailabilityScreen data={data} isAdmin={isAdmin} act={act} busy={busy} initialMonth={isAdmin ? setupMonth : undefined} />}
      {tab === "distribution" && isAdmin && <DistributionScreen data={data} act={act} busy={busy} initialMonth={setupMonth} onReview={date => { if (embedded && onNavigate) { onNavigate('calendar', date); return; } setSelectedDate(date); setAdminDayMode(false); setTab('calendar'); }} />}
      {tab === "reminders" && canSetup && <RemindersScreen data={data} act={act} busy={busy} />}
      {tab === "confirmation" && canSetup && <RequiredConfirmationAdmin />}
      {tab === "myrequests" && !isAdmin && <MyRequestsScreen data={data} act={act} busy={busy} />}
      {tab === "otlist" && !isAdmin && <OtListScreen data={data} act={act} busy={busy} />}
      </fieldset>
    </div>
  );
}

function AdminOpenPositions({ data, onDay }: { data: Data; onDay: (date: string) => void }) {
  const empty = { from: "", through: "", role: "", shiftTypeId: "" };
  const [filters, setFilters] = useWorkspaceViewState<VacancyFilters>("scheduler-vacancy-filters", { ...empty, from: data.today, through: scheduleDateOffset(data.today, 6) });
  const [shown, setShown] = useState({ key: "", count: 50 });
  const filterKey = JSON.stringify(filters);
  const visibleCount = shown.key === filterKey ? shown.count : 50;
  const invalidRange = Boolean(filters.from && filters.through && filters.through < filters.from);
  const allOpen = filterOpenPositions(data.slots, data.today, empty);
  const open = filterOpenPositions(data.slots, data.today, filters);
  const setField = (field: keyof VacancyFilters, value: string) => setFilters(current => ({ ...current, [field]: value }));
  const shiftNames = new Map(data.shiftTypes.map(shift => [shift.id, `${shift.name} · ${shiftTimeLabel(shift.startTime, shift.endTime)}`]));
  return <section className="scheduler-member-list"><h3>Open positions</h3><p className="muted">Unfilled positions from today onward, including shifts already started today. Open a day to review availability, choose a qualified member, and save the assignment.</p>
    <div className="scheduler-member-shortcuts" aria-label="Open position date shortcuts"><button onClick={() => setFilters(current => ({ ...current, from: data.today, through: data.today }))}>Today</button><button onClick={() => setFilters(current => ({ ...current, from: data.today, through: scheduleDateOffset(data.today, 6) }))}>Next 7 days</button><button onClick={() => setFilters(current => ({ ...current, from: data.today, through: scheduleDateOffset(data.today, 13) }))}>Next 14 days</button><button className="link" onClick={() => setFilters(empty)}>Clear filters</button></div>
    <div className="scheduler-member-filters"><label>From date<input type="date" min={data.today} value={filters.from} onChange={event => setField("from", event.target.value)} /></label><label>Through date<input type="date" min={filters.from || data.today} aria-invalid={invalidRange} value={filters.through} onChange={event => setField("through", event.target.value)} /></label><label>Position<select value={filters.role} onChange={event => setField("role", event.target.value)}><option value="">All positions</option>{[...new Set(allOpen.map(slot => slot.role))].sort().map(role => <option key={role}>{role}</option>)}</select></label><label>Shift<select value={filters.shiftTypeId} onChange={event => setField("shiftTypeId", event.target.value)}><option value="">All shifts</option>{[...new Set(allOpen.map(slot => slot.shiftTypeId))].map(id => <option key={id} value={id}>{shiftNames.get(id) || "Department shift"}</option>)}</select></label></div>
    {invalidRange ? <p role="alert">Through date must be on or after From date.</p> : <p role="status">{open.length} loaded positions match these filters · Filters stay selected when you return.</p>}
    {!invalidRange && !open.length && <p>No open positions match these filters. This does not confirm staffing for dates without a loaded schedule.</p>}
    {open.slice(0, visibleCount).map((slot) => <article key={slot.id} className="scheduler-member-shift"><div><strong>{friendlyDate(slot.entryDate)} · {slot.role}</strong><span>{shiftNames.get(slot.shiftTypeId)?.split(" · ")[0] || "Department shift"} · {shiftTimeLabel(slot.startTime, slot.endTime)}</span><span>{slot.isExtra ? "Extra coverage" : "Required position"}{data.awardBySlot[slot.id]?.window === "overdue" ? " · Past award deadline" : ""}</span></div><button onClick={() => onDay(slot.entryDate)} aria-label={`Open day staffing for ${friendlyDate(slot.entryDate)} ${slot.role} ${slot.startTime}`}>Open day →</button></article>)}
    {open.length > visibleCount && <div className="scheduler-member-shortcuts"><span>Showing the first {visibleCount} matching positions.</span><button type="button" onClick={() => setShown({ key: filterKey, count: visibleCount + 50 })}>Show {Math.min(50, open.length - visibleCount)} more positions</button></div>}
  </section>;
}

function MemberShifts({ data, onOpen, onTrade }: { data: Data; onOpen: () => void; onTrade: (id: string) => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);
  const mine = memberShiftList(data.slots, data.viewer.employeeId, data.today, now);
  return <section className="scheduler-member-list" aria-labelledby="my-shifts-heading">
    <div className="entry-head"><div><h3 id="my-shifts-heading">When am I working?</h3><p className="muted">Your current and upcoming saved assignments. Overnight duty stays visible until the shift ends. Times are Central, using the 24-hour clock.</p></div><button onClick={onOpen}>Find an open shift</button></div>
    {!mine.length && <p>No current or upcoming assignments in the loaded schedule. You can still check open shifts or submit your availability.</p>}
    {mine.map((slot) => {
      const pending = data.trades.some((trade) => trade.slotId === slot.id && ["pending", "awaiting_acceptance"].includes(trade.status));
      const started = !shiftHasNotStarted(slot.entryDate, slot.startTime, now);
      return <article className="scheduler-member-shift" key={slot.id}>
        <div><span className="section-kicker">{friendlyDate(slot.entryDate)}{started ? " · On duty now" : " · Upcoming"}</span><strong>{shiftTimeLabel(slot.startTime, slot.endTime)}</strong><span>{slot.role} · {data.shiftTypes.find((shift) => shift.id === slot.shiftTypeId)?.name || "Department shift"}</span></div>
        {pending ? <p className="muted">Change requested — you are still assigned until approved.</p> : started ? <p className="muted">Shift underway. Contact the officer for a staffing change.</p> : <button onClick={() => onTrade(slot.id)} aria-label={`Request a change for ${friendlyDate(slot.entryDate)} ${slot.startTime} ${slot.role}`}>Trade / give away</button>}
      </article>;
    })}
  </section>;
}

function MemberOpenShifts({ data, act, busy }: { data: Data; act: (body: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const [date, setDate] = useState("");
  const [role, setRole] = useState("");
  const [reviewId, setReviewId] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const open = data.slots.filter((slot) => slot.status === "open" && shiftHasNotStarted(slot.entryDate, slot.startTime, now) && canRequestRole(slot.role, data.viewer))
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.startTime.localeCompare(b.startTime));
  const visible = open.filter((slot) => (!date || slot.entryDate === date) && (!role || slot.role === role));
  return <section className="scheduler-member-list" aria-labelledby="open-shifts-heading">
    <h3 id="open-shifts-heading">What shifts can I request?</h3>
    <p className="muted">Open positions matching your recorded qualifications. A request goes to review; it does not put you on the schedule. Times are Central.</p>
    <div className="scheduler-member-filters">
      <label>Date<input type="date" min={data.today} value={date} onChange={(event) => { setDate(event.target.value); setReviewId(""); }} /></label>
      <label>Position<select value={role} onChange={(event) => { setRole(event.target.value); setReviewId(""); }}><option value="">All my positions</option>{[...new Set(open.map((slot) => slot.role))].sort().map((position) => <option key={position}>{position}</option>)}</select></label>
      <button className="link" onClick={() => { setDate(""); setRole(""); setReviewId(""); }}>Clear filters</button>
    </div>
    {!visible.length && <p>{open.length ? "No open shifts match these filters. Try clearing the date or position." : "No open shifts match your recorded qualifications in the loaded schedule. If your qualifications are missing, ask an administrator to check your roster roles."}</p>}
    {visible.map((slot) => {
      const pending = data.claims.some((claim) => claim.slotId === slot.id && claim.employeeId === data.viewer.employeeId && claim.status === "pending");
      const deadline = data.requestDeadlines?.find(row => row.id === slot.id)?.deadline;
      const deadlineClosed = Boolean(deadline && !shiftHasNotStarted(deadline.slice(0,10),deadline.slice(11),now));
      const unavailable = data.availability.some((row) => row.employeeId === data.viewer.employeeId && row.availabilityDate === slot.entryDate && availabilityOverlaps(row, slot.startTime, slot.endTime));
      return <article className="scheduler-member-shift" key={slot.id}>
        {deadline && <p>Request by {deadline.replace("T", " at ")} Central time</p>}
        <div><span className="section-kicker">{friendlyDate(slot.entryDate)}</span><strong>{shiftTimeLabel(slot.startTime, slot.endTime)}</strong><span>{slot.role}</span></div>
        {pending ? <p role="status">Requested — awaiting review</p> : deadlineClosed ? <p>Request deadline passed. Contact a schedule administrator.</p> : unavailable ? <p className="muted">Your availability says you cannot work this time. Update it under My Availability if needed.</p> : reviewId === slot.id ? <div className="scheduler-request-confirm">
          <p>Send this shift request for review? You are not assigned until approved.</p>
          <button disabled={busy} onClick={async () => { if (!shiftHasNotStarted(slot.entryDate, slot.startTime, new Date())) { setNow(new Date()); setReviewId(""); return; } if (await act({ action: "submitClaim", slotId: slot.id })) setReviewId(""); }}>{busy ? "Sending…" : "Send shift request"}</button>
          <button className="link" disabled={busy} onClick={() => setReviewId("")}>Cancel</button>
        </div> : <button disabled={busy} onClick={() => setReviewId(slot.id)}>Review & request</button>}
      </article>;
    })}
  </section>;
}

function CalendarScreen({ data, isAdmin, adminDayMode, setAdminDayMode, selectedDate, setSelectedDate, act, busy, employeeName, shiftTypeName, onTrade }: {
  data: Data; isAdmin: boolean; selectedDate: string; setSelectedDate: (d: string) => void;
  adminDayMode: boolean; setAdminDayMode: (value: boolean) => void;
  act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; employeeName: (id: string | null | undefined) => string; shiftTypeName: (id: string) => string;
  onTrade: (slotId: string) => void;
}) {
  const [newShiftType, setNewShiftType] = useState("");
  const [rotationIndex, setRotationIndex] = useWorkspaceViewState("scheduler-calendar-time-index", 0);
  const [rotationPaused, setRotationPaused] = useState(true);
  const [calendarWindow, setCalendarWindow] = useWorkspaceViewState<'all' | 'block'>('scheduler-calendar-time-window', 'all');
  const [dayViewOpen, setDayViewOpen] = useState(false);
  const dayDialog = useRef<HTMLDialogElement>(null);
  const dayCloseButton = useRef<HTMLButtonElement>(null);
  const dayOpener = useRef<HTMLButtonElement | null>(null);
  const calendarRoot = useRef<HTMLDivElement>(null);
  const returnFocusFrame = useRef<number | null>(null);
  const [calendarScope, setCalendarScope] = useWorkspaceViewState("scheduler-calendar-scope", "mine");
  const showAllSchedule = isAdmin || calendarScope === "all";
  const inlineDayView = isAdmin && adminDayMode;
  const modalDayOpen = dayViewOpen && !inlineDayView;
  const DayContainer = inlineDayView ? "section" : "dialog";
  const closeDayView = () => {
    if (busy || !confirmLeavingWork()) return;
    setDayViewOpen(false);
  };
  const myId = data.viewer.employeeId;
  const activeShiftIds = useMemo(() => new Set(data.shiftTypes.filter((shift) => shift.active).map((shift) => shift.id)), [data.shiftTypes]);
  const entriesByDate = useMemo(() => {
    const grouped = new Map<string, Entry[]>();
    const datesWithActiveBuiltShifts = new Set(data.entries.filter((entry) => activeShiftIds.has(entry.shiftTypeId)).map((entry) => entry.entryDate));
    for (const entry of data.entries) {
      if (datesWithActiveBuiltShifts.has(entry.entryDate) && !activeShiftIds.has(entry.shiftTypeId)) continue;
      grouped.set(entry.entryDate, [...(grouped.get(entry.entryDate) ?? []), entry]);
    }
    return grouped;
  }, [activeShiftIds, data.entries]);
  const slotsByDate = useMemo(() => {
    const grouped = new Map<string, Slot[]>();
    for (const slot of data.slots) grouped.set(slot.entryDate, [...(grouped.get(slot.entryDate) ?? []), slot]);
    return grouped;
  }, [data.slots]);
  const assignedSlotsByEmployee = useMemo(() => {
    const grouped = new Map<string, Slot[]>();
    for (const slot of data.slots) {
      if (slot.status !== "filled" || !slot.employeeId) continue;
      const slots = grouped.get(slot.employeeId) ?? [];
      slots.push(slot);
      grouped.set(slot.employeeId, slots);
    }
    return grouped;
  }, [data.slots]);
  const availabilityByDate = useMemo(() => {
    const grouped = new Map<string, Availability[]>();
    for (const row of data.availability) grouped.set(row.availabilityDate, [...(grouped.get(row.availabilityDate) ?? []), row]);
    return grouped;
  }, [data.availability]);
  const daySlots = (slotsByDate.get(selectedDate) ?? []).filter((slot) => showAllSchedule || slot.employeeId === myId);
  const dayAvailability = (availabilityByDate.get(selectedDate) ?? []).filter((row) => isAdmin || row.employeeId === myId);
  const dayEntries = (entriesByDate.get(selectedDate) ?? []).filter((entry) => showAllSchedule || daySlots.some((slot) => slot.entryId === entry.id));
  const selectedDayShiftIds = useMemo(
    () => new Set((entriesByDate.get(selectedDate) ?? []).map((entry) => entry.shiftTypeId)),
    [entriesByDate, selectedDate],
  );
  const matchingBuiltShifts = useMemo(
    () => data.shiftTypes.filter((shift) => shift.active &&
      recurringShiftOccursOnDate(shift.anchorDate, Number(shift.repeatEveryDays), selectedDate) &&
      !selectedDayShiftIds.has(shift.id)),
    [data.shiftTypes, selectedDate, selectedDayShiftIds],
  );
  const monthKey = selectedDate.slice(0, 7);
  const firstDay = new Date(`${monthKey}-01T12:00:00`);
  const daysInMonth = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: firstDay.getDay() + daysInMonth }, (_, index) => index < firstDay.getDay() ? null : index - firstDay.getDay() + 1);
  const dateForDay = (day: number) => `${monthKey}-${String(day).padStart(2, "0")}`;
  const changeMonth = (delta: number) => {
    const next = new Date(firstDay.getFullYear(), firstDay.getMonth() + delta, 1, 12);
    setRotationPaused(true);
    setSelectedDate(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`);
  };

  useEffect(() => {
    if (rotationPaused || calendarWindow === 'all' || (isAdmin && adminDayMode)) return;
    const timer = window.setInterval(() => { if (!document.hidden) setRotationIndex((current) => (current + 1) % calendarTimeBlocks.length); }, 12_000);
    return () => window.clearInterval(timer);
  }, [rotationPaused, calendarWindow, isAdmin, adminDayMode, setRotationIndex]);

  const activeWindow = calendarWindow === 'all' ? null : calendarTimeBlocks[rotationIndex % calendarTimeBlocks.length];

  useEffect(() => {
    const element = dayDialog.current;
    if (!modalDayOpen || !element) return;
    if (returnFocusFrame.current !== null) window.cancelAnimationFrame(returnFocusFrame.current);
    const opener = dayOpener.current;
    const calendar = calendarRoot.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    dayCloseButton.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      // A confirmed save can refresh the calendar before dismissal. Restore a
      // connected day button after React finishes that update, including when
      // changing month replaced the original opener.
      returnFocusFrame.current = window.requestAnimationFrame(() => {
        const target = opener?.isConnected ? opener : calendar?.isConnected ? calendar.querySelector<HTMLButtonElement>('button[data-calendar-date].selected') : null;
        target?.focus({ preventScroll: true });
        returnFocusFrame.current = null;
      });
    };
  }, [modalDayOpen]);

  useEffect(() => {
    setNewShiftType("");
  }, [selectedDate]);

  return (
    <div className="scheduler-grid" ref={calendarRoot}>
      {isAdmin && <div className="scheduler-admin-calendar-toolbar"><button aria-pressed={adminDayMode} onClick={() => { setAdminDayMode(true); setDayViewOpen(false); }}>Day staffing</button><button aria-pressed={!adminDayMode} onClick={() => { setAdminDayMode(false); setDayViewOpen(false); }}>Month calendar</button><button className="link" onClick={() => setSelectedDate(data.today)}>Today</button></div>}
      {(!isAdmin || !adminDayMode) && <section className="wide scheduler-month-card">
        {!isAdmin && <div className="scheduler-calendar-scope"><span>Show on calendar</span><div className="scheduler-calendar-choices" role="group" aria-label="Show on calendar">
          <button type="button" aria-pressed={calendarScope === 'mine'} onClick={() => setCalendarScope('mine')}>My shifts</button>
          <button type="button" aria-pressed={calendarScope === 'all'} onClick={() => setCalendarScope('all')}>All scheduled</button>
        </div></div>}
        <div className="scheduler-month-head">
          <h3>{monthTitle(selectedDate)}{!isAdmin && <small className="personal-calendar-label">{showAllSchedule ? "All scheduled · department view" : "My shifts only"}</small>}</h3>
          <div className="scheduler-month-actions">
            <button type="button" aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
            <button type="button" aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
          </div>
        </div>
        <div className="scheduler-calendar-time-controls">
          <div className="scheduler-calendar-time-picker"><span>Show times</span><div className="scheduler-calendar-choices" role="group" aria-label="Show calendar times">
            <button type="button" aria-pressed={!activeWindow} onClick={() => { setRotationPaused(true); setCalendarWindow('all'); }}>All times</button>
            {calendarTimeBlocks.map((block, index) => <button key={block.id} type="button" aria-pressed={Boolean(activeWindow && rotationIndex % calendarTimeBlocks.length === index)} onClick={() => { setRotationPaused(true); setCalendarWindow('block'); setRotationIndex(index); }}>
              <strong>{['Morning', 'Noon', 'Night'][index]}</strong><small>{shiftTimeLabel(block.startTime, block.endTime)}</small>
            </button>)}
          </div></div>
          <button type="button" className="calendar-rotation-button" aria-pressed={!rotationPaused} onClick={() => {
            if (!rotationPaused) { setRotationPaused(true); return; }
            if (calendarWindow === 'all') setRotationIndex(0);
            setCalendarWindow('block'); setRotationPaused(false);
          }}>{rotationPaused ? 'Auto-cycle times' : 'Pause cycling'}</button>
          <span className="calendar-window-status" role="status">{activeWindow ? `${rotationPaused ? 'Holding' : 'Cycling every 12 seconds ·'} ${activeWindow.label}` : 'Showing every saved shift time'}</span>
        </div>
        <div className="scheduler-legend">
          {data.shiftTypes.filter((s) => s.active).slice(0, 5).map((s) => <span key={s.id}><i style={{ background: shiftColorHex[s.color] ?? s.color }} />{s.name} · {s.startTime}–{s.endTime}</span>)}
          <span><i className="open-dot" />Open slot</span>
        </div>
        <p className="scheduler-scroll-hint" aria-hidden="true">Swipe sideways to see every day. Tap a day to open its full schedule.</p>
        <div className="scheduler-calendar-scroll">
          <div className="scheduler-weekdays" aria-hidden="true">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <span key={d}>{d}</span>)}</div>
          <div className="scheduler-month" role="grid" aria-label={monthTitle(selectedDate)}>
            {cells.map((day, index) => {
              if (!day) return <span className="calendar-blank" key={`blank-${index}`} />;
              const date = dateForDay(day);
              const entries = entriesByDate.get(date) ?? [];
              const visibleShifts = calendarDayShifts(entries, data.shiftTypes, slotsByDate.get(date) ?? [], myId, showAllSchedule, activeWindow);
              const visibleSlots = visibleShifts.flatMap(item => item.slots);
              const shift = visibleShifts[0]?.shift;
              const availability = (availabilityByDate.get(date) ?? []).filter((row) => isAdmin || row.employeeId === myId);
              const availableCount = availability.filter((row) => row.status === "available").length;
              const unavailableCount = availability.filter((row) => row.status === "unavailable").length;
              const hasOpen = showAllSchedule && visibleSlots.some((slot) => slot.status === "open");
              const coverageSummary = visibleSlots.map((slot) => slot.status === "open" ? `Open ${slot.role}` : `${employeeName(slot.employeeId)} assigned ${slot.role}`).join(", ");
              const ariaLabel = [`Open ${friendlyDate(date)}`, activeWindow?.label ?? 'All times', ...visibleShifts.map(item => item.shift.name), coverageSummary].filter(Boolean).join("; ");
              const shiftHex = shift ? (shiftColorHex[shift.color] ?? shift.color) : "";
              const calendarStyle = shift ? {
                "--calendar-shift-color": shiftHex,
                "--calendar-shift-tint": `${shiftHex}30`,
                "--calendar-shift-text": shiftTextColor(shift.color),
              } as CSSProperties : undefined;
              return <button type="button" role="gridcell" key={date} data-calendar-date={date} style={calendarStyle} className={`${date === selectedDate ? "selected " : ""}${date === data.today ? "today " : ""}${shift ? "calendar-has-shift" : ""}`} onClick={(event) => { dayOpener.current = event.currentTarget; setRotationPaused(true); setSelectedDate(date); setDayViewOpen(true); }} aria-label={ariaLabel}>
                <span className="calendar-day-header">
                  <span className="calendar-day-number">{day}</span>
                  {!!availability.length && <span className="calendar-availability-summary">
                    {!!availableCount && <small className="available">{isAdmin ? `${availableCount} available` : "Available"}</small>}
                    {!!unavailableCount && <small className="unavailable">{isAdmin ? `${unavailableCount} unavailable` : "Unavailable"}</small>}
                  </span>}
                  {hasOpen && <i className="open-dot" />}
                </span>
                {visibleShifts.length ? visibleShifts.map(({entry, shift, slots}) => (
                  <span className="calendar-shift-summary" key={entry.id} style={{'--calendar-shift-color': shiftColorHex[shift.color] ?? shift.color, '--calendar-shift-text': calendarShiftText(shiftColorHex[shift.color] ?? shift.color)} as CSSProperties}>
                    <strong>
                      <span>{shift.name}</span>
                      {!slots.length && <small>{shiftTimeLabel(shift.startTime, shift.endTime)}</small>}
                    </strong>
                    <span className="calendar-shift-slots">
                      {slots.map((slot) => (
                        <span key={slot.id} className={slot.status === "open" ? "calendar-slot open" : "calendar-slot"}>
                          <b>{slot.status === "open" ? "OPEN" : (employeeName(slot.employeeId) || "Assigned")}</b>
                          <small>{slot.role}</small>
                          <small className="calendar-slot-time">{shiftTimeLabel(slot.startTime, slot.endTime)}</small>
                        </span>
                      ))}
                    </span>
                  </span>
                )) : <span className="calendar-no-shift">{showAllSchedule ? 'No saved shifts' : 'Not scheduled'}{activeWindow ? ` · ${activeWindow.label}` : ''}</span>}
              </button>;
            })}
          </div>
        </div>
      </section>}

      {(dayViewOpen || (isAdmin && adminDayMode)) && (
        <div className={inlineDayView ? "scheduler-inline-day" : "scheduler-day-backdrop"} role="presentation">
          <DayContainer ref={inlineDayView ? undefined : dayDialog} className="scheduler-day-dialog scheduler-day-card" role={inlineDayView ? "region" : "dialog"} aria-modal={inlineDayView ? undefined : true} aria-busy={inlineDayView ? undefined : busy} aria-labelledby="scheduler-day-title" tabIndex={inlineDayView ? undefined : -1}
            onCancel={inlineDayView ? undefined : event => { event.preventDefault(); closeDayView(); }}
            onKeyDown={inlineDayView ? undefined : event => containDialogTab({ key: event.key, shiftKey: event.shiftKey, currentTarget: event.currentTarget as HTMLDialogElement, preventDefault: () => event.preventDefault() })}
            onMouseDown={inlineDayView ? undefined : event => {
              if (event.target !== event.currentTarget) return;
              const bounds = event.currentTarget.getBoundingClientRect();
              if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeDayView();
            }}>
            <header className="scheduler-day-dialog-head">
              <div><span className="section-kicker">Day schedule</span><h3 id="scheduler-day-title">{friendlyDate(selectedDate)}</h3></div>
              <div>
                <input aria-label="Choose another date" type="date" value={selectedDate} disabled={!inlineDayView && busy} onChange={(e) => { if (!inlineDayView && (busy || !confirmLeavingWork())) return; setSelectedDate(e.target.value); }} />
                {!inlineDayView && <button ref={dayCloseButton} type="button" className="scheduler-day-close" aria-label="Close day view" autoFocus disabled={busy} onClick={closeDayView}>×</button>}
              </div>
            </header>
            <div className="scheduler-day-dialog-body">
              {!!dayAvailability.length && <section className="scheduler-day-availability" aria-label="Employee availability">
                <div className="entry-head"><strong>Availability</strong><span>{dayAvailability.length} submitted</span></div>
                <div className="availability-day-list">
                  {dayAvailability.map((row) => <span key={row.id} className={`availability-pill ${row.status}`}>
                    <b>{isAdmin ? row.employeeName : row.status === "available" ? "You are available" : "You are unavailable"}</b>
                    <small>{row.allDay ? "All day" : `${row.startTime}–${row.endTime}`}</small>
                  </span>)}
                </div>
              </section>}
              {isAdmin && matchingBuiltShifts.length > 0 && <div className="inline-form add-day-shift">
                <select aria-label="Matching built shift to add" value={newShiftType} disabled={!matchingBuiltShifts.length} onChange={(e) => setNewShiftType(e.target.value)}>
                  <option value="">{matchingBuiltShifts.length ? "Add a matching built shift to this day…" : "All matching built shifts are already on this day"}</option>
                  {matchingBuiltShifts.map((s) => <option key={s.id} value={s.id}>{s.color.toUpperCase()} builder · {s.name} · {s.startTime}–{s.endTime}</option>)}
                </select>
                <button disabled={busy || !newShiftType} onClick={async () => { await act({ action: "createEntry", date: selectedDate, shiftTypeId: newShiftType }); setNewShiftType(""); }}>Add shift</button>
              </div>}
              {!daySlots.length && <p className="scheduler-day-empty">{isAdmin ? "No shifts scheduled for this day. Add a built shift above to begin." : showAllSchedule ? "No shifts scheduled for this day." : "You are not scheduled for this day."}</p>}
              {isAdmin && !dayEntries.length && data.shiftTypes.some((shift) => shift.active) && <DayPositionForm key={selectedDate} entryId="" date={selectedDate} shiftTypeId={data.shiftTypes.find((shift) => shift.active)?.id} defaultStart="0600" defaultEnd="1800" roles={data.dayPositionRoles ?? data.roles} employees={data.employees} act={act} busy={busy} />}
              {dayEntries.map((entry) => {
                const slots = daySlots.filter((s) => s.entryId === entry.id);
                const shift = data.shiftTypes.find((item) => item.id === entry.shiftTypeId);
                return (
                  <div key={entry.id} className="entry-card scheduler-day-entry" style={{ borderLeftColor: shiftColorHex[shift?.color ?? ""] ?? shift?.color }}>
                    <div className="entry-head">
                      <div><strong>{shiftTypeName(entry.shiftTypeId)}</strong><span>{shift?.startTime ?? ""}–{shift?.endTime ?? ""} · built schedule</span></div>
                      {isAdmin && <button className="link danger" disabled={busy} onClick={() => { if (window.confirm("Remove this entire shift and its assignments from this day?")) void act({ action: "deleteEntry", entryId: entry.id }); }}>Remove shift</button>}
                    </div>
                    <ul className="slot-list scheduler-day-slots">
                      {slots.map((slot) => {
                        const award = data.awardBySlot[slot.id];
                        const canClaim = !isAdmin && slot.status === "open" && canRequestRole(slot.role, data.viewer)
                          && shiftHasNotStarted(slot.entryDate, slot.startTime, new Date())
                          && !data.claims.some((claim) => claim.slotId === slot.id && claim.employeeId === myId && claim.status === "pending");
                        const canTrade = !isAdmin && slot.status === "filled" && slot.employeeId === myId;
                        const eligibleEmployees = data.employees.filter((employee) => employeeEligibleForRole(employee, slot.role));
                        const currentEmployee = data.employees.find((employee) => employee.id === slot.employeeId);
                        const assignableEmployees = currentEmployee && !eligibleEmployees.some((employee) => employee.id === currentEmployee.id) ? [currentEmployee, ...eligibleEmployees] : eligibleEmployees;
                        const unavailableIds = new Set(isAdmin ? eligibleEmployees.filter(employee =>
                          employee.id !== slot.employeeId &&
                          !distributionConsent({ ...slot, shiftActive: shift?.active ?? 0 }, employee.id, data.availability, []),
                        ).map(employee => employee.id) : []);
                        const availableForFullShift = eligibleEmployees.filter(employee => !unavailableIds.has(employee.id));
                        const overlapCount = isAdmin && slot.status === "open" ? availableForFullShift.filter(employee =>
                          (assignedSlotsByEmployee.get(employee.id) ?? []).some(other => other.id !== slot.id
                            && distributionOverlaps({ date: slot.entryDate, startTime: slot.startTime, endTime: slot.endTime },
                              { date: other.entryDate, startTime: other.startTime, endTime: other.endTime })),
                        ).length : 0;
                        return (
                          <li key={slot.id} className={slot.status === "open" ? `open${award?.window === "overdue" ? " urgent" : ""}` : ""}>
                            <div className="scheduler-position-summary">
                              {slot.staffingReason && <small>{slot.staffingReason}</small>}
                              <span className="slot-role">{slot.role}{slot.isExtra ? <b className="one-day-badge">One-day position</b> : null}</span>
                              {isAdmin && slot.status === "open" && <small>{!eligibleEmployees.length
                                ? "No members have this qualification."
                                : !availableForFullShift.length
                                  ? "No qualified member has saved availability covering the full shift."
                                  : `${availableForFullShift.length} qualified with full availability · ${overlapCount} with overlapping assignments in the loaded schedule`}</small>}
                              {isAdmin && !slot.isExtra ? <DaySlotTimeEditor key={`${slot.id}-${slot.startTime}-${slot.endTime}-${slot.hasTimeOverride}`} slot={slot} scheduledStart={shift?.startTime ?? "0600"} scheduledEnd={shift?.endTime ?? "0600"} act={act} busy={busy} /> : <span className="slot-time">{slot.startTime}–{slot.endTime}</span>}
                              {!isAdmin && <span className="slot-holder">{slot.status === "filled" ? employeeName(slot.employeeId) : (award ? windowLabel[award.window] : "Open")}</span>}
                            </div>
                            {isAdmin && <AssignmentEditor key={`${slot.id}-${slot.employeeId ?? ""}`} slot={slot} employees={assignableEmployees} unavailableIds={unavailableIds} act={act} busy={busy} />}
                            {isAdmin && Boolean(slot.isExtra) && <ExtraDaySlotEditor key={`${slot.id}-${slot.role}-${slot.startTime}-${slot.endTime}-${slot.employeeId ?? ""}`} slot={slot} roles={data.dayPositionRoles ?? data.roles} employees={data.employees} act={act} busy={busy} />}
                            {canClaim && <button className="link" disabled={busy} onClick={() => act({ action: "submitClaim", slotId: slot.id })}>Request</button>}
                            {canTrade && <button className="link" disabled={busy} onClick={() => onTrade(slot.id)}>Offer trade</button>}
                          </li>
                        );
                      })}
                    </ul>
                    {isAdmin && <DayPositionForm entryId={entry.id} defaultStart={shift?.startTime ?? "0600"} defaultEnd={shift?.endTime ?? "0600"} roles={data.dayPositionRoles ?? data.roles} employees={data.employees} act={act} busy={busy} />}
                  </div>
                );
              })}
            </div>
          </DayContainer>
        </div>
      )}
    </div>
  );
}

function AssignmentEditor({ slot, employees, unavailableIds, act, busy }: {
  slot: Slot; employees: Data["employees"]; unavailableIds: Set<string>;
  act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean;
}) {
  const saved = slot.employeeId ?? "";
  const [selected, setSelected] = useState(saved);
  const expected = [saved, slot.role, slot.entryDate, slot.startTime, slot.endTime];
  const [saveFailed, setSaveFailed] = useState(false);
  const changed = selected !== saved;
  useUnsavedWork(changed, changed && busy);
  return <div className="scheduler-assignment-editor">
    <label className="scheduler-employee-select"><span>Assigned employee</span>
      <select aria-label={`Assigned employee for ${slot.role}`} disabled={busy} value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Open position</option>
        {employees.map((employee) => <option key={employee.id} value={employee.id} disabled={unavailableIds.has(employee.id) && employee.id !== saved}>{employee.name} · {employee.rank}{unavailableIds.has(employee.id) ? " · no availability for the full shift" : ""}</option>)}
      </select>
    </label>
    <SaveStatus state={changed ? (busy ? "saving" : saveFailed ? "failed" : "unsaved") : "saved"} detail={!changed ? "Assignment matches the loaded schedule." : undefined} />
    {changed && <div className="scheduler-assignment-actions"><button type="button" className="link" disabled={busy} onClick={() => { setSelected(saved); setSaveFailed(false); }}>Cancel</button><button type="button" disabled={busy} onClick={async () => { setSaveFailed(false); const result = await act(selected ? { action: "assignSlot", slotId: slot.id, employeeId: selected, expected } : { action: "clearSlot", slotId: slot.id, expected }); if (!result) setSaveFailed(true); }}>{saveFailed ? "Retry save" : "Save assignment"}</button></div>}
  </div>;
}

function DaySlotTimeEditor({ slot, scheduledStart, scheduledEnd, act, busy }: {
  slot: Slot; scheduledStart: string; scheduledEnd: string;
  act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [startTime, setStartTime] = useState(fourDigitTime(slot.startTime));
  const [endTime, setEndTime] = useState(fourDigitTime(slot.endTime));
  useUnsavedWork(editing && (startTime !== fourDigitTime(slot.startTime) || endTime !== fourDigitTime(slot.endTime)), busy && editing);
  if (!editing) return <button type="button" className="slot-time slot-time-button" aria-label={`Adjust time for ${slot.role}`} onClick={() => setEditing(true)}>
    <span>{slot.startTime}–{slot.endTime}</span>
    <small>{slot.hasTimeOverride ? "One-day time" : "Adjust time"}</small>
  </button>;
  return <div className="slot-time-editor">
    <label><span>Start (24-hour)</span><input value={startTime} inputMode="numeric" maxLength={4} placeholder="0600" onChange={(event) => setStartTime(event.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
    <label><span>End (24-hour)</span><input value={endTime} inputMode="numeric" maxLength={4} placeholder="1800" onChange={(event) => setEndTime(event.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
    <div className="slot-time-editor-actions"><button type="button" className="link" onClick={() => { setStartTime(fourDigitTime(slot.startTime)); setEndTime(fourDigitTime(slot.endTime)); setEditing(false); }}>Cancel</button>{Boolean(slot.hasTimeOverride) && <button type="button" className="link" disabled={busy} onClick={async () => { const result = await act({ action: "updateDaySlotTime", slotId: slot.id, reset: true }); if (result) setEditing(false); }}>Use scheduled time</button>}<button type="button" disabled={busy} onClick={async () => { const result = await act({ action: "updateDaySlotTime", slotId: slot.id, startTime, endTime }); if (result) setEditing(false); }}>Save position time</button></div>
    <p>Scheduled fallback: {scheduledStart}–{scheduledEnd}. This change applies only to this position on this day.</p>
  </div>;
}

function DayPositionForm({ entryId, date, shiftTypeId, defaultStart, defaultEnd, roles, employees, act, busy }: {
  entryId: string; date?: string; shiftTypeId?: string; defaultStart: string; defaultEnd: string; roles: string[]; employees: Employee[];
  act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(roles.includes("Extra member") ? "Extra member" : roles[0] ?? "FF/Attendant");
  const [staffingReason, setStaffingReason] = useState("");
  const [startTime, setStartTime] = useState(fourDigitTime(defaultStart));
  const [endTime, setEndTime] = useState(fourDigitTime(defaultEnd));
  const [employeeId, setEmployeeId] = useState("");
  useUnsavedWork(open && Boolean(staffingReason || employeeId || startTime !== fourDigitTime(defaultStart) || endTime !== fourDigitTime(defaultEnd)), busy && open);
  const eligibleEmployees = employees.filter((employee) => employeeEligibleForRole(employee, role));
  const save = async () => {
    const result = await act({ action: "addDaySlot", entryId, date, shiftTypeId, role, startTime, endTime, employeeId, staffingReason });
    if (result) { setOpen(false); setEmployeeId(""); }
  };
  if (!open) return <button type="button" className="add-one-day-position" onClick={() => setOpen(true)}>+ Add one-day position</button>;
  return <div className="day-position-form">
    <h4>Add position for this day only</h4>
    <label><span>Reason (storm, holiday, special event, or anything else)</span><input maxLength={300} value={staffingReason} onChange={(event) => setStaffingReason(event.target.value)} placeholder="Why is extra staffing needed?" /></label>
    <div className="day-position-fields">
      <label><span>Position required</span><select value={role} onChange={(e) => { setRole(e.target.value); setEmployeeId(""); }}>{roles.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label><span>Start (24-hour)</span><input value={startTime} inputMode="numeric" maxLength={4} placeholder="0600" onChange={(e) => setStartTime(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      <label><span>End (24-hour)</span><input value={endTime} inputMode="numeric" maxLength={4} placeholder="1800" onChange={(e) => setEndTime(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      <label><span>Employee (optional)</span><select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">Post as open position</option>{eligibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.rank}</option>)}</select></label>
    </div>
    <p className="form-help">This adds one position to this date only. It does not change the repeating shift or its minimum staffing.</p>
    <div className="day-position-actions"><button type="button" className="link" onClick={() => { setStaffingReason(""); setEmployeeId(""); setStartTime(fourDigitTime(defaultStart)); setEndTime(fourDigitTime(defaultEnd)); setOpen(false); }}>Cancel</button><button type="button" disabled={busy} onClick={save}>Post position</button></div>
  </div>;
}

function ExtraDaySlotEditor({ slot, roles, employees, act, busy }: {
  slot: Slot; roles: string[]; employees: Employee[]; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState(slot.role);
  const [startTime, setStartTime] = useState(fourDigitTime(slot.startTime));
  const [endTime, setEndTime] = useState(fourDigitTime(slot.endTime));
  const [employeeId, setEmployeeId] = useState(slot.employeeId ?? "");
  useUnsavedWork(editing && (role !== slot.role || employeeId !== (slot.employeeId ?? "") || startTime !== fourDigitTime(slot.startTime) || endTime !== fourDigitTime(slot.endTime)), busy && editing);
  const eligibleEmployees = employees.filter((employee) => employeeEligibleForRole(employee, role));
  const currentEmployee = employees.find((employee) => employee.id === employeeId);
  const assignableEmployees = currentEmployee && !eligibleEmployees.some((employee) => employee.id === currentEmployee.id) ? [currentEmployee, ...eligibleEmployees] : eligibleEmployees;
  if (!editing) return <div className="extra-position-actions"><button type="button" className="link" onClick={() => setEditing(true)}>Edit position</button><button type="button" className="link danger" disabled={busy} onClick={() => window.confirm("Remove this one-day position?") && act({ action: "deleteDaySlot", slotId: slot.id })}>Remove position</button></div>;
  return <div className="day-position-form compact">
    <div className="day-position-fields">
      <label><span>Position</span><select value={role} onChange={(e) => { setRole(e.target.value); setEmployeeId(""); }}>{roles.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label><span>Start</span><input value={startTime} inputMode="numeric" maxLength={4} onChange={(e) => setStartTime(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      <label><span>End</span><input value={endTime} inputMode="numeric" maxLength={4} onChange={(e) => setEndTime(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      <label><span>Employee</span><select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">Open position</option>{assignableEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.rank}</option>)}</select></label>
    </div>
    <div className="day-position-actions"><button type="button" className="link" onClick={() => { setRole(slot.role); setEmployeeId(slot.employeeId ?? ""); setStartTime(fourDigitTime(slot.startTime)); setEndTime(fourDigitTime(slot.endTime)); setEditing(false); }}>Cancel</button><button type="button" disabled={busy} onClick={async () => { const result = await act({ action: "updateDaySlot", slotId: slot.id, role, startTime, endTime, employeeId }); if (result) setEditing(false); }}>Save changes</button></div>
  </div>;
}

function ShiftBuilder({ data, act, busy }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const [name, setName] = useState("");
  const [startTime, setStartTime] = useState("0600");
  const [endTime, setEndTime] = useState("0600");
  const [anchorDate, setAnchorDate] = useState(todayIso());
  const [repeatEveryDays, setRepeatEveryDays] = useState(1);
  const [color, setColor] = useState("red");
  const staffingDefaults = useCallback(() => Object.fromEntries(data.roles.map((role) => [role, role === "FF/Attendant" ? 2 : 1])), [data.roles]);
  const [roleCounts, setRoleCounts] = useState<Record<string, number>>(() => staffingDefaults());
  const [formError, setFormError] = useState("");

  useUnsavedWork(Boolean(name || startTime !== "0600" || endTime !== "0600" || anchorDate !== todayIso() || repeatEveryDays !== 1 || color !== "red" || JSON.stringify(roleCounts) !== JSON.stringify(staffingDefaults())), busy);
  const roleReqs = Object.entries(roleCounts).filter(([, count]) => count > 0).map(([role, count]) => ({ role, count }));
  const save = async () => {
    setFormError("");
    const normStart = normalizeScheduleTime(startTime), normEnd = normalizeScheduleTime(endTime);
    if (!name.trim()) { setFormError("Enter a shift name before saving."); return; }
    if (!normStart || !normEnd) { setFormError("Enter Start and End as four-digit 24-hour times, such as 0600 or 1800."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(anchorDate)) { setFormError("Choose the first day this shift pattern starts."); return; }
    if (!Number.isInteger(repeatEveryDays) || repeatEveryDays < 1 || repeatEveryDays > 365) { setFormError("Repeat every must be a whole number from 1 to 365 days."); return; }
    if (!roleReqs.length) { setFormError("Set at least one required role before saving."); return; }
    const result = await act({ action: "saveShiftType", name: name.trim(), startTime: normStart, endTime: normEnd, anchorDate, repeatEveryDays, color, roleRequirements: roleReqs });
    if (result) { setName(""); setStartTime("0600"); setEndTime("0600"); setAnchorDate(todayIso()); setRepeatEveryDays(1); setColor("red"); setRoleCounts(staffingDefaults()); }
  };

  return (
    <div className="scheduler-grid">
      <section className="wide shift-type-list">
        <h3>Existing shift types</h3>
        {!data.shiftTypes.filter((s) => s.active).length && <p className="muted">No shift types yet.</p>}
        {data.shiftTypes.filter((s) => s.active).map((s) => (
          <div key={s.id} className="entry-card shift-type-card" style={{ borderLeftColor: shiftColorHex[s.color] ?? s.color }}>
            <div className="entry-head"><div><strong>{s.name}</strong><span>{fourDigitTime(s.startTime)}–{fourDigitTime(s.endTime)}</span>{s.anchorDate && s.repeatEveryDays > 0 && <span>Starts {friendlyDate(s.anchorDate)} · repeats every {s.repeatEveryDays} {s.repeatEveryDays === 1 ? "day" : "days"}</span>}</div>
              <button className="link danger" aria-label={`Retire ${s.name}`} disabled={busy} onClick={() => act({ action: "deactivateShiftType", id: s.id })}>Retire</button>
            </div>
            <div className="role-badges">{data.shiftTypeRoles.filter((r) => r.shiftTypeId === s.id).map((r) => <span key={r.id}>{r.count}× {r.role}</span>)}</div>
          </div>
        ))}
      </section>
      <section className="wide new-shift-card">
        <h3>New shift type</h3>
        <label><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Red Shift" /></label>
        <div className="two-field-row"><label><span>Start (24-hour)</span><input value={startTime} onChange={(e) => setStartTime(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="0600" aria-describedby="shift-time-help" /></label>
          <label><span>End (24-hour)</span><input value={endTime} onChange={(e) => setEndTime(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" maxLength={4} placeholder="0600" aria-describedby="shift-time-help" /></label></div>
        <p id="shift-time-help" className="form-help">Enter four digits: 0600 is 6:00 AM and 1800 is 6:00 PM. Matching Start and End creates a 24-hour shift.</p>
        <fieldset className="shift-pattern-fields"><legend>Shift pattern</legend>
          <label><span>Start from a rotation</span><select aria-label="Start from a rotation" value="" onChange={event => {
            const days = Number(event.target.value);
            if (!days) return;
            setStartTime('0600'); setEndTime('0600'); setRepeatEveryDays(days);
          }}><option value="">Choose a draft preset…</option><option value="1">24-hour shift every day</option><option value="3">24 on / 48 off</option><option value="4">24 on / 72 off</option><option value="5">24 on / 96 off</option></select></label>
          <p className="form-help">Presets only fill this draft. Check the name, first day and required positions before saving. For 48 on / 96 off, build two 24-hour patterns on consecutive first days, each repeating every 6 days; assign the same crew to both. Kelly days and leave use dated staffing changes.</p>
          <div className="two-field-row">
            <label><span>First shift day</span><input type="date" value={anchorDate} onChange={(e) => setAnchorDate(e.target.value)} /></label>
            <label><span>Repeat every</span><span className="number-with-suffix"><input type="number" min={1} max={365} step={1} value={repeatEveryDays} onChange={(e) => setRepeatEveryDays(Number(e.target.value))} /><b>{repeatEveryDays === 1 ? "day" : "days"}</b></span></label>
          </div>
          <p className="form-help">Use 1 for every day, 2 for every other day, 3 for every third day, and so on.</p>
        </fieldset>
        <fieldset className="color-picker"><legend>Color</legend>
          {["red", "blue", "green", "orange", "purple", "gold", "black"].map((c) => <button key={c} type="button" className={color === c ? "selected" : ""} style={{ background: shiftColorHex[c] }} aria-label={`Use ${c}`} onClick={() => setColor(c)} />)}
        </fieldset>
        <fieldset><legend>Role requirements</legend>
          {data.roles.map((role) => (
            <label key={role} className="row"><span>{role}</span>
              <input type="number" min={0} max={20} value={roleCounts[role] ?? 0} onChange={(e) => setRoleCounts((c) => ({ ...c, [role]: Number(e.target.value) }))} />
            </label>
          ))}
        </fieldset>
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <button disabled={busy} onClick={save}>{busy ? "Saving…" : "Save shift type"}</button>
      </section>
    </div>
  );
}

function RosterScreen({ data, act, busy, shiftTypeName }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; shiftTypeName: (id: string) => string }) {
  const [search, setSearch] = useState("");
  const [crewFilter, setCrewFilter] = useState("");
  const [standEmp, setStandEmp] = useState("");
  const [standType, setStandType] = useState("");
  const [standRole, setStandRole] = useState("");
  useUnsavedWork(Boolean(standEmp || standType || standRole), busy);
  const crewKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const assignedTypes = new Set(data.standingAssignments.map(assignment => assignment.shiftTypeId));
  const crews = new Map<string, string>();
  for (const shift of data.shiftTypes) {
    const key = crewKey(shift.name);
    if (key && assignedTypes.has(shift.id)) {
      crews.set(key, crews.get(key) ?? shift.name.trim());
    }
  }
  const selectedCrew = crews.has(crewFilter) ? crewFilter : "";
  const crewName = crews.get(selectedCrew);
  const eligibleShiftTypes = data.shiftTypes.filter(shift => shift.active && (!selectedCrew || crewKey(shift.name) === selectedCrew));
  const fixedShift = selectedCrew && eligibleShiftTypes.length === 1 ? eligibleShiftTypes[0] : null;
  const assignmentShiftId = fixedShift?.id ?? (eligibleShiftTypes.some(shift => shift.id === standType) ? standType : "");
  const filteredAssignments = selectedCrew
    ? data.standingAssignments.filter(assignment => crewKey(shiftTypeName(assignment.shiftTypeId)) === selectedCrew)
    : data.standingAssignments;

  return (
    <div className="scheduler-grid scheduler-roster">
      <section className="wide">
        <h3 id="scheduler-standing" tabIndex={-1}>Standing assignments</h3>
        <p>These are your recurring crews. Reviewing this list does not change them. You do not need to add them again each month.</p>
        <p className="muted">Auto-fills the minimum seats and adds a staffed extra seat when more members are assigned than the minimum.</p>
        <label><span>Filter by crew</span><select value={selectedCrew} disabled={busy} onChange={event => {
          setCrewFilter(event.target.value);
          setStandType("");
          setStandRole("");
        }}>
          <option value="">All crews</option>
          {[...crews].sort(([, left], [, right]) => left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }))
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <p role="status">{filteredAssignments.length} standing {filteredAssignments.length === 1 ? "assignment" : "assignments"}{selectedCrew ? ` for ${crews.get(selectedCrew)}` : " across all crews"}</p>
        {filteredAssignments.length === 0 && <p>No saved assignments for this selection.</p>}
        <ul className="plain-list" aria-label="Saved standing assignments">
          {filteredAssignments.map((s) => (
            <li key={s.id}>{s.employeeName} → {shiftTypeName(s.shiftTypeId)} · {s.role} <button className="link danger" disabled={busy} onClick={() => act({ action: "removeStandingAssignment", id: s.id })}>Remove</button></li>
          ))}
        </ul>
        <details><summary>{crewName ? `Add to ${crewName}` : "Add another recurring assignment"}</summary>
        {fixedShift && <p><strong>Crew:</strong> {fixedShift.name} · {shiftTimeLabel(fixedShift.startTime, fixedShift.endTime)}</p>}
        {crewName && !eligibleShiftTypes.length && <p role="status">{crewName} has no active shift pattern to add to.</p>}
        <label className="wide"><span>Member</span><select value={standEmp} onChange={(e) => { setStandEmp(e.target.value); setStandRole(""); }}><option value="">Select…</option>{data.employees.filter((e) => parseRoles(e.roles).length).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        {!fixedShift && eligibleShiftTypes.length > 0 && <label className="wide"><span>{crewName ? `Shift pattern for ${crewName}` : "Shift type"}</span><select value={assignmentShiftId} onChange={(e) => setStandType(e.target.value)}><option value="">Choose shift hours…</option>{eligibleShiftTypes.map((s) => <option key={s.id} value={s.id}>{s.name} · {shiftTimeLabel(s.startTime, s.endTime)}{crewName ? ` · starts ${friendlyDate(s.anchorDate)}` : ""}</option>)}</select></label>}
        <label className="wide"><span>Eligible position</span><select disabled={!standEmp} value={standRole} onChange={(e) => setStandRole(e.target.value)}><option value="">{standEmp ? "Select position…" : "Choose a member first"}</option>{data.roles.filter((r) => data.employees.some((e) => e.id === standEmp && employeeEligibleForRole(e,r))).map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
        <p className="muted">For storms, holidays, events, or extra-only members, open Calendar and add a one-day position.</p><p role="status">{!eligibleShiftTypes.length ? "An active shift pattern is required." : !standEmp ? "Next: choose a member." : !assignmentShiftId ? "Next: choose a shift pattern." : !standRole ? "Next: choose an eligible position." : "Ready to save this standing assignment."}</p>
        <button disabled={busy || !standEmp || !assignmentShiftId || !standRole} onClick={async () => { const r = await act({ action: "saveStandingAssignment", employeeId: standEmp, shiftTypeId: assignmentShiftId, role: standRole }); if (r) { setStandEmp(""); setStandType(""); setStandRole(""); } }}>{crewName ? `Save assignment to ${crewName}` : "Add standing assignment"}</button>
        </details>
        <p><a href="#scheduler-members">Member qualifications and preferences ↓</a></p>

      </section>
      <section className="wide" id="scheduler-members">
        <h3>Members</h3>
        <p><a href="#scheduler-standing">Go to saved recurring crews ↓</a></p>
        <p className="muted">Qualifications are managed on Employees. Notification switches save immediately; they do not confirm message delivery.</p>
        <label><span>Find a member</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or rank" /></label>
        <div className="scheduler-roster-members">
            {data.employees.filter((emp) => `${emp.name} ${emp.rank}`.toLowerCase().includes(search.trim().toLowerCase())).map((emp) => {
              const roles = parseRoles(emp.roles);
              return (
                <article className="scheduler-roster-member" key={emp.id}>
                  <h4>{emp.name}</h4>
                  <p><strong>Rank:</strong> {emp.rank}</p>
                  <div>
                    <strong>Eligible positions</strong>
                    <div className="role-checks">
                      {roles.length ? roles.map((role) => <span key={role} className="chip">{role}</span>) : <span>Extra member only</span>}
                    </div>
                  </div>
                  <div className="scheduler-roster-notifications">
                    <label><input type="checkbox" aria-label={`Email notifications for ${emp.name}`} checked={emp.notifyEmail !== 0} disabled={busy} onChange={(e) => act({ action: "saveEmployeeScheduler", employeeId: emp.id, notifyEmail: e.target.checked, notifyText: emp.notifyText === 1 })} /><span>Email notifications</span></label>
                    <label><input type="checkbox" aria-label={`Text notifications for ${emp.name}`} checked={emp.notifyText === 1} disabled={busy} onChange={(e) => act({ action: "saveEmployeeScheduler", employeeId: emp.id, notifyEmail: emp.notifyEmail !== 0, notifyText: e.target.checked })} /><span>Text notifications</span></label>
                  </div>
                </article>
              );
            })}
        </div>
        {!data.employees.some((emp) => `${emp.name} ${emp.rank}`.toLowerCase().includes(search.trim().toLowerCase())) && <p>No matching members.</p>}
      </section>
    </div>
  );
}

function RequestsScreen({ data, act, busy, employeeName, mode }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; employeeName: (id: string | null | undefined) => string; mode: "claims" | "trades" }) {
  const slotDate = (slotId: string) => data.slots.find((s) => s.id === slotId)?.entryDate ?? "";
  const slotTime = (slotId: string) => { const slot = data.slots.find((s) => s.id === slotId); return slot ? shiftTimeLabel(slot.startTime, slot.endTime) : "Time unavailable"; };
  const [tradeFilter, setTradeFilter] = useState("ready");
  const pendingTrades = data.trades.filter((t) => ["pending", "awaiting_acceptance"].includes(t.status));
  const visibleTrades = pendingTrades.filter((t) => tradeFilter === "ready" ? Boolean(t.acceptedByEmployeeId) : !t.acceptedByEmployeeId);
  return (
    <div className="scheduler-grid">
      {mode === "claims" && <section className="wide">
        <h3>Shift requests</h3>
        <p className="muted">Approving assigns the member to this position. Denying leaves the schedule unchanged.</p>
        {!data.claims.filter((c) => c.status === "pending").length && <p className="muted">No pending claims.</p>}
        {data.claims.filter((c) => c.status === "pending").map((c) => (
          <div key={c.id} className="entry-card">
            <div className="entry-head"><strong>{c.employeeName}</strong> <span>{c.role} · {friendlyDate(c.entryDate)}</span></div>
            <p>{slotTime(c.slotId)} · Central time</p>
            {c.note && <p className="muted">{c.note}</p>}
            <div className="row-actions">
              <button disabled={busy} onClick={() => act({ action: "reviewClaim", id: c.id, decision: "approved" })}>Approve</button>
              <button className="danger" disabled={busy} onClick={() => act({ action: "reviewClaim", id: c.id, decision: "denied" })}>Deny</button>
            </div>
          </div>
        ))}
      </section>}
      {mode === "trades" && <section className="wide">
        <h3>Trades</h3>
        <label className="scheduler-calendar-scope">Show trades<select value={tradeFilter} onChange={(event) => setTradeFilter(event.target.value)}><option value="ready">Ready for approval ({pendingTrades.filter((t) => t.acceptedByEmployeeId).length})</option><option value="waiting">Waiting for member ({pendingTrades.filter((t) => !t.acceptedByEmployeeId).length})</option></select></label>
        <p className="muted">The schedule changes only after approval. Review both sides of a swap before approving.</p>
        {!visibleTrades.length && <p className="muted">{tradeFilter === "ready" ? "No trades ready for approval." : "No offers waiting for a member."}</p>}
        {visibleTrades.map((t) => (
          <div key={t.id} className="entry-card">
            <div className="entry-head"><strong>{t.fromEmployeeName}</strong> <span>{t.role} · {friendlyDate(t.entryDate || slotDate(t.slotId))}</span></div>
            <p>{slotTime(t.slotId)} · Central time</p>
            <p className="muted">{t.targetEmployeeId ? `Directed to ${t.targetEmployeeName}` : "Open to all eligible"} · {t.acceptedByEmployeeId ? `Accepted by ${employeeName(t.acceptedByEmployeeId)}` : "Awaiting acceptance"}</p>
            <TradeTerms trade={t} data={data} />
            <div className="row-actions">
              <button disabled={busy || !t.acceptedByEmployeeId} onClick={() => act({ action: "reviewTrade", id: t.id, decision: "approved" })}>Approve</button>
              <button className="danger" disabled={busy} onClick={() => act({ action: "reviewTrade", id: t.id, decision: "denied" })}>Deny</button>
            </div>
          </div>
        ))}
      </section>}
    </div>
  );
}

function AvailabilityScreen({ data, isAdmin, act, busy, initialMonth }: { data: Data; isAdmin: boolean; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; initialMonth?: string }) {
  const editorTitle = useRef<HTMLHeadingElement>(null);
  const initialMemberId = data.viewer.employeeId ?? data.employees[0]?.id ?? "";
  const [memberId, setMemberId] = useState(initialMemberId);
  const [monthDate, setMonthDate] = useState(`${scheduleMonthRange(initialMonth ?? '')?.from ?? data.today.slice(0, 7) + '-01'}`);
  const [picked, setPicked] = useState<string[]>([]);
  const status = "available";
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("06:00");
  const [endTime, setEndTime] = useState("18:00");
  const [repeatDays, setRepeatDays] = useState(0);
  const [customRepeat, setCustomRepeat] = useState(false);
  const [repeatThrough, setRepeatThrough] = useState("");
  const [note, setNote] = useState("");
  useUnsavedWork(Boolean(picked.length || note), busy && Boolean(picked.length || note));
  const monthKey = monthDate.slice(0, 7);
  const firstDay = new Date(`${monthKey}-01T12:00:00`);
  const daysInMonth = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: firstDay.getDay() + daysInMonth }, (_, index) => index < firstDay.getDay() ? null : index - firstDay.getDay() + 1);
  const memberEntries = data.availability.filter((row) => row.employeeId === memberId);
  const entryByDate = new Map(memberEntries.map((row) => [row.availabilityDate, row]));
  const changeMonth = (delta: number) => {
    if (!confirmLeavingWork()) return;
    const next = new Date(firstDay.getFullYear(), firstDay.getMonth() + delta, 1, 12);
    setMonthDate(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`);
    setPicked([]);
  };
  const editEntry = (entry: Availability) => {
    if (!confirmLeavingWork()) return;
    setPicked([entry.availabilityDate]);
    if (entry.status !== "available") return;
    setAllDay(Boolean(entry.allDay));
    setStartTime(entry.startTime);
    setEndTime(entry.endTime);
    setNote(entry.note);
    setRepeatDays(0);
    setCustomRepeat(false);
    setRepeatThrough("");
    setMonthDate(`${entry.availabilityDate.slice(0, 7)}-01`);
    editorTitle.current?.focus();
  };
  let expandedDates: string[] = [];
  let repeatError = "";
  try {
    if (customRepeat && repeatDays < 8) throw new Error("Enter a custom interval from 8 to 365 days, or choose a shorter interval from the list.");
    expandedDates = expandAvailabilityDates(picked, repeatDays, repeatThrough);
  }
  catch (error) { repeatError = error instanceof Error ? error.message : "Check the repeat settings."; }

  return <div className="availability-workspace">
    <section className="availability-intro">
      <div>
        <span className="section-kicker">Employee scheduling</span>
        <h3>{isAdmin ? "Department availability" : "My availability"}</h3>
        <p className="muted">Enter only the days and hours the member wants to work. Auto-Distribution can assign you only within your saved Available times. Blank days are not available for auto-distribution. Saving availability does not assign a shift or remove an existing assignment. To change a shift you already work, offer a trade.</p>
      </div>
      {isAdmin && <label><span>Employee</span><select value={memberId} onChange={(event) => { if (!confirmLeavingWork()) return; setMemberId(event.target.value); setPicked([]); setNote(""); setRepeatDays(0); setCustomRepeat(false); setRepeatThrough(""); }}>
        {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} — {employee.rank}</option>)}
      </select></label>}
    </section>

    <div className="availability-layout">
      <section className="availability-calendar-card">
        <div className="scheduler-month-head">
          <div><span className="section-kicker">Select one or more days</span><h3>{monthTitle(monthDate)}</h3></div>
          <div><button type="button" aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button><button type="button" aria-label="Next month" onClick={() => changeMonth(1)}>›</button></div>
        </div>
        <div className="availability-calendar-scroll" tabIndex={0} role="region" aria-label="Availability calendar; scroll sideways to see all seven days">
        <div className="availability-weekdays" aria-hidden="true">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="availability-month" role="grid" aria-label={`Availability for ${monthTitle(monthDate)}`}>
          {cells.map((day, index) => {
            if (!day) return <span className="availability-blank" key={`availability-blank-${index}`} />;
            const date = `${monthKey}-${String(day).padStart(2, "0")}`;
            const existing = entryByDate.get(date);
            const selected = picked.includes(date);
            return <button type="button" role="gridcell" key={date} className={`${selected ? "selected " : ""}${existing?.status ?? ""}`} aria-selected={selected} onClick={() => setPicked((current) => current.includes(date) ? current.filter((item) => item !== date) : [...current, date])}>
              <b>{day}</b>
              {existing && <small>{existing.status === "available" ? "Available" : "Unavailable"}<span>{existing.allDay ? "All day" : `${existing.startTime}–${existing.endTime}`}</span></small>}
            </button>;
          })}
        </div>
        </div>
        <p className="muted availability-selection-help">{picked.length ? `${picked.length} day${picked.length === 1 ? "" : "s"} selected` : "Tap any day to select it. Select multiple days before saving."} Swipe sideways if all seven days do not fit.</p>
      </section>

      <section className="availability-editor">
        <span className="section-kicker">Availability details</span>
        <h3 ref={editorTitle} tabIndex={-1}>Set selected days</h3>
        <p><strong>Available to work</strong> · Only the dates and hours you select will be saved.</p>
        <label className="availability-all-day chip"><input type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} />All day</label>
        <p className="muted">All day means midnight to midnight on each selected date. For an overnight shift, enter its From and To times (for example, 18:00–06:00), or mark both dates Available all day. Times are Central.</p>
        {!allDay && <div className="availability-times">
          <label><span>From</span><input type="time" step="900" value={startTime} onChange={(event) => setStartTime(event.target.value)} /></label>
          <label><span>To</span><input type="time" step="900" value={endTime} onChange={(event) => setEndTime(event.target.value)} /></label>
        </div>}
        <label><span>Repeat interval</span><select value={customRepeat ? "custom" : repeatDays} onChange={(event) => { setCustomRepeat(event.target.value === "custom"); setRepeatDays(event.target.value === "custom" ? 8 : Number(event.target.value)); }}>
          <option value={0}>Do not repeat</option>
          <option value={1}>Every day</option>
          {[2, 3, 4, 5, 6].map((days) => <option key={days} value={days}>Every {days} days</option>)}
          <option value={7}>Every week (7 days)</option><option value="custom">Custom interval</option>
        </select></label>
        {customRepeat && <label><span>Repeat every (days)</span><input type="number" min={8} max={365} value={repeatDays || ""} onChange={(event) => setRepeatDays(Number(event.target.value))} /></label>}
        {repeatDays > 0 && <label><span>Repeat through (inclusive)</span><input type="date" min={picked.slice().sort().at(-1) || data.today} value={repeatThrough} onChange={(event) => setRepeatThrough(event.target.value)} /></label>}
        {repeatError && <p role="alert" className="error">{repeatError}</p>}
        {!!expandedDates.length && <details><summary>{expandedDates.length} dates will be saved — preview</summary><p className="muted">{expandedDates.map(friendlyDate).join(" · ")}</p></details>}
        <label><span>Note (optional)</span><textarea rows={3} maxLength={240} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Example: Available after training" /></label>
        <button disabled={busy || !memberId || !expandedDates.length || !!repeatError} onClick={async () => {
          const expected = Object.fromEntries(expandedDates.map(date => [date, availabilitySnapshot(entryByDate.get(date))]));
          const result = await act({ action: "saveAvailability", memberId, dates: expandedDates, expected, status, allDay, startTime, endTime, note });
          if (result) { setPicked([]); setRepeatDays(0); setCustomRepeat(false); setRepeatThrough(""); setNote(""); }
        }}>{busy ? "Saving…" : `Save ${expandedDates.length} day${expandedDates.length === 1 ? "" : "s"}`}</button>
        {(picked.length > 0 || note) && <button type="button" className="link" disabled={busy} onClick={() => { setPicked([]); setNote(''); setAllDay(true); setStartTime('06:00'); setEndTime('18:00'); setRepeatDays(0); setCustomRepeat(false); setRepeatThrough(''); }}>Cancel edits</button>}
        <p className="muted availability-safety-note">Existing assignments stay in place. Blank days do not count as availability. Previously saved unavailable entries remain visible until removed.</p>
      </section>
    </div>

    <SavedAvailabilityList key={`${memberId}:${monthKey}`} entries={memberEntries} memberName={data.employees.find(employee => employee.id === memberId)?.name || 'Employee'} month={monthKey} today={data.today} busy={busy} onEdit={editEntry} onRemove={entry => { void act({ action: "deleteAvailability", memberId, date: entry.availabilityDate, expected: availabilitySnapshot(entry) }); }} />
  </div>;
}

function TimeOffScreen({ data, isAdmin, act, busy }: { data: Data; isAdmin: boolean; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const myId = data.viewer.employeeId;
  const [type, setType] = useState("vacation");
  const [approver, setApprover] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const datesByRequest = (id: string) => data.timeOffDates.filter((d) => d.requestId === id).map((d) => d.offDate);

  // Member's own upcoming scheduled days (from filled slots assigned to them).
  const myScheduledDays = useMemo(() => {
    if (!myId) return [] as string[];
    const mine = new Set(data.slots.filter((s) => s.employeeId === myId && s.entryDate >= data.today).map((s) => s.entryDate));
    return [...mine].sort();
  }, [data, myId]);

  const officers = data.employees.filter((employee) => employeeEligibleForRole(employee, "Officer/AO"));

  return (
    <div className="scheduler-grid">
      {!isAdmin && (
        <section>
          <h3>Request time off</h3>
          <p className="muted">Select your scheduled days, choose an officer, then submit. Your assignment stays in place until the request is approved.</p>
          <label className="wide"><span>Type</span><select value={type} onChange={(e) => setType(e.target.value)}>{timeOffTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
          <fieldset><legend>Your scheduled days</legend>
            {!myScheduledDays.length && <p className="muted">You have no upcoming scheduled shifts to request off.</p>}
            {myScheduledDays.map((day) => (
              <label key={day} className="chip"><input type="checkbox" checked={picked.includes(day)} onChange={(e) => setPicked((p) => e.target.checked ? [...p, day] : p.filter((d) => d !== day))} />{friendlyDate(day)}</label>
            ))}
          </fieldset>
          <label className="wide"><span>Approver (Officer/AO)</span><select value={approver} onChange={(e) => setApprover(e.target.value)}><option value="">Select…</option>{officers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <button disabled={busy || !picked.length || !approver} onClick={async () => { const r = await act({ action: "submitTimeOff", type, approverEmployeeId: approver, dates: picked }); if (r) { setPicked([]); setApprover(""); } }}>Submit request</button>
        </section>
      )}
      <section className="wide">
        <h3>{isAdmin ? "All time-off requests" : "My requests"}</h3>
        {!data.timeOff.filter((r) => isAdmin || r.employeeId === myId || r.approverEmployeeId === myId).length && <p className="muted">No requests.</p>}
        {data.timeOff.filter((r) => isAdmin || r.employeeId === myId || r.approverEmployeeId === myId).map((r) => {
          const canReview = r.status === "pending" && (isAdmin || r.approverEmployeeId === myId);
          return (
            <div key={r.id} className="entry-card">
              <div className="entry-head"><strong>{r.employeeName}</strong> <span>{timeOffTypes.find((t) => t.id === r.type)?.label ?? r.type} · {r.status}</span></div>
              <p className="muted">{datesByRequest(r.id).map(friendlyDate).join(", ")} · Approver: {r.approverName ?? ""}</p>
              {r.note && <p className="muted">{r.note}</p>}
              {canReview && (
                <div className="row-actions">
                  <button disabled={busy} onClick={() => act({ action: "reviewTimeOff", id: r.id, decision: "approved" })}>Approve</button>
                  <button className="danger" disabled={busy} onClick={() => act({ action: "reviewTimeOff", id: r.id, decision: "denied" })}>Deny</button>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}

function PriorityEditor({ order, onChange }: { order: string[]; onChange: (next: string[]) => void }) {
  const all = Object.keys(OT_CRITERIA);
  const current = order.filter((id) => all.includes(id));
  const move = (index: number, delta: number) => {
    const next = [...current];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return (
    <div className="priority-editor">
      <ol>
        {current.map((id, index) => (
          <li key={id}>{OT_CRITERIA[id]}
            <span className="row-actions">
              <button className="link" onClick={() => move(index, -1)} disabled={index === 0}>↑</button>
              <button className="link" onClick={() => move(index, 1)} disabled={index === current.length - 1}>↓</button>
              <button className="link danger" onClick={() => onChange(current.filter((c) => c !== id))}>×</button>
            </span>
          </li>
        ))}
      </ol>
      <div className="inline-form">
        <select defaultValue="" onChange={(e) => { if (e.target.value) { onChange([...current, e.target.value]); e.target.value = ""; } }}>
          <option value="">Add criterion…</option>
          {all.filter((id) => !current.includes(id)).map((id) => <option key={id} value={id}>{OT_CRITERIA[id]}</option>)}
        </select>
      </div>
    </div>
  );
}

function OtModeEditor({ mode, setting, act, busy }: { mode: "voluntary" | "mandatory"; setting: OtSetting; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const [draft, setDraft] = useState<OtSetting>(setting);
  useEffect(() => { setDraft(setting); }, [setting]);
  const update = (patch: Partial<OtSetting>) => setDraft((d) => ({ ...d, ...patch }));
  return (
    <section>
      <h3>{mode === "voluntary" ? "Voluntary" : "Mandatory"} rules</h3>
      <label className="row"><span>Exempt off-duty / on leave</span><input type="checkbox" checked={draft.exemptOffDuty} onChange={(e) => update({ exemptOffDuty: e.target.checked })} /></label>
      <label className="row"><span>Exempt already working that day</span><input type="checkbox" checked={draft.exemptAlreadyScheduled} onChange={(e) => update({ exemptAlreadyScheduled: e.target.checked })} /></label>
      {mode === "voluntary" && <label className="row"><span>Exempt those who declined this vacancy</span><input type="checkbox" checked={draft.exemptDeclined} onChange={(e) => update({ exemptDeclined: e.target.checked })} /></label>}
      {mode === "mandatory" && <>
        <label className="row"><span>Exempt recently mandated within</span><input type="number" min={0} max={365} value={draft.recentDays} onChange={(e) => update({ recentDays: Number(e.target.value) })} /> days</label>
        <label className="row"><span>Enable recently-mandated exemption</span><input type="checkbox" checked={draft.exemptRecentlyMandated} onChange={(e) => update({ exemptRecentlyMandated: e.target.checked })} /></label>
        <label className="row"><span>Exempt at/over consecutive shifts</span><input type="number" min={1} max={30} value={draft.maxConsecutive} onChange={(e) => update({ maxConsecutive: Number(e.target.value) })} /></label>
        <label className="row"><span>Enable max-consecutive exemption</span><input type="checkbox" checked={draft.exemptMaxConsecutive} onChange={(e) => update({ exemptMaxConsecutive: e.target.checked })} /></label>
      </>}
      <h4>Priority order</h4>
      <PriorityEditor order={draft.priorityOrder} onChange={(priorityOrder) => update({ priorityOrder })} />
      <button disabled={busy} onClick={() => act({ action: "saveOtSettings", mode, ...draft })}>Save {mode} rules</button>
    </section>
  );
}

// Keep the historical editor independently renderable for regression checks.
// It is intentionally absent from both live scheduler menus.
export function OvertimeScreen({ data, act, busy, employeeName }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; employeeName: (id: string | null | undefined) => string }) {
  const [awardDaysOut, setAward] = useState(data.otTiming.awardDaysOut);
  const [completeBy, setCompleteBy] = useState(data.otTiming.completeByDaysOut);
  const [callSlot, setCallSlot] = useState("");
  const [callMode, setCallMode] = useState<"voluntary" | "mandatory">("voluntary");
  const openSlots = data.slots.filter((s) => s.status === "open");
  const offersForSlot = (slotId: string) => data.otOffers.filter((o) => o.slotId === slotId).sort((a, b) => a.rank - b.rank);

  return (
    <div className="scheduler-grid">
      <section>
        <h3>Award timing</h3>
        <label className="row"><span>Awardable this many days out</span><input type="number" min={1} value={awardDaysOut} onChange={(e) => setAward(Number(e.target.value))} /></label>
        <label className="row"><span>Must be filled by (days out)</span><input type="number" min={0} value={completeBy} onChange={(e) => setCompleteBy(Number(e.target.value))} /></label>
        <button disabled={busy} onClick={() => act({ action: "saveOtTiming", awardDaysOut, completeByDaysOut: completeBy })}>Save timing</button>
      </section>
      {data.otSettings && <OtModeEditor mode="voluntary" setting={data.otSettings.voluntary} act={act} busy={busy} />}
      {data.otSettings && <OtModeEditor mode="mandatory" setting={data.otSettings.mandatory} act={act} busy={busy} />}

      <section className="wide">
        <h3>Build call list</h3>
        <div className="inline-form">
          <select value={callSlot} onChange={(e) => setCallSlot(e.target.value)}>
            <option value="">Choose an open shift…</option>
            {openSlots.map((s) => <option key={s.id} value={s.id}>{friendlyDate(s.entryDate)} · {s.role} {data.awardBySlot[s.id]?.window === "overdue" ? "(overdue)" : ""}</option>)}
          </select>
          <select value={callMode} onChange={(e) => setCallMode(e.target.value as "voluntary" | "mandatory")}>
            <option value="voluntary">Voluntary</option><option value="mandatory">Mandatory</option>
          </select>
          <button disabled={busy || !callSlot} onClick={() => act({ action: "buildOtCallList", slotId: callSlot, mode: callMode })}>Build ranked list</button>
        </div>
        {callSlot && (
          <ol className="call-list">
            {offersForSlot(callSlot).map((o) => (
              <li key={o.id}>
                <span>{o.employeeName}</span>
                <span className={`badge ${o.status}`}>{o.status}</span>
                <button className="link" disabled={busy || o.status === "accepted" || o.status === "mandated"} onClick={() => act({ action: "awardOtOffer", slotId: callSlot, employeeId: o.employeeId, mode: callMode })}>{callMode === "mandatory" ? "Mandate" : "Award"}</button>
              </li>
            ))}
            {!offersForSlot(callSlot).length && <p className="muted">No eligible members after exemptions.</p>}
          </ol>
        )}
      </section>

      <section className="wide">
        <h3>Standings by role</h3>
        {data.roles.map((role) => (
          <div key={role} className="entry-card">
            <strong>{role}</strong>
            <div className="standings-cols">
              <div><em>Voluntary</em><ol>{(data.otStandings[role]?.voluntary ?? []).slice(0, 8).map((id) => <li key={id}>{employeeName(id)}</li>)}</ol></div>
              <div><em>Mandatory</em><ol>{(data.otStandings[role]?.mandatory ?? []).slice(0, 8).map((id) => <li key={id}>{employeeName(id)}</li>)}</ol></div>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

function DistributionScreen({ data, act, busy, initialMonth, onReview }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; initialMonth: string; onReview: (date: string) => void }) {
  const initialRange = scheduleMonthRange(initialMonth) ?? scheduleMonthRange(data.today.slice(0, 7))!;
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [endDate, setEndDate] = useState(initialRange.through);
  const [reviewing, setReviewing] = useState(false);
  const [result, setResult] = useState<{ from: string; through: string; assigned: number; unfilled: number } | null>(null);
  const validRange = validQueueDate(fromDate) && validQueueDate(endDate) && endDate >= fromDate;
  const active = new Set(data.shiftTypes.filter(s => s.active).map(s => s.id));
  const inRange = data.slots.filter(s => active.has(s.shiftTypeId) && s.entryDate >= fromDate && s.entryDate <= endDate);
  const openCount = inRange.filter(s => s.status === 'open' && !s.employeeId && shiftHasNotStarted(s.entryDate, s.startTime, new Date())).length;
  const filledCount = inRange.filter(s => s.status === 'filled' && s.employeeId).length;
  return (
    <div className="scheduler-grid">
      <section>
        <h3>Assignment priority</h3>
        <ol>
          <li><strong>Fill the required role.</strong> Use only qualified members who marked themselves available for the entire shift. Fill Officer/AO → Engine Driver → Ambulance Driver → FF/Attendant.</li>
          <li><strong>Officer/AO goes to eligible officers first.</strong> Consider available Lieutenants, Captains, and Deputy Chiefs before considering firefighters cleared to act as officers. If no one in that first group can work the entire shift, consider other eligible members.</li>
          <li><strong>Fewer scheduled hours first.</strong> Compare members in the same priority group using shifts starting within the selected dates, including existing recurring shifts and assignments added during this run. Overlapping duplicate roles count once.</li>
          <li><strong>Rank, then seniority.</strong> When hours are equal, use higher rank, then earlier department start date. A missing start date does not gain seniority.</li>
        </ol>
        <p className="muted">This order is fixed. Cross-training and old weight settings cannot override availability, qualifications, or hours balance. Paid hours and old manually entered hour totals are not used here.</p>
      </section>
      <section>
        <h3>Run auto-distribution</h3>
        <p>Start with your selected month. You can change either date below. Review first; assignments save only when you choose Assign from saved availability.</p>
        <p><strong>Only members with saved Available times.</strong> Auto-Distribution reads Department availability / My Availability. The full shift must fit within the member’s saved Available days and times. Blank days never count as available.</p>
        <p className="muted">Shift requests and recurring Red, Black, or Gold membership do not bypass availability for a new assignment. Qualifications, time off, and assignment conflicts still apply. Saved recurring assignments stay unchanged.</p>
        <p className="muted">Conflicts are checked by actual shift times, not the whole day. Available 12:00–18:00 can be assigned before an existing 18:00–06:00 shift. Overlapping shifts are never assigned together.</p>
        <p className="muted">This saves assignments to future open positions within both dates. Filled positions stay unchanged, including earlier automatic assignments. Positions without an available, qualified member stay open. Build repeating shifts in Shift Builder first.</p>
        <label className="row"><span>From date</span><input type="date" value={fromDate} disabled={busy} onChange={(e) => { setFromDate(e.target.value); setReviewing(false); }} /></label>
        <label className="row"><span>End date</span><input type="date" min={fromDate || undefined} value={endDate} disabled={busy} onChange={(e) => { setEndDate(e.target.value); setReviewing(false); }} /></label>
        {!validRange && <p role="alert">Choose both dates. End date must be on or after From date.</p>}
        <p>{filledCount} filled positions stay unchanged. {openCount} future open positions are loaded for these dates.</p>
        {!openCount && validRange && <p role="status">There are no future open positions loaded for these dates. Review the month calendar; nothing needs to be assigned here.</p>}
        {!reviewing && <button type="button" disabled={busy || !validRange || !openCount} onClick={() => setReviewing(true)}>Review before filling positions</button>}
        {reviewing && <section className="schedule-fill-review" aria-label="Review before saving assignments">
          <h4>Ready to fill open positions?</h4><p><strong>{fromDate} through {endDate} · Central time</strong></p>
          <p>Keep recurring crews and all filled positions. Assign other members only within their submitted Available times. All existing scheduling rules still apply. Unfillable positions stay open.</p>
          <p>This saves real assignments. It does not turn on automatic texts or emails.</p>
          <div className="schedule-setup-actions"><button type="button" disabled={busy || !validRange || !openCount} onClick={async () => {
            const r = await act({ action: 'runAutoDistribution', fromDate, endDate }) as { assigned?: number; unfilled?: number } | null;
            if (r && Number.isInteger(r.assigned) && Number.isInteger(r.unfilled) && r.assigned! >= 0 && r.unfilled! >= 0) {
              setResult({ from: fromDate, through: endDate, assigned: r.assigned!, unfilled: r.unfilled! });
              setReviewing(false);
            }
          }}>{busy ? 'Saving assignments…' : 'Assign from saved availability'}</button><button type="button" disabled={busy} onClick={() => setReviewing(false)}>Back to dates</button></div>
        </section>}
        {result && <section className="schedule-fill-review" role="status" aria-label="Saved assignment result"><h4>Assignments saved</h4><p>{result.assigned} new assignments saved from {result.from} through {result.through}. {result.unfilled} position(s) remain open.</p><p>Only saved Available days and times were used. Existing assignments were not changed.</p><button type="button" onClick={() => onReview(result.from)}>Next: review the month calendar</button></section>}
      </section>
    </div>
  );
}

function RemindersScreen({ data, act, busy }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const [date, setDate] = useState(data.today);
  const [slotId, setSlotId] = useState("");
  const [deadline, setDeadline] = useState("");
  const slots = data.slots.filter(slot => slot.entryDate === date && slot.status === "open");
  return (
    <div className="scheduler-grid">
      <section className="wide scheduler-reminders">
        <h3>Reminder rules</h3>
        <p>Choose when to remind members, turn on Push notification, then save each rule. On their device, members open the notification bell → Push notification settings → Enable push.</p>
        {data.pushConfigured === false && <p role="alert">Push delivery is not configured on this server. Rules can be saved, but notifications cannot be sent yet.</p>}
        <p className="muted">New activity sends after saving. Timed reminders are checked every 5 minutes. Enabling a rule does not send old reminders. A push is a reminder, not a confirmed shift assignment.</p>
        {data.reminderRules.map((rule) => <ReminderRuleEditor key={rule.id} rule={rule} act={act} busy={busy} />)}
        <section className="entry-card" aria-label="Request deadlines">
          <h3>Set a request deadline</h3>
          <p>Choose an open position. The deadline controls when members can request it and when deadline reminders are due. All times are Central.</p>
          <div className="scheduler-reminder-fields">
            <label>Shift date<input type="date" value={date} min={data.today} onChange={event => { setDate(event.target.value); setSlotId(""); setDeadline(""); }} /></label>
            <label>Open position<select value={slotId} onChange={event => { setSlotId(event.target.value); setDeadline(data.requestDeadlines?.find(row => row.id === event.target.value)?.deadline ?? ""); }}><option value="">Choose a position</option>{slots.map(slot => <option key={slot.id} value={slot.id}>{slot.role} · {shiftTimeLabel(slot.startTime,slot.endTime)}</option>)}</select></label>
            <label>Request by · Central time<input type="datetime-local" value={deadline} disabled={!slotId} onChange={event => setDeadline(event.target.value)} /></label>
          </div>
          {!slots.length && <p>No open positions on this date.</p>}
          <div className="row-actions"><button disabled={busy || !slotId || !deadline} onClick={() => act({ action: "saveRequestDeadline", slotId, deadline })}>Save deadline</button><button className="link" disabled={busy || !slotId} onClick={async () => { if (await act({ action: "saveRequestDeadline", slotId, deadline: "" })) setDeadline(""); }}>Remove deadline</button></div>
        </section>
      </section>
    </div>
  );
}

function ReminderRuleEditor({ rule, act, busy }: { rule: ReminderRule; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const [offsets, setOffsets] = useState<string[]>(() => { try { return JSON.parse(rule.offsets || "[]"); } catch { return []; } });
  const [pushEnabled, setPush] = useState(rule.pushEnabled === 1);
  const [enabled, setEnabled] = useState(rule.enabled === 1);
  const [newOffset, setNewOffset] = useState("1 day before");
  const [saved, setSaved] = useState(false);
  return (
    <fieldset className="entry-card scheduler-reminder-rule" disabled={busy} onChange={() => setSaved(false)}>
      <legend>{rule.label}</legend>
      <div className="entry-head">
        <label className="chip"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Rule enabled</label>
        <label className="chip"><input type="checkbox" checked={pushEnabled} onChange={(e) => setPush(e.target.checked)} />Push notification</label>
      </div>
      <p>{reminderExplanation(rule.type)}</p>
      <p><strong>Who receives it:</strong> {reminderAudience(rule.type)}.</p>
      <div className="chip-list">{offsets.map((o) => <span key={o} className="chip">{o}<button aria-label={`Remove ${o}`} className="link danger" onClick={() => { setOffsets((prev) => prev.filter((x) => x !== o)); setSaved(false); }}>×</button></span>)}</div>
      <div className="inline-form">
        <label>Reminder timing<select value={newOffset} onChange={(e) => setNewOffset(e.target.value)}>{reminderTimings.map(timing => <option key={timing}>{timing}</option>)}</select></label>
        <button className="link" disabled={offsets.includes(newOffset)} onClick={() => { setOffsets((p) => [...new Set([...p, newOffset])]); setSaved(false); }}>Add timing</button>
      </div>
      <p className="muted">Email and SMS delivery are not connected to these rules. Previous preferences are retained; this switch controls push only.</p>
      <button disabled={busy} onClick={async () => { if (await act({ action: "saveReminderRule", id: rule.id, offsets, pushEnabled, enabled })) setSaved(true); }}>Save rule</button>
      {saved && <p role="status">Rule saved. {enabled && pushEnabled ? "Push reminders are enabled for future activity and timings." : "Push reminders are off for this rule."}</p>}
    </fieldset>
  );
}

function canReceiveTrade(data: Data, employee: Employee, slot: Slot, excludedSlotId = "") {
  return employeeEligibleForRole(employee, slot.role)
    && !data.availability.some((a) => a.employeeId === employee.id && a.availabilityDate === slot.entryDate && availabilityOverlaps(a, slot.startTime, slot.endTime))
    && !data.slots.some((s) => s.employeeId === employee.id && s.status === "filled" && s.entryDate === slot.entryDate && s.id !== excludedSlotId && s.id !== slot.id);
}
function incomingTradesFor(data: Data) {
  const member = data.employees.find((e) => e.id === data.viewer.employeeId);
  return data.trades.filter((t) => {
    const slot = data.slots.find((s) => s.id === t.slotId);
    return member && slot && slot.entryDate >= data.today && !t.acceptedByEmployeeId && t.fromEmployeeId !== member.id
      && (!t.targetEmployeeId || t.targetEmployeeId === member.id)
      && ["pending", "awaiting_acceptance"].includes(t.status) && canReceiveTrade(data, member, slot, t.returnSlotId ?? "");
  });
}
function TradeTerms({ trade, data }: { trade: Trade; data: Data }) {
  const back = data.slots.find((s) => s.id === trade.returnSlotId);
  return <p className="muted">{trade.returnSlotId ? `Two-way swap: ${trade.fromEmployeeName} will work ${back ? `${friendlyDate(back.entryDate)} · ${back.startTime}–${back.endTime} · ${back.role}` : "the agreed return shift (outside the loaded calendar)"} in return.` : "Shift giveaway — no return shift owed."}{trade.note && ` Note: ${trade.note}`}</p>;
}
function TradeRequestScreen({ data, act, busy, initialSlotId }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; initialSlotId: string }) {
  const [slotId, setSlotId] = useState(initialSlotId);
  const [cleanSlotId, setCleanSlotId] = useState(initialSlotId);
  const [targetEmployeeId, setTarget] = useState("");
  const [tradeKind, setKind] = useState("giveaway");
  const [returnSlotId, setReturn] = useState("");
  const [note, setNote] = useState("");
  const me = data.employees.find((e) => e.id === data.viewer.employeeId);
  const mine = data.slots.filter((s) => s.employeeId === data.viewer.employeeId && s.status === "filled" && s.entryDate >= data.today && !data.trades.some((t) => t.slotId === s.id && ["pending", "awaiting_acceptance"].includes(t.status)));
  const slot = mine.find((s) => s.id === slotId);
  const targets = slot ? data.employees.filter((e) => e.id !== data.viewer.employeeId && employeeEligibleForRole(e, slot.role)) : [];
  const returns = data.slots.filter((s) => s.employeeId === targetEmployeeId && s.status === "filled" && s.entryDate >= data.today && s.id !== slotId && me && canReceiveTrade(data, me, s, slotId));
  // Opening a preselected shift is navigation, not an edit to discard.
  useUnsavedWork(Boolean(slotId !== cleanSlotId || targetEmployeeId || returnSlotId || note || tradeKind !== "giveaway"), busy);
  const label = (s: Slot) => `${friendlyDate(s.entryDate)} · ${s.startTime}–${s.endTime} · ${s.role}`;
  return <div className="scheduler-grid"><section className="wide">
    <h3>Request a trade or give away a shift</h3>
    <p className="muted">Choose your shift → member accepts → administrator approves → calendar updates. Posting does not change your assignment.</p>
    {!mine.length && <p>No upcoming assigned shifts available to offer.</p>}
    <label className="wide">Your scheduled shift<select value={slotId} onChange={(e) => { setSlotId(e.target.value); setTarget(""); setReturn(""); setKind("giveaway"); }}><option value="">Choose a shift</option>{mine.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></label>
    <label className="wide">Offer to<select disabled={!slot} value={targetEmployeeId} onChange={(e) => { setTarget(e.target.value); setReturn(""); setKind("giveaway"); }}><option value="">All eligible members (in-app open trade)</option>{targets.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    {targetEmployeeId && <label className="wide">Trade arrangement<select value={tradeKind} onChange={(e) => { setKind(e.target.value); setReturn(""); }}><option value="giveaway">Give my shift away — no return shift</option><option value="swap">Swap — I will work one of their shifts</option></select></label>}
    {targetEmployeeId && tradeKind === "swap" && <label className="wide">Shift you will work in return<select value={returnSlotId} onChange={(e) => setReturn(e.target.value)}><option value="">Choose their shift</option>{returns.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></label>}
    <label className="wide">Note (optional)<textarea value={note} onChange={(e) => setNote(e.target.value)} /></label>
    <div className="task-action-bar"><p id="trade-next-step">{!slot ? "Choose your scheduled shift above before posting." : tradeKind === "swap" && !returnSlotId ? "Choose the return shift to complete this swap." : "Post your offer. A member must accept it, then an administrator must approve it."}</p><button aria-describedby="trade-next-step" disabled={busy || !slot || (tradeKind === "swap" && !returnSlotId)} onClick={async () => { const result = await act({ action: "submitTrade", slotId, targetEmployeeId, tradeKind, returnSlotId: tradeKind === "swap" ? returnSlotId : null, note }); if (result) { setCleanSlotId(""); setSlotId(""); setTarget(""); setReturn(""); setNote(""); setKind("giveaway"); } }}>{busy ? "Posting…" : "Post trade request"}</button></div>
  </section></div>;
}

function MyRequestsScreen({ data, act, busy, incomingOnly = false }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean; incomingOnly?: boolean }) {
  const myId = data.viewer.employeeId;
  const myClaims = data.claims.filter((c) => c.employeeId === myId);
  const myTrades = data.trades.filter((t) => myId && (t.fromEmployeeId === myId || t.acceptedByEmployeeId === myId));
  const incomingTrades = incomingTradesFor(data);
  return (
    <div className="scheduler-grid">
      <section className="wide">
        <h3>Trades needing my response</h3>
        <p className="muted">These offers match your recorded roles and availability. Accepting sends the trade for administrator approval; it does not immediately change the schedule.</p>
        {!incomingTrades.length && <p className="muted">Nothing waiting on you.</p>}
        {incomingTrades.map((t) => (
          <div key={t.id} className="entry-card">
            <div className="entry-head"><strong>{t.fromEmployeeName}</strong> <span>{t.role} · {friendlyDate(t.entryDate)}</span></div>
            <TradeTerms trade={t} data={data} />
            <div className="row-actions">
              <button disabled={busy} onClick={() => act({ action: "respondTrade", id: t.id, decision: "accept" })}>Accept {t.returnSlotId ? "swap" : "shift"} — send for admin approval</button>
              <button className="danger" disabled={busy} onClick={() => act({ action: "respondTrade", id: t.id, decision: "decline" })}>Decline</button>
            </div>
          </div>
        ))}
      </section>
      {!incomingOnly && <section className="wide">
        <h3>My open-shift requests</h3>
        {!myClaims.length && <p className="muted">No requests.</p>}
        {myClaims.map((c) => <div key={c.id} className="entry-card"><strong>{c.role}</strong> · {friendlyDate(c.entryDate)} · <span className={`badge ${c.status}`}>{c.status === "pending" ? "Waiting for administrator approval" : c.status}</span></div>)}
      </section>}
      {!incomingOnly && <section className="wide">
        <h3>My trades</h3>
        {!myTrades.length && <p className="muted">No trades.</p>}
        {myTrades.map((t) => <div key={t.id} className="entry-card"><strong>{t.role}</strong> · {friendlyDate(t.entryDate)} · <span className={`badge ${t.status}`}>{t.acceptedByEmployeeId && ["pending", "awaiting_acceptance"].includes(t.status) ? "Accepted — awaiting admin approval" : ["pending", "awaiting_acceptance"].includes(t.status) ? "Waiting for member acceptance" : t.status}</span><TradeTerms trade={t} data={data} /></div>)}
      </section>}
    </div>
  );
}

function OtListScreen({ data, act, busy }: { data: Data; act: (b: Record<string, unknown>) => Promise<unknown>; busy: boolean }) {
  const myId = data.viewer.employeeId;
  const eligibleRoles = data.viewer.roles;
  const openEligible = data.slots.filter((s) => s.status === "open" && eligibleRoles.includes(s.role));
  const myInterest = (slotId: string) => data.otInterest.find((i) => i.slotId === slotId && i.employeeId === myId)?.response ?? "";
  const myOffer = (slotId: string) => data.otOffers.find((o) => o.slotId === slotId && o.employeeId === myId);
  return (
    <div className="scheduler-grid">
      <section className="wide">
        <h3>Open shifts I’m eligible for</h3>
        {!openEligible.length && <p className="muted">No open shifts for your roles right now.</p>}
        {openEligible.map((s) => {
          const award = data.awardBySlot[s.id];
          const offer = myOffer(s.id);
          return (
            <div key={s.id} className={`entry-card${award?.window === "overdue" ? " urgent" : ""}`}>
              <div className="entry-head"><strong>{s.role}</strong> <span>{friendlyDate(s.entryDate)} · {award ? windowLabel[award.window] : ""}</span></div>
              {award?.window === "early" && (
                <div className="row-actions">
                  <span>Early interest:</span>
                  <button className={myInterest(s.id) === "yes" ? "current" : ""} disabled={busy} onClick={() => act({ action: "setOtInterest", slotId: s.id, response: "yes" })}>Yes</button>
                  <button className={myInterest(s.id) === "no" ? "current" : ""} disabled={busy} onClick={() => act({ action: "setOtInterest", slotId: s.id, response: "no" })}>No</button>
                </div>
              )}
              {offer && offer.status === "offered" && (
                <div className="row-actions">
                  <span>You’re on the call list (#{offer.rank}):</span>
                  <button disabled={busy} onClick={() => act({ action: "respondOtOffer", slotId: s.id, decision: "accept" })}>Accept</button>
                  <button className="danger" disabled={busy} onClick={() => act({ action: "respondOtOffer", slotId: s.id, decision: "decline" })}>Decline</button>
                </div>
              )}
              {offer && offer.status !== "offered" && <p className="muted">Your response: {offer.status}</p>}
            </div>
          );
        })}
      </section>
      <section className="wide">
        <h3>Where I stand</h3>
        {data.roles.filter((r) => eligibleRoles.includes(r)).map((role) => {
          const vol = data.otStandings[role]?.voluntary ?? [];
          const man = data.otStandings[role]?.mandatory ?? [];
          const volPos = vol.indexOf(myId ?? "") + 1;
          const manPos = man.indexOf(myId ?? "") + 1;
          return <div key={role} className="entry-card"><strong>{role}</strong> — Voluntary #{volPos || "—"} of {vol.length} · Mandatory #{manPos || "—"} of {man.length}</div>;
        })}
      </section>
    </div>
  );
}
