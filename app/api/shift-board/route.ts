import { createHash } from "node:crypto";
import { z } from "zod";
import { ensureDatabase } from "../../../db/bootstrap";
import { getPortalDepartment } from "../../department-portal";
import { permissionsForEmail } from "../../server-permissions";
import { sameOriginAuthRequest } from "../../request-security";
import { command, todayTime } from "../../scheduling/lib/board";
import { actions } from "../../scheduling/lib/studio";
import {
  Denied,
  evaluate,
  project,
  type Viewer,
} from "../../scheduling/access";
import {
  departmentId,
  loadStore,
  planWrites,
  revisionId,
  snapshot,
  type Snapshot,
} from "../../scheduling/store";
import { requestEvents } from "../../scheduling/request-events";
import { queueRequestAlerts, queueShiftEvents } from "../../scheduling/request-delivery";
import { inbox, shiftEvents } from "../../scheduling/shift-events";
import { scheduleRequestAlerts } from "../../scheduling/request-worker";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store, private" },
  });
const fail = (error: string, status = 409) => json({ error }, status);
const schema = z
  .object({
    cmd: z.union([actions, command]),
    baseDate: z.string().date(),
    version: z.number().int().nonnegative(),
    stamp: z.string().length(32),
    nonce: z.string().uuid(),
    preview: z.string().length(64).optional(),
  })
  .strict();
