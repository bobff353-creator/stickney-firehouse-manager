import { backgroundDatabase } from "../../background-database";
import { hasAnyPermission, permissionsForEmail } from "../../server-permissions";
import { ensureDatabase } from "../../../db/bootstrap";
import { projectDispatchIntoDailyLog } from "../../dispatch-daily-log";
import { scheduleQueryDates, scheduledStaffingForLog, type DepartmentScheduleAssignment } from "../../department-schedule";
import { chicagoOperationalContext } from "../../operational-day";
import { openFleetEquipmentIssues, pendingDailyFleetChecks } from "../../lib/fleet-projections";
import { createInventorySupabaseClient } from "../../lib/supabase-server";
import { nextOperationalDeadline } from '../../operational-deadlines';

function chicagoParts() {
  const context = chicagoOperationalContext();
  return { date: context.operationalDate, minutes: context.minutes };
}
function shiftFor(minutes: number) { return minutes < 360 ? "overnight" : minutes < 720 ? "morning" : minutes < 1080 ? "afternoon" : "overnight"; }
function previousShift(current: string) { return current === "morning" ? "overnight" : current === "afternoon" ? "morning" : "afternoon"; }
function equipmentIssues(raw: unknown) {
  try { return Object.entries(JSON.parse(String(raw || "{}")) as Record<string, { status?: string; detail?: string }>).filter(([, item]) => item.status && item.status !== "Present").map(([key, item]) => ({ item: key, status: item.status || "Issue", detail: item.detail || "" })); } catch { return []; }
}

type DashboardStaffingRow = {
  employeeId: string;
  timeIn: string;
  timeOut: string;
  actingOfficer: number;
  name: string;
  rank: string;
};

