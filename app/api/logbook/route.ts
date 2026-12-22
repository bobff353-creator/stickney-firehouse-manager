import { staffingInterval, StaffingTimeError } from "../../staffing-time";
import { validLogDay, handoffProblem, shiftWindow, type Duty, type ShiftEvent } from "../../log-shift-plan";
import { ensureDatabase } from "../../../db/bootstrap";
import { scheduleQueryDates, scheduledStaffingForLog, type DepartmentScheduleAssignment } from "../../department-schedule";
import { completedDispatchReportNumbers } from "../../dispatch-closure";
import { projectDispatchIntoDailyLog } from "../../dispatch-daily-log";
import {holidayForPayrollDate} from "../../payroll-holidays-server";
import { chicagoOperationalContext } from "../../operational-day";
import { dailyLogPayrollEntries, dailyLogPayrollTotals } from "../../payroll-hours";
import { hasPermission } from "../../server-permissions";
import { completedApparatusChecksForDate, incompleteRequiredFleetChecks, type RequiredFleetCheck } from "../../lib/fleet-projections";
import { fleetChecksForShift } from "../../fleet-check-shift";
import { createInventorySupabaseClient } from "../../lib/supabase-server";

import { actingOfficerSaveGuards, historicalStaffingPayGuard } from "../../staffing-payroll-server";

const shifts = ["morning", "afternoon", "overnight"];
const actorFor = (request: Request) => request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() || "System";
// Fewer statements/auth checks inside the same atomic transaction. Query text
// is supplied only by this route; every record value still goes through bind.
function insertRows(db: Awaited<ReturnType<typeof ensureDatabase>>, query: string, tuple: string, rows: (string | number | null)[][]) {
  const statements = [];
  for (let offset = 0; offset < rows.length; offset += 100) {
    const chunk = rows.slice(offset, offset + 100);
    statements.push(db.prepare(`${query} VALUES ${chunk.map(() => tuple).join(", ")}`).bind(...chunk.flat()));
  }
  return statements;
}

