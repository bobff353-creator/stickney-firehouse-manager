import { chicagoOperationalContext } from "../../operational-day";
import { hasAnyPermission } from "../../server-permissions";
import { hasPermission } from "../../server-permissions";
import { ensureDatabase } from "../../../db/bootstrap";
import { pendingDailyFleetChecks, weeklyDutyCheckMap, type FleetDailyCheck, type FleetDutyCheck } from "../../lib/fleet-projections";
import { createInventorySupabaseClient } from "../../lib/supabase-server";

const shifts = ["morning", "afternoon", "night"] as const;

// Older duty sheets mixed recurring check reminders with real station chores.
// Only Live Ops replaces those reminders with the scheduled inspection rows.
function boardHouseDuty(text: string) {
  const chores: string[] = [];
  let units = "";
  for (const sentence of text.trim().split(/(?<=[.!?])\s+/)) {
    const weekly = /^weekly checks? on (\d+(?:,\s*\d+)*)\.?$/i.exec(sentence);
    if (weekly) {
      units = weekly[1];
      continue;
    }
    if (/^bump MSA Altair x5, operate Sensit and log (?:in|on) Aladtec\.?$/i.test(sentence)) continue;
    // The disinfection instruction refers to the vehicle named in the removed sentence.
    chores.push(units && /^complete disinfection of all equipment and vehicle\.?$/i.test(sentence)
      ? `${units} · ${sentence}` : sentence);
    units = "";
  }
  return chores.join(" ");
}

async function isAdmin(request: Request, db: Awaited<ReturnType<typeof ensureDatabase>>) {
  return hasPermission(request, db, "policies.manage");
}

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    const liveBoard = new URL(request.url).searchParams.get("scope") === "live-operations";
    if (!await hasAnyPermission(request, db, liveBoard ? ["operations_board.view"] : ["documents.view","policies.manage","daily_log.view","operations_board.view"])) return Response.json({ error: "This account does not have access to this tool." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });
    const canEdit = !liveBoard && await isAdmin(request, db);
    const rows = await db.prepare("SELECT id, day_of_week AS dayOfWeek, shift_key AS shiftKey, duty, updated_by AS updatedBy, updated_at AS updatedAt FROM daily_duties ORDER BY CASE day_of_week WHEN 1 THEN 1 WHEN 2 THEN 2 WHEN 3 THEN 3 WHEN 4 THEN 4 WHEN 5 THEN 5 WHEN 6 THEN 6 ELSE 7 END, CASE shift_key WHEN 'morning' THEN 1 WHEN 'afternoon' THEN 2 ELSE 3 END").all();
    const dutyRows = rows.results as Array<{ id: string; dayOfWeek: number; shiftKey: string; duty: string; updatedBy: string; updatedAt: string }>;
    const { operationalDate, minutes } = chicagoOperationalContext();
    const day = new Date(operationalDate + 'T12:00Z').getUTCDay();
    const shift = minutes < 360 || minutes >= 1080 ? 'night' : minutes < 720 ? 'morning' : 'afternoon';
    let weeklyConfirmed = false, dailyConfirmed = false;
    let fleetChecks = new Map<string, FleetDutyCheck[]>();
    let dailyFleetChecks: FleetDailyCheck[] = [];
    const departmentId = request.headers.get("x-department-id")?.trim() || "";
    if (departmentId) {
      try {
        const supabase = await createInventorySupabaseClient();
        const [weeklyResult, dailyResult] = await Promise.allSettled([
          weeklyDutyCheckMap(supabase, departmentId, dutyRows, operationalDate, liveBoard ? "feeds_operations_board" : "feeds_daily_duties"),
          pendingDailyFleetChecks(supabase, departmentId, operationalDate, liveBoard ? "live-operations" : "check"),
        ]);
        weeklyConfirmed = weeklyResult.status === "fulfilled";
        dailyConfirmed = dailyResult.status === "fulfilled";
        if (weeklyResult.status === "fulfilled") fleetChecks = weeklyResult.value;
        else console.error("Daily Duties weekly Fleet projection failed", weeklyResult.reason);
        if (dailyResult.status === "fulfilled") dailyFleetChecks = dailyResult.value;
        else console.error("Daily Duties daily Fleet projection failed", dailyResult.reason);
      } catch (error) {
        console.error("Daily Duties Fleet client failed", error);
      }
    }
    const items = dutyRows.map((row) => ({
      ...row,
      fleetChecks: fleetChecks.get(row.id) || [],
    }));
    const currentDuty = items.find((row) => Number(row.dayOfWeek) === day && row.shiftKey === shift) ?? null;
    if (liveBoard) return Response.json({
      currentDuty: currentDuty && {dayOfWeek: currentDuty.dayOfWeek, shiftKey: currentDuty.shiftKey, duty: boardHouseDuty(currentDuty.duty), fleetChecks: currentDuty.fleetChecks},
      dailyFleetChecks, dailyConfirmed, weeklyConfirmed, operationalDate },
      { headers: { "Cache-Control": "private, no-store" } });
    return Response.json({ items, currentDuty, dailyFleetChecks, canEdit });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load daily duties" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await isAdmin(request, db)) return Response.json({ error: "Administrator approval is required to edit Daily Duties." }, { status: 403 });
    const body = await request.json() as { id?: string; dayOfWeek?: number; shiftKey?: string; duty?: string };
    const day = Number(body.dayOfWeek);
    const shift = String(body.shiftKey ?? "");
    const duty = String(body.duty ?? "").trim();
    if (!Number.isInteger(day) || day < 0 || day > 6 || !shifts.includes(shift as typeof shifts[number]) || !duty) return Response.json({ error: "Day, shift, and duty are required." }, { status: 400 });
    const actor = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() || "Administrator";
    const id = String(body.id || `duty-${day}-${shift}`);
    await db.prepare("INSERT INTO daily_duties (id, day_of_week, shift_key, duty, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(day_of_week, shift_key) DO UPDATE SET duty = excluded.duty, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP").bind(id, day, shift, duty, actor).run();
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save daily duty" }, { status: 500 });
  }
}
