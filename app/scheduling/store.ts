import { gzipSync, gunzipSync } from "node:zlib";
import type { ensureDatabase } from "../../db/bootstrap";
import {
  emptyBoard,
  endService,
  todayTime,
  roles,
  DIRECT_CONFIRMATION_SOURCE,
  type Board,
  type Person,
  type Seat,
  type Ticket,
  type Rules,
  plus,
} from "./lib/board.ts";
import { daysBetween } from "./lib/station-scheduler-logic.ts";
import { receivesEmail } from "./lib/shift-email.ts";
import { shiftEvents } from "./shift-events.ts";
import { departmentId, pushPolicyKey } from "./push-policy.ts";
export { departmentId };
type Db = Awaited<ReturnType<typeof ensureDatabase>>;
type NativePerson = {
  id: string;
  name: string;
  rank: Person["rank"];
  active: number;
  single: number;
  acting: number;
  start: string;
  endday: string;
  driver: string;
  ot: number;
  mandatory: number;
  email: number;
  emailok: boolean;
  sms: number;
  phoneok: boolean;
  offduty: number;
  mandated: string;
  consecutive: number;
};
type Native = {
  people: NativePerson[];
  patterns: {
    id: string;
    name: string;
    start_time: string;
    end_time: string;
    anchor_date: string;
    repeat_every_days: number;
  }[];
  counts: { shift_type_id: string; role: string; count: number }[];
  entries: { id: string; entry_date: string; shift_type_id: string }[];
  positions: {
    id: string;
    entry_id: string;
    member: string;
    role: Seat["role"];
    starts: string;
    ends: string;
    is_extra: number;
    staffing_reason: string;
    request_deadline: string;
    status: string;
    sort_order: number;
  }[];
  availability: {
    employee_id: string;
    availability_date: string;
    status: "available" | "unavailable";
    all_day: number;
    start_time: string;
    end_time: string;
    note: string;
  }[];
  standing: {
    id: string;
    employee_id: string;
    shift_type_id: string;
    role: Seat["role"];
  }[];
  legacy: {
    id: string;
    from_employee_id: string;
    target_employee_id: string;
    slot_id: string;
    return_slot_id: string;
    status: string;
    created_at: string;
    note: string;
  }[];
  off: { employee_id: string; off_date: string; request_id: string }[];
  safety: { value: string }[];
  settings: {
    mode: "voluntary" | "mandatory";
    priority_order: string;
    exempt_off_duty: number;
    exempt_already_scheduled: number;
    exempt_declined: number;
    exempt_recently_mandated: number;
    recent_days: number;
    exempt_max_consecutive: number;
    max_consecutive: number;
  }[];
  timing: { award_days_out: number; complete_by_days_out: number }[];
  alerts: {
    type: "open_shift_blast" | "request_deadline" | "shift_request";
    offsets: string;
    enabled: number;
  }[];
};
// Read one consistent PostgreSQL snapshot. Re-evaluate the same source inside
// the portal's serialized batch so changes from payroll or Employees win.
const reads: Record<keyof Native, string> = {
  people: `select e.id,e.name,e.active,p.label rank,ep.start_date as start,ep.end_date endday,ep.single_role as single,ep.acting_officer_eligible acting,ep.driver_status driver,ep.station_ot_hours ot,ep.station_mandatory_hours mandatory,ep.station_off_duty offduty,ep.station_last_mandated mandated,ep.station_consecutive_mandatory consecutive,ep.station_notify_email email,(length(trim(ep.email)) <= 254 and length(split_part(trim(ep.email),'@',1)) <= 64 and
    coalesce(trim(ep.email),'') ~ '^[A-Za-z0-9_%+''-]+([.][A-Za-z0-9_%+''-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?[.])+[A-Za-z]{2,63}$') emailok,ep.station_notify_text sms,coalesce(trim(ep.phone),'')<>'' phoneok from employees e join pay_scales p on p.id=e.pay_scale_id left join employee_profiles ep on ep.employee_id=e.id`,
  patterns:
    "select id,name,start_time,end_time,anchor_date,repeat_every_days from station_shift_types where active=1",
  counts: "select shift_type_id,role,count from station_shift_type_roles",
  entries:
    "select en.id,en.entry_date,en.shift_type_id from station_schedule_entries en join station_shift_types t on t.id=en.shift_type_id where t.active=1",
  positions: `select s.id,s.entry_id,coalesce(s.employee_id,'') as member,s.status,s.role,s.sort_order,s.is_extra,s.staffing_reason,s.request_deadline,coalesce(nullif(s.start_time,''),t.start_time) starts,coalesce(nullif(s.end_time,''),t.end_time) ends from station_shift_slots s join station_schedule_entries en on en.id=s.entry_id join station_shift_types t on t.id=en.shift_type_id where t.active=1 and s.status in ('filled','open')`,
  availability: "select * from station_availability",
  standing:
    "select id,employee_id,shift_type_id,role from station_standing_assignments where active=1",
  legacy: "select * from station_trade_requests",
  off: "select * from station_unavailability",
  settings: "select * from station_ot_settings",
  timing: "select * from station_ot_timing where id=1",
  alerts: "select type,offsets,enabled from station_reminder_rules",
  safety:
    "select value from system_meta where key='schedule-safety:" +
    departmentId +
    ":v1'",
};
export const sourceSql =
  "select jsonb_build_object(" +
  Object.entries(reads)
    .map(
      ([key, sql]) =>
        "'" +
        key +
        "', (select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text),'[]'::jsonb) from (" +
        sql +
        ") x)",
    )
    .join(",") +
  ") as data";
