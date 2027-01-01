import { ensureDatabase } from "../../../db/bootstrap";
import {
  emptyIncidentCommandState,
  normalizeIncidentCommandState,
  parseRespondingUnits,
  incidentRoster,
  reduceIncidentCommandState,
  tacticalLevels,
  withAssignmentStarts,
  type IncidentCommandState,
  type CommandAction,
} from "../../incident-command-state";
import { chicagoOperationalContext } from "../../operational-day";
import { rankCommandPreplan } from "../../respond-match";
import { hasPermission } from "../../server-permissions";
import { getPortalDepartment } from "../../department-portal";
import { createHash } from "node:crypto";
import { parseSavedTime } from "../../workflow-status";

type Db = Awaited<ReturnType<typeof ensureDatabase>>;
type Row = Record<string, unknown>;
type ActiveIncident = {
  incidentId: string; reportNumber: string; callType: string; address: string; city: string; respondingUnits: string;
  longitude: number | null; latitude: number | null; dispatchedAt: string; source: string; receivedAt: string;
};

function parseJson<T>(value: unknown, fallback: T): T {
  try { return JSON.parse(String(value || "")) as T; } catch { return fallback; }
}

// Project only the fields used in the incident drawer. Never expose raw save receipts
// or put names and free text in the summary shared with email and printed reports.
function historyFields(eventType: unknown, action?: CommandAction) {
  if (eventType === "add-note" && action?.action === "add-note" && typeof action.note === "string") return { incidentNote: action.note.trim() };
  const details = eventType === "mayday-details" && action?.action === "mayday-details" ? action.details : undefined;
  const resolution = eventType === "mayday-resolved" && action?.action === "set-mayday" && action.active === false ? action.resolution : undefined;
  if (!details && !resolution) return {};
  const names = details?.names ?? resolution?.confirmedNames;
  const notes = details?.notes ?? resolution?.notes;
  return {
    firefighterNames: typeof names === "string" ? names.trim().replace(/\s+/g, " ") : undefined,
    maydayNotes: typeof notes === "string" ? notes.trim() : undefined,
    transported: resolution?.transported,
  };
}

function savedAction(eventPayload: unknown) {
  const stored = parseJson<{ mutation: CommandAction } | CommandAction | null>(eventPayload, null);
  if (!stored || typeof stored !== "object") return;
  return "mutation" in stored ? stored.mutation : stored;
}

function historyEntry({ eventPayload, ...event }: Row) {
  return { ...event, ...historyFields(event.eventType, savedAction(eventPayload)) };
}

// Only replay placement changes, in order, for legacy boards missing timers.
// The database clock and saved actions are authoritative, never the summary
// text, request timestamps, or the time someone opened the board.
const placementEvents = ["assign-unit", "add-manual-unit", "return-unit", "set-rehab", "set-rehab-sector", "set-rit", "assign-position"];

function recoverStarts(state: IncidentCommandState, rows: Row[], cadUnits: string[]) {
  if (rows.length !== state.revision || !Object.values(state.units).some(unit =>
    unit.status !== "Released" && !unit.assignmentStartedAt)) return state;
  let replay = emptyIncidentCommandState();
  const validUnits = new Set([...cadUnits, ...Object.keys(state.units)].filter(id => !state.manualUnits.includes(id)));
  let lastTime = 0;
  try {
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (Number(row.revision) !== rows.length - i) return state;
      if (!placementEvents.includes(String(row.eventType))) continue;
      const action = savedAction(row.eventPayload);
      const time = parseSavedTime(row.createdAt);
      if (!action || action.action !== row.eventType || !time || time.getTime() < lastTime || time.getTime() > Date.now()) return state;
      lastTime = time.getTime();
      if (action.action === "assign-position" && action.position !== "RIT Chief") continue;
      // A floor or manual unit may no longer be on today's roster or profile.
      const level = action.action === "assign-unit" && (action.floor ?? replay.units[action.unitId]?.floor);
      replay = reduceIncidentCommandState(replay, action, {
        actor: String(row.actor), now: time.toISOString(), validUnits,
        validLevels: new Set(level ? [level] : []), validPersonnel: new Set(),
      }).state;
      if (action.action === "add-manual-unit") validUnits.add(replay.manualUnits[replay.manualUnits.length - 1]);
    }
  } catch {
    // Incompatible legacy records must never prevent opening the board.
    return state;
  }
  return withAssignmentStarts(state, replay);
}