type DashboardScheduleAssignment = DepartmentScheduleAssignment & { rank: string };

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    const liveBoard = new URL(request.url).searchParams.get("scope") === "live-operations";
    const today = new URL(request.url).searchParams.get("scope") === "today";
    const todayPermissions = today ? await permissionsForEmail(request.headers.get("oai-authenticated-user-email") || "", db) : null;
    if (today && !todayPermissions?.has("dashboard.view")) return Response.json({ error: "Today access is required." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    if (!await hasAnyPermission(request, db, liveBoard ? ["operations_board.view"] : ["dashboard.view","operations_board.view"])) return Response.json({ error: "This account does not have access to this tool." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    const unloggedDispatches = await db.prepare("SELECT incident_id AS reportNumber, dispatched_at AS dispatchedAt, time_out AS timeOut, responding_units AS respondingUnits, address, call_type AS callType FROM dispatch_incidents WHERE active = 1 AND cleared_at IS NULL AND NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number) = trim(dispatch_incidents.incident_id)) ORDER BY datetime(dispatched_at)").all<{
      reportNumber: string; dispatchedAt: string; timeOut: string; respondingUnits: string; address: string; callType: string;
    }>();
    for (const incident of unloggedDispatches.results) await projectDispatchIntoDailyLog(db, incident);
    await db.prepare("UPDATE dispatch_incidents SET active = 0, cleared_at = COALESCE(cleared_at, CURRENT_TIMESTAMP) WHERE active = 1 AND EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number) = trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in) <> '')").run();
    const now = chicagoParts(), currentShift = shiftFor(now.minutes), priorShift = previousShift(currentShift);
    // Share the exact manual/CAD projection and clearance rules with the full
    // board. A background call check needs no inventory, schedule or payroll.
    const [calls, dispatchCalls] = await Promise.all([
      db.prepare("SELECT report_number AS reportNumber, time_out AS timeOut, time_in AS timeIn, responding_units AS respondingUnits, address, call_type AS callType FROM daily_log_calls WHERE log_date = ? AND NOT EXISTS (SELECT 1 FROM dispatch_incidents WHERE trim(dispatch_incidents.incident_id)=trim(daily_log_calls.report_number)) ORDER BY sort_order DESC").bind(now.date).all(),
      db.prepare("SELECT incident_id AS reportNumber, time_out AS timeOut, '' AS timeIn, responding_units AS respondingUnits, address, call_type AS callType, narrative, source_system AS source, dispatched_at AS dispatchedAt FROM dispatch_incidents WHERE active = 1 AND cleared_at IS NULL AND (source_system='CIS CAD' OR datetime(dispatched_at) >= datetime('now', '-12 hours')) AND NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number) = trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in) <> '') ORDER BY datetime(dispatched_at) DESC").all(),
    ]);
    const callRows = calls.results as Array<Record<string, unknown>>;
    const manualActiveCalls = callRows.filter((call) => call.timeOut && !call.timeIn);
    const localEmailActiveCalls = dispatchCalls.results as Array<Record<string, unknown>>;
    const manualReportNumbers = new Set(manualActiveCalls.map((call) => String(call.reportNumber || "")));
    const activeCalls = [...localEmailActiveCalls.filter((call) => !manualReportNumbers.has(String(call.reportNumber || ""))), ...manualActiveCalls];
    if (liveBoard && new URL(request.url).searchParams.get('calls') === '1') {
      return Response.json({ activeCalls, nextChangeAt: nextOperationalDeadline(dispatchCalls.results, Date.now(), true) },
        { headers: { 'Cache-Control': 'private, no-store' } });
    }
    await db.prepare("INSERT OR IGNORE INTO daily_logs (log_date) VALUES (?)").bind(now.date).run();
    const [staffing, approvals, log, payrollWaiting, newMembers] = await Promise.all([
      db.prepare("SELECT s.employee_id AS employeeId, s.time_in AS timeIn, s.time_out AS timeOut, s.acting_officer AS actingOfficer, e.name, ps.label AS rank FROM daily_log_staffing s JOIN employees e ON e.id = s.employee_id JOIN pay_scales ps ON ps.id = e.pay_scale_id WHERE s.log_date = ? AND s.shift_key = ? ORDER BY s.sort_order").bind(now.date, currentShift).all<DashboardStaffingRow>(),
      db.prepare("SELECT a.shift_key AS shiftKey, a.sign_in_at AS signInAt, a.sign_out_at AS signOutAt, a.sign_in_equipment AS signInEquipment, a.sign_out_equipment AS signOutEquipment, a.sign_in_note AS signInNote, a.sign_out_note AS signOutNote, e.name AS officerName FROM daily_log_approvals a LEFT JOIN employees e ON e.id = a.sign_in_officer_id WHERE a.log_date = ? AND a.shift_key IN (?, ?)").bind(now.date, currentShift, priorShift).all(),
      liveBoard ? null : db.prepare("SELECT shift_notes AS shiftNotes, locked, admin_unlocked AS adminUnlocked FROM daily_logs WHERE log_date = ?").bind(now.date).first(),
      liveBoard ? null : db.prepare("SELECT COUNT(*) AS count FROM pay_periods WHERE status IN ('draft', 'reviewed')").first<{ count: number }>(),
      db.prepare("SELECT e.id, e.name, ps.label AS rank, ep.employee_number AS employeeNumber, ep.start_date AS startDate, ep.photo_updated_at AS photoUpdatedAt FROM employees e JOIN pay_scales ps ON ps.id = e.pay_scale_id JOIN employee_profiles ep ON ep.employee_id = e.id WHERE e.active = 1 AND ep.start_date IS NOT NULL AND date(ep.start_date) BETWEEN date(?, '-29 days') AND date(?) ORDER BY ep.start_date DESC, e.name COLLATE NOCASE").bind(now.date, now.date).all(),
    ]);
    let onDuty = staffing.results;
    let staffingSource: "daily_log" | "department_schedule" = "daily_log";
    if (!onDuty.length) {
      const scheduleDates = scheduleQueryDates(now.date);
      const scheduled = await db.prepare("SELECT s.id, s.employee_id AS employeeId, e.name AS employeeName, ps.label AS rank, en.entry_date AS workDate, COALESCE(NULLIF(s.start_time, ''), t.start_time) AS startTime, COALESCE(NULLIF(s.end_time, ''), t.end_time) AS endTime, s.role, 'station' AS source, 'assigned' AS status FROM station_shift_slots s JOIN station_schedule_entries en ON en.id = s.entry_id JOIN station_shift_types t ON t.id = en.shift_type_id AND t.active = 1 JOIN employees e ON e.id = s.employee_id AND e.active = 1 JOIN pay_scales ps ON ps.id = e.pay_scale_id WHERE s.status = 'filled' AND en.entry_date BETWEEN ? AND ? ORDER BY en.entry_date, COALESCE(NULLIF(s.start_time, ''), t.start_time), e.name COLLATE NOCASE")
        .bind(scheduleDates.startDate, scheduleDates.endDate)
        .all<DashboardScheduleAssignment>();
      const scheduledPeople = new Map(
        scheduled.results
          .filter((assignment) => assignment.employeeId)
          .map((assignment) => [assignment.employeeId as string, {
            name: assignment.employeeName || "Scheduled employee",
            rank: assignment.rank || "Scheduled",
          }]),
      );
      const uniqueScheduledStaffing = new Map<string, DashboardStaffingRow>();
      for (const row of scheduledStaffingForLog(scheduled.results, now.date)) {
        if (row.shiftKey !== currentShift || uniqueScheduledStaffing.has(row.employeeId)) continue;
        const employee = scheduledPeople.get(row.employeeId);
        uniqueScheduledStaffing.set(row.employeeId, {
          employeeId: row.employeeId,
          timeIn: row.timeIn,
          timeOut: row.timeOut,
          actingOfficer: row.actingOfficer ? 1 : 0,
          name: employee?.name || "Scheduled employee",
          rank: employee?.rank || "Scheduled",
        });
      }
      onDuty = [...uniqueScheduledStaffing.values()];
      if (onDuty.length) staffingSource = "department_schedule";
    }
    const approvalRows = approvals.results as Array<Record<string, unknown>>;
    const currentApproval = approvalRows.find((row) => row.shiftKey === currentShift);
    const priorApproval = approvalRows.find((row) => row.shiftKey === priorShift);
    const issues = equipmentIssues(currentApproval?.signOutEquipment || currentApproval?.signInEquipment);
    const departmentId = request.headers.get("x-department-id")?.trim() || "";
    let fleetIssues: Awaited<ReturnType<typeof openFleetEquipmentIssues>> = [];
    let checksDue: number | null = null;
    let meterChecks: Array<{ apparatusId: string; unit: string; type: string; label: string; endTime: string }> = [];
    let fleetIssuesAvailable = false;
    let fleet: Array<{ id: string; name: string; status: string }> | null = null;
    let unfinishedChecks: { id: string; apparatusId: string; type: string; startedAt: string }[] | null = null;
    let openRepairs: { id: string; apparatusId: string; summary: string; status: string; openedAt: string }[] | null = null;
    if (departmentId && (!today || todayPermissions?.has("inventory.view"))) {
      try {
        fleetIssues = await openFleetEquipmentIssues(
          await createInventorySupabaseClient(),
          departmentId,
        );
        // The proxy replaces both identity headers. Match the same on-duty roster as Today.
        const viewer = today && onDuty.length ? await db.prepare("SELECT employee_id_for_login(?) AS id")
          .bind(request.headers.get("oai-authenticated-user-email") || "").first<{id:string}>() : null;
        if (liveBoard || (viewer?.id && onDuty.some(person=>person.employeeId===viewer.id))) {
          const row=await backgroundDatabase().prepare("SELECT check_alerts(?,?,null) AS alerts, handed_off_findings(?) AS transferred")
            .bind(departmentId,liveBoard?"board":"duty",departmentId).first<{alerts:typeof fleetIssues;transferred?:string[]}>();
          if(!Array.isArray(row?.alerts))throw Error("Check alert refresh failed");
          const transferred=new Set(row.transferred || []);
          fleetIssues=fleetIssues.filter(issue=>!transferred.has(issue.id));
          for(const alert of row.alerts){
            const existing=fleetIssues.find(issue=>issue.id===alert.id);
            if(existing){
              existing.recheck=alert.recheck;
              existing.detail=alert.status+" · "+alert.detail+" · "+existing.detail;
            }
            else fleetIssues.push(alert);
          }
        }
        fleetIssuesAvailable = true;
        if (!liveBoard) {
          const due = await pendingDailyFleetChecks(await createInventorySupabaseClient(), departmentId);
          checksDue = due.length;
          meterChecks = due.flatMap(check => check.meterStatus ? [{
            apparatusId: check.apparatusId, unit: check.unit, type: check.checkType, label: check.meterStatus, endTime: check.endTime,
          }] : []);
        }
      } catch (error) {
        console.error("Live Operations fleet issue projection failed", error);
      }
      if (today) {
        try {
          const client = await createInventorySupabaseClient();
          const [profiles, statuses, checks, repairs] = await Promise.all([
            client.from("inventory_apparatus_profiles").select("id,name").eq("department_id", departmentId).order("name"),
            client.from("department_apparatus").select("id,status").eq("department_id", departmentId),
            client.from("inventory_checks").select("id,apparatus_id,check_type,started_at").eq("department_id", departmentId).eq("status", "in_progress").in("check_type", ["daily", "weekly", "inventory", "air_pack", "drug"]).order("started_at", { ascending: false }).order("id").limit(5),
            client.from("inventory_work_orders").select("id,apparatus_id,summary,status,opened_at").eq("department_id", departmentId).not("status", "in", "(closed,cancelled,completed)").order("opened_at", { ascending: false }).order("id").limit(5),
          ]);
          if (!checks.error) unfinishedChecks = (checks.data || []).map(row => ({ id: row.id, apparatusId: row.apparatus_id, type: row.check_type, startedAt: row.started_at }));
          if (!repairs.error) openRepairs = (repairs.data || []).map(row => ({ id: row.id, apparatusId: row.apparatus_id, summary: row.summary, status: row.status, openedAt: row.opened_at }));
          if (profiles.error || statuses.error) throw new Error("Fleet status unavailable");
          const byId = new Map((statuses.data || []).map(unit => [unit.id, unit.status]));
          fleet = (profiles.data || []).map(unit => ({ id: String(unit.id), name: String(unit.name), status: String(byId.get(unit.id) || "unknown") }));
        } catch { fleet = null; }
      }
    }
    const activeUnitText = activeCalls.map((call) => String(call.respondingUnits || "")).join(",");
    const apparatus = ["1201", "1203", "1204", "1205", "1207"].map((unit) => ({ unit, status: new RegExp(`(^|\\D)${unit}(\\D|$)`).test(activeUnitText) ? "Committed to call" : "Status not reported" }));
    const roadClosures = await db.prepare("SELECT id, road_name roadName, reason, path_json pathJson, detour_latitude detourLatitude, detour_longitude detourLongitude, started_at startedAt, expected_clear_at expectedClearAt FROM road_closures WHERE status='active' ORDER BY datetime(started_at) DESC").all<{ id:string;roadName:string;reason:string;pathJson:string;detourLatitude:number|null;detourLongitude:number|null;startedAt:string;expectedClearAt:string|null }>();
    const openLogApprovals = (currentApproval?.signInAt ? 0 : 1) + (priorApproval?.signOutAt ? 0 : 1);
    // Personal next shift comes only from the server-verified account, never a
    // requested employee ID. Keep this query off the always-on board path.
    let nextShift = null;
    if (!liveBoard) {
      const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() || "";
      const people = await db.prepare("SELECT e.id FROM employees e JOIN employee_profiles ep ON ep.employee_id=e.id WHERE e.active=1 AND e.id=employee_id_for_login(?) LIMIT 2").bind(email).all<{ id: string }>();
      if (email && people.results.length === 1) {
        const context = chicagoOperationalContext();
        const hhmm = `${String(Math.floor(context.minutes / 60)).padStart(2, "0")}${String(context.minutes % 60).padStart(2, "0")}`;
        nextShift = await db.prepare("SELECT s.employee_id employeeId,en.entry_date workDate,COALESCE(NULLIF(s.start_time,''),t.start_time) startTime,COALESCE(NULLIF(s.end_time,''),t.end_time) endTime,s.role FROM station_shift_slots s JOIN station_schedule_entries en ON en.id=s.entry_id JOIN station_shift_types t ON t.id=en.shift_type_id WHERE s.employee_id=? AND s.status='filled' AND t.active=1 AND (en.entry_date>? OR (en.entry_date=? AND replace(COALESCE(NULLIF(s.start_time,''),t.start_time),':','')>=?)) ORDER BY en.entry_date,COALESCE(NULLIF(s.start_time,''),t.start_time) LIMIT 1").bind(people.results[0].id, context.calendarDate, context.calendarDate, hhmm).first();
      }
    }
    if (today) {
      const canLog = todayPermissions!.has("daily_log.view"), canInventory = todayPermissions!.has("inventory.view");
      return Response.json({
        asOf: new Date().toISOString(), date: now.date, currentShift, staffingSource, onDuty,
        officerInCharge: canLog ? currentApproval?.officerName || null : null,
        staffing: { filled: onDuty.length, required: 4, complete: onDuty.length >= 4 && Boolean(currentApproval?.signInAt) },
        equipmentIssues: canInventory ? [...fleetIssues, ...(canLog ? issues.map((issue, index) => ({ id: `handoff-${index}-${issue.item}`, ...issue })) : [])] : [],
        fleetIssuesAvailable: canInventory && fleetIssuesAvailable, fleet: canInventory ? fleet : null,
        checksDue: canInventory ? checksDue : null,
        meterChecks: canInventory ? meterChecks : [],
        unfinishedChecks, openRepairs,
        activeCalls: todayPermissions!.has("field_preplans.view") ? activeCalls.map(call => ({ reportNumber: String(call.reportNumber || ""), callType: String(call.callType || "Call type not reported"), address: String(call.address || "") })) : null,
        nextShift: todayPermissions!.has("scheduling.view") ? nextShift : null,
        approvals: { logs: canLog ? openLogApprovals : null, payroll: todayPermissions!.has("payroll.manage") ? Number(payrollWaiting?.count || 0) : null },
        previousShift: canLog ? { officer: priorApproval?.officerName || null, note: priorApproval?.signOutNote || priorApproval?.signInNote || "No handoff note was entered for this period.", date: now.date, shift: priorShift, recordedAt: priorApproval?.signOutNote ? priorApproval.signOutAt : priorApproval?.signInNote ? priorApproval.signInAt : null } : null,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return Response.json({
      asOf: new Date().toISOString(), date: now.date, currentShift, priorShift,
      nextChangeAt: nextOperationalDeadline(dispatchCalls.results, Date.now(), true),
      onDuty,
      staffingSource,
      officerInCharge: currentApproval?.officerName || null,
      staffing: { filled: onDuty.length, required: 4, complete: onDuty.length >= 4 && Boolean(currentApproval?.signInAt) },
      ...(liveBoard ? { fleetIssuesAvailable } : {}),
      equipmentIssues: [...fleetIssues, ...issues.map((issue, index) => ({ id: `handoff-${index}-${issue.item}`, ...issue }))],
      activeCalls,
      checksDue,
      nextShift,
      apparatus,
      roadClosures: roadClosures.results.map((closure) => { let path: Array<{lat:number;lng:number}> = []; try { path = JSON.parse(closure.pathJson); } catch {} return { ...closure, path, pathJson: undefined }; }),
      newMembers: liveBoard ? newMembers.results.map(({id,name,rank,startDate,photoUpdatedAt})=>({id,name,rank,startDate,photoUpdatedAt})) : newMembers.results,
      ...(liveBoard ? {} : {
      approvals: { logs: openLogApprovals, payroll: Number(payrollWaiting?.count || 0) },
      previousShift: { officer: priorApproval?.officerName || null, note: priorApproval?.signOutNote || priorApproval?.signInNote || (log as { shiftNotes?: string } | null)?.shiftNotes || "No handoff note was entered.", calls: calls.results },
      }),
    });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to load dashboard briefing" }, { status: 500 }); }
}