const singleDay = "sfd-board-single";
const index = (a: string, b: string) => a + "|" + b;
const key = "shift-board:" + departmentId;
export type Snapshot = {
  board: Board;
  version: number;
  log: { summary: string; version: number; saved: string }[];
  nonce?: string;
};
export type View = Snapshot & { raw: Native; stamp: string };
export function hydrate(raw: Native, saved?: Board) {
  const b = saved ? structuredClone(saved) : emptyBoard();
  // These dates belong to Employees. Never restore them from a schedule revision.
  b.employmentEnds = Object.fromEntries(
    raw.people.filter((p) => p.endday && /^\d{4}-\d{2}-\d{2}$/.test(p.endday))
      .map((p) => [p.id, p.endday]),
  );
  b.duty = Object.fromEntries(
    raw.people.map((p) => [
      p.id,
      {
        off: !!p.offduty,
        last: p.mandated || "",
        consecutive: p.consecutive || 0,
      },
    ]),
  );
  // Stickney's initial rule applies only to new shift events. Never expose addresses on the board.
  b.shiftEmail ??= { mode: "Required", overrides: {} };
  b.profileEmailReady = Object.fromEntries(raw.people.map(p => [p.id, !!p.emailok]));
  const previous = new Map(b.people.map((p) => [p.id, p]));
  b.people = raw.people.map((p) => {
    const prior = previous.get(p.id);
    const driver = (p.driver || "").toLowerCase();
    return {
      id: p.id,
      name: p.name,
      rank: p.single ? "Single role" : p.rank,
      start: p.start || "",
      active: !!p.active && !p.endday,
      driverStatus:
        driver === "cleared"
          ? "Cleared"
          : driver === "ambulance only"
            ? "Ambulance only"
            : "Not cleared",
      actingOfficerEligible: !!p.acting,
      ot: +p.ot || 0,
      mandatory: +p.mandatory || 0,
      email: !!p.email,
      sms: !!p.sms,
      push: prior?.push || false,
      lastDay: prior?.lastDay,
      qualifiers: prior?.qualifiers,
    };
  });
  for (const p of b.people) {
    if (!p.sms && b.textConsent?.[p.id]) delete b.textConsent[p.id];
  }
  const existing = new Set(b.patterns.map((t) => t.id));
  for (const t of raw.patterns)
    if (t.id !== singleDay && !existing.has(t.id)) {
      b.patterns.push({
        id: t.id,
        name: t.name,
        startTime: t.start_time,
        endTime: t.end_time,
        anchor: t.anchor_date,
        every: t.repeat_every_days,
        active: true,
        counts: roles.map(
          (role) =>
            raw.counts.find((x) => x.shift_type_id === t.id && x.role === role)
              ?.count ?? 0,
        ),
      });
    }
  if (!saved) {
    for (const row of raw.standing) {
      const t = b.patterns.find((t) => t.id === row.shift_type_id);
      const p = b.people.find((p) => p.id === row.employee_id);
      if (!t || !p?.active || !t.every || !t.anchor) continue;
      const from = plus(
        t.anchor,
        Math.max(
          0,
          Math.ceil(daysBetween(t.anchor, p.start || t.anchor) / t.every),
        ) * t.every,
      );
      b.crews.push({
        id: row.id,
        member: p.id,
        pattern: t.id,
        role: row.role,
        from,
        to: "2100-12-31",
        every: t.every,
        linked: true,
      });
    }
    for (const t of raw.settings)
      b.rules[t.mode] = {
        priorityOrder: JSON.parse(t.priority_order),
        exemptOffDuty: !!t.exempt_off_duty,
        exemptAlreadyScheduled: !!t.exempt_already_scheduled,
        exemptDeclined: !!t.exempt_declined,
        exemptRecentlyMandated: !!t.exempt_recently_mandated,
        recentDays: t.recent_days,
        exemptMaxConsecutive: !!t.exempt_max_consecutive,
        maxConsecutive: t.max_consecutive,
      };
    const timing = raw.timing[0];
    if (timing) {
      b.rules.awardDaysOut = timing.award_days_out;
      b.rules.completeByDaysOut = timing.complete_by_days_out;
    }
    for (const r of raw.alerts)
      if (
        ["open_shift_blast", "request_deadline", "shift_request"].includes(
          r.type,
        )
      )
        b.rules[r.type] = r.enabled ? JSON.parse(r.offsets) : [];
    if (raw.safety.length) {
      const rules = JSON.parse(
        Buffer.from(raw.safety[0].value, "base64").toString(),
      ).rules as Rules;
      b.rules.minimumRestHours = rules.minimumRestHours;
      b.rules.maximumContinuousHours = rules.maximumContinuousHours;
    }
    for (const t of raw.legacy) {
      const states: Record<string, Ticket["state"]> = {
        denied: "Denied",
        approved: "Approved",
        cancelled: "Cancelled",
        declined: "Declined",
        pending: "Pending",
        awaiting_acceptance: "Offered",
      };
      if (!states[t.status]) throw Error("Unknown legacy request status");
      b.tickets.push({
        id: t.id,
        kind: t.return_slot_id ? "Trade" : "Giveaway",
        member: t.from_employee_id,
        partner: t.target_employee_id || "",
        seat: t.slot_id,
        other: t.return_slot_id || "",
        note: t.note || "",
        description: "Previous shift request · " + t.created_at,
        dates: [],
        state: states[t.status],
        created: t.created_at,
      });
    }
    for (const x of raw.off)
      b.tickets.push({
        id: "prior-" + x.request_id + "-" + x.off_date,
        kind: "Leave",
        member: x.employee_id,
        partner: "",
        seat: "",
        other: "",
        note: "",
        description: "Prior time off",
        dates: [x.off_date],
        state: "Approved",
        created: "",
      });
  }
  const entries = new Map(raw.entries.map((e) => [e.id, e]));
  const details = new Map(b.seats.map((s) => [s.id, s]));
  // Existing positions already satisfy pattern counts. Assign their stable
  // occurrence keys before planning a month, including days with split seats.
  const used = new Map<string, number>();
  b.seats = [...raw.positions]
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
    .map((s) => {
      const e = entries.get(s.entry_id)!;
      const old = details.get(s.id);
      if (
        !e ||
        !roles.includes(s.role) ||
        !!s.member !== (s.status === "filled")
      )
        throw Error("Unrecognized position");
      const group = index(s.entry_id, s.role),
        n = used.get(group) || 0;
      if (!s.is_extra) used.set(group, n + 1);
      const generated =
        !old && !s.is_extra ? roles.indexOf(s.role) + "-" + n : old?.key;
      const pattern = e.shift_type_id === singleDay ? "" : e.shift_type_id;
      const sameConfirmedTerms = old &&
        old.member === s.member &&
        old.date === e.entry_date &&
        old.pattern === pattern &&
        old.startTime === s.starts &&
        old.endTime === s.ends &&
        old.role === s.role;
      return {
        id: s.id,
        pattern,
        date: e.entry_date,
        member: s.member,
        role: s.role,
        startTime: s.starts,
        endTime: s.ends,
        extra: !!s.is_extra,
        note: s.staffing_reason || "",
        rig: old?.rig || "",
        deadline: s.request_deadline || undefined,
        // Native staffing edits can change assignment terms outside this board.
        // Direct contact for earlier terms must never become consent for those edits.
        source: old?.source === DIRECT_CONFIRMATION_SOURCE && !sameConfirmedTerms
          ? undefined : old?.source,
        key: generated,
      };
    });
  const av = new Map(
    b.availability.map((a) => [index(a.employeeId, a.availabilityDate), a]),
  );
  b.availability = raw.availability.map((a) => {
    const old = av.get(index(a.employee_id, a.availability_date));
    return {
      ...old,
      employeeId: a.employee_id,
      availabilityDate: a.availability_date,
      status: a.status,
      allDay: a.all_day,
      startTime: a.start_time || "",
      endTime: a.end_time || "",
      note: a.note || "",
    };
  });
  return b;
}
export async function snapshot(db: Db, v: number) {
  const rows = await db
    .prepare("select key,value from system_meta where key like ? order by key")
    .bind(key + ":" + v + ":%")
    .all<{ value: string }>();
  if (!rows.results.length) throw Error("Revision unavailable");
  return JSON.parse(
    gunzipSync(
      Buffer.from(rows.results.map((r) => r.value).join(""), "hex"),
    ).toString(),
  ) as Snapshot;
}
export async function loadStore(db: Db): Promise<View> {
  const row = await db
    .prepare(
      "select data,md5(data::text) stamp,(select value from system_meta where key=?) version from (" +
        sourceSql +
        ") src",
    )
    .bind(key)
    .first<{ data: Native; stamp: string; version: string | null }>();
  if (!row) throw Error("Schedule unavailable");
  const version = Number(row.version || 0);
  const prior = version ? await snapshot(db, version) : undefined;
  if (prior && prior.version !== version) throw Error("Revision mismatch");
  return {
    ...prior,
    version,
    log: prior?.log ?? [],
    board: hydrate(row.data, prior?.board),
    raw: row.data,
    stamp: row.stamp,
  };
}

