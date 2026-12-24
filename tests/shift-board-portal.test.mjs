import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { trainingModules } from "./helpers/training-modules.mjs";
import { receivesEmail } from "../app/scheduling/lib/shift-email.ts";
import { todayTime, plus } from "../app/scheduling/lib/board.ts";
import { shiftEvents, inbox } from "../app/scheduling/shift-events.ts";
import { requestEvents } from "../app/scheduling/request-events.ts";
import { defaultPlan } from "../app/scheduling/lib/planning.ts";
import { authorize, evaluate, project } from "../app/scheduling/access.ts";
import {
  scheduledStaffingForLog,
  next24DepartmentSchedule,
} from "../app/department-schedule.ts";
import { alertsFor, blankAlert } from "../app/scheduling/lib/alerts.ts";
import { defaultRequestDate, defaultWindow, nextDates, requestDeadline, upcomingRequests } from "../app/scheduling/lib/request-dates.ts";
import { emptyBoard, apply, reminderPreview } from "../app/scheduling/lib/board.ts";
const now = todayTime(),
  day = plus(now.slice(0, 10), 5),
  past = plus(day, -15);
const person = {
  name: "A",
  id: "a",
  active: true,
  rank: "Lieutenant",
  driverStatus: "Cleared",
  actingOfficerEligible: false,
  start: "2020-01-01",
  ot: 0,
  mandatory: 0,
  sms: false,
  push: false,
  email: false,
};
const viewer = { id: "a", admin: false, setup: false };
const fixture = {
  ...emptyBoard(),
  people: [person, { ...person, id: "b", name: "B" }],
};
test("only setup admins can lock or restore shift email, preserving employee preferences", () => {
  const manager = { ...viewer, admin: true, setup: true };
  const set = (member,mode) => ({action:"shiftEmail",member,mode});
  const prefs = (email) => ({action:"prefs",member:"a",email,push:false,sms:false});
  const lock = set("", "Required");
  for (const user of [viewer, {...manager, setup:false}])
    assert.throws(()=>evaluate(fixture,lock,user,now),/not permitted/);
  const change = (b,c) => evaluate(b,c,manager,now).board;
  const required = change(fixture,lock);
  assert.equal(receivesEmail(required,person),true);
  assert.equal(receivesEmail(required,{...person,active:false}),false);
  assert.throws(()=>evaluate(required,prefs(true),viewer,now),/administrator/);
  const choice = change(required,set("a","Member choice"));
  assert.equal(receivesEmail(choice,person),false);
  const optIn = evaluate(choice,prefs(true),viewer,now).board;
  const blocked = change(optIn,set("a","Off"));
  assert.equal(receivesEmail(blocked,blocked.people[0]),false);
  assert.throws(()=>evaluate(blocked,prefs(false),viewer,now),/administrator/);
  const restored = change(blocked,set("a","Department default"));
  assert.deepEqual(restored.shiftEmail.overrides,{});
  assert.equal(restored.people[0].email,true);
  assert.equal(receivesEmail(restored,person),true);
});

