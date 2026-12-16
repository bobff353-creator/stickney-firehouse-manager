import { hasAnyPermission } from "../../server-permissions";
import { ensureDatabase } from "../../../db/bootstrap";
import {
  next24DepartmentSchedule,
  nextThreeDepartmentShifts,
  nextDepartmentScheduleChange,
  scheduleQueryDates,
  type DepartmentScheduleAssignment,
} from "../../department-schedule";
import { chicagoOperationalContext } from "../../operational-day";

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasAnyPermission(request, db, ["scheduling.view","scheduling.manage","operations_board.view","daily_log.view","dashboard.view"])) return Response.json({ error: "This account does not have access to this tool." }, { status: 403 });
    const now = chicagoOperationalContext();
    const range = scheduleQueryDates(now.calendarDate);
    const assignments = await db.prepare(
      "SELECT s.id,s.employee_id AS employeeId,e.name AS employeeName,en.entry_date AS workDate,COALESCE(NULLIF(s.start_time,''),t.start_time) AS startTime,COALESCE(NULLIF(s.end_time,''),t.end_time) AS endTime,s.role,coalesce((select value from system_meta where key='station-rig:14a76771-4c24-481b-8def-e6cce005c17b:'||s.id),'') unit,'station' AS source,'assigned' AS status FROM station_shift_slots s JOIN station_schedule_entries en ON en.id=s.entry_id JOIN station_shift_types t ON t.id=en.shift_type_id JOIN employees e ON e.id=s.employee_id WHERE s.status='filled' AND t.active=1 AND en.entry_date BETWEEN ? AND ? ORDER BY en.entry_date,COALESCE(NULLIF(s.start_time,''),t.start_time),e.name COLLATE NOCASE",
    ).bind(range.startDate, range.endDate).all<DepartmentScheduleAssignment>();
    const items = next24DepartmentSchedule(assignments.results, now.calendarDate, now.minutes);
    return Response.json({
      source: "department_schedule",
      asOf: new Date().toISOString(),
      nextCalendarChange: nextDepartmentScheduleChange(assignments.results, now.calendarDate, now.minutes),
      windowHours: 24,
      items,
      upcomingShifts: nextThreeDepartmentShifts(assignments.results, now.calendarDate, now.minutes),
    });
  } catch {
    return Response.json({ error: "The department schedule is temporarily unavailable.", items: [] }, { status: 500 });
  }
}