function cleanDate(value: string | null, fallback: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value! : fallback;
}
function payrollPeriodStart(date: string) {
  const parsed = new Date(`${date}T12:00:00Z`);
  const day = parsed.getUTCDate();
  if (day >= 26) return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-26`;
  if (day >= 11) return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-11`;
  parsed.setUTCMonth(parsed.getUTCMonth() - 1);
  return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-26`;
}
function payrollPeriodEnd(start: string) {
  const parsed = new Date(`${start}T12:00:00Z`);
  if (parsed.getUTCDate() === 11) parsed.setUTCDate(25);
  else { parsed.setUTCMonth(parsed.getUTCMonth() + 1); parsed.setUTCDate(10); }
  return parsed.toISOString().slice(0, 10);
}
async function fleetRequirementsForDate(
  request: Request,
  _db: Awaited<ReturnType<typeof ensureDatabase>>,
  date: string,
): Promise<{ available: boolean; incomplete: RequiredFleetCheck[] }> {
  const departmentId = request.headers.get("x-department-id")?.trim() || "";
  if (!departmentId) return { available: false, incomplete: [] };
  try {
    return {
      available: true,
      incomplete: await incompleteRequiredFleetChecks(
        await createInventorySupabaseClient(),
        departmentId,
        date,
      ),
    };
  } catch (error) {
    console.error("Daily Log Fleet sign-out verification failed", error);
    return { available: false, incomplete: [] };
  }
}
async function checkHistoryForDate(request: Request, date: string) {
    let apparatusChecks: Awaited<ReturnType<typeof completedApparatusChecksForDate>> = [];
    let apparatusChecksAvailable = false;
    const departmentId = request.headers.get("x-department-id")?.trim() || "";
    if (departmentId) {
      try {
        apparatusChecks = await completedApparatusChecksForDate(
          await createInventorySupabaseClient(),
          departmentId,
          date,
        );
        apparatusChecksAvailable = true;
      } catch (error) {
        console.error("Daily Log fleet projection failed", error);
      }
    }
    return { apparatusChecks, apparatusChecksAvailable };
}

async function scheduledCrew(db:Awaited<ReturnType<typeof ensureDatabase>>,date:string){
      const range = scheduleQueryDates(date);
      const scheduled = await db.prepare(
        "SELECT s.id,s.employee_id AS employeeId,e.name AS employeeName,en.entry_date AS workDate,COALESCE(NULLIF(s.start_time,''),t.start_time) AS startTime,COALESCE(NULLIF(s.end_time,''),t.end_time) AS endTime,s.role,'station' AS source,'assigned' AS status FROM station_shift_slots s JOIN station_schedule_entries en ON en.id=s.entry_id JOIN station_shift_types t ON t.id=en.shift_type_id JOIN employees e ON e.id=s.employee_id WHERE s.status='filled' AND t.active=1 AND en.entry_date BETWEEN ? AND ? ORDER BY en.entry_date,COALESCE(NULLIF(s.start_time,''),t.start_time),e.name COLLATE NOCASE",
      ).bind(range.startDate, range.endDate).all<DepartmentScheduleAssignment>();
      const prefilled = scheduledStaffingForLog(scheduled.results, date);

 const names=new Map(scheduled.results.map(r=>[r.employeeId,r.employeeName]));
 return prefilled.map(r=>({...r,employeeName:names.get(r.employeeId)}));
}

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, "daily_log.view")) return Response.json({ error: "Daily Log access is not enabled for this account." }, { status: 403 });
    const canUnlock = await hasPermission(request, db, "permissions.manage");
    const operational = chicagoOperationalContext();
    const date = cleanDate(new URL(request.url).searchParams.get("date"), operational.operationalDate);
    const params = new URL(request.url).searchParams;
    // This date-specific view never creates a log, runs dispatch projection or changes payroll.
    if(params.get("shiftPlan")==="1"){
      if(!validLogDay(date)||date!==params.get("date"))return Response.json({error:"Choose a valid log date."},{status:400});
      const canPost=await hasPermission(request,db,"settings.manage");
      const canViewEvents=canPost||await hasPermission(request,db,"operations_board.view");
      const start=new Date(shiftWindow(date,"morning")[0]).toISOString();
      const end=new Date(shiftWindow(date,"overnight")[1]).toISOString();
      const weekday=new Date(date+"T12:00Z").getUTCDay();
      const [schedule,duties,events]=await Promise.allSettled([
        scheduledCrew(db,date),
        db.prepare("SELECT shift_key AS shiftKey, duty, updated_at AS updatedAt FROM daily_duties WHERE day_of_week=?").bind(weekday).all<Duty>(),
        canViewEvents?db.prepare("SELECT id,title,body,starts_at AS startsAt,ends_at AS endsAt FROM chief_board_items WHERE active=1 AND item_type='event' AND starts_at < ? AND ends_at > ? ORDER BY starts_at").bind(end,start).all<ShiftEvent>():Promise.resolve(null)
      ]);
      return Response.json({date,canPost,canViewEvents,scheduled:schedule.status==="fulfilled"?schedule.value:null,duties:duties.status==="fulfilled"?duties.value.results:null,events:events.status==="fulfilled"?events.value?.results??null:null},{headers:{"Cache-Control":"private, no-store"}});
    }
    if (new URL(request.url).searchParams.get("fleetRequirementsOnly") === "1") {
      const [requirements, history] = await Promise.all([
        fleetRequirementsForDate(request, db, date),
        params.get("includeHistory") === "1" ? checkHistoryForDate(request, date) : {},
      ]);
      return Response.json({
        fleetVerificationAvailable: requirements.available,
        incompleteFleetChecks: requirements.incomplete,
        ...history,
      }, { headers: { "Cache-Control": "private, no-store" } });
    }
    await db.prepare("INSERT OR IGNORE INTO daily_logs (log_date) VALUES (?)").bind(date).run();
    const unprojectedDispatches = await db.prepare(
      "SELECT incident_id AS reportNumber, dispatched_at AS dispatchedAt, time_out AS timeOut, responding_units AS respondingUnits, address, call_type AS callType FROM dispatch_incidents WHERE NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number) = trim(dispatch_incidents.incident_id)) ORDER BY datetime(dispatched_at)"
    ).all<{
      reportNumber: string;
      dispatchedAt: string;
      timeOut: string;
      respondingUnits: string;
      address: string;
      callType: string;
    }>();
    for (const incident of unprojectedDispatches.results) {
      if (chicagoOperationalContext(new Date(incident.dispatchedAt)).operationalDate === date) {
        await projectDispatchIntoDailyLog(db, incident);
      }
    }
    await db.prepare("UPDATE daily_logs SET locked = 1, locked_by = COALESCE(locked_by, 'System · 7:00 AM Lock'), locked_at = COALESCE(locked_at, CURRENT_TIMESTAMP) WHERE log_date < ? AND (locked = 0 OR locked_by IS NULL OR locked_at IS NULL)").bind(operational.lockBeforeDate).run();
    // Read the version BEFORE the related rows. A concurrent change during
    // loading then makes this snapshot stale, never eligible to overwrite it.
    const snapshot = await db.prepare("SELECT save_version AS saveVersion FROM daily_logs WHERE log_date = ?").bind(date).first<{ saveVersion: number }>();
    const [log, staffing, calls, addresses, approvals, recentNotes, revisions] = await Promise.all([
      db.prepare("SELECT log_date AS logDate, shift_notes AS shiftNotes, CASE WHEN log_date < ? THEN 1 ELSE locked END AS locked, admin_unlocked AS adminUnlocked, created_by AS createdBy, COALESCE(created_at, updated_at) AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt, locked_by AS lockedBy, locked_at AS lockedAt FROM daily_logs WHERE log_date = ?").bind(operational.lockBeforeDate, date).first(),
      db.prepare("SELECT id, shift_key AS shiftKey, employee_id AS employeeId, time_in AS timeIn, time_out AS timeOut, time_in_instant AS timeInInstant,time_out_instant AS timeOutInstant, acting_officer AS actingOfficer, sort_order AS sortOrder FROM daily_log_staffing WHERE log_date = ? ORDER BY shift_key, sort_order").bind(date).all(),
      db.prepare("SELECT id, report_number AS reportNumber, time_out AS timeOut, time_in AS timeIn, responding_units AS respondingUnits, address, call_type AS callType, sort_order AS sortOrder FROM daily_log_calls WHERE log_date = ? ORDER BY sort_order").bind(date).all(),
      db.prepare("SELECT address FROM daily_log_calls WHERE address <> '' GROUP BY address ORDER BY MAX(log_date) DESC, MAX(sort_order) DESC LIMIT 50").all(),
      db.prepare("SELECT shift_key AS shiftKey, sign_in_officer_id AS signInOfficerId, sign_in_at AS signInAt, sign_in_equipment AS signInEquipment, sign_in_note AS signInNote, reviewed_notes AS reviewedNotes, sign_out_officer_id AS signOutOfficerId, sign_out_at AS signOutAt, sign_out_equipment AS signOutEquipment, sign_out_note AS signOutNote, fleet_duties_acknowledged AS fleetDutiesAcknowledged FROM daily_log_approvals WHERE log_date = ?").bind(date).all(),
      db.prepare("SELECT log_date AS logDate, shift_notes AS note FROM daily_logs WHERE log_date < ? AND date(log_date) >= date(?, '-7 day') AND shift_notes <> '' UNION ALL SELECT log_date AS logDate, sign_out_note AS note FROM daily_log_approvals WHERE log_date < ? AND date(log_date) >= date(?, '-7 day') AND sign_out_note <> '' ORDER BY logDate DESC").bind(date, date, date, date).all(),
      db.prepare("SELECT revision_number AS revisionNumber, action, summary, actor, changed_at AS changedAt FROM record_revisions WHERE record_type = 'dailyLog' AND record_id = ? ORDER BY revision_number DESC").bind(date).all(),
    ]);
    const logState = log as { locked?: number; adminUnlocked?: number } | null;
    let staffingRows = staffing.results;
    let schedulePrefilled = false;
    if (params.get("board")!=="1" && !staffingRows.length && (!logState?.locked || logState.adminUnlocked)) {
      const prefilled = (await scheduledCrew(db,date)).map(({id, employeeId,shiftKey,timeIn,timeOut,actingOfficer})=>({id,employeeId,shiftKey,timeIn,timeOut,actingOfficer}));
      if (prefilled.length) {
        staffingRows = prefilled;
        schedulePrefilled = true;
      }
    }
    const [fleetRequirements, { apparatusChecks, apparatusChecksAvailable }] = await Promise.all([
      fleetRequirementsForDate(request, db, date), checkHistoryForDate(request, date),
    ]);
    return Response.json({
      log: { ...(log as object), saveVersion: snapshot?.saveVersion, revisions: revisions.results },
      holiday: await holidayForPayrollDate(db,date),
      staffing: staffingRows,
      staffingSource: schedulePrefilled ? "department_schedule" : "daily_log",
      schedulePrefilled,
      calls: calls.results,
      approvals: approvals.results,
      recentNotes: recentNotes.results,
      addresses: addresses.results.map((row) => String((row as { address: string }).address)),
      apparatusChecks,
      apparatusChecksAvailable,
      fleetVerificationAvailable: fleetRequirements.available,
      incompleteFleetChecks: fleetRequirements.incomplete,
      operationalDay: {
        date: operational.operationalDate,
        changesAt: "06:00",
        priorLogLocksAt: "07:00",
        gracePeriodActive: operational.inLockGracePeriod,
      },
      canUnlock,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load daily log" }, { status: 500 });
  }
}

async function staffingPayroll(db: Awaited<ReturnType<typeof ensureDatabase>>, date: string, operationalDate: string, staffing: Record<string, unknown>[]) {
  const holiday = await holidayForPayrollDate(db,date);
  const totals = dailyLogPayrollTotals(staffing, holiday, date);
  const actingGuards = await actingOfficerSaveGuards(db, date, staffing);
  const periodStart = payrollPeriodStart(date), periodEnd = payrollPeriodEnd(periodStart);
  const dpwEmployeeRows = await db.prepare("SELECT employee_id AS employeeId FROM employee_profiles WHERE is_dpw = 1").all();
  const dpwEmployees = new Set(dpwEmployeeRows.results.map((row) => String((row as { employeeId: string }).employeeId)));
  await historicalStaffingPayGuard(db, date, operationalDate, dpwEmployees, holiday, staffing);
  const payrollWrites = [
    db.prepare("INSERT OR IGNORE INTO pay_periods (start_date, end_date, status) VALUES (?, ?, 'draft')").bind(periodStart, periodEnd),
    // Daily Log owns these categories for this date. Manual drill, detail,
    // callback, and DPW entries remain untouched.
    db.prepare("DELETE FROM time_entries WHERE work_date = ? AND category IN ('shift', 'holiday', 'actingOfficer', 'dailyLogDpw')").bind(date),
  ];
  payrollWrites.push(...insertRows(db,
    "INSERT INTO time_entries (id, employee_id, period_start, work_date, category, hours, updated_at)",
    "(?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
    dailyLogPayrollEntries(totals, dpwEmployees).map(entry => [crypto.randomUUID(), entry.employeeId, periodStart, date, entry.category, entry.hours]),
  ));
  return { holiday, totals, periodStart, actingGuards, payrollWrites };
}

// One version-checked batch with the officer signature. Only this shift's
// new rows are inserted. Read the rest of the day from the saved log.
async function signInCrewWrites(db: Awaited<ReturnType<typeof ensureDatabase>>, date: string, shiftKey: string, actor: string, operationalDate: string, additions: Record<string, unknown>[]) {
  const { results } = await db.prepare(
    "SELECT id, employee_id AS employeeId, shift_key AS shiftKey, time_in AS timeIn, time_out AS timeOut, time_in_instant AS timeInInstant, time_out_instant AS timeOutInstant, acting_officer AS actingOfficer FROM daily_log_staffing WHERE log_date = ?"
  ).bind(date).all<Record<string, unknown>>();
  const staffing = [...results];
  const ids = [...new Set(additions.map(row => String(row.employeeId)))];
  const employees = await db.prepare(`SELECT id FROM employees WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
  if (employees.results.length !== ids.length) throw new StaffingTimeError("Check the employee names before signing in.");
  for (const row of additions) {
    const span = staffingInterval(date, row);
    if (!span || staffing.some(other => {
      if (other.employeeId !== row.employeeId) return false;
      const saved = staffingInterval(date, other);
      return saved && span.start < saved.end && span.end > saved.start;
    })) throw new StaffingTimeError("Check for missing or overlapping hours before signing in.");
    staffing.push(row);
  }
  const { payrollWrites, actingGuards, periodStart } = await staffingPayroll(db, date, operationalDate, staffing);
  return [
    payrollWrites[0],
    db.prepare("UPDATE pay_periods SET updated_by = ? WHERE start_date = ? AND status <> 'finalized'").bind(actor, periodStart).expectChanges(1),
    ...actingGuards,
    ...insertRows(db,
      "INSERT INTO daily_log_staffing (id, log_date, shift_key, employee_id, time_in, time_out, acting_officer, sort_order,time_in_instant,time_out_instant)",
      "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      additions.map((row, index) => [crypto.randomUUID(), date, shiftKey, String(row.employeeId), String(row.timeIn), String(row.timeOut), row.actingOfficer ? 1 : 0, results.length + index, String(row.timeInInstant ?? ""), String(row.timeOutInstant ?? "")]),
    ),
    ...payrollWrites.slice(1),
  ];
}