export const revisionId = (nonce: string) => key + ":receipt:" + nonce;
export const seatChange = (a: Seat, b?: Seat) =>
  !b ||
  (
    [
      "date",
      "startTime",
      "endTime",
      "role",
      "member",
      "rig",
      "pattern",
      "extra",
      "note",
      "deadline",
      "source",
      "key",
    ] as const
  ).some((k) => (a[k] ?? "") !== (b[k] ?? ""));
function revisionWrites(
  db: Db,
  view: View,
  next: Snapshot,
  actor: string,
  action: string,
) {
  const { version, board: old, stamp } = view,
    b = next.board;
  const writes: ReturnType<Db["prepare"]>[] = [];
  const add = (sql: string, ...values: (string | number | null)[]) =>
    writes.push(
      db
        .prepare(sql)
        .bind(...values)
        .expectChanges(1),
    );
  if (next.version !== version + 1 || !next.nonce)
    throw Error("Invalid revision");
  const guard = "(select md5(data::text) from (" + sourceSql + ") src)=?";
  if (version === 0)
    add(
      "insert into system_meta(key,value) select ?,? where " +
        guard +
        " on conflict(key) do nothing",
      key,
      "1",
      stamp,
    );
  else
    add(
      "update system_meta set value=?,updated_at=CURRENT_TIMESTAMP where key=? and value=? and " +
        guard,
      String(next.version),
      key,
      String(version),
      stamp,
    );
  add(
    "insert into system_meta(key,value) values(?,?)",
    revisionId(next.nonce),
    String(next.version),
  );
  const archive = (revision: Snapshot) => {
    const data = gzipSync(JSON.stringify(revision)).toString("hex");
    for (let i = 0; i < data.length; i += 120000)
      add(
        "insert into system_meta(key,value) values(?,?)",
        key + ":" + revision.version + ":" + String(i).padStart(10, "0"),
        data.slice(i, i + 120000),
      );
  };
  if (!version) archive({ version: 0, board: old, log: [] });
  archive(next);
  // Keep the portal's device guard and the schedule revision in the same transaction.
  if (!!old.requirePush !== !!b.requirePush)
    add(
      "insert into system_meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value,updated_at=CURRENT_TIMESTAMP",
      pushPolicyKey,
      b.requirePush ? "1" : "0",
    );
  add(
    "insert into record_revisions(id,record_type,record_id,revision_number,action,summary,actor) values(?,'shift-board',?,?,?,?,?)",
    crypto.randomUUID(),
    key,
    next.version,
    "Schedule revision",
    action,
    actor,
  );
  return writes;
}