async function activeIncidents(db: Db, selected = ""): Promise<ActiveIncident[]> {
  // Both the picker and board use the same open-call rules. Reading a call never closes another one.
  const dispatch = db.prepare("SELECT incident_id incidentId,incident_id reportNumber,call_type callType,address,city,responding_units respondingUnits,longitude,latitude,dispatched_at dispatchedAt,source_system source,received_at receivedAt FROM dispatch_incidents WHERE active=1 AND cleared_at IS NULL AND (source_system='CIS CAD' OR datetime(dispatched_at)>=datetime('now','-12 hours')) AND (?='' OR incident_id=?) AND NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number)=trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in)<>'') ORDER BY datetime(dispatched_at) DESC, incident_id").bind(selected, selected).all<ActiveIncident>();
  const date = chicagoOperationalContext().operationalDate;
  const report = selected.startsWith(`daily-log:${date}:`) ? selected.slice(`daily-log:${date}:`.length) : selected;
  const logCalls = db.prepare("SELECT report_number reportNumber,call_type callType,address,'' city,responding_units respondingUnits,NULL longitude,NULL latitude,log_date dispatchedAt,'Daily Log' source,log_date receivedAt FROM daily_log_calls WHERE log_date=? AND trim(time_out)<>'' AND trim(time_in)='' AND (?='' OR report_number=?) AND NOT EXISTS (SELECT 1 FROM dispatch_incidents WHERE trim(dispatch_incidents.incident_id)=trim(daily_log_calls.report_number)) ORDER BY sort_order DESC, report_number").bind(date, report, report).all<Omit<ActiveIncident, "incidentId">>();
  const [cad, log] = await Promise.all([dispatch, logCalls]);
  const calls = new Map(cad.results.map(call => [call.incidentId, call]));
  for (const call of log.results) {
    const incidentId = `daily-log:${date}:${call.reportNumber || "unreported"}`;
    if (!calls.has(incidentId)) calls.set(incidentId, { ...call, incidentId });
  }
  return [...calls.values()];
}

async function personnel(db: Db) {
  const rows = await db.prepare("SELECT e.id,e.name,p.label rank FROM employees e JOIN pay_scales p ON p.id=e.pay_scale_id WHERE e.active=1 ORDER BY e.name COLLATE NOCASE").all<{ id: string; name: string; rank: string }>();
  return rows.results;
}

async function actorName(request: Request, db: Db) {
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() ?? "";
  const employee = email ? await db.prepare("SELECT e.name FROM employees e JOIN employee_profiles ep ON ep.employee_id=e.id WHERE e.active=1 AND e.id=employee_id_for_login(?) LIMIT 1").bind(email).first<{ name: string }>() : null;
  return employee?.name || email || "Authenticated user";
}

async function matchedPreplan(request: Request, db: Db, incident: ActiveIncident) {
  if (!await hasPermission(request, db, "field_preplans.view")) return null;
  // A plan published without coordinates has an approved snapshot but no map row.
  // Project just the approved address, never the working copy or private files.
  const rows = await db.prepare(`SELECT id,address,latitude,longitude,floor_count floorCount
    FROM field_preplans WHERE COALESCE(publication_status,'published')='published'
    UNION ALL
    SELECT a.id,concat_ws(', ',approved->>'address',approved->>'city',approved->>'region'),NULL,NULL,NULL
    FROM (SELECT id,payload::jsonb->'published' approved FROM arrival_preplan_records WHERE kind='plan') a
    WHERE NULLIF(trim(approved->>'address'),'') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM field_preplans f WHERE f.id=a.id)`).all<Row>();
  const plans: Array<Row & { address: string; latitude: number; longitude: number; floorCount?: unknown }> = rows.results.map((row) => ({
    ...row,
    address: String(row.address || ""),
    latitude: row.latitude == null ? NaN : Number(row.latitude),
    longitude: row.longitude == null ? NaN : Number(row.longitude),
  }));
  const match = rankCommandPreplan({ city: incident.city, address: incident.address, latitude: incident.latitude, longitude: incident.longitude }, plans);
  // A suggested building is for review only. Do not change the tactical worksheet.
  return match ? { ...match.plan, floorCount: match.method === "building" ? null : match.plan.floorCount, match: { method: match.method, distanceFeet: Math.round(match.distanceFeet) } } : null;
}

function stale(receivedAt: string) {
  const timestamp = parseSavedTime(receivedAt)?.getTime() ?? NaN;
  return !Number.isFinite(timestamp) || Date.now() - timestamp > 10 * 60 * 1000;
}

