import {
  scheduledStaffingForLog,
  nextThreeDepartmentShifts,
} from "./department-schedule.ts";
import { label, plus, span, type Board } from "./board.ts";
export function handoff(b: Board, date: string, at: string) {
  const assignments = b.seats
    .filter((s) => s.member)
    .map((s) => ({
      id: s.id,
      employeeId: s.member,
      employeeName: label(b, s.member),
      workDate: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      role: s.role,
      unit: s.rig || "Float",
      source: "station",
      status: "assigned",
      rank: b.people.find((p) => p.id === s.member)?.rank || "",
    }));
  const logDate = at < "06:00" ? plus(date, -1) : date;
  const log = scheduledStaffingForLog(assignments, logDate).map((row) => {
    const a = assignments.find(
      (s) => row.id === "schedule-" + logDate + "-" + s.id + "-" + row.shiftKey,
    )!;
    return {
      ...row,
      assignmentId: a.id,
      name: a.employeeName,
      position: a.role,
      unit: a.unit,
      rank: a.rank,
      confirmed: false,
    };
  });
  const point = span({ date, startTime: at, endTime: at }).start;
  const current = assignments.filter((s) => {
    const w = span({ ...s, date: s.workDate });
    return w.start <= point && point < w.end;
  });
  const onDuty = Array.from(
    new Map(
      current.map((s) => [
        s.employeeId,
        {
          employeeId: s.employeeId,
          name: s.employeeName,
          rank: s.rank,
          timeIn: s.startTime,
          timeOut: s.endTime,
          actingOfficer: 0,
          unit: s.unit,
          position: s.role,
          confirmed: false,
        },
      ]),
    ).values(),
  );
  const upcoming = nextThreeDepartmentShifts(
    assignments,
    date,
    Number(at.slice(0, 2)) * 60 + Number(at.slice(3)),
  );
  return { logDate, log, onDuty, upcoming };
}