export const requestQueue = "request-alerts:" + departmentId + ":queue:";

// Include the inbox and its push job in the same transaction as the schedule.
export function recordShiftAlerts(db: Db, before: Board, board: Board, now: string, version: number) {
  const notifications = shiftEvents(before, board, now, version);
  if (!notifications.length) return;
  const existing = new Set(board.seats.filter(s => s.date >= now.slice(0, 10)).map(s => s.id));
  board.shiftEvents = [...notifications, ...(board.shiftEvents || [])]
    .filter(e => e.expires ? e.expires > now : existing.has(e.seat));
  const at = Date.now(), ids = notifications.map(e => e.id);
  const emailMembers = board.people.filter(p => receivesEmail(board, p) && board.profileEmailReady?.[p.id] &&
    notifications.some(e => e.admin || e.members.includes(p.id))).map(p => p.id);
  const job = (channel: string, members?: string[]) =>
    db.prepare("insert into system_meta(key,value) values(?,?)")
      .bind(requestQueue + String(version).padStart(12, "0") + ":" + channel,
        JSON.stringify({ at, ids, emailMembers: members })).expectChanges(1);
  const jobs = [job("immediate")];
  if (emailMembers.length) jobs.push(job("email", emailMembers));
  return jobs;
}

// Run before profile writes to guard the original roster. Payroll opens and audits the native slots.
export async function employeeEndWrites(db: Db, id: string, end: string, actor: string) {
  const current = await db.prepare("select value from system_meta where key=?").bind(key).first();
  if (!current) return [];
  const view = await loadStore(db);
  const board = structuredClone(view.board);
  const person = board.people.find((p) => p.id === id);
  if (!person) return [];
  const now = todayTime(), changes: string[] = [];
  endService(board, person, end, now, changes, []);
  if (!changes.length) return [];
  person.active = false;
  board.employmentEnds = { ...board.employmentEnds, [id]: end };
  const version = view.version + 1;
  const summary = "Last working day · " + person.name + " · " + end;
  const log = [{ version, saved: now, summary }, ...view.log].slice(0, 100);
  const notification = recordShiftAlerts(db, view.board, board, now, version);
  const writes = revisionWrites(db, view, { board, version, log, nonce: crypto.randomUUID() }, actor, summary);
  if (notification) writes.push(...notification);
  return writes;
}