async function responseData(request: Request, db: Db) {
  const selected = new URL(request.url).searchParams.get("incident")?.trim() ?? "";
  const calls = await activeIncidents(db);
  const activeCalls = calls.map(({incidentId, reportNumber, address, city, callType}) =>
    ({incidentId, reportNumber, address, city, callType}));
  // Respond links may supply the report number instead of the Daily Log key.
  const incident = selected ? calls.find(call => call.incidentId === selected) ??
    calls.find(call => call.source === "Daily Log" && call.reportNumber === selected) : calls[0];
  const department = await getPortalDepartment();
  const draftScope = createHash("sha256").update(`${department.id}:${request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase() ?? ""}`).digest("hex");
  const [people, canManage] = await Promise.all([personnel(db), hasPermission(request, db, "incident_command.manage")]);
  if (!incident) {
    return {
      departmentId: department.id, draftScope, selectedIncident: selected, activeCalls,
      incident: null, preplan: null, personnel: people, cadUnits: [], state: null, events: [], canManage,
      connection: { status: "awaiting_incident", label: selected ? "The selected call is no longer open." : "Awaiting stored incident data", stale: false, lastUpdatedAt: null },
      generatedAt: new Date().toISOString(),
    };
  }
  const [preplan, boardRow, eventRows] = await Promise.all([
    matchedPreplan(request, db, incident),
    db.prepare("SELECT board_state boardState,revision,updated_by updatedBy,updated_at updatedAt FROM incident_command_boards WHERE incident_id=?").bind(incident.incidentId).first<Row>(),
    db.prepare(`SELECT id,revision,event_type eventType,summary,actor,created_at createdAt,CASE WHEN event_type IN ('mayday-details','mayday-resolved','add-note',${placementEvents.map(type => `'${type}'`).join(",")}) THEN event_payload END eventPayload FROM incident_command_events WHERE incident_id=? ORDER BY revision DESC`).bind(incident.incidentId).all<Row>(),
  ]);
  const state = normalizeIncidentCommandState(boardRow ? parseJson(boardRow.boardState, emptyIncidentCommandState()) : emptyIncidentCommandState());
  state.revision = Number(boardRow?.revision ?? state.revision);
  state.updatedBy = String(boardRow?.updatedBy ?? state.updatedBy);
  state.updatedAt = boardRow?.updatedAt ? String(boardRow.updatedAt) : state.updatedAt;
  const cadUnits = parseRespondingUnits(incident.respondingUnits);
  const isStale = stale(incident.receivedAt);
  return {
    departmentId: department.id, draftScope, selectedIncident: selected, activeCalls,
    incident,
    preplan,
    personnel: people,
    cadUnits,
    state: recoverStarts(state, eventRows.results, cadUnits),
    events: eventRows.results.map(historyEntry),
    canManage,
    connection: {
      status: isStale ? "stale" : "stored",
      label: `${isStale ? "Older stored incident" : "Stored incident received"} · ${parseSavedTime(incident.receivedAt)?.toLocaleString("en-US", { timeZone: "America/Chicago" }) ?? "time unavailable"} Central · Upstream CAD connection not independently verified`,
      stale: isStale,
      lastUpdatedAt: incident.receivedAt,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, "incident_command.view")) return Response.json({ error: "Incident Command Board access is required." }, { status: 403 });
    return Response.json(await responseData(request, db), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to load the Incident Command Board." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, "incident_command.manage")) return Response.json({ error: "Incident command permission is required." }, { status: 403 });
    const body = await request.json() as { incidentId?: string; expectedRevision?: number; mutation?: CommandAction; requestId?: string; receiptOnly?: boolean };
    if (!body.incidentId || typeof body.incidentId !== "string" || !Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 0) return Response.json({ error: "A valid incident and board revision are required." }, { status: 400 });
    if (body.requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.requestId)) return Response.json({ error: "A valid save request identifier is required." }, { status: 400 });
    const actor = await actorName(request, db);
    const department = await getPortalDepartment();
    const eventId = body.requestId ? createHash("sha256").update(`${department.id}:${request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase()}:${body.requestId}`).digest("hex") : crypto.randomUUID();
    const previous = body.requestId ? await db.prepare("SELECT incident_id incidentId,revision,event_payload eventPayload FROM incident_command_events WHERE id=?").bind(eventId).first<Row>() : null;
    if (previous) {
      const receipt = parseJson<{ expectedRevision?: number; mutation?: CommandAction }>(previous.eventPayload, {});
      if (previous.incidentId !== body.incidentId || receipt.expectedRevision !== body.expectedRevision || JSON.stringify(receipt.mutation) !== JSON.stringify(body.mutation)) return Response.json({ error: "This save identifier belongs to a different update." }, { status: 409 });
      return Response.json({ ok: true, replayed: true, incidentId: body.incidentId, requestId: body.requestId, savedRevision: Number(previous.revision) });
    }
    if (body.receiptOnly) return Response.json({ error: "No confirmed save receipt exists for this draft. Review and send it only against the current revision." }, { status: 409 });
    const incident = (await activeIncidents(db, body.incidentId)).find(call => call.incidentId === body.incidentId);
    if (!incident || body.incidentId !== incident.incidentId) return Response.json({ error: "The active incident changed. Refresh the board before continuing." }, { status: 409 });
    if (!body.mutation || typeof body.mutation !== "object") return Response.json({ error: "Select a valid command-board action." }, { status: 400 });

    const [people, preplan, boardRow] = await Promise.all([
      personnel(db),
      matchedPreplan(request, db, incident),
      db.prepare("SELECT board_state boardState,revision FROM incident_command_boards WHERE incident_id=?").bind(incident.incidentId).first<Row>(),
    ]);
    const state = normalizeIncidentCommandState(boardRow ? parseJson(boardRow.boardState, emptyIncidentCommandState()) : emptyIncidentCommandState());
    state.revision = Number(boardRow?.revision ?? 0);
    if (Number(body.expectedRevision ?? -1) !== state.revision) return Response.json({ error: "The board changed on another device. It has been refreshed.", conflict: true }, { status: 409 });

    const cadUnits = parseRespondingUnits(incident.respondingUnits);
    const incidentUnits = incidentRoster(state, cadUnits);
    const now = new Date().toISOString();
    const result = reduceIncidentCommandState(state, body.mutation, {
      actor,
      now,
      validPersonnel: new Set(people.map((person) => person.id)),
      validUnits: new Set(incidentUnits),
      rosteredUnits: new Set([...cadUnits, ...state.manualUnits]),
      validLevels: new Set(tacticalLevels(state, preplan ? Number(preplan.floorCount) : null)),
    });
    const writes = boardRow
      ? [
          db.prepare("UPDATE incident_command_boards SET board_state=?,revision=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE incident_id=? AND revision=?").bind(JSON.stringify(result.state), result.state.revision, actor, incident.incidentId, state.revision).expectChanges(1),
          db.prepare("INSERT INTO incident_command_events (id,incident_id,revision,event_type,summary,actor,event_payload,created_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)").bind(eventId, incident.incidentId, result.state.revision, result.eventType, result.summary, actor, JSON.stringify(body.requestId ? { expectedRevision: body.expectedRevision, mutation: body.mutation } : body.mutation)).expectChanges(1),
        ]
      : [
          db.prepare("INSERT INTO incident_command_boards (incident_id,board_state,revision,updated_by,updated_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(incident_id) DO NOTHING").bind(incident.incidentId, JSON.stringify(result.state), result.state.revision, actor).expectChanges(1),
          db.prepare("INSERT INTO incident_command_events (id,incident_id,revision,event_type,summary,actor,event_payload,created_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)").bind(eventId, incident.incidentId, result.state.revision, result.eventType, result.summary, actor, JSON.stringify(body.requestId ? { expectedRevision: body.expectedRevision, mutation: body.mutation } : body.mutation)).expectChanges(1),
        ];
    if (body.mutation.action === "end-call" && !incident.incidentId.startsWith("daily-log:")) {
      writes.push(db.prepare("UPDATE dispatch_incidents SET active=0,cleared_at=COALESCE(cleared_at,CURRENT_TIMESTAMP) WHERE incident_id=?").bind(incident.incidentId));
    }
    // Recheck active status inside the same transaction as the board and event.
    if (!incident.incidentId.startsWith("daily-log:")) {
      writes.unshift(db.prepare("UPDATE dispatch_incidents SET active=active WHERE incident_id=? AND active=1 AND cleared_at IS NULL AND NOT EXISTS (SELECT 1 FROM daily_log_calls WHERE trim(daily_log_calls.report_number)=trim(dispatch_incidents.incident_id) AND trim(daily_log_calls.time_in)<>'')").bind(incident.incidentId).expectChanges(1));
    } else {
      writes.unshift(db.prepare("UPDATE daily_log_calls SET time_out=time_out WHERE log_date=? AND report_number=? AND trim(time_out)<>'' AND trim(time_in)=''").bind(chicagoOperationalContext().operationalDate, incident.reportNumber).expectChanges(1));
    }
    await db.batch(writes);
    return Response.json({ ok: true, incidentId: incident.incidentId, requestId: body.requestId, savedRevision: result.state.revision, state: result.state, event: { id: eventId, revision: result.state.revision, eventType: result.eventType, summary: result.summary, actor, createdAt: now, ...historyFields(result.eventType, body.mutation) } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update the Incident Command Board.";
    const status = /SAVE_CONFLICT|duplicate key/i.test(message) ? 409 : /Portal transaction failed|Portal database query failed/.test(message) ? 503 : 400;
    return Response.json({ error: status === 409 ? "The board changed while saving. Review the latest board before retrying." : message, conflict: status === 409 }, { status });
  }
}