test("members cannot impersonate, access drafts or bypass acknowledgment or edit clearance", () => {
  const b = {
    ...fixture,
    draft: { rows: [], saved: "today" },
    availability: [{ employeeId: "b", note: "private" }],
    notice: {
      enabled: true,
      confirmed: {},
      title: "Review",
      message: "Message",
      revision: 1,
    },
  };
  assert.throws(() => authorize(b, { action: "request", member: "a" }, viewer));
  assert.throws(() => authorize(b, { action: "confirm", member: "b" }, viewer));
  assert.throws(() => authorize(b, { action: "publish" }, viewer));
  assert.throws(() =>
    authorize(b, { action: "month" }, { ...viewer, admin: true }),
  );
  assert.throws(() =>
    authorize(
      b,
      { action: "person", value: { ...person, rank: "Chief" } },
      { ...viewer, admin: true, setup: true },
    ),
  );
  assert.equal(project(b, viewer, now).draft, undefined);
  assert.equal(project(b, viewer, now).availability.length, 0);
  assert.equal(project(b, viewer, now).people.length, 1);
  assert.throws(() =>
    evaluate(
      b,
      { action: "reset", empty: true },
      { ...viewer, admin: true, setup: true },
      now,
    ),
  );
});
test("real portal SQL and route with isolated PostgreSQL protect historical shifts, retry, publish to Log and Ops, and roll back stale work", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
 create table system_meta(key text primary key,value text,updated_at text);
 create table record_revisions(id text primary key,record_type text,record_id text,revision_number int,action text,summary text,actor text);
 create table employees(id text primary key,name text,active int,pay_scale_id text);
 create table pay_scales(id text,label text);
 create table employee_profiles(employee_id text,start_date text,end_date text,single_role int,acting_officer_eligible int,driver_status text,station_ot_hours numeric,station_mandatory_hours numeric,station_off_duty int,station_last_mandated text,station_consecutive_mandatory int,station_notify_email int,station_notify_text int,phone text,email text,updated_at text);
 create function employee_id_for_login(text) returns text language sql as $$select split_part($1,'@',1)$$;
 create table station_shift_types(id text primary key,name text,active int,start_time text,end_time text,anchor_date text,repeat_every_days int,created_by text);
 create table station_shift_type_roles(shift_type_id text,role text,count int);
 create table station_schedule_entries(id text primary key,entry_date text,shift_type_id text,created_by text,unique (entry_date,shift_type_id));
 create table station_shift_slots(id text primary key,entry_id text,role text,employee_id text,status text,start_time text,end_time text,is_extra int,staffing_reason text,request_deadline text,sort_order int);
 create table station_availability(id text primary key,employee_id text,availability_date text,status text,all_day int,start_time text,end_time text,note text,updated_at text,unique(employee_id,availability_date));
 create table station_standing_assignments(id text,employee_id text,shift_type_id text,role text,active int);
 create table station_trade_requests(id text);
 create table station_unavailability(id text);
 create table station_ot_settings(id text);
 create table station_ot_timing(id int);
 create table station_reminder_rules(type text,offsets text,enabled int);
 insert into employees values('a','Member A',1,'off'),('b','Member B',1,'ff');
 insert into pay_scales values('off','Lieutenant'),('ff','Firefighter');
 insert into employee_profiles(employee_id,start_date)values('a','2020-01-01'),('b','2020-01-01');
 insert into station_shift_types values('pattern','Gold',1,'18:00','06:00','${day}',6,''),('archive','Import',0,'18:00','06:00','',0,'');
 insert into station_shift_type_roles values('pattern','Officer/AO',1);
 insert into station_schedule_entries values('one','${day}','pattern',''),('old','${past}','pattern',''),('prior','${day}','archive','');
 insert into station_shift_slots values('seat','one','Officer/AO',null,'open','','',0,'','',1),('oldseat','old','Officer/AO','a','filled','','',0,'','',1),('import','prior','Officer/AO','a','filled','','',0,'','',1);
 `);
    const department = {
      id: "14a76771-4c24-481b-8def-e6cce005c17b",
      isolated: false,
    };
    const client = {
      rpc: async (name, args) => {
        if (name.endsWith("_batch")) {
          await pg.transaction(async (tx) => {
            for (const q of args.p_statements) {
              assert.ok(q.sql.length < 200000);
              const result = await tx.query(q.sql);
              if (
                q.requiredChanges != null &&
                result.affectedRows !== q.requiredChanges
              )
                throw Error("SAVE_CONFLICT");
            }
          });
          return { data: [] };
        }
        const res = await pg.query(args.p_sql);
        return {
          data:
            args.p_mode === "run"
              ? { success: true, meta: { changes: res.affectedRows } }
              : args.p_mode === "first"
                ? (res.rows[0] ?? null)
                : res.rows,
        };
      },
    };
    let db;
    const pushSession = {
      user: { id: "account-b" },
      department,
      grants: ["scheduling.view"],
    };
    const load = trainingModules({
      [resolve("app/scheduling/request-worker.ts")]: {
        scheduleRequestAlerts: () => {},
      },
      [resolve("app/lib/inventory-session.ts")]: {
        verifyPushRequest: async () => ({ ok: true, context: pushSession }),
        sameOriginInventoryRequest: () => true,
      },
      [resolve("app/cad-push.ts")]: {
        webPushPublicConfig: () => ({ configured: true, publicKey: "fixture" }),
      },
      [resolve("app/department-portal.ts")]: {
        getPortalDepartment: async () => department,
      },
      [resolve("app/supabase-server.ts")]: {
        getSupabaseServerClient: () => client,
      },
      [resolve("db/bootstrap.ts")]: { ensureDatabase: async () => db },
      [resolve("app/server-permissions.ts")]: {
        permissionsForEmail: async (email) =>
          new Set(
            email.startsWith("a@")
              ? ["scheduling.manage", "scheduling.setup.manage"]
              : ["scheduling.view"],
          ),
      },
    });
    db = load("db/postgres-adapter.ts").createPostgresD1Adapter(
      async () => client,
    );
    const api = load("app/api/shift-board/route.ts"),
      store = load("app/scheduling/store.ts");
    const origin = "https://fixture.test";
    const send = (body, actor = "a", suffix = "", source = origin) =>
      api[body ? "POST" : "GET"](
        new Request(origin + "/api/shift-board" + suffix, {
          headers: {
            origin: source,
            "content-type": "application/json",
            "oai-authenticated-user-email": actor + "@example.invalid",
          },
          method: body ? "POST" : "GET",
          body: body && JSON.stringify(body),
        }),
      );
    const get = async (actor, suffix) => {
      const res = await send(undefined, actor, suffix);
      assert.equal(res.status, 200);
      return res.json();
    };
    const preview = async (cmd, actor) => {
      const state = await get(actor);
      const body = {
        cmd,
        version: state.version,
        stamp: state.stamp,
        baseDate: state.now.slice(0, 10),
        nonce: randomUUID(),
      };
      const response = await send(body, actor);
      const info = await response.json();
      assert.equal(response.status, 200, info.error);
      return {
        ...body,
        preview: createHash("sha256")
          .update(JSON.stringify([info.changes, info.warnings]))
          .digest("hex"),
      };
    };
    assert.equal(
      (await send({}, "a", "", "https://other.invalid")).status,
      403,
    );
    assert.equal(
      (await send(undefined, "b", "?archive=" + day.slice(0, 7))).status,
      403,
    );
    const current = await get();
    assert.equal(current.board.seats.length, 2);
    const opening = current.board.seats.find((s) => s.id === "seat");
    assert.equal(opening.key, "0-0");
    assert.equal(
      (await get("a", "?archive=" + day.slice(0, 7))).rows.some(
        (r) => r.id === "import",
      ),
      true,
    );
    const av = await preview({
      action: "availability",
      member: "a",
      dates: [day],
      every: 0,
      through: day,
      status: "available",
      allDay: false,
      startTime: "18:00",
      endTime: "06:00",
      note: "Fixture",
    });
    assert.equal((await send(av, "b")).status, 403);
    assert.equal((await send(av)).status, 200);
    assert.equal((await (await send(av)).json()).version, 1);
    const month = await preview({
      action: "month",
      patterns: ["pattern"],
      mode: "both",
      from: day,
      to: day,
      overlap: "keep",
      update: false,
      plan: defaultPlan,
    });
    const draft = await (await send(month)).json();
    assert.equal(
      draft.board?.draft?.rows.length,
      1,
      JSON.stringify(draft.error),
    );
    assert.equal(draft.board.draft.rows[0].after.id, "seat");
    assert.equal((await get("b")).board.draft, undefined);
    assert.equal((await get("b")).board.availability.length, 0);
    assert.equal(
      (await get()).board.seats.find((s) => s.id === "seat").member,
      "",
    );
    const publish = await preview({ action: "publish", requireAck: true });
    assert.equal(
      (await send({ ...publish, preview: "0".repeat(64) })).status,
      409,
    );
    const saved = await (await send(publish)).json();
    assert.equal(saved.version, 3, saved.error);
    assert.equal((await (await send(publish)).json()).version, 3);
    assert.equal(
      (await get("a", "?v=0")).board.seats.find((x) => x.id === "seat").member,
      "",
    );
    const log = await load("app/api/department-schedule/route.ts");
    assert.ok(log.GET);
    const sql = (await import("node:fs"))
      .readFileSync("app/api/logbook/route.ts", "utf8")
      .match(/"SELECT s\.id,s\.employee_id AS employeeId[^"]+/)[0]
      .slice(1);
    const { results } = await db.prepare(sql).bind(past, day).all();
    assert.equal(results.length, 2);
    assert.equal(
      scheduledStaffingForLog(results, day).find((r) => r.employeeId === "a")
        .shiftKey,
      "overnight",
    );
    assert.equal(
      next24DepartmentSchedule(results, day, 720).filter(
        (r) => r.employeeId === "a",
      ).length,
      1,
    );
    const stale = await store.loadStore(db);
    const writes = store.planWrites(
      db,
      stale,
      { version: 4, nonce: randomUUID(), board: stale.board, log: [] },
      "a",
      "publish",
    );
    await pg.exec(
      "update station_shift_slots set staffing_reason='newer' where id='seat'",
    );
    await assert.rejects(() => db.batch(writes), /SAVE_CONFLICT/);
    assert.equal((await get()).version, 3);
    assert.equal(
      (await get()).board.seats.find((x) => x.id === "seat").note,
      "newer",
    );
    const moved = await preview({
      action: "seat",
      value: {
        ...(await get()).board.seats.find((x) => x.id === "seat"),
        rig: "Relief 1",
      },
    });
    assert.equal((await send(moved)).status, 200);
    const published = await preview({ action: "publish", requireAck: true });
    assert.equal((await send(published)).status, 200);
    const opsSql = (await import("node:fs"))
      .readFileSync("app/api/department-schedule/route.ts", "utf8")
      .match(/"SELECT s\.id,s\.employee_id AS employeeId[^"]+/)[0]
      .slice(1);
    const assigned = (await db.prepare(opsSql).bind(day, day).all()).results;
    assert.equal(assigned.length, 1);
    assert.equal(assigned[0].unit, "Relief 1");
    assert.equal(assigned[0].id, "seat");
    assert.equal(assigned[0].employeeId, "a");
    const fresh = await get();
    const notice = fresh.board.updates.at(-1);
    const ack = await preview({
      action: "readUpdate",
      id: notice.id,
      member: "a",
    });
    assert.equal((await send(ack, "b")).status, 403);
    assert.equal((await send(ack)).status, 200);
    assert.ok((await get()).board.updates.at(-1).read);
    await pg.exec(
      "update employee_profiles set start_date=null where employee_id='a';insert into station_standing_assignments values ('crew','a','pattern','Officer/AO',1)",
    );
    const { raw } = await store.loadStore(db);
    const hydrated = store.hydrate(raw);
    assert.equal(hydrated.people.find((p) => p.id === "a").start, "");
    assert.equal(hydrated.shiftEmail.mode,"Required");
    assert.equal(hydrated.crews[0].from, day);
    assert.equal(hydrated.crews[0].member, "a");
    const policy = { action: "pushPolicy", required: true };
    const disable = {
      action: "prefs",
      member: "b",
      sms: false,
      email: false,
      push: false,
    };
    const staleOff = await preview(disable, "b");
    const on = evaluate(
      { ...fixture, people: [{ ...person, push: true }] },
      { action: "pushPolicy", required: true },
      { ...viewer, admin: true, setup: true },
      now,
    ).board;
    const smsOnly = evaluate(
      on,
      { ...disable, member: "a", push: true, sms: true },
      viewer,
      now,
    ).board;
    assert.equal(smsOnly.textConsent.a.on, true);
    const noSms = evaluate(
      smsOnly,
      { ...disable, member: "a", push: true, sms: false },
      viewer,
      now,
    ).board;
    assert.equal(noSms.textConsent.a.on, false);
    assert.equal(
      evaluate(
        noSms,
        { action: "pushPolicy", required: false },
        { ...viewer, admin: true, setup: true },
        now,
      ).board.people[0].push,
      true,
    );
    const locked = await preview(policy);
    assert.equal((await send(locked, "b")).status, 403);
    assert.throws(() => authorize(fixture, policy, { ...viewer, admin: true }));
    assert.equal((await send(locked)).status, 200);
    assert.equal((await get("b")).board.requirePush, true);
    assert.equal((await send(staleOff, "b")).status, 409);
    await assert.rejects(preview(disable, "b"), /required by the department/);
    const phone = load("app/api/push/subscriptions/route.ts");
    const config = async () => (await phone.GET(new Request(origin))).json();
    const unregister = () =>
      phone.DELETE(
        new Request(origin, {
          method: "DELETE",
          body: JSON.stringify({ endpoint: "device-b", required: false }),
        }),
      );
    await pg.exec(
      "create table push_subscriptions(user_id text,department_id text,endpoint text,active int,updated_at text)",
    );
    await pg.query(
      "insert into push_subscriptions values ('account-b',$1,'device-b',1,''),('account-c',$1,'device-c',1,'')",
      [department.id],
    );
    assert.equal((await config()).required, true);
    assert.equal((await unregister()).status, 403);
    assert.equal(
      (
        await pg.query(
          "select count(*)::int n from push_subscriptions where active=1",
        )
      ).rows[0].n,
      2,
    );
    pushSession.grants = ["field_preplans.view"];
    assert.equal((await config()).required, false);
    pushSession.grants = ["scheduling.view"];
    assert.equal((await get("b")).board.shiftEmail.mode,"Required");
    assert.equal((await send(await preview({action:"shiftEmail",member:"",mode:"Member choice"}))).status,200);
    const emailOnly = await preview(
      { ...disable, push: true, email: true },
      "b",
    );
    assert.equal((await send(emailOnly, "b")).status, 200);
    assert.equal((await get("b")).board.requirePush, true);
    const unlock = await preview({ ...policy, required: false });
    assert.equal((await send(unlock)).status, 200);
    assert.equal((await config()).required, false);
    assert.equal((await unregister()).status, 200);
    assert.equal(
      (await pg.query("select user_id from push_subscriptions where active=1"))
        .rows[0].user_id,
      "account-c",
    );
    const member = (await get("b")).board.people.find((p) => p.id === "b");
    assert.equal(member.push, false);
    assert.equal(member.sms, false);
    assert.equal(member.email, true);
    // Exercise the actual settings route, adapter and outbox with isolated provider fakes.
    const alerts = load("app/api/shift-board/request-alerts/route.ts");
    const delivery = load("app/scheduling/request-delivery.ts");
    const settings = (body) =>
      alerts[body ? "POST" : "GET"](
        new Request(origin + "/api/shift-board/request-alerts", {
          method: body ? "POST" : "GET",
          headers: { "content-type": "application/json", origin },
          body: body && JSON.stringify(body),
        }),
      );
    const uid = randomUUID();
    pushSession.user = { id: uid, email: "a@example.invalid" };
    const choice = {
      options: { push: ["Trade", "urgent"], text: ["filled", "urgent"] },
      version: "",
    };
    assert.equal((await settings()).status, 403);
    pushSession.grants = ["scheduling.manage"];
    await pg.exec(`alter table push_subscriptions add column p256dh text, add column auth text;
      create function scheduler_push_permission(text,text) returns boolean language sql as 'select true';
      create table employee_account_links(employee_id text,user_id uuid);
      update employee_profiles set phone='7085550123',email='a@example.invalid' where employee_id='a'`);
    await pg.query(
      "insert into push_subscriptions values ($1,$2,'owned',1,'','',''),($1,'unrelated','other',1,'','','')",
      [uid, department.id],
    );
    assert.equal((await settings({ ...choice, user: uid })).status, 422);
    assert.equal((await settings(choice)).status, 422);
    const opt = { ...disable, member: "a", sms: true };
    assert.equal((await send(await preview(opt))).status, 200);
    const result = await settings(choice);
    assert.equal(result.status, 200);
    const savedAlerts = await result.json();
    assert.equal(savedAlerts.devices, 1);
    assert.deepEqual(savedAlerts.options, choice.options);
    assert.equal((await settings(choice)).status, 409);
    pushSession.user.id = randomUUID();
    assert.deepEqual((await (await settings()).json()).options, {
      push: [],
      text: [],
    });
    pushSession.user.id = uid;
    const capture = [];
    const sender = {
      configured: () => ({ text: true, push: true }),
      push: async (device, payload) =>
        capture.push([device.endpoint, payload.kind]),
      text: async (number) => capture.push([number, "text"]),
    };
    const enqueue = (revision) =>
      db.batch([
        delivery.queueRequestAlerts(
          db,
          [
            {
              title: "Trade request",
              kind: "Trade",
              soon: true,
              start: Date.now() + 3600000,
              when: "18:00 CT",
            },
          ],
          revision,
          Date.now(),
        ),
      ]);
    const drain = () => delivery.drainRequestAlerts(db, sender);
    // Saving the actual request queues once, never during preview or on receipt replay.
    const tradeOffer = await preview({
      action: "request",
      kind: "Trade",
      type: "Trade request",
      member: "a",
      seat: "seat",
      partner: "",
      other: "",
      dates: [],
      note: "private note",
    });
    assert.equal(await drain(), 0);
    assert.equal((await send(tradeOffer)).status, 200);
    assert.equal((await send(tradeOffer)).status, 200);
    assert.equal(await drain(), 1);
    assert.deepEqual(capture, [["owned", "scheduler"]]);
    capture.length = 0;
    await enqueue(101);
    await Promise.all([drain(), drain()]);
    assert.deepEqual(capture, [
      ["owned", "scheduler"],
      ["+17085550123", "text"],
    ]);
    await enqueue(102);
    assert.equal(
      (await send(await preview({ ...opt, sms: false }))).status,
      200,
    );
    await drain();
    assert.equal(capture.length, 3);
    assert.equal(capture[2][0], "owned");
    await enqueue(103);
    await pg.exec(
      "create or replace function scheduler_push_permission(text,text) returns boolean language sql as 'select false'",
    );
    await drain();
    assert.equal(capture.length, 3);
    await pg.exec(
      "create or replace function scheduler_push_permission(text,text) returns boolean language sql as 'select true'",
    );
    await enqueue(104);
    assert.equal(
      (
        await settings({
          version: savedAlerts.version,
          options: { push: [], text: [] },
        })
      ).status,
      200,
    );
    await drain();
    assert.equal(capture.length, 3);
    const dates = [{ first: day, time: "17:00", repeat: "monthly", block: defaultWindow(day, "monthly") }];
    const value = alertsFor((await get()).board).find(a => a.kind === "shift_request");
    const schedule = {action:"alert", value:{...value, enabled:true, offsets:[0], requestDates:dates}};
    const dueSave = await preview(schedule);
    assert.equal((await send(dueSave, "b")).status, 403);
    assert.equal((await send(dueSave)).status, 200);
    assert.equal((await send(dueSave)).status, 200);
    const readRules = async actor => (await get(actor)).board.alerts.find(a => a.kind === "shift_request").requestDates;
    assert.deepEqual(await readRules("a"), dates);
    assert.deepEqual(await readRules("b"), dates);
    assert.equal(capture.length, 3);
    for (const [action, kind, enabled] of [
      ["smartOffers", "Giveaway", true], ["openingOptions", "Interest", false],
    ]) {
      const change = await preview({ action, kind, enabled });
      assert.equal((await send(change, "b")).status, 403);
      assert.equal((await send(change)).status, 200);
      assert.equal((await get("b")).board[action][kind], enabled);
    }
    // Exercise the member projection and approval against actual station rows.
    const tour = plus(day, 8);
    await pg.exec(`
      insert into employees values ('c','Member C',1,'off'),('d','Member D',1,'ff');
      insert into employee_profiles(employee_id,start_date,driver_status)
        values ('c','2020-01-01','Cleared'),('d','2020-01-01','Cleared');
      insert into station_schedule_entries values ('smart','${tour}','pattern','');
      insert into station_shift_slots values
        ('offer','smart','Engine Driver','c','filled','','',0,'','',1),
        ('move','smart','FF/Attendant','d','filled','','',0,'','',2),
        ('open','smart','FF/Attendant',null,'open','','',0,'','',3);
    `);
    const commit = async (cmd, actor) => {
      const body = await preview(cmd, actor);
      const saved = await send(body, actor);
      const result = await saved.json();
      assert.equal(saved.status, 200, result.error);
      return result.board;
    };
    const marked = await commit({ action: "openingAvailability", member: "b", seat: "open" }, "b");
    assert.equal(marked.availability.find(a => a.availabilityDate === tour).endTime, "06:00");
    assert.ok(!marked.tickets.some(t => t.seat === "open"));
    await commit({ action: "request", member: "c", kind: "Giveaway", seat: "offer",
      type: "Giveaway", dates: [], partner: "", other: "", note: "" }, "c");
    const visible = (await get("b")).board;
    const offerId = visible.tickets.find(t => t.seat === "offer").id;
    assert.deepEqual(visible.smartViews[offerId].moves.map(m => m.after), ["d","b"]);
    assert.ok(visible.availability.every(a => a.employeeId === "b"));
    await commit({ action: "respond", id: offerId, decision: "Accept", as: "b" }, "b");
    await commit({ action: "respond", id: offerId, decision: "Approve", as: "admin" }, "a");
    const after = (await get("b")).board;
    assert.equal(after.tickets.find(t => t.id === offerId).state, "Approved");
    assert.equal(after.seats.find(s => s.id === "move").member, "b");
    assert.equal(after.seats.find(s => s.id === "offer").member, "d");
    assert.equal(after.seats.find(s => s.id === "open").member, "");
    // Pair a saved board revision with the native employee transaction.
    const beforeEnd = await store.loadStore(db);
    const rotating = structuredClone(beforeEnd.board);
    rotating.crews.push({ id:"keep-history", member:"d", pattern:"pattern", role:"Engine Driver", from:past, to:tour, every:6, linked:true },
      { id:"cancel-later", member:"d", pattern:"pattern", role:"Engine Driver", from:tour, to:plus(tour, 60), every:6 });
    rotating.tickets.push({id:"pending-swap",state:"Offered",kind:"Trade",seat:"move",other:"offer",partner:"d",member:"b",dates:[],description:"Swap"});
    const rotate = {board:rotating, version:beforeEnd.version+1, log:beforeEnd.log, nonce:randomUUID()};
    await db.batch(store.planWrites(db, beforeEnd, rotate, "a", "rotation"));
    const endWrites = await store.employeeEndWrites(db,"d",day,"admin");
    assert.ok(endWrites.length);
    await pg.exec("update station_shift_slots set staffing_reason='Saved edit' where id='offer'");
    await assert.rejects(() => db.batch(endWrites), /SAVE_CONFLICT/);
    await db.batch([...(await store.employeeEndWrites(db,"d",day,"admin")),
      db.prepare("update employee_profiles set end_date=? where employee_id='d'").bind(day),
      db.prepare("update station_shift_slots set employee_id=null,status='open' where id='offer'")]);
    const ended = (await get()).board;
    assert.equal(ended.people.find(p=>p.id==="d").active,false);
    assert.equal(ended.employmentEnds.d,day);
    assert.equal((await get("b")).board.employmentEnds,undefined);
    assert.equal(ended.crews.find(r=>r.id==="keep-history").to,day);
    assert.equal(ended.crews.find(r=>r.id==="keep-history").linked,false);
    assert.ok(!ended.crews.some(r=>r.id==="cancel-later"));
    assert.equal(ended.tickets.find(t=>t.id==="pending-swap").state,"Cancelled");
    assert.equal(ended.seats.find(s=>s.id==="offer").note,"Saved edit");
    assert.deepEqual(await store.employeeEndWrites(db,"d",day,"admin"),[]);
    await pg.exec("update employee_profiles set end_date=null where employee_id='d'");
    const rehired = (await get()).board;
    assert.equal(rehired.employmentEnds.d,undefined);
    assert.ok(!rehired.crews.some(r=>r.member==="d" && r.to>day));
    // Use isolated verified accounts. Never send a real message.
    await pg.exec(`create function employee_account_setup() returns jsonb language sql as $$
      select jsonb_build_object('accounts',jsonb_build_array(
      jsonb_build_object('id','${uid}','employeeId','a','activated',true,'verified',true),
      jsonb_build_object('id','account-c','employeeId','c','activated',true,'verified',true))) $$`);
    await commit({action:"pushPolicy",required:true}, "a");
    const enable = await preview({action:"immediate",kind:"enabled",enabled:true});
    assert.equal((await send(enable,"b")).status,403);
    assert.equal((await send(enable)).status,200);
    assert.equal((await get()).board.immediate.reopen,true);
    await drain();
    capture.length = 0;
    await commit({action:"shiftEmail",member:"",mode:"Required"},"a");
    await pg.exec("update employee_profiles set email='firefighter@example.invalid' where employee_id='a'");
    assert.equal((await get("a")).board.profileEmailReady.a,true);
    assert.equal(JSON.stringify(await get("b")).includes("firefighter@example.invalid"),false);
    const give = await preview({action:"request",member:"b",kind:"Giveaway",seat:"move",
      type:"Giveaway",dates:[],partner:"a",other:"",note:""}, "b");
    assert.equal(await drain(),0);
    assert.equal((await send(give,"b")).status,200);
    assert.equal((await send(give,"b")).status,200);
    assert.equal((await get("a")).inbox[0].kind,"giveawayInvite");
    assert.deepEqual((await get("c")).inbox,[]);
    assert.equal((await get()).board.shiftEvents,undefined);
    await pg.query("insert into push_subscriptions values ($1,$2,'retry',1,'','',''),($1,$2,'expired',1,'','','')", [uid,department.id]);
    const attempts = [];
    const mail = [];
    const flaky = { ...sender, mail: async (batch,key) => {
      mail.push({batch,key});
      if(mail.length===1) throw Error("offline");
    }, push: async (device,payload) => {
      if (device.endpoint === "owned") return sender.push(device,payload);
      attempts.push([device.endpoint,payload.eventId]);
      if (device.endpoint === "expired") throw { statusCode: 410 };
      if (attempts.filter(([id])=>id==="retry").length === 1) throw { statusCode: 503 };
    }};
    const worker = () => delivery.drainRequestAlerts(db,flaky);
    await Promise.all([worker(),worker()]);
    assert.deepEqual(capture,[["owned","scheduler"]]);
    assert.equal(attempts.length,2);
    assert.equal(mail.length,1);
    assert.deepEqual(mail[0].batch.map(m=>m.to),[["firefighter@example.invalid"]]);
    assert.match(mail[0].key,/^shift-mail-[a-f0-9]+$/);
    assert.match(mail[0].batch[0].text,/shiftRequest=/);
    assert.equal(await worker(),0);
    assert.equal((await pg.query("update system_meta set value=jsonb_set(value::jsonb,'{retryAt}','0')::text where key like '%:immediate' or key like '%:email'")).affectedRows,2);
    await Promise.all([worker(),worker()]);
    assert.deepEqual(capture,[["owned","scheduler"]]);
    assert.deepEqual(attempts.filter(([id])=>id==="expired").length,1);
    assert.equal(attempts.length,3);
    assert.equal(mail.length,2);
    assert.deepEqual(mail[0],mail[1]);
    assert.deepEqual(attempts[2],attempts.find(([id])=>id==="retry"));
    assert.equal(await drain(),0);
    const ticket = (await get("a")).board.tickets.find(t=>t.state==="Offered" && t.seat==="move");
    await pg.exec("update employee_profiles set email=employee_id || '@example.invalid' where employee_id in ('b','c')");
    await commit({action:"respond",id:ticket.id,as:"a",decision:"Accept"},"a");
    await commit({action:"shiftEmail",member:"b",mode:"Off"},"a");
    assert.deepEqual((await get("c")).board.shiftEmail.overrides,{});
    const noPhone = { ...flaky, configured:()=>({push:false,text:false}) };
    await delivery.drainRequestAlerts(db,noPhone);
    assert.equal(mail.length,3);
    assert.deepEqual(mail[2].batch.map(m=>m.to),[["firefighter@example.invalid"],["c@example.invalid"]]);
    department.id = "unrelated";
    assert.equal((await settings()).status, 403);
    assert.equal((await send()).status, 403);
  } finally {
    await pg.close();
  }
});

const overnight = {
  id: "engine",
  role: "Engine Driver",
  date: day,
  member: "a",
  startTime: "18:00",
  endTime: "06:00",
  rig: "Engine",
  extra: false,
  pattern: "",
  note: "",
};
const otherSeat = {
  ...overnight,
  id: "ambulance",
  member: "b",
  rig: "Ambulance",
  role: "Ambulance Driver",
};
const roster = {
  ...fixture,
  people: [
    ...fixture.people,
    {
      ...person,
      id: "c",
      name: "Ambulance",
      rank: "Firefighter",
      driverStatus: "Ambulance only",
    },
    { ...person, id: "d", name: "Former", active: false },
    { ...person, id: "e", name: "Future", start: plus(day, 1) },
  ],
  seats: [overnight],
  approvals: {
    Trade: { admin: true, automatic: true, reviewers: [] },
    Giveaway: { admin: true, automatic: true, reviewers: [] },
  },
};
const invite = (b, kind = "Giveaway", partner = "b", other = "") =>
  evaluate(
    b,
    {
      action: "request",
      member: "a",
      kind,
      partner,
      seat: "engine",
      other,
      dates: [],
      note: "",
      type: kind,
    },
    viewer,
    now,
  ).board;
const answer = (b, decision = "Accept", as = "b", returnSeat) =>
  evaluate(
    b,
    {
      action: "respond",
      id: b.tickets.at(-1).id,
      as,
      decision,
      returnSeat,
    },
    as === "admin"
      ? { ...viewer, id: "independent", admin: true }
      : { ...viewer, id: as },
    now,
  ).board;
test("direct invitations use clearance only and keep open offers restricted", () => {
  const b = { ...roster, seats: [overnight, otherSeat] };
  const mine = project(b, viewer, now);
  assert.deepEqual(mine.cleared.engine, ["b"]);
  assert.deepEqual(mine.eligible.engine, []);
  for (const person of ["a", "c", "d", "e"])
    assert.throws(() => invite(b, "Giveaway", person));
  const sent = invite(b);
  assert.equal(sent.seats[0].member, "a");
  assert.equal(project(sent, { ...viewer, id: "c" }, now).tickets.length, 0);
  assert.equal(project(sent, { ...viewer, id: "b" }, now).tickets.length, 1);
  assert.throws(() => answer(sent, "Accept", "c"));
  assert.equal(answer(sent, "Pass").tickets[0].state, "Declined");
  const open = invite(roster, "Giveaway", "");
  assert.equal(project(open, { ...viewer, id: "b" }, now).tickets.length, 0);
  assert.throws(() => answer(open), /availability/);
});
test("a direct yes covers one shift without creating availability and still needs configured approval", () => {
  const auto = answer(invite(roster));
  assert.equal(auto.tickets[0].state, "Approved");
  assert.equal(auto.seats[0].member, "b");
  assert.equal(auto.availability.length, 0);
  const manual = answer(invite({ ...roster, approvals: undefined }));
  assert.equal(manual.tickets[0].state, "Pending");
  assert.equal(manual.seats[0].member, "a");
  assert.equal(answer(manual, "Approve", "admin").seats[0].member, "b");
  const changed = structuredClone(manual);
  changed.people[1].rank = "Firefighter";
  changed.people[1].driverStatus = "Ambulance only";
  assert.throws(() => answer(changed, "Approve", "admin"), /cleared/);
  const retimed = structuredClone(manual);
  retimed.seats[0].startTime = "19:00";
  assert.throws(() => answer(retimed, "Approve", "admin"), /changed/);
});
test("a busy person can say yes but overlapping work, blocks and caps cannot be approved", () => {
  for (const overrides of [
    { seats: [overnight, otherSeat] },
    {
      seats: [
        overnight,
        {
          ...otherSeat,
          date: plus(day, 1),
          startTime: "05:00",
          endTime: "12:00",
        },
      ],
    },
    {
      availability: [
        {
          employeeId: "b",
          availabilityDate: day,
          status: "unavailable",
          allDay: 1,
          startTime: "00:00",
          endTime: "00:00",
        },
      ],
    },
    {
      plan: {
        ...defaultPlan,
        limits: [{ from: day, to: plus(day, 1), hours: 6 }],
      },
    },
  ]) {
    const accepted = answer(invite({ ...roster, ...overrides }));
    assert.equal(accepted.tickets[0].state, "Pending");
    assert.match(accepted.tickets[0].reviewNote, /Resolve before approval/);
    assert.equal(accepted.seats[0].member, "a");
    assert.throws(
      () => answer(accepted, "Approve", "admin"),
      /Resolve before approval/,
    );
  }
});
test("two cleared people can swap rigs at the same time, including a later proposal, only with mutual agreement", () => {
  const both = { ...roster, seats: [overnight, otherSeat] };
  const named = answer(invite(both, "Trade", "b", "ambulance"));
  assert.deepEqual(
    named.seats.map((s) => s.member),
    ["b", "a"],
  );
  const invited = invite(both, "Trade");
  const yes = answer(invited);
  assert.equal(yes.tickets[0].state, "Awaiting return shift");
  assert.throws(() => answer(yes, "Approve", "admin"));
  assert.equal(answer(yes, "Pass").tickets[0].state, "Declined");
  const manual = answer(invite({ ...both, approvals: undefined }));
  assert.match(manual.tickets[0].reviewNote, /Already scheduled/);
  assert.throws(() => answer(manual, "Approve", "admin"), /Already scheduled/);
  const proposal = answer(yes, "Accept", "b", "ambulance");
  assert.equal(proposal.tickets[0].state, "Return proposed");
  assert.deepEqual(
    proposal.seats.map((s) => s.member),
    ["a", "b"],
  );
  const done = answer(proposal, "Accept", "a");
  assert.deepEqual(
    done.seats.map((s) => s.member),
    ["b", "a"],
  );
});

const monthly = { first: "2027-01-15", time: "17:00", repeat: "monthly" };
const block = {from:"2027-02-03", to:"2027-02-10"};
const dueCmd = (requestDates, props={}) => ({
  action:"alert", value:{...blankAlert("shift_request"), requestDates, ...props},
});
const before = "2027-01-15T16:59", cutoff = "2027-01-15T17:00";
const openingBoard = {...fixture,seats:[{...overnight,member:"",date:block.to}]};
const scheduled = (...rules) => apply(openingBoard,dueCmd(rules),before).board;
function pickup(b, time, kind="Pickup") {
  return evaluate(b, {action:"request",kind,seat:"engine",member:"a",type:kind,
    dates:[],partner:"",other:"",note:""},viewer,time).board;
}

test("monthly request dates roll across years and respect short months and leap days",()=>{
  assert.deepEqual(defaultRequestDate("2026-12-19"),monthly);
  const all = defaultWindow(monthly.first,"monthly");
  assert.deepEqual(all,{from:"2027-02-01",to:"2027-02-28"});
  const dates = nextDates({...monthly,block:all}, "2028-01-01T00:00");
  assert.deepEqual(dates[0].range,{from:"2028-02-01",to:"2028-02-29"});
  assert.equal(dates[1].range.to,"2028-03-31");
  assert.deepEqual(nextDates({...monthly, first:"2027-01-31"},before).map(e=>e.due),
    ["2027-01-31T17:00","2027-02-28T17:00","2027-03-31T17:00"]);
});

test("fortnightly and weekly preserve Central time, alternate months and single dates stay distinct",()=>{
  const rule = {...monthly, first:"2027-03-07", repeat:"fortnight", block:{from:"2027-03-08",to:"2027-03-21"}};
  assert.deepEqual(nextDates(rule,"2027-03-08T12:00")[0],
    {due:"2027-03-21T17:00",range:{from:"2027-03-22",to:"2027-04-04"}});
  assert.equal(nextDates({...rule,repeat:"weekly"},"2027-03-08T12:00")[0].due,"2027-03-14T17:00");
  assert.equal(nextDates({...monthly,repeat:"alternate"},before)[1].due,"2027-03-15T17:00");
  assert.deepEqual(nextDates({...monthly,repeat:"once"},"2027-01-16T00:00"),[]);
  assert.equal(requestDeadline(scheduled({...monthly,repeat:"once",block}),{date:"2027-03-05"}),"");
});

test("request dates reach members with no pending tickets and leave late requests open by default",()=>{
  const b=scheduled(monthly,{...monthly,first:"2027-01-25"});
  assert.deepEqual(upcomingRequests(b,before),[cutoff,"2027-01-25T17:00","2027-02-15T17:00"]);
  assert.ok(reminderPreview(b,"a",before).some(r=>r.when===cutoff && r.what.includes("Requests due")));
  assert.equal(pickup(b,cutoff).tickets.length,1);
  assert.equal(requestDeadline(b,{date:block.to,deadline:before}),before);
  assert.equal(upcomingRequests(openingBoard,before).length,0);
});

test("blocking is inclusive by shift start, respects earlier per-seat deadlines and retains prior requests",()=>{
  const b=scheduled({...monthly,block});
  assert.equal(requestDeadline(b,{date:"2027-02-02"}),"");
  assert.equal(requestDeadline(b,{date:block.from}),cutoff);
  assert.equal(requestDeadline(b,{date:block.to}),cutoff);
  assert.equal(requestDeadline(b,{date:"2027-02-11"}),"");
  assert.equal(requestDeadline(b,{date:"2027-03-04"}),"2027-02-15T17:00");
  assert.equal(requestDeadline(b,{date:block.from,deadline:before}),before);
  assert.equal(requestDeadline(b,{date:block.from,deadline:"2027-01-20T12:00"}),cutoff);
  for(const kind of ["Pickup","Interest"])assert.throws(()=>pickup(b,cutoff,kind),/Requests closed/);
  const pending = pickup(b,before);
  const paused = apply(pending,dueCmd([{...monthly,block}],{enabled:false}),cutoff).board;
  assert.equal(requestDeadline(paused,paused.seats[0]),"");
  assert.deepEqual(paused.tickets,pending.tickets);
  const off=apply(b,dueCmd([monthly]),cutoff).board;
  assert.equal(pickup(off,cutoff).tickets.length,1);
  assert.deepEqual(off.seats,b.seats);
});

test("request schedules require setup permission and reject invalid ranges, duplicates or silently omitted rules",()=>{
  const b=scheduled({...monthly,block});
  for (const r of [{...monthly,first:"2027-02-30"},{...monthly,time:"24:00"},
    {...monthly,block:{from:block.to,to:block.from}},{...monthly,block:{from:"2027-01-10",to:block.to}}])
    assert.throws(()=>apply(b,dueCmd([r]),before));
  assert.throws(()=>apply(b,dueCmd([monthly,monthly]),before),/duplicate/);
  assert.throws(()=>apply(b,dueCmd(undefined),before),/Refresh/);
  assert.throws(()=>apply(b,dueCmd([monthly],{...blankAlert("assigned")}),before));
  assert.throws(()=>authorize(b,dueCmd([]),{...viewer,admin:true}));
});

test("individual deadline review shows the actual overlapping cutoff and cannot extend a block",()=>{
  const b=scheduled({...monthly,block});
  const change = until => apply(b,{action:"deadline",id:"engine",until},before);
  const later = change("2027-01-25T08:00");
  assert.match(later.changes.join(" "),/Requests close · 2027-01-15 17:00 Central/);
  assert.match(later.warnings.join(" "),/recurring cutoff/);
  assert.equal(requestDeadline(later.board,later.board.seats[0]),cutoff);
  const overlap = scheduled({...monthly,block},{...monthly,first:"2027-01-05",block});
  assert.equal(requestDeadline(overlap,overlap.seats[0]),"2027-01-05T17:00");
  const cleared = change("");
  assert.match(cleared.changes.join(" "),/Requests close · 2027-01-15 17:00 Central/);
});

function smartCrew() {
  const ff = { ...person, rank: "Firefighter", driverStatus: "Not cleared" };
  return {
    ...fixture,
    smartOffers: { Trade: true, Giveaway: true },
    people: [
      { ...person },
      { ...ff, id: "b", name: "Relief" },
      { ...ff, id: "ao", name: "Acting", actingOfficerEligible: true },
      { ...ff, id: "driver", name: "Driver", driverStatus: "Cleared" },
      { ...ff, id: "med", name: "Medic", driverStatus: "Ambulance only" },
    ],
    seats: ["Officer/AO", "Engine Driver", "Ambulance Driver", "FF/Attendant"].map((role, i) => ({
      ...overnight, role, id: ["engine", "second", "third", "fourth"][i],
      member: ["a", "ao", "driver", "med"][i],
    })),
    availability: [{
      employeeId: "b", availabilityDate: day, status: "available",
      allDay: 0, startTime: "18:00", endTime: "06:00",
    }],
  };
}
const reliefView = (board) => project(board, { ...viewer, id: "b" }, now);
test("smart setup requires setup permission, applies independently and leaves prior offers alone", () => {
  const b = smartCrew();
  delete b.smartOffers;
  const cmd = { action: "smartOffers", kind: "Giveaway", enabled: true };
  assert.throws(() => evaluate(b, cmd, viewer, now));
  assert.throws(() => evaluate(b, cmd, { ...viewer, admin: true }, now));
  const old = invite(b, "Giveaway", "");
  const on = (board) => evaluate(board, cmd, { ...viewer, setup: true, admin: true }, now).board;
  assert.equal(reliefView(on(old)).tickets.length, 0);
  assert.equal(reliefView(invite(on(b), "Trade", "")).tickets.length, 0);
  assert.equal(reliefView(invite(on(b), "Giveaway", "")).tickets.length, 1);
  assert.throws(() => invite(on(b), "Giveaway", "b"), /cleared/);
});
test("smart officer giveaway previews the whole crew and applies every move at approval", () => {
  const b = smartCrew();
  const sent = invite(b, "Giveaway", "");
  const view = reliefView(sent);
  const expected = ["ao", "driver", "med", "b"];
  assert.deepEqual(view.smartViews[view.tickets[0].id].moves.map((m) => m.after), expected);
  const accepted = answer(sent);
  assert.deepEqual(accepted.seats, b.seats);
  assert.equal(accepted.tickets[0].state, "Pending");
  assert.throws(() => evaluate(accepted, {
    action: "respond", id: accepted.tickets[0].id, as: "admin", decision: "Approve",
  }, { ...viewer, admin: true, id: "driver" }, now));
  const approved = answer(accepted, "Approve", "admin");
  assert.deepEqual(approved.seats.map((s) => s.member), expected);
  assert.deepEqual(approved.seats.map((s) => s.id), b.seats.map((s) => s.id));
  assert.equal(approved.tickets[0].moves.length, 4);
  assert.deepEqual(new Set(approved.updates.map((u) => u.member)), new Set(["a", ...expected]));
  assert.deepEqual(answer(accepted, "Deny", "admin").seats, b.seats);
});
test("smart coverage rejects broken chains, different hours, draft seats, stale approvals and insufficient consent", () => {
  const sent = invite(smartCrew(), "Giveaway", "");
  const accepted = answer(sent);
  for (const change of [
    (b) => b.people[2].actingOfficerEligible = false,
    (b) => b.people[3].driverStatus = "Ambulance only",
    (b) => b.people[4].active = false,
    (b) => b.seats[2].startTime = "19:00",
    (b) => b.seats[3].pattern = "another",
    (b) => b.seats[3].extra = true,
    (b) => b.availability[0].endTime = "05:59",
    (b) => b.smartOffers.Giveaway = false,
    (b) => b.draft = { rows: [{ before: b.seats[1], after: { ...b.seats[1], member: "" } }], saved: now },
    (b) => b.tickets.unshift({ ...b.tickets.at(-1), id: "another", seat: "third", member: "driver", state: "Pending", partner: "med" }),
  ]) {
    const open = structuredClone(sent);
    change(open);
    assert.equal(reliefView(open).tickets.length, 0);
    assert.throws(() => answer(open));
    const pending = structuredClone(accepted);
    change(pending);
    assert.throws(() => answer(pending, "Approve", "admin"));
  }
  accepted.people[1].driverStatus = "Cleared";
  assert.throws(() => answer(accepted, "Approve", "admin"), /changed/);
});
test("smart driver giveaway uses only the necessary lower seats, and an officer takes priority over an AO", () => {
  const b = smartCrew();
  b.seats.shift();
  Object.assign(b.seats[0], { id: "engine", member: "a" });
  b.approvals = roster.approvals;
  const done = answer(invite(b, "Giveaway", ""));
  assert.deepEqual(done.seats.map((s) => s.member), ["driver", "med", "b"]);
  const ranked = smartCrew();
  ranked.people[3].rank = "Lieutenant";
  const moves = answer(invite(ranked, "Giveaway", "")).tickets[0].moves;
  assert.deepEqual(moves.map((m) => m.after), ["driver", "med", "b"]);
});
test("smart trades check the return crew again at final agreement and approval", () => {
  const b = smartCrew();
  b.people[0].rank = "Firefighter";
  b.people[0].driverStatus = "Not cleared";
  b.seats[0].role = "FF/Attendant";
  b.seats = [b.seats[0], ...smartCrew().seats.map((s, i) => ({
    ...s, id: "back" + i, date: plus(day, 4), member: i ? s.member : "b",
  }))];
  b.people[1].rank = "Lieutenant";
  const sent = invite(b, "Trade", "");
  assert.deepEqual(reliefView(sent).smartViews[sent.tickets[0].id].returns, ["back0"]);
  const proposed = answer(sent, "Accept", "b", "back0");
  assert.equal(proposed.tickets[0].state, "Return proposed");
  const stale = structuredClone(proposed);
  stale.people[2].actingOfficerEligible = false;
  assert.throws(() => answer(stale, "Accept", "a"));
  const pending = answer(proposed, "Accept", "a");
  assert.deepEqual(pending.seats, b.seats);
  assert.deepEqual(answer(pending, "Approve", "admin").seats.map((s) => s.member),
    ["b", "ao", "driver", "med", "a"]);
  pending.people[4].driverStatus = "Not cleared";
  assert.throws(() => answer(pending, "Approve", "admin"));
});

const fromOpening = { action: "openingAvailability", seat: "engine", member: "a" };
const addHours = (b, time = before) => evaluate(b, fromOpening, viewer, time).board;
test("opening options control each member choice independently without deleting past requests", () => {
  const hide = (b, kind) => evaluate(b, { action: "openingOptions", kind, enabled: false },
    { ...viewer, setup: true, admin: true }, before).board;
  const prior = pickup(openingBoard, before, "Interest");
  const b = hide(prior, "Interest");
  assert.deepEqual(b.tickets, prior.tickets);
  assert.equal(pickup(b, before).tickets.length, 2);
  assert.throws(() => pickup(hide(openingBoard, "Interest"), before, "Interest"), /off/);
  assert.throws(() => pickup(hide(b, "Pickup"), before), /off/);
  assert.throws(() => addHours(hide(b, "Availability")), /off/);
  assert.equal(addHours(hide(b, "Pickup")).availability.length, 1);
  assert.throws(() => authorize(b, { action: "openingOptions" }, viewer));
  assert.throws(() => authorize(b, { ...fromOpening, member: "b" }, { ...viewer, admin: true }));
});
test("opening availability keeps exact overnight hours, does not apply for a shift, and respects closing", () => {
  const b = addHours(openingBoard);
  assert.deepEqual(b.availability, [{
    employeeId: "a", availabilityDate: block.to, startTime: "18:00", endTime: "06:00",
    status: "available", allDay: 0, note: "",
  }]);
  assert.deepEqual(b.tickets, []);
  assert.deepEqual(b.seats, openingBoard.seats);
  assert.throws(() => addHours(b), /already available/);
  assert.throws(() => addHours(scheduled({ ...monthly, block }), cutoff), /closed/);
  assert.throws(() => addHours({ ...openingBoard, seats: [{ ...openingBoard.seats[0], member: "b" }] }), /open position/);
  assert.throws(() => addHours(openingBoard, block.to + "T18:00"), /upcoming/);
});
test("opening availability only extends contiguous hours and protects unavailable days, series and notes", () => {
  const entry = { ...addHours(openingBoard).availability[0], startTime: "12:00", endTime: "18:00", note: "Keep" };
  const withEntry = (overrides = {}) => ({ ...openingBoard, availability: [{ ...entry, ...overrides }] });
  assert.deepEqual(addHours(withEntry()).availability, [{ ...entry, endTime: "06:00" }]);
  for (const change of [
    { endTime: "16:00" }, { series: "weekly" }, { status: "unavailable" },
    { status: "unavailable", availabilityDate: plus(block.to, 1), startTime: "02:00", endTime: "04:00" },
  ]) {
    const saved = withEntry(change);
    assert.throws(() => addHours(saved));
    assert.deepEqual(saved, withEntry(change));
  }
});

test("removing one overnight assignment preserves the seat, other hours and recurring crew", () => {
  const admin = { ...viewer, admin: true };
  const night = { ...overnight, pattern: "gold", key: "1-0", source: "rotation" };
  const board = {
    ...fixture,
    patterns: [{ id: "gold", name: "Gold 2", active: true, every: 6, anchor: day,
      startTime: night.startTime, endTime: night.endTime, counts: [1, 1, 1, 1] }],
    crews: [{ id: "regular", pattern: "gold", role: night.role, member: "a",
      from: day, to: plus(day, 30), every: 6, linked: true }],
    seats: [
      night,
      { ...overnight, id: "daytime", startTime: "12:00", endTime: "18:00" },
      { ...night, id: "next", date: plus(day, 6) },
      { ...night, id: "second", member: "b", key: "1-1" },
    ],
  };
  const clear = { action: "clear", id: night.id };
  assert.throws(() => evaluate(board, clear, viewer, now));
  assert.throws(() => evaluate(board, clear, admin, day + "T18:00"), /started/);
  const draft = evaluate(board, clear, admin, now).board;
  assert.deepEqual(draft.seats, board.seats);
  assert.deepEqual(draft.draft.rows.map(r => r.after.id), [night.id]);
  assert.throws(() => evaluate(draft, clear, admin, now), /Already open/);
  const published = evaluate(draft, { action: "publish", requireAck: false }, admin, now).board;
  assert.deepEqual(published.seats, [{ ...night, member: "", source: "" }, ...board.seats.slice(1)]);
  assert.deepEqual(published.crews, board.crews);
});

test("removing a draft-only assignment keeps unrelated draft work and the original opening", () => {
  const admin = { ...viewer, admin: true };
  const open = { ...overnight, member: "" };
  const unrelated = { before: otherSeat, after: { ...otherSeat, rig: "Relief" }, plannedAt: now };
  const board = {
    ...fixture,
    seats: [open, otherSeat],
    draft: { saved: now, rows: [
      { before: open, after: { ...overnight, source: "Auto" }, plannedAt: now },
      unrelated,
    ] },
  };
  const result = evaluate(board, { action: "clear", id: open.id }, admin, now);
  assert.deepEqual(result.board.seats, [open, otherSeat]);
  assert.deepEqual(result.board.draft.rows, [unrelated]);
  assert.equal(board.draft.rows.length, 2);
});

test("reopen only future out-of-service assignments via a separate admin draft", () => {
  const admin = {id:"a",admin:true,setup:true};
  const board = {...fixture, employmentEnds:{a:day}, seats:[
    {...overnight,id:"last"},
    {...overnight,id:"later",date:plus(day,1),source:"rotation"},
    {...overnight,id:"other",member:"b",date:plus(day,2)},
    {...overnight,id:"beyond",date:plus(day,3)},
    {...overnight,id:"worked",date:past},
  ]};
  const cmd = {action:"clearEnded",from:past,to:plus(day,2)};
  assert.throws(()=>evaluate(board,cmd,viewer,now));
  assert.throws(()=>evaluate(board,cmd,{...admin,setup:false},now));
  const draft = evaluate(board,cmd,admin,now).board;
  assert.deepEqual(draft.draft.rows.map(r=>r.before.id),["later"]);
  assert.deepEqual(draft.seats,board.seats);
  assert.throws(()=>evaluate(draft,cmd,admin,now),/existing draft/);
  const published = evaluate(draft,{action:"publish",requireAck:false},admin,now).board;
  assert.deepEqual(published.seats.map(s=>s.member),["a","","b","a","a"]);
  assert.equal(published.seats[1].source,"");
  assert.equal(published.seats[1].endTime,"06:00");
  assert.throws(()=>evaluate(board,cmd,admin,plus(day,1)+"T18:00"),/No future/);
});

const routed = {
  ...fixture, immediate: {enabled:true,reopen:true},
  people: [...fixture.people,{...person,id:"c",name:"C"},{...person,id:"d",active:false}],
  seats: [overnight],
  availability: ["b","c","d"].map(employeeId => ({
    employeeId, availabilityDate:day,status:"available",allDay:0,startTime:"18:00",endTime:"06:00",
  })),
};
const audience = (before, after, kind, members, admin=false) => {
  const events = shiftEvents(before,after,now,123);
  assert.deepEqual(events.map(e => [e.kind,e.members,e.admin]),[[kind,members,admin]]);
  assert.deepEqual(requestEvents(before,after,Date.now()),[]);
  return {...after,shiftEvents:events};
};
test("trade invitations, returns, independent review, approval and denial have separate audiences", () => {
  const b = {...routed,seats:[overnight,{...otherSeat,date:plus(day,3)}]};
  const sent = audience(b,invite(b,"Trade"),"tradeInvite",["b"]);
  const yes = answer(sent);
  audience(sent,yes,"tradeInterested",["a"]);
  const proposed = audience(yes,answer(yes,"Accept","b","ambulance"),"tradeReturn",["a"]);
  const pending = answer(proposed,"Accept","a");
  pending.shiftEvents = shiftEvents(proposed,pending,now,2);
  assert.deepEqual(pending.shiftEvents.map(e=>e.kind),["tradePending","tradeReview"]);
  assert.deepEqual(inbox(pending,"a",true,now).map(e=>e.kind),["tradePending"]);
  assert.deepEqual(inbox(pending,"b",false,now).map(e=>e.kind),["tradePending"]);
  assert.equal(inbox(pending,"c",true,now).length,1);
  assert.equal(inbox(pending,"c",false,now).length,0);
  for (const action of ["Approve","Deny"]) {
    const decision = audience(pending,answer(pending,action,"admin"),action==="Approve" ? "tradeApproved" : "tradeDenied",["a","b"]);
    assert.equal(inbox(decision,"c",true,now).length,0);
    decision.shiftEvents.push(...pending.shiftEvents);
    assert.equal(inbox(decision,"a",false,now).length,1);
    if (action === "Approve") {
      assert.match(inbox(decision,"a",false,now)[0].detail,/Ambulance Driver/);
      assert.match(inbox(decision,"b",false,now)[0].detail,/Engine Driver/);
    }
  }
});
test("public giveaway denial leaves the offer for other eligible people only, then closes", () => {
  const sent = audience(routed,invite(routed,"Giveaway",""),"giveawayInvite",["b","c"]);
  const accepted = answer(sent);
  accepted.shiftEvents = shiftEvents(sent,accepted,now,2);
  assert.deepEqual(accepted.shiftEvents.map(e=>[e.kind,e.members,e.admin]),[
    ["giveawayPending",["a","b"],false],["giveawayReview",[],true]]);
  assert.equal(inbox(accepted,"c",false,now).length,0);
  assert.deepEqual(inbox(accepted,"c",true,now).map(e=>e.kind),["giveawayReview"]);
  const again = audience(accepted,answer(accepted,"Deny","admin"),"giveawayDenied",["b"]);
  assert.equal(again.tickets[0].state,"Denied");
  assert.equal(again.tickets[1].state,"Offered");
  assert.equal(again.tickets[0].reopenedAs,again.tickets[1].id);
  assert.throws(() => answer(again));
  const retained = {...again,shiftEvents:[...again.shiftEvents,...sent.shiftEvents]};
  assert.deepEqual(inbox(retained,"b",false,now).map(e=>e.kind),["giveawayDenied"]);
  assert.deepEqual(inbox(retained,"c",false,now).map(e=>e.ticket),[again.tickets[1].id]);
  assert.deepEqual(project(again,{...viewer,id:"b"},now).tickets.map(t=>t.state),["Denied"]);
  const available = project(again,{...viewer,id:"c"},now).tickets;
  assert.equal(available.length,1);
  assert.equal(available[0].excluded,undefined);
  const last = answer(again,"Accept","c");
  const close = audience(last,answer(last,"Deny","admin"),"giveawayDenied",["a","c"]);
  assert.equal(close.tickets.length,2);
  assert.equal(close.seats[0].member,"a");
  audience(last,answer(last,"Approve","admin"),"giveawayApproved",["a","c"]);
});
test("private giveaway never widens and denial alerts both members", () => {
  const sent = audience(routed,invite(routed),"giveawayInvite",["b"]);
  const accepted = answer(sent);
  const end = audience(accepted,answer(accepted,"Deny","admin"),"giveawayDenied",["a","b"]);
  assert.equal(end.tickets.length,1);
  assert.equal(inbox(end,"c",true,now).length,0);
  assert.equal(inbox({...end,shiftEvents:sent.shiftEvents},"b",false,now).length,0);
});
test("alert switches require setup permission and do not replay or notify on a draft", () => {
  const cmd = {action:"immediate",kind:"enabled",enabled:true};
  assert.throws(()=>evaluate(fixture,cmd,viewer,now));
  assert.throws(()=>evaluate(fixture,cmd,{...viewer,admin:true},now));
  const b = {...routed,seats:[{...overnight,member:""}]};
  assert.deepEqual(shiftEvents(b,{...b,draft:{rows:[overnight]}},now,1),[]);
  const events = shiftEvents(b,routed,now,2);
  assert.deepEqual(events.map(e=>[e.kind,e.members]),[["award",["a"]]]);
  assert.equal(inbox({...routed,shiftEvents:events},"a",false,now).length,1);
  assert.equal(inbox({...b,shiftEvents:events},"a",false,now).length,0);
  for(const immediate of [{enabled:true,award:false},{enabled:false},undefined])
    assert.deepEqual(shiftEvents(b,{...routed,immediate},now,3),[]);
  assert.deepEqual(shiftEvents({...routed,immediate:undefined},routed,now,4),[]);
  const off = {...routed,immediate:{enabled:true,reopen:false}};
  const denied = answer(answer(invite(off,"Giveaway","")),"Deny","admin");
  assert.equal(denied.tickets.length,1);
});

test("declines, withdrawals and cancellations reach the other party without broadcasting", () => {
  const direct = invite(routed);
  audience(direct,answer(direct,"Pass"),"giveawayDeclined",["a"]);
  const waiting = answer(direct);
  audience(waiting,answer(waiting,"Withdraw","a"),"giveawayWithdrawn",["b"]);
  const trade = invite({...routed,seats:[overnight,{...otherSeat,date:plus(day,3)}]},"Trade");
  audience(trade,answer(trade,"Pass"),"tradeDeclined",["a"]);
  const proposal = answer(answer(trade),"Accept","b","ambulance");
  audience(proposal,answer(proposal,"Pass","a"),"tradeDeclined",["b"]);
  audience(proposal,answer(proposal,"Withdraw","a"),"tradeWithdrawn",["b"]);
  const cancelled = {...waiting,seats:[],tickets:waiting.tickets.map(t=>({...t,state:"Cancelled"}))};
  cancelled.shiftEvents = shiftEvents(waiting,cancelled,now,1);
  assert.deepEqual(inbox(cancelled,"b",false,now).map(e=>e.kind),["giveawayCancelled"]);
  assert.equal(inbox(cancelled,"c",false,now).length,0);
  assert.equal(inbox(cancelled,"b",false,day+"T18:00").length,0);
});
test("automatic giveaway approval, personal messages, independent switches and smart assignments", () => {
  const sent = invite({...routed,approvals:roster.approvals});
  const done = audience(sent,answer(sent),"giveawayApproved",["a","b"]);
  assert.match(inbox(done,"a",false,now)[0].title,/B covers your shift/);
  assert.match(inbox(done,"b",false,now)[0].detail,/You now work/);
  const waiting = answer(invite(routed));
  assert.deepEqual(shiftEvents(invite(routed),{...waiting,immediate:{enabled:true,giveawayPending:false}},now,3).map(e=>e.kind),["giveawayReview"]);
  const smart = answer(invite({...smartCrew(),immediate:routed.immediate},"Giveaway",""));
  const moved = answer(smart,"Approve","admin");
  moved.shiftEvents = shiftEvents(smart,moved,now,5);
  assert.match(inbox(moved,"b",false,now)[0].detail,/Attendant/);
  assert.deepEqual(inbox(moved,"driver",false,now).map(e=>e.kind),["assignmentChanged"]);
  const changed = {...done,seats:[{...overnight,member:"c"}]};
  assert.deepEqual(inbox(changed,"b",false,now),[]);
  assert.deepEqual(inbox(changed,"a",false,now),[]);
});
test("competing pickups, denial, edited opening, new published position and reassignment", () => {
  const open = {...routed,seats:[{...overnight,member:""}]};
  const ask = (b,id)=>evaluate(b,{action:"request",kind:"Pickup",member:id,seat:"engine",partner:"",other:"",dates:[],type:"Pickup",note:""},{...viewer,id},now).board;
  const one = ask(open,"b");
  const denied = answer(one,"Deny","admin");
  assert.deepEqual(shiftEvents(one,denied,now,1).map(e=>[e.kind,e.members]),[["pickupDenied",["b"]]]);
  const two = ask(one,"c");
  const filled = answer(two,"Approve","admin");
  assert.deepEqual(shiftEvents(two,filled,now,2).map(e=>[e.kind,e.members]),[["pickupLost",["b"]],["award",["c"]]]);
  const changed = {...one,seats:[],tickets:one.tickets.map(t=>({...t,state:"Cancelled"}))};
  assert.deepEqual(shiftEvents(one,changed,now,3).map(e=>e.kind),["pickupCancelled"]);
  assert.deepEqual(shiftEvents({...routed,seats:[]},routed,now,4).map(e=>e.kind),["award"]);
  assert.deepEqual(shiftEvents(routed,filled,now,5).filter(e=>e.kind==="assignmentChanged").map(e=>e.members),[["c"],["a"]]);
});
