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
    // Only published, unfilled regular positions. Never infer shortages from a missing crew.
    const openings = new URL(request.url).searchParams.get('board')==='1' && await hasAnyPermission(request,db,['operations_board.view']) ?
      await db.prepare("SELECT s.role,en.entry_date AS workDate,COALESCE(NULLIF(s.start_time,''),t.start_time) AS startTime,COALESCE(NULLIF(s.end_time,''),t.end_time) AS endTime FROM station_shift_slots s JOIN station_schedule_entries en ON en.id=s.entry_id JOIN station_shift_types t ON t.id=en.shift_type_id WHERE s.status='open' AND COALESCE(s.is_extra,0)=0 AND t.active=1 AND en.entry_date BETWEEN ? AND ? ORDER BY en.entry_date,startTime")
        .bind(now.calendarDate,range.endDate).all<{role:string;workDate:string;startTime:string;endTime:string}>().then(r=>r.results.filter(row=>{
          const [h,m]=row.startTime.split(':').map(Number);
          const delta=(Date.parse(row.workDate)-Date.parse(now.calendarDate))/60000+h*60+m-now.minutes;
          return delta>=0&&delta<1440;
        })).catch(()=>null):undefined;
    return Response.json({
      openings,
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
