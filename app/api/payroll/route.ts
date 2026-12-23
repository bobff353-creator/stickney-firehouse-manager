import { ensureDatabase } from "../../../db/bootstrap";
import { employeeNameFromParts, formatEmployeeName } from "../../employee-names";
import { roundPayrollToCent } from "../../payroll-rounding";
import { formatPhoneNumber } from "../../phone-format";
import { ACTING_OFFICER_STIPEND_PER_HOUR } from "../../payroll-calculation";
import { permissionsForEmail } from "../../server-permissions";

const categories = ["shift", "drill", "workDetail", "callback", "actingOfficer", "holiday", "dpw"] as const;
const ownerAdminEmails = ["bobff353@gmail.com"];
async function addRevision(db: Awaited<ReturnType<typeof ensureDatabase>>, id: string, action: string, summary: string, actor: string) { await db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'payroll', ?, COALESCE(MAX(revision_number), 0) + 1, ?, ?, ? FROM record_revisions WHERE record_type = 'payroll' AND record_id = ?").bind(crypto.randomUUID(), id, action, summary, actor, id).run(); }

function openShiftsAfterLastDay(db: Awaited<ReturnType<typeof ensureDatabase>>, employeeId: string, lastDay: string, actor: string) {
  return db.prepare(`WITH local_clock AS (
      SELECT to_char(statement_timestamp() AT TIME ZONE 'America/Chicago','YYYY-MM-DD') AS local_day,
             to_char(statement_timestamp() AT TIME ZONE 'America/Chicago','HH24:MI') AS local_minute
    ), affected AS (
      SELECT s.id, s.employee_id FROM station_shift_slots s
      JOIN station_schedule_entries en ON en.id=s.entry_id
      JOIN station_shift_types t ON t.id=en.shift_type_id
      CROSS JOIN local_clock c
      WHERE s.employee_id=? AND s.status='filled' AND t.active=1 AND en.entry_date>?
        AND (en.entry_date>c.local_day OR (en.entry_date=c.local_day
          AND COALESCE(NULLIF(s.start_time,''),t.start_time)~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
          AND COALESCE(NULLIF(s.start_time,''),t.start_time)>c.local_minute))
      ORDER BY s.id FOR UPDATE OF s
    ), cancelled_claims AS (
      UPDATE station_shift_claims SET status='cancelled',reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP
      WHERE status='pending' AND slot_id IN (SELECT id FROM affected)
    ), cancelled_trades AS (
      UPDATE station_trade_requests SET status='cancelled',reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP
      WHERE status IN ('pending','awaiting_acceptance')
        AND (slot_id IN (SELECT id FROM affected) OR return_slot_id IN (SELECT id FROM affected))
    ), cancelled_offers AS (
      UPDATE station_ot_offers SET status='cancelled',responded_at=CURRENT_TIMESTAMP
      WHERE status='offered' AND slot_id IN (SELECT id FROM affected)
    ), recorded AS (
      INSERT INTO record_revisions (id,record_type,record_id,revision_number,action,summary,actor)
      SELECT gen_random_uuid()::text,'station_slot',a.id,
        (SELECT COALESCE(MAX(r.revision_number),0)+1 FROM record_revisions r WHERE r.record_type='station_slot' AND r.record_id=a.id),
        'employment_ended','Employee ' || a.employee_id || ' last day ' || ?,?
      FROM affected a
    )
    UPDATE station_shift_slots s SET employee_id=NULL,status='open',request_deadline=''
    FROM affected a WHERE s.id=a.id AND s.employee_id=a.employee_id`)
    .bind(employeeId, lastDay, actor, actor, lastDay, actor);
}

async function getViewer(db: Awaited<ReturnType<typeof ensureDatabase>>, request: Request) {
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() ?? "";
  const [employee, permissions] = await Promise.all([
    email ? db.prepare("SELECT e.id, e.name, COALESCE(ep.is_admin, 0) AS isAdmin FROM employees e JOIN employee_profiles ep ON ep.employee_id = e.id WHERE e.active = 1 AND e.id=employee_id_for_login(?) LIMIT 1").bind(email).first<{ id: string; name: string; isAdmin: number }>() : null,
    permissionsForEmail(email, db),
  ]);
  const isAdmin = ownerAdminEmails.includes(email) || Boolean(employee?.isAdmin);
  return {
    email,
    isAdmin,
    canManageEmployees: permissions.has("employees.manage"),
    canManagePayroll: permissions.has("payroll.manage"),
    canManagePermissions: permissions.has("permissions.manage"),
    canViewOwn: permissions.has("payroll.view_own"),
    employeeId: employee?.id ?? null,
    displayName: employee?.name ?? (email || "Employee"),
  };
}

function addDays(iso: string, count: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function periodEnd(start: string) {
  const day = Number(start.slice(8, 10));
  if (day === 11) return addDays(start, 14);
  if (day === 26) {
    const date = new Date(`${start}T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + 1, 10);
    return date.toISOString().slice(0, 10);
  }
  throw new Error("Pay periods must start on the 11th or 26th");
}

function cleanStart(value: string | null) {
  const start = value || "2026-07-11";
  const parsed = new Date(`${start}T12:00:00Z`);
  return /^\d{4}-\d{2}-(11|26)$/.test(start) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === start ? start : null;
}

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    const viewer = await getViewer(db, request);
    if (!viewer.canViewOwn) return Response.json({ error: "Your login must be linked to exactly one current employee record. Ask an administrator to check Employee Information." }, { status: 403 });
    const url = new URL(request.url);
    const start = cleanStart(url.searchParams.get("period"));
    if (!start) return Response.json({ error: "Select a valid payroll period starting on the 11th or 26th." }, { status: 400 });
    const end = periodEnd(start);
    await db.prepare("INSERT OR IGNORE INTO pay_periods (start_date, end_date, status) VALUES (?, ?, 'draft')").bind(start, end).run();

    const employeeSelect = "SELECT e.id, e.name, e.pay_scale_id AS payScaleId, e.active, p.label AS rank, p.regular_rate AS regularRate, p.overtime_rate AS overtimeRate, p.holiday_rate AS holidayRate, ep.employee_number AS employeeNumber, ep.start_date AS startDate, ep.end_date AS endDate, ep.date_of_birth AS dateOfBirth, ep.phone, ep.email, ep.secondary_email AS secondaryEmail, COALESCE(ep.schedule_sms_opt_in, 0) AS scheduleSmsOptIn, ep.address_line_1 AS addressLine1, ep.city, ep.state, ep.postal_code AS postalCode, COALESCE(ep.employment_type, 'Part-time') AS employmentType, COALESCE(ep.is_dpw, 0) AS isDpw, COALESCE(ep.driver_status, '') AS driverStatus, COALESCE(ep.acting_officer_eligible, 0) AS actingOfficerEligible, COALESCE(ep.single_role, 0) AS singleRole, COALESCE(ep.is_admin, 0) AS isAdmin, ep.emergency_name AS emergencyName, ep.emergency_relationship AS emergencyRelationship, ep.emergency_phone AS emergencyPhone, ep.photo_updated_at AS photoUpdatedAt, ep.notes FROM employees e JOIN pay_scales p ON p.id = e.pay_scale_id LEFT JOIN employee_profiles ep ON ep.employee_id = e.id WHERE e.active = 1";
    const payrollEmployeeSelect = "SELECT e.id,e.name,e.pay_scale_id AS payScaleId,e.active,p.label AS rank,p.regular_rate AS regularRate,p.overtime_rate AS overtimeRate,p.holiday_rate AS holidayRate,ep.employee_number AS employeeNumber,ep.start_date AS startDate,ep.end_date AS endDate,COALESCE(ep.is_dpw,0) AS isDpw FROM employees e JOIN pay_scales p ON p.id=e.pay_scale_id LEFT JOIN employee_profiles ep ON ep.employee_id=e.id WHERE e.active=1";
    const employeeQuery = viewer.canManageEmployees ? db.prepare(`${employeeSelect} ORDER BY e.name`).all()
      : viewer.canManagePayroll ? db.prepare(`${payrollEmployeeSelect} ORDER BY e.name`).all()
      : db.prepare(`${payrollEmployeeSelect} AND e.id=?`).bind(viewer.employeeId).all();
    const entrySelect = "SELECT MIN(id) AS id, employee_id AS employeeId, work_date AS workDate, CASE WHEN category = 'dailyLogDpw' THEN 'dpw' ELSE category END AS category, SUM(hours) AS hours FROM time_entries";
    const entryGroup = "GROUP BY employee_id, work_date, CASE WHEN category = 'dailyLogDpw' THEN 'dpw' ELSE category END ORDER BY work_date";
    const entryQuery = viewer.canManagePayroll ? db.prepare(`${entrySelect} WHERE period_start = ? ${entryGroup}`).bind(start).all() : db.prepare(`${entrySelect} WHERE period_start = ? AND employee_id = ? ${entryGroup}`).bind(start, viewer.employeeId).all();
    const scaleQuery = viewer.canManagePayroll || viewer.canManageEmployees ? db.prepare("SELECT id, label, regular_rate AS regularRate, overtime_rate AS overtimeRate, holiday_rate AS holidayRate FROM pay_scales ORDER BY sort_order").all() : db.prepare("SELECT p.id, p.label, p.regular_rate AS regularRate, p.overtime_rate AS overtimeRate, p.holiday_rate AS holidayRate FROM pay_scales p JOIN employees e ON e.pay_scale_id = p.id WHERE e.id = ?").bind(viewer.employeeId).all();
    const [employeeRows, entryRows, scaleRows, settingsRow, periodRow, rateHistoryRows] = await Promise.all([
      employeeQuery,
      entryQuery,
      scaleQuery,
      db.prepare("SELECT overtime_threshold AS overtimeThreshold, acting_officer_premium AS actingOfficerPremium, dpw_multiplier AS dpwMultiplier FROM payroll_settings WHERE id = 1").first(),
      db.prepare("SELECT start_date AS startDate, end_date AS endDate, status, created_by AS createdBy, COALESCE(created_at, updated_at) AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt, finalized_by AS finalizedBy, finalized_at AS finalizedAt FROM pay_periods WHERE start_date = ?").bind(start).first(),
      db.prepare("SELECT h.id, h.pay_scale_id AS payScaleId, p.label, h.effective_date AS effectiveDate, h.regular_rate AS regularRate, h.overtime_rate AS overtimeRate, h.holiday_rate AS holidayRate, h.created_by AS createdBy, h.created_at AS createdAt FROM pay_rate_history h JOIN pay_scales p ON p.id = h.pay_scale_id ORDER BY h.effective_date DESC, p.sort_order").all(),
    ]);

    const rateHistory = rateHistoryRows.results as Array<{ payScaleId: string; effectiveDate: string; regularRate: number; overtimeRate: number; holidayRate: number }>;
    const rateFor = (payScaleId: string) => rateHistory.find((rate) => rate.payScaleId === payScaleId && rate.effectiveDate <= start);
    const employeesWithPeriodRates = (employeeRows.results as Array<Record<string, unknown>>).map((employee) => {
      const rate = rateFor(String(employee.payScaleId));
      return rate ? { ...employee, regularRate: rate.regularRate, overtimeRate: rate.overtimeRate, holidayRate: rate.holidayRate } : employee;
    });
    const employeesForPeriod = viewer.canManagePayroll ? employeesWithPeriodRates : employeesWithPeriodRates.map((employee) => (
      String(employee.id) === viewer.employeeId ? employee : { ...employee, regularRate: 0, overtimeRate: 0, holidayRate: 0 }
    ));
    const scalesWithPeriodRates = (scaleRows.results as Array<Record<string, unknown>>).map((scale) => {
      const rate = rateFor(String(scale.id));
      return rate ? { ...scale, regularRate: rate.regularRate, overtimeRate: rate.overtimeRate, holidayRate: rate.holidayRate } : scale;
    });
    const scalesForPeriod = viewer.canManagePayroll ? scalesWithPeriodRates : scalesWithPeriodRates.map((scale) => ({ ...scale, regularRate: 0, overtimeRate: 0, holidayRate: 0 }));
    const revisions = await db.prepare("SELECT revision_number AS revisionNumber, action, summary, actor, changed_at AS changedAt FROM record_revisions WHERE record_type = 'payroll' AND record_id = ? ORDER BY revision_number DESC").bind(start).all();
    const staffingSelect = "SELECT employee_id AS employeeId,log_date AS logDate,shift_key AS shiftKey,time_in AS timeIn,time_out AS timeOut,time_in_instant AS timeInInstant,time_out_instant AS timeOutInstant FROM daily_log_staffing WHERE log_date BETWEEN ? AND ?";
    const reviewStaffing = viewer.canManagePayroll
      ? await db.prepare(staffingSelect).bind(addDays(start,-1),addDays(end,1)).all()
      : await db.prepare(`${staffingSelect} AND employee_id = ?`).bind(addDays(start,-1),addDays(end,1),viewer.employeeId).all();
    return Response.json({
      period: { ...(periodRow as object), revisions: revisions.results },
      employees: employeesForPeriod,
      entries: entryRows.results,
      reviewStaffing: reviewStaffing.results,
      payScales: scalesForPeriod,
      rateHistory: viewer.canManagePayroll ? rateHistoryRows.results : [],
      settings: settingsRow ?? { overtimeThreshold: 0, actingOfficerPremium: 0, dpwMultiplier: 0, configured: false },
      viewer,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load payroll" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const db = await ensureDatabase();
    const viewer = await getViewer(db, request);
    const payload = await request.json() as Record<string, unknown>;
    const action = String(payload.action ?? "");
    const payrollActions = new Set(["saveEntry", "saveRules", "setPeriodStatus"]);
    const employeeActions = new Set(["saveEmployee", "deleteEmployee"]);
    if (payrollActions.has(action) && !viewer.canManagePayroll) return Response.json({ error: "Payroll management permission is required to change timesheets or rates." }, { status: 403 });
    if (employeeActions.has(action) && !viewer.canManageEmployees) return Response.json({ error: "Employee management permission is required to change employee records." }, { status: 403 });

    if (action === "saveEntry") {
      const periodStart = cleanStart(String(payload.periodStart ?? ""));
      if (!payload.periodStart || !periodStart) return Response.json({ error: "Select a valid payroll period before saving." }, { status: 400 });
      const employeeId = String(payload.employeeId ?? "");
      const workDate = String(payload.workDate ?? "");
      const category = String(payload.category ?? "");
      const hours = Number(payload.hours ?? 0);
      if (!employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(workDate) || !categories.includes(category as typeof categories[number]) || !Number.isFinite(hours) || !Number.isInteger(hours * 4) || hours < 0 || hours > 48) {
        return Response.json({ error: "Time entries must be between 0 and 48 hours in quarter-hour increments." }, { status: 400 });
      }
      if (workDate < periodStart || workDate > periodEnd(periodStart) || new Date(`${workDate}T12:00:00Z`).toISOString().slice(0, 10) !== workDate) return Response.json({ error: "The work date must be inside this payroll period." }, { status: 400 });
      const automaticDpw = category === "dpw"
        ? Number((await db.prepare("SELECT COALESCE(SUM(hours), 0) AS hours FROM time_entries WHERE employee_id = ? AND work_date = ? AND category = 'dailyLogDpw'").bind(employeeId, workDate).first<{ hours: number }>())?.hours ?? 0)
        : 0;
      if (category === "dpw" && hours < automaticDpw) {
        return Response.json({ error: `The Daily Log already supplies ${automaticDpw} DPW hours for this date. Correct the Daily Log to reduce that time.` }, { status: 409 });
      }
      const manualHours = category === "dpw" ? Math.round((hours - automaticDpw) * 100) / 100 : hours;
      await db.batch([
        db.prepare("INSERT OR IGNORE INTO pay_periods (start_date, end_date, status) VALUES (?, ?, 'draft')").bind(periodStart, periodEnd(periodStart)),
        db.prepare("UPDATE pay_periods SET updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE start_date = ? AND status <> 'finalized'").bind(viewer.displayName, periodStart).expectChanges(1),
        // Reject if the Daily Log projection changed since the DPW calculation.
        ...(category === "dpw" ? [db.prepare("UPDATE pay_periods SET updated_by = ? WHERE start_date = ? AND (SELECT COALESCE(SUM(hours),0) FROM time_entries WHERE employee_id=? AND work_date=? AND category='dailyLogDpw') = ?").bind(viewer.displayName, periodStart, employeeId, workDate, automaticDpw).expectChanges(1)] : []),
        ...(category === "callback" ? [
          db.prepare("UPDATE pay_periods SET updated_by=? WHERE start_date=? AND COALESCE((SELECT SUM(approved_hours) FROM daily_log_callback_submissions WHERE employee_id=? AND log_date=? AND status='approved'),0)<=?").bind(viewer.displayName, periodStart, employeeId, workDate, hours).expectChanges(1),
          db.prepare("UPDATE callback_payroll_aggregates SET manual_baseline_hours=?-COALESCE((SELECT SUM(approved_hours) FROM daily_log_callback_submissions WHERE employee_id=? AND log_date=? AND status='approved'),0),updated_at=datetime('now') WHERE employee_id=? AND work_date=?").bind(hours, employeeId, workDate, employeeId, workDate),
        ] : []),
        manualHours === 0
          ? db.prepare("DELETE FROM time_entries WHERE employee_id = ? AND work_date = ? AND category = ?").bind(employeeId, workDate, category)
          : db.prepare("INSERT INTO time_entries (id, employee_id, period_start, work_date, category, hours, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(employee_id, work_date, category) DO UPDATE SET hours = excluded.hours, period_start = excluded.period_start, updated_at = CURRENT_TIMESTAMP").bind(crypto.randomUUID(), employeeId, periodStart, workDate, category, manualHours),
        db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'payroll', ?, COALESCE(MAX(revision_number),0)+1, 'Hours updated', ?, ? FROM record_revisions WHERE record_type='payroll' AND record_id=?").bind(crypto.randomUUID(), periodStart, `${workDate} ${category} entry updated to ${hours} total hours`, viewer.displayName, periodStart),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "saveRules") {
      const overtimeThreshold = Number(payload.overtimeThreshold);
      const dpwMultiplier = Number(payload.dpwMultiplier);
      const effectiveDate = String(payload.effectiveDate ?? "");
      if ([payload.overtimeThreshold, payload.dpwMultiplier].some(value => value == null || value === "") || ![overtimeThreshold, dpwMultiplier].every(value => Number.isFinite(value) && value >= 0)) return Response.json({ error: "Payroll rules must be valid nonnegative numbers." }, { status: 400 });
      if (dpwMultiplier !== 1.5) return Response.json({ error: "DPW pay is the regular rate × 1.5 once, without another overtime or holiday multiplier." }, { status: 400 });
      if (!effectiveDate || !cleanStart(effectiveDate)) return Response.json({ error: "Rate effective date must be the first day of a payroll period—the 11th or 26th." }, { status: 400 });
      const scales = Array.isArray(payload.payScales) ? payload.payScales as Array<Record<string, unknown>> : [];
      if (!scales.length || scales.some(scale => !scale || !scale.id || scale.regularRate == null || scale.regularRate === "" || !Number.isFinite(Number(scale.regularRate)) || Number(scale.regularRate) < 0) || new Set(scales.map(scale => scale.id)).size !== scales.length) return Response.json({ error: "Every pay scale must have one valid, nonnegative pay rate. No rates were saved." }, { status: 400 });
      // Validate the complete request before constructing one atomic write.
      // A later bad rate or failed insert must not leave earlier rates/settings saved.
      const writes = [db.prepare("INSERT INTO payroll_settings(id,overtime_threshold,acting_officer_premium,dpw_multiplier) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET overtime_threshold=excluded.overtime_threshold,acting_officer_premium=excluded.acting_officer_premium,dpw_multiplier=excluded.dpw_multiplier,updated_at=CURRENT_TIMESTAMP").bind(overtimeThreshold, ACTING_OFFICER_STIPEND_PER_HOUR, dpwMultiplier).expectChanges(1)];
      for (const scale of scales) {
        const regularRate = Number(scale.regularRate);
        const premiumRate = roundPayrollToCent(regularRate * 1.5);
        const payScaleId = String(scale.id);
        writes.push(db.prepare("INSERT INTO pay_rate_history (id, pay_scale_id, effective_date, regular_rate, overtime_rate, holiday_rate, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pay_scale_id, effective_date) DO UPDATE SET regular_rate = excluded.regular_rate, overtime_rate = excluded.overtime_rate, holiday_rate = excluded.holiday_rate, created_by = excluded.created_by, created_at = CURRENT_TIMESTAMP").bind(crypto.randomUUID(), payScaleId, effectiveDate, regularRate, premiumRate, premiumRate, viewer.displayName));
        writes.push(db.prepare("UPDATE pay_scales SET regular_rate = COALESCE((SELECT regular_rate FROM pay_rate_history WHERE pay_scale_id = ? AND date(effective_date) <= date('now') ORDER BY effective_date DESC LIMIT 1), regular_rate), overtime_rate = COALESCE((SELECT overtime_rate FROM pay_rate_history WHERE pay_scale_id = ? AND date(effective_date) <= date('now') ORDER BY effective_date DESC LIMIT 1), overtime_rate), holiday_rate = COALESCE((SELECT holiday_rate FROM pay_rate_history WHERE pay_scale_id = ? AND date(effective_date) <= date('now') ORDER BY effective_date DESC LIMIT 1), holiday_rate) WHERE id = ?").bind(payScaleId, payScaleId, payScaleId, payScaleId).expectChanges(1));
      }
      writes.push(db.prepare("INSERT INTO record_revisions (id, record_type, record_id, revision_number, action, summary, actor) SELECT ?, 'payroll', ?, COALESCE(MAX(revision_number), 0) + 1, 'Rates updated', ?, ? FROM record_revisions WHERE record_type = 'payroll' AND record_id = ?").bind(crypto.randomUUID(), effectiveDate, `Pay rates saved effective ${effectiveDate}`, viewer.displayName, effectiveDate));
      await db.batch(writes);
      return Response.json({ ok: true, effectiveDate });
    }

    if (action === "saveEmployee") {
      const id = String(payload.id || crypto.randomUUID());
      const lastName = String(payload.lastName ?? "").trim();
      const firstName = String(payload.firstName ?? "").trim();
      const name = lastName && firstName ? employeeNameFromParts(lastName, firstName) : formatEmployeeName(String(payload.name ?? ""));
      const payScaleId = String(payload.payScaleId ?? "");
      if (!lastName || !firstName || !payScaleId) return Response.json({ error: "Last name, first name, and pay scale are required" }, { status: 400 });
      const lastDay = String(payload.endDate ?? "").trim();
      const firstDay = String(payload.startDate ?? "");
      if (lastDay && (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || !Number.isFinite(Date.parse(lastDay))
        || new Date(lastDay).toISOString().slice(0, 10) !== lastDay || (firstDay && lastDay < firstDay))) {
        return Response.json({ error: "Choose a valid last day of work on or after the start date." }, { status: 400 });
      }
      const employeeNumber = String(payload.employeeNumber ?? "").trim();
      const email = String(payload.email ?? "").trim().toLowerCase();
      const hasSecondaryEmail = Object.prototype.hasOwnProperty.call(payload, "secondaryEmail");
      const secondaryEmail = String(payload.secondaryEmail ?? "").trim().toLowerCase();
      if (hasSecondaryEmail && secondaryEmail && (secondaryEmail.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(secondaryEmail))) {
        return Response.json({ error: "Enter one valid secondary email address." }, { status: 400 });
      }
      if (!viewer.canManagePermissions) {
        const previous = await db.prepare("SELECT e.pay_scale_id AS payScaleId,e.active,COALESCE(ep.email,'') email,COALESCE(ep.employee_number,'') employeeNumber,COALESCE(ep.is_admin,0) isAdmin FROM employees e LEFT JOIN employee_profiles ep ON ep.employee_id=e.id WHERE e.id=?").bind(id).first<{payScaleId:string;active:number;email:string;employeeNumber:string;isAdmin:number}>();
        if (!previous || !previous.active || previous.payScaleId !== payScaleId || previous.email.trim().toLowerCase() !== email || previous.employeeNumber.trim() !== employeeNumber || Boolean(previous.isAdmin) !== Boolean(payload.isAdmin)) {
          return Response.json({ error: "Manage permissions access is required to create accounts or change rank, login email, employee login number, or administrator access." }, { status: 403 });
        }
      }
      const seniorityRank = Number(payload.sortOrder);
      if (email) {
        const existingEmail = await db.prepare("SELECT employee_id employeeId FROM employee_profiles WHERE lower(trim(email))=? AND employee_id<>? LIMIT 1").bind(email, id).first<{employeeId:string}>();
        if (existingEmail) return Response.json({ error: "That email address is already assigned to another employee." }, { status: 409 });
      }
      if (employeeNumber) {
        const existingNumber = await db.prepare("SELECT employee_id employeeId FROM employee_profiles WHERE trim(employee_number)=? AND employee_id<>? LIMIT 1").bind(employeeNumber, id).first<{employeeId:string}>();
        if (existingNumber) return Response.json({ error: "That employee number is already assigned to another employee." }, { status: 409 });
      }
      const employeeWrite = Number.isInteger(seniorityRank) && seniorityRank > 0 ? db.prepare("INSERT INTO employees (id, name, pay_scale_id, active, sort_order) VALUES (?, ?, ?, 1, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, pay_scale_id = excluded.pay_scale_id, active = 1, sort_order = excluded.sort_order").bind(id, name, payScaleId, seniorityRank)
      : db.prepare("INSERT INTO employees (id, name, pay_scale_id, active, sort_order) VALUES (?, ?, ?, 1, 999) ON CONFLICT(id) DO UPDATE SET name = excluded.name, pay_scale_id = excluded.pay_scale_id, active = 1").bind(id, name, payScaleId);
      const profileWrite = db.prepare("INSERT INTO employee_profiles (employee_id, employee_number, start_date, end_date, date_of_birth, phone, email, schedule_sms_opt_in, address_line_1, city, state, postal_code, employment_type, is_dpw, driver_status, acting_officer_eligible, single_role, is_admin, emergency_name, emergency_relationship, emergency_phone, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(employee_id) DO UPDATE SET employee_number = excluded.employee_number, start_date = excluded.start_date, end_date = excluded.end_date, date_of_birth = excluded.date_of_birth, phone = excluded.phone, email = excluded.email, schedule_sms_opt_in = excluded.schedule_sms_opt_in, address_line_1 = excluded.address_line_1, city = excluded.city, state = excluded.state, postal_code = excluded.postal_code, employment_type = excluded.employment_type, is_dpw = excluded.is_dpw, driver_status = excluded.driver_status, acting_officer_eligible = excluded.acting_officer_eligible, single_role = excluded.single_role, is_admin = excluded.is_admin, emergency_name = excluded.emergency_name, emergency_relationship = excluded.emergency_relationship, emergency_phone = excluded.emergency_phone, notes = excluded.notes, updated_at = CURRENT_TIMESTAMP").bind(id, employeeNumber || null, firstDay || null, lastDay || null, String(payload.dateOfBirth ?? "") || null, formatPhoneNumber(String(payload.phone ?? "")) || null, email || null, payload.scheduleSmsOptIn ? 1 : 0, String(payload.addressLine1 ?? "").trim() || null, String(payload.city ?? "").trim() || null, String(payload.state ?? "").trim() || null, String(payload.postalCode ?? "").trim() || null, String(payload.employmentType ?? "Part-time"), payload.isDpw ? 1 : 0, String(payload.driverStatus ?? ""), payload.actingOfficerEligible ? 1 : 0, payload.singleRole ? 1 : 0, payload.isAdmin ? 1 : 0, String(payload.emergencyName ?? "").trim() || null, String(payload.emergencyRelationship ?? "").trim() || null, formatPhoneNumber(String(payload.emergencyPhone ?? "")) || null, String(payload.notes ?? "").trim() || null);
      // Older open editors omit this field; preserve an imported personal address in that case.
      const secondaryWrite = hasSecondaryEmail ? [db.prepare("UPDATE employee_profiles SET secondary_email = ? WHERE employee_id = ?").bind(secondaryEmail || null, id)] : [];
      // Run even when the last day was already saved. A retry only opens seats still held by this employee.
      const writes = [employeeWrite, profileWrite, ...secondaryWrite];
      if (lastDay) {
        const { employeeEndWrites } = await import("../../scheduling/store");
        writes.unshift(...await employeeEndWrites(db, id, lastDay, viewer.displayName));
        writes.push(db.prepare("UPDATE station_standing_assignments SET active=0 WHERE employee_id=? AND active=1").bind(id));
        writes.push(openShiftsAfterLastDay(db, id, lastDay, viewer.displayName));
      }
      const results = await db.batch(writes);
      return Response.json({ ok: true, id, ...(lastDay ? { openedShifts: results.at(-1)?.meta.changes ?? 0 } : {}) });
    }

    if (action === "deleteEmployee") {
      if (!viewer.canManagePermissions) return Response.json({ error: "Manage permissions access is required to remove an employee account." }, { status: 403 });
      const employeeId = String(payload.employeeId ?? "");
      if (!employeeId) return Response.json({ error: "Employee is required" }, { status: 400 });
      const employee = await db.prepare("SELECT name FROM employees WHERE id = ? AND active = 1").bind(employeeId).first<{ name: string }>();
      if (!employee) return Response.json({ error: "Employee was not found" }, { status: 404 });
      const history = await db.prepare("SELECT (SELECT COUNT(*) FROM time_entries WHERE employee_id = ?) + (SELECT COUNT(*) FROM daily_log_staffing WHERE employee_id = ?) + (SELECT COUNT(*) FROM daily_log_approvals WHERE sign_in_officer_id = ? OR sign_out_officer_id = ?) AS count").bind(employeeId, employeeId, employeeId, employeeId).first<{ count: number }>();
      if (Number(history?.count ?? 0) > 0) {
        return Response.json({ error: "This employee has payroll or Daily Log history and cannot be permanently deleted. Add a Last day of work instead to keep department records intact." }, { status: 409 });
      }
      await db.batch([
        db.prepare("INSERT INTO system_meta (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP").bind(`employee_deleted:${employeeId}`, viewer.displayName),
        db.prepare("DELETE FROM employee_profiles WHERE employee_id = ?").bind(employeeId),
        db.prepare("DELETE FROM employees WHERE id = ?").bind(employeeId),
      ]);
      return Response.json({ ok: true, name: employee.name });
    }

    if (action === "setPeriodStatus") {
      const periodStart = cleanStart(String(payload.periodStart ?? ""));
      if (!payload.periodStart || !periodStart) return Response.json({ error: "Select a valid payroll period before changing its status." }, { status: 400 });
      const status = String(payload.status ?? "draft");
      if (!['draft', 'reviewed', 'finalized'].includes(status)) return Response.json({ error: "Invalid status" }, { status: 400 });
      await db.prepare("INSERT INTO pay_periods (start_date, end_date, status, created_by, updated_by, updated_at, finalized_by, finalized_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CASE WHEN ? = 'finalized' THEN ? END, CASE WHEN ? = 'finalized' THEN CURRENT_TIMESTAMP END) ON CONFLICT(start_date) DO UPDATE SET status = excluded.status, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP, finalized_by = CASE WHEN excluded.status = 'finalized' THEN excluded.updated_by ELSE pay_periods.finalized_by END, finalized_at = CASE WHEN excluded.status = 'finalized' THEN CURRENT_TIMESTAMP ELSE pay_periods.finalized_at END").bind(periodStart, periodEnd(periodStart), status, viewer.displayName, viewer.displayName, status, viewer.displayName, status).run();
      await addRevision(db, periodStart, status === "finalized" ? "Finalized" : "Status changed", `Payroll status changed to ${status}`, viewer.displayName);
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && /PAYROLL_SNAPSHOT_LOCKED/.test(error.message)) return Response.json({ error: "This payroll uses a fixed submitted copy or approved carry-forwards. Use Early submission & carry-forward; actual attendance stays open for reconciliation." }, { status: 409 });
    if (error instanceof Error && /SAVE_CONFLICT|PAYROLL_FINALIZED/.test(error.message)) return Response.json({ error: "This period is finalized or the linked hours changed. Reload and review before retrying; no hours were saved." }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save payroll" }, { status: 500 });
  }
}