async function handle(request: Request) {
  const post = request.method === "POST";
  if (
    post &&
    (!sameOriginAuthRequest(request) ||
      !request.headers.get("content-type")?.startsWith("application/json"))
  )
    return fail("Open the schedule in the department portal.", 403);
  const email = request.headers
    .get("oai-authenticated-user-email")
    ?.trim()
    .toLowerCase();
  if (!email || (await getPortalDepartment()).id !== departmentId)
    throw new Denied();
  const db = await ensureDatabase();
  const permissions = await permissionsForEmail(email, db);
  const admin = permissions.has("scheduling.manage"),
    setup = admin && permissions.has("scheduling.setup.manage");
  if (!admin && !permissions.has("scheduling.view")) throw new Denied();
  const employee = await db
    .prepare(
      "select id from employees where active=1 and id=employee_id_for_login(?) limit 1",
    )
    .bind(email)
    .first<{ id: string }>();
  const viewer: Viewer = { id: employee?.id ?? "", admin, setup };
  if (!admin && !viewer.id) throw new Denied();
  const query = new URL(request.url).searchParams;
  const now = todayTime();
  if (!post && query.has("checkVersion")) {
    const current = await db.prepare("select value from system_meta where key=?")
      .bind("shift-board:" + departmentId).first<{value:string}>();
    return json({ version: Number(current?.value || 0) });
  }
  if (!post && query.has("archive")) {
    if (!admin) throw new Denied();
    const date = query.get("archive") || "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(date))
      return fail("Select a month.", 422);
    const result = await db
      .prepare(
        `select s.id,en.entry_date AS day,t.name pattern,coalesce(nullif(s.start_time,''),t.start_time) starts,coalesce(nullif(s.end_time,''),t.end_time) ends,s.role,e.name,s.status,t.active from station_shift_slots s join station_schedule_entries en on en.id=s.entry_id join station_shift_types t on t.id=en.shift_type_id left join employees e on e.id=s.employee_id where en.entry_date like ? order by en.entry_date,starts,t.active desc,s.id`,
      )
      .bind(date + "-%")
      .all();
    return json({ rows: result.results });
  }
  if (!post && query.has("v")) {
    if (!admin) throw new Denied();
    const v = Number(query.get("v"));
    if (!Number.isSafeInteger(v) || v < 0)
      return fail("Invalid revision.", 422);
    const saved = await snapshot(db, v);
    return json({ ...saved, board: project(saved.board, viewer, now), now, viewer });
  }
  const parsed = post
    ? schema.safeParse(await request.json().catch(() => null))
    : null;
  if (parsed && !parsed.success)
    return fail("Check the submitted details or refresh the schedule.", 422);
  const body = parsed?.data;
  const receipt = body?.nonce ?? query.get("receipt");
  const saved =
    receipt && z.string().uuid().safeParse(receipt).success
      ? await db
          .prepare("select value from system_meta where key=?")
          .bind(revisionId(receipt))
          .first<{ value: string }>()
      : null;
  const view = await loadStore(db);
  const render = (x: Snapshot, stamp: string) =>
    json({
      board: project(x.board, viewer, now),
      inbox: inbox(x.board, viewer.id, viewer.admin, now),
      now,
      viewer,
      stamp,
      version: x.version,
      log: admin ? x.log : [],
      receipt: saved ? Number(saved.value) : undefined,
      nonce: body?.nonce && x.nonce === body.nonce ? body.nonce : undefined,
    });
  if (!body || saved) return render(view, view.stamp);
  if (
    body.version !== view.version ||
    body.stamp !== view.stamp ||
    body.baseDate !== now.slice(0, 10)
  )
    return fail(
      "The schedule, roster or date changed. Refresh and review again.",
    );
  const { cmd } = body;
  if (
    cmd.action === "prefs" &&
    cmd.sms &&
    !view.raw.people.find((p) => p.id === viewer.id)?.phoneok
  )
    return fail("Add a mobile number in Employees before opting in.", 422);
  let result;
  try {
    result = evaluate(view.board, cmd, viewer, now);
  } catch (err) {
    if (err instanceof Denied) throw err;
    if (err instanceof Error && err.constructor === Error)
      return fail(err.message, 422);
    throw err;
  }
  const { board, changes, warnings } = result;
  if (!body.preview)
    return json({
      changes,
      warnings,
      board: cmd.action === "month" ? project(board, viewer, now) : undefined,
    });
  const digest = createHash("sha256")
    .update(JSON.stringify([changes, warnings]))
    .digest("hex");
  if (digest !== body.preview || todayTime().slice(0, 10) !== body.baseDate)
    return fail("The preview changed. Review it again.");
  const version = view.version + 1;
  const log = [
    {
      version,
      saved: now,
      summary:
        cmd.action +
        " · " +
        changes.length +
        " · " +
        (view.board.people.find((p) => p.id === viewer.id)?.name ||
          "Scheduling admin"),
    },
    ...view.log,
  ].slice(0, 100);
  const notifications = shiftEvents(view.board, board, now, version);
  if (notifications.length) {
    board.shiftEvents = [...notifications, ...(board.shiftEvents || [])]
      .filter(event => board.seats.some(s => s.id === event.seat && s.date >= now.slice(0, 10)));
  }
  const next = { board, version, log, nonce: body.nonce };
  const writes = planWrites(db, view, next, viewer.id || email, cmd.action);
  const at = Date.now();
  const events = requestEvents(view.board, board, at);
  if (events.length) writes.push(queueRequestAlerts(db, events, version, at));
  if (notifications.length) writes.push(queueShiftEvents(db, notifications, version, at));
  await db.batch(writes);
  if (events.length || notifications.length) scheduleRequestAlerts();
  const updated = await loadStore(db);
  if (updated.version !== version)
    return json({
      board: project(updated.board, viewer, now),
      inbox: inbox(updated.board, viewer.id, viewer.admin, now),
      version: updated.version,
      log: admin ? updated.log : [],
      stamp: updated.stamp,
      receipt: version,
      now,
      viewer,
    });
  return render(updated, updated.stamp);
}
async function route(req: Request) {
  try {
    return await handle(req);
  } catch (e) {
    if (e instanceof Denied)
      return fail(
        "Your account cannot make this change or view this schedule.",
        403,
      );
    if (e instanceof Error && e.message.includes("SAVE_CONFLICT"))
      return fail("Someone saved first. Refresh and review your changes.");
    return fail("Unable to verify the schedule. Refresh before retrying.", 503);
  }
}
export const GET = route;
export const POST = route;