export function planWrites(
  db: Db,
  view: View,
  next: Snapshot,
  actor: string,
  action: string,
) {
  const { raw, board: old } = view,
    b = next.board;
  const writes = revisionWrites(db, view, next, actor, action);
  const add = (sql: string, ...values: (string | number | null)[]) =>
    writes.push(
      db
        .prepare(sql)
        .bind(...values)
        .expectChanges(1),
    );
  const entries = new Map(
    raw.entries.map((e) => [index(e.entry_date, e.shift_type_id), e.id]),
  );
  const types = new Set(raw.patterns.map((t) => t.id));
  const prior = new Map(old.seats.map((s) => [s.id, s]));
  const available = new Map(
    old.availability.map((a) => [index(a.employeeId, a.availabilityDate), a]),
  );
  const order = new Map<string, number>();
  for (const p of raw.positions)
    order.set(p.entry_id, Math.max(order.get(p.entry_id) ?? 0, p.sort_order));
  // Historical entries retain their original type and times. New pattern
  // definitions live in revisions and get a native type on first publication.
  for (const s of b.seats) {
    const a = prior.get(s.id);
    prior.delete(s.id);
    if (a && !seatChange(a, s)) continue;
    const pattern = s.pattern || singleDay,
      t = b.patterns.find((p) => p.id === pattern);
    if (!types.has(pattern)) {
      if (!t && s.pattern) throw Error("Missing pattern");
      add(
        "insert into station_shift_types(id,name,start_time,end_time,active,anchor_date,repeat_every_days,created_by) values(?,?,?,?,1,?,?,?)",
        pattern,
        t?.name ?? "One day",
        t?.startTime ?? s.startTime,
        t?.endTime ?? s.endTime,
        t?.anchor ?? "",
        t?.every ?? 0,
        actor,
      );
      types.add(pattern);
    }
    const pair = index(s.date, pattern);
    let entry = entries.get(pair);
    if (!entry) {
      entry = crypto.randomUUID();
      entries.set(pair, entry);
      add(
        "insert into station_schedule_entries(id,entry_date,shift_type_id,created_by) values(?,?,?,?)",
        entry,
        s.date,
        pattern,
        actor,
      );
    }
    const params = [
      entry,
      s.role,
      s.member || null,
      s.member ? "filled" : "open",
      s.startTime,
      s.endTime,
      Number(s.extra),
      s.note,
      s.deadline || "",
    ];
    if (a)
      add(
        "update station_shift_slots set entry_id=?,role=?,employee_id=?,status=?,start_time=?,end_time=?,is_extra=?,staffing_reason=?,request_deadline=? where id=? and status in ('open','filled')",
        ...params,
        s.id,
      );
    else {
      const n = (order.get(entry) ?? 0) + 1;
      order.set(entry, n);
      add(
        "insert into station_shift_slots(entry_id,role,employee_id,status,start_time,end_time,is_extra,staffing_reason,request_deadline,id,sort_order) values(?,?,?,?,?,?,?,?,?,?,?)",
        ...params,
        s.id,
        n,
      );
    }
    if (s.rig !== a?.rig && (s.rig || a?.rig))
      add(
        "insert into system_meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value,updated_at=CURRENT_TIMESTAMP",
        "station-rig:" + departmentId + ":" + s.id,
        s.rig,
      );
  }
  for (const id of prior.keys())
    add(
      "update station_shift_slots set status='cancelled' where id=? and status in ('open','filled')",
      id,
    );
  for (const a of b.availability) {
    const id = index(a.employeeId, a.availabilityDate),
      before = available.get(id);
    available.delete(id);
    if (
      before &&
      before.status === a.status &&
      before.allDay === a.allDay &&
      before.startTime === a.startTime &&
      before.endTime === a.endTime &&
      before.note === a.note
    )
      continue;
    add(
      "insert into station_availability(id,employee_id,availability_date,status,all_day,start_time,end_time,note) values(?,?,?,?,?,?,?,?) on conflict(employee_id,availability_date) do update set status=excluded.status,all_day=excluded.all_day,start_time=excluded.start_time,end_time=excluded.end_time,note=excluded.note,updated_at=CURRENT_TIMESTAMP",
      crypto.randomUUID(),
      a.employeeId,
      a.availabilityDate,
      a.status,
      a.allDay,
      a.startTime,
      a.endTime,
      a.note,
    );
  }
  for (const a of available.values())
    add(
      "delete from station_availability where employee_id=? and availability_date=?",
      a.employeeId,
      a.availabilityDate,
    );
  for (const p of b.people) {
    const a = old.people.find((x) => x.id === p.id);
    if (!a) throw Error("Use Employees to add a member");
    if (a.ot !== p.ot || a.mandatory !== p.mandatory)
      add(
        "update employee_profiles set station_ot_hours=?,station_mandatory_hours=?,station_hours_this_period=coalesce(station_hours_this_period,0)+?,updated_at=CURRENT_TIMESTAMP where employee_id=?",
        p.ot,
        p.mandatory,
        p.ot - a.ot,
        p.id,
      );
    const d = b.duty?.[p.id],
      priorDuty = old.duty?.[p.id];
    if (
      d &&
      priorDuty &&
      (d.last !== priorDuty.last || d.consecutive !== priorDuty.consecutive)
    )
      add(
        "update employee_profiles set station_last_mandated=?,station_consecutive_mandatory=? where employee_id=?",
        d.last,
        d.consecutive,
        p.id,
      );
    if (p.sms !== a.sms || p.email !== a.email)
      add(
        "update employee_profiles set station_notify_email=?,station_notify_text=?,updated_at=CURRENT_TIMESTAMP where employee_id=?",
        Number(p.email),
        Number(p.sms),
        p.id,
      );
  }
  if (writes.length > 2000)
    throw Error("Too many changes for one transaction. Reduce the date range.");
  return writes;
}