export async function POST(request: Request) {
  try {
    const db = await ensureDatabase();
    const body = await request.json() as Record<string, unknown>;
    const operational = chicagoOperationalContext();
    const date = cleanDate(String(body.logDate ?? ""), operational.operationalDate);
    const action = String(body.action ?? "save");
    if (!await hasPermission(request, db, "daily_log.manage")) return Response.json({ error: "Daily Log editing is not enabled for this account." }, { status: 403 });
    const parsedDate = new Date(`${date}T12:00:00Z`);
    if (body.logDate !== date || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return Response.json({ error: "Choose a valid Daily Log date before saving." }, { status: 400 });
    if (!["save", "handoff", "adminUnlock"].includes(action)) return Response.json({ error: "Unsupported Daily Log action." }, { status: 400 });
    if (action === "save" && (!Array.isArray(body.staffing) || !Array.isArray(body.calls) || typeof body.shiftNotes !== "string" || body.staffing.some(row => !row || typeof row !== "object" || !shifts.includes(String(row.shiftKey ?? ""))) || body.calls.some(row => !row || typeof row !== "object"))) return Response.json({ error: "The complete Daily Log is required. No staffing, calls, notes, or payroll were changed. Reload and retry." }, { status: 400 });
    if (action === "save" && (body.staffing as Array<Record<string, unknown>>).some(row =>
      [row.timeIn, row.timeOut].some(value => value != null && value !== "" && (typeof value !== "string" || !/^([01]\d|2[0-3]):(00|15|30|45)$/.test(value)))
    )) return Response.json({ error: "Staffing times must use HH:MM in 15-minute increments. Incomplete times may be left blank; no records were changed." }, { status: 400 });
    if(action==="save"&&(body.staffing as Array<Record<string,unknown>>).some(row=>
      [row.timeInInstant,row.timeOutInstant].some(value=>value!=null&&value!==""&&typeof value!=="string") ||
      Boolean(row.timeInInstant||row.timeOutInstant)&&(!row.timeIn||!row.timeOut)
    ))return Response.json({error:"An occurrence selection needs complete clock times and a valid selected occurrence."},{status:400});
    const actor = actorFor(request);
    await db.prepare("UPDATE daily_logs SET locked = 1, locked_by = COALESCE(locked_by, 'System · 7:00 AM Lock'), locked_at = COALESCE(locked_at, CURRENT_TIMESTAMP) WHERE log_date < ? AND (locked = 0 OR locked_by IS NULL OR locked_at IS NULL)").bind(operational.lockBeforeDate).run();
    const existing = await db.prepare("SELECT locked, admin_unlocked AS adminUnlocked FROM daily_logs WHERE log_date = ?").bind(date).first<{ locked: number; adminUnlocked: number }>();

    if (action === "adminUnlock") {
      if (!await hasPermission(request, db, "permissions.manage")) return Response.json({ error: "Administrator permission is required to unlock a closed Daily Log." }, { status: 403 });
      const expectedVersion = Number(body.expectedVersion);
      if (body.expectedVersion == null || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return Response.json({ error: "Reload the Daily Log before unlocking so its saved version can be checked." }, { status: 409 });
      // Unlock itself advances save_version. Return that exact version inside
      // the same transaction; never bless a concurrent editor's newer rows.
      const unlocked = await db.batch<{ saveVersion: number }>([
        db.prepare("UPDATE daily_logs SET locked = 1, admin_unlocked = 1, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE log_date = ? AND save_version = ?").bind(actor, date, expectedVersion).expectChanges(1),
        db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'dailyLog', ?, COALESCE(MAX(revision_number), 0) + 1, 'Unlocked', 'Administrator edit access granted', ? FROM record_revisions WHERE record_type = 'dailyLog' AND record_id = ?").bind(crypto.randomUUID(), date, actor, date),
        db.prepare("SELECT save_version AS saveVersion FROM daily_logs WHERE log_date = ?").bind(date).batchFirst(),
      ]);
      return Response.json({ ok: true, adminUnlocked: true, autosaveEnabled: true, saveVersion: unlocked.at(-1)?.saveVersion });
    }
    if ((date < operational.lockBeforeDate || existing?.locked) && !existing?.adminUnlocked) return Response.json({ error: "This daily log is locked. An administrator must unlock it before changes can be made." }, { status: 423 });

    if (action === "handoff") {
      const shiftKey = String(body.shiftKey ?? "");
      const mode = String(body.mode ?? "");
      const officerId = String(body.officerId ?? "");
      const equipment = JSON.stringify(body.equipment ?? {});
      const note = String(body.note ?? "").trim();
      if (!shifts.includes(shiftKey) || !["in", "out"].includes(mode) || !officerId) return Response.json({ error: "Select the officer completing this approval." }, { status: 400 });
      const officer = await db.prepare("SELECT e.id,lower(trim(ep.email)) AS email FROM employees e JOIN pay_scales p ON p.id=e.pay_scale_id LEFT JOIN employee_profiles ep ON ep.employee_id=e.id WHERE e.id=? AND e.active=1 AND (lower(p.label) IN ('lieutenant','captain','chief','deputy chief','assistant chief') OR lower(p.id) LIKE 'deputy-chief%' OR COALESCE(ep.acting_officer_eligible,0)=1)").bind(officerId).first<{ id: string; email: string }>();
      if (!officer || (officer.email !== actor && !await hasPermission(request, db, "permissions.manage"))) return Response.json({ error: "Only the selected qualified officer or an administrator may complete this handoff." }, { status: 403 });
      if (mode === "in" && !body.reviewedNotes) return Response.json({ error: "Review and accept the previous seven days of notes first." }, { status: 400 });
      const problem=handoffProblem(body);
      if(problem)return Response.json({error:problem},{status:400});
      if(!Number.isSafeInteger(body.expectedVersion))return Response.json({error:"Reload the Daily Log before confirming this shift."},{status:409});
      if (mode === "out") {
        const actual = await db.prepare("SELECT employee_id AS employeeId, time_in AS timeIn, time_out AS timeOut FROM daily_log_staffing WHERE log_date=? AND shift_key=?").bind(date,shiftKey).all<{employeeId:string;timeIn:string;timeOut:string}>();
        if(!actual.results.length||actual.results.some(r=>!r.employeeId||!r.timeIn||!r.timeOut))return Response.json({error:"Enter the crew and complete hours for this shift before signing out."},{status:400});
        const requirements = await fleetRequirementsForDate(request, db, date);
        if (!requirements.available) {
          return Response.json({ error: "Officer sign out is blocked because Fleet checklist status could not be verified. Try again before signing out." }, { status: 503 });
        }
        const shiftChecks = fleetChecksForShift(requirements.incomplete, shiftKey);
        if (shiftChecks.length) {
          const list = shiftChecks.map((check) => `${check.unit} ${check.checkType}`).join(", ");
          return Response.json({
            error: `Officer sign out is blocked. Complete the required Fleet checks first: ${list}.`,
            incompleteFleetChecks: requirements.incomplete,
          }, { status: 409 });
        }
        if (body.fleetDutiesAcknowledged !== true) {
          return Response.json({ error: "Acknowledge that all required Fleet checks and assigned duties are complete before signing out." }, { status: 400 });
        }
      }
      const additions = body.crewToAdd ?? [];
      const clock = /^([01]\d|2[0-3]):(00|15|30|45)$/;
      if (!Array.isArray(additions) || (additions.length && (mode !== "in" || body.crewConfirmed !== true ||
        additions.some(row => !row || row.shiftKey !== shiftKey || typeof row.employeeId !== "string" || !row.employeeId.trim() ||
          typeof row.actingOfficer !== "boolean" || typeof row.timeIn !== "string" || !clock.test(row.timeIn) ||
          typeof row.timeOut !== "string" || !clock.test(row.timeOut) ||
          [row.timeInInstant, row.timeOutInstant].some(value => value != null && typeof value !== "string"))))) {
        return Response.json({error:"Confirm names and complete hours for this shift before signing in."},{status:400});
      }
      const crewWrites = additions.length
        ? await signInCrewWrites(db, date, shiftKey, actor, operational.operationalDate, additions)
        : [];
      await db.batch([
        db.prepare("UPDATE daily_logs SET updated_by = ?, updated_at = CURRENT_TIMESTAMP, save_version=save_version+1 WHERE log_date = ? AND save_version=? AND (locked=0 OR admin_unlocked=1)").bind(actor, date, Number(body.expectedVersion)).expectChanges(1),
        ...crewWrites,
        db.prepare("INSERT OR IGNORE INTO daily_log_approvals (id, log_date, shift_key) VALUES (?, ?, ?)").bind(crypto.randomUUID(), date, shiftKey),
        mode === "in"
          ? db.prepare("UPDATE daily_log_approvals SET sign_in_officer_id = ?, sign_in_at = CURRENT_TIMESTAMP, sign_in_equipment = ?, sign_in_note = ?, reviewed_notes = 1 WHERE log_date = ? AND shift_key = ? AND sign_in_at IS NULL").bind(officerId, equipment, note, date, shiftKey).expectChanges(1)
          : db.prepare("UPDATE daily_log_approvals SET sign_out_officer_id = ?, sign_out_at = CURRENT_TIMESTAMP, sign_out_equipment = ?, sign_out_note = ?, fleet_duties_acknowledged = 1 WHERE log_date = ? AND shift_key = ? AND sign_in_at IS NOT NULL AND sign_out_at IS NULL").bind(officerId, equipment, note, date, shiftKey).expectChanges(1),
        db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'dailyLog', ?, COALESCE(MAX(revision_number),0)+1, ?, ?, ? FROM record_revisions WHERE record_type='dailyLog' AND record_id=?").bind(crypto.randomUUID(), date, mode === "in" ? "Officer signed in" : "Shift approved", mode==="in" ? `${shiftKey} officer handoff completed · ${additions.length} new staffing rows confirmed` : `${shiftKey} crew, hours, calls, daily and weekly duties and equipment confirmed · ${note ? "handoff note added" : "no additional notes"}`, actor, date),
      ]);
      return Response.json({ ok: true });
    }

    const staffing = Array.isArray(body.staffing) ? body.staffing as Array<Record<string, unknown>> : [];
    const calls = Array.isArray(body.calls) ? body.calls as Array<Record<string, unknown>> : [];
    const expectedVersion = Number(body.expectedVersion);
    if (body.expectedVersion == null || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return Response.json({ error: "Reload the Daily Log before saving. This screen has no saved version to compare." }, { status: 409 });
    const logWrites = [
      db.prepare("UPDATE daily_logs SET shift_notes = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP, save_version = save_version + 1 WHERE log_date = ? AND save_version = ? AND (locked = 0 OR admin_unlocked = 1)").bind(String(body.shiftNotes ?? ""), actor, date, expectedVersion).expectChanges(1),
      db.prepare("DELETE FROM daily_log_staffing WHERE log_date = ?").bind(date),
      db.prepare("DELETE FROM daily_log_calls WHERE log_date = ?").bind(date),
    ];
    logWrites.push(...insertRows(db,
      "INSERT INTO daily_log_staffing (id, log_date, shift_key, employee_id, time_in, time_out, acting_officer, sort_order,time_in_instant,time_out_instant)",
      "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      staffing.map((row, index) => [String(row.id || crypto.randomUUID()), date, String(row.shiftKey), String(row.employeeId ?? "") || null, String(row.timeIn ?? ""), String(row.timeOut ?? ""), row.actingOfficer ? 1 : 0, index,String(row.timeInInstant??""),String(row.timeOutInstant??"")]),
    ));
    logWrites.push(...insertRows(db,
      "INSERT INTO daily_log_calls (id, log_date, report_number, time_out, time_in, responding_units, address, call_type, sort_order)",
      "(?, ?, ?, ?, ?, ?, ?, ?, ?)",
      calls.map((row, index) => [String(row.id || crypto.randomUUID()), date, String(row.reportNumber ?? ""), String(row.timeOut ?? ""), String(row.timeIn ?? ""), String(row.respondingUnits ?? ""), String(row.address ?? ""), String(row.callType ?? "EMS") || "Special", index]),
    ));
    const completedReports = completedDispatchReportNumbers(calls);
    if (completedReports.length) {
      logWrites.push(db.prepare(`UPDATE dispatch_incidents SET active = 0, cleared_at = COALESCE(cleared_at, CURRENT_TIMESTAMP) WHERE trim(incident_id) IN (${completedReports.map(() => "?").join(", ")})`).bind(...completedReports.map(report => report.trim())));
    }
    const { holiday, totals, periodStart, actingGuards, payrollWrites } = await staffingPayroll(db,date,operational.operationalDate,staffing);
    payrollWrites.push(db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'dailyLog', ?, COALESCE(MAX(revision_number), 0) + 1, 'Saved', ?, ? FROM record_revisions WHERE record_type = 'dailyLog' AND record_id = ?").bind(crypto.randomUUID(), date, `Staffing, calls, and notes updated; ${totals.size} payroll record(s) synchronized`, actor, date));
    // The period guard and optimistic version check run INSIDE the transaction.
    // Even an empty staffing list must not bypass finalized-period protection.
    const saved = await db.batch<{ saveVersion: number }>([
      payrollWrites[0],
      db.prepare("UPDATE pay_periods SET updated_by = ? WHERE start_date = ? AND status <> 'finalized'").bind(actor, periodStart).expectChanges(1),
      ...actingGuards, ...logWrites, ...payrollWrites.slice(1),
      db.prepare("SELECT save_version AS saveVersion FROM daily_logs WHERE log_date = ?").bind(date).batchFirst(),
    ]);
    return Response.json({ ok: true, saveVersion: saved.at(-1)?.saveVersion, payrollEmployeesUpdated: totals.size, periodStart, holiday: holiday?.name ?? null });
  } catch (error) {
    if (error instanceof Error && error.name === "StaffingTimeError") return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && error.name === "HistoricalStaffingPayError") return Response.json({ error: error.message }, { status: 409 });
    console.error("Daily Log save failed", error);
    if (error instanceof Error && /SAVE_CONFLICT|PAYROLL_FINALIZED/.test(error.message)) return Response.json({ error: "This log changed, was locked, or its payroll period was finalized. Copy any pending edits before reloading, then review the saved record before trying again." }, { status: 409 });
    return Response.json({ error: "The server could not confirm the Daily Log and payroll save. Keep your draft and retry. If it already completed, reload and review the saved record when prompted." }, { status: 500 });
  }
}
