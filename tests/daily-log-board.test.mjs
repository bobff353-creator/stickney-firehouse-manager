import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fixture } from "./helpers/ao-dst-db.mjs";
import { trainingModules } from "./helpers/training-modules.mjs";
import {
  eventTimes,
  shiftEvents,
  shiftRoster,
  dutyKey,
  shiftWindow,
  missingPeople,
  handoffProblem,
} from "../app/log-shift-plan.ts";

const day = "2026-12-14";
const times = eventTimes(day, "morning", "10:30", "12:00");
const equipment = Object.fromEntries(
  ["knox", "radios", "phones", "tics", "sensit"].map((key) => [
    key,
    { status: "Present", detail: "" },
  ]),
);
test("morning event ends at noon Central and the afternoon starts clear", () => {
  assert.equal(times.startsAt, "2026-12-14T16:30:00.000Z");
  assert.equal(shiftEvents([times], day, "morning").length, 1);
  assert.deepEqual(shiftEvents([times], day, "afternoon"), []);
  assert.throws(() => eventTimes(day, "morning", "10:30", "12:01"));
  assert.throws(() => eventTimes(day, "morning", "11:00", "09:00"));
});
test("overnight duty and events use the correct operational date including both clock changes", () => {
  assert.equal(dutyKey("overnight"), "night");
  assert.equal(
    eventTimes(day, "overnight", "01:00", "06:00").startsAt,
    "2026-12-15T07:00:00.000Z",
  );
  for (const [date, hours] of [
    ["2026-03-07", 11],
    ["2026-10-31", 13],
  ]) {
    const [a, b] = shiftWindow(date, "overnight");
    assert.equal(b - a, 3600000 * hours);
  }
  assert.throws(() => eventTimes("2026-10-31", "overnight", "01:00", "06:00"));
});
test("confirming new names never overwrites a saved partial shift or AO pay", () => {
  const saved = [{ employeeId: "x", timeIn: "07:00", actingOfficer: true }];
  assert.deepEqual(
    missingPeople(
      [{ employeeId: "x", timeIn: "06:00" }, { employeeId: "y" }],
      saved,
    ),
    [{ employeeId: "y" }],
  );
  assert.equal(saved[0].actingOfficer, true);
});
test("sign-out requires explicit crew, activity, duty, note and equipment decisions", () => {
  const body = {
    mode: "out",
    equipment,
    crewConfirmed: true,
    dutiesConfirmed: true,
    activityConfirmed: true,
    noNotes: true,
  };
  assert.equal(handoffProblem(body), "");
  for (const key of [
    "crewConfirmed",
    "dutiesConfirmed",
    "activityConfirmed",
    "noNotes",
    "equipment",
  ])
    assert.ok(handoffProblem({ ...body, [key]: undefined }));
  assert.ok(
    handoffProblem({
      ...body,
      equipment: {
        ...equipment,
        tics: { status: "Missing", detail: "reported" },
      },
    }),
  );
});
test("real portal adapter reads scheduled personnel and recurring duties without touching daily logs. Calendar writes are permission checked and retry safe", async () => {
  const f = await fixture(day);
  try {
    await f.pg.exec(`SET search_path=firehouse;
 CREATE UNIQUE INDEX fixture_unique_approval ON daily_log_approvals(log_date,shift_key);
 CREATE TABLE daily_duties(shift_key text,duty text,day_of_week int,updated_at text);
 CREATE TABLE chief_board_items(id text PRIMARY KEY,item_type text,title text,body text,event_date text,starts_at text,ends_at text,invite_status text,active int,created_by text,created_at text,updated_at text);
 INSERT INTO daily_duties VALUES('night','Fixture duty',1,'2026-11-01');
 INSERT INTO station_shift_types VALUES ('active','06:00','06:00',1),('retired','06:00','06:00',0);
 INSERT INTO station_schedule_entries VALUES ('s','2026-12-14','active'),('old','2026-12-14','retired');
 INSERT INTO station_shift_slots VALUES ('first','s','a','FF','filled','06:30','12:00'),('second','old','b','FF','filled','','');`);
    let permission = new Set([
      "daily_log.view",
      "settings.manage",
      "daily_log.manage",
    ]);
    // Exercise the original handoff during this fixture's operational day.
    const operational = await import("../app/operational-day.ts");
    const modules = trainingModules({
      [resolve("app/operational-day.ts")]: {
        ...operational,
        chicagoOperationalContext: (now = new Date(day + "T17:30:00Z")) => operational.chicagoOperationalContext(now),
      },
      [resolve("db/bootstrap.ts")]: { ensureDatabase: async () => f.db },
      [resolve("app/server-permissions.ts")]: {
        hasPermission: async (_req, _db, key) => permission.has(key),
      },
      [resolve("app/portal-storage.ts")]: {
        getPortalStorage: () => {
          throw Error("Storage forbidden");
        },
      },
      [resolve("app/lib/supabase-server.ts")]: {
        createInventorySupabaseClient: async () => ({}),
      },
      [resolve("app/lib/fleet-projections.ts")]: {
        incompleteRequiredFleetChecks: async () => [],
        completedApparatusChecksForDate: async () => [{ id: "saved-air-pack", checkType: "air_pack" }],
      },
    });
    const log = modules("app/api/logbook/route.ts"),
      board = modules("app/api/chief-board/route.ts");
    const host = "https://fixture.invalid",
      headers = {
        "oai-authenticated-user-email": "admin@example.test",
        "x-department-id": "test",
        origin: host,
      };
    const get = async () =>
      log.GET(
        new Request(host + "/api/logbook?shiftPlan=1&date=" + day, { headers }),
      );
    const status = await log.GET(new Request(host + "/api/logbook?fleetRequirementsOnly=1&includeHistory=1&date=" + day, { headers }));
    assert.equal(status.status, 200);
    assert.match(status.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await status.json(), {
      fleetVerificationAvailable: true, incompleteFleetChecks: [],
      apparatusChecksAvailable: true, apparatusChecks: [{id:"saved-air-pack",checkType:"air_pack"}],
    });
    const post = async (id, title = "Synthetic event") => {
      const body = new FormData();
      for (const [k, v] of Object.entries({
        channel: "daily-log",
        itemType: "event",
        title,
        body: "Test only",
        requestId: id,
        ...times,
      }))
        body.set(k, v);
      return board.POST(
        new Request(host + "/api/chief-board", {
          method: "POST",
          headers,
          body,
        }),
      );
    };
    const id = crypto.randomUUID();
    for (let i = 0; i < 2; i++) {
      const result = await post(id);
      assert.equal(result.status, 200, await result.text());
    }
    assert.equal((await post(id, "Different event")).status, 409);
    const plan = await (await get()).json();
    assert.equal(plan.events?.length, 1, JSON.stringify(plan));
    assert.equal(plan.scheduled?.length, 1, JSON.stringify(plan));
    assert.equal(plan.scheduled[0].employeeId, "a");
    assert.equal(plan.scheduled[0].timeIn, "06:30");
    assert.equal(plan.duties[0].shiftKey, "night");
    assert.equal(
      (
        await f.pg.query(
          "SELECT count(*)::int n FROM daily_logs WHERE log_date='2026-12-14'",
        )
      ).rows[0].n,
      0,
    );
    permission.delete("settings.manage");
    assert.equal((await post(crypto.randomUUID())).status, 403);
    assert.equal((await (await get()).json()).events, null);
    permission.delete("daily_log.view");
    assert.equal((await get()).status, 403);
    await f.prepare(day);
    const before = await f.version(day);
    const saved = await f.post(day, [
      {
        employeeId: "a",
        shiftKey: "morning",
        timeIn: "06:30",
        timeOut: "12:00",
        actingOfficer: false,
      },
    ]);
    assert.equal(saved.status, 200, JSON.stringify(saved));
    const approve = async (mode, expectedVersion) =>
      log.POST(
        new Request(host + "/api/logbook", {
          method: "POST",
          headers,
          body: JSON.stringify({
            action: "handoff",
            mode,
            logDate: day,
            shiftKey: "morning",
            officerId: "a",
            reviewedNotes: true,
            equipment,
            expectedVersion,
            crewConfirmed: true,
            activityConfirmed: true,
            dutiesConfirmed: true,
            noNotes: true,
            fleetDutiesAcknowledged: true,
          }),
        }),
      );
    assert.equal((await approve("in", before)).status, 409);
    for (const mode of ["in", "out"]) {
      const result = await approve(mode, await f.version(day));
      assert.equal(result.status, 200, await result.text());
    }
    assert.equal(
      (
        await f.pg.query(
          "SELECT count(*)::int n FROM daily_log_approvals WHERE sign_out_at IS NOT NULL AND sign_in_at IS NOT NULL",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.pg.close();
  }
});

const entry = (
  employeeId,
  timeIn = "18:00",
  timeOut = "06:00",
  actingOfficer = false,
) => ({ employeeId, timeIn, timeOut, actingOfficer });

test("overnight roster shows each person once and compares by ID, independent of order", () => {
  const rows = shiftRoster([entry("b"), entry("a")], [entry("a"), entry("b")]);
  assert.deepEqual(
    rows.map((r) => [r.employeeId, r.difference]),
    [
      ["b", null],
      ["a", null],
    ],
  );
});

test("relief, uncovered assignments and changed hours remain distinct", () => {
  const rows = shiftRoster(
    [entry("a", "19:00"), entry("c")],
    [entry("a"), entry("b")],
  );
  assert.deepEqual(
    rows.map((r) => r.difference),
    ["Different hours", "Not scheduled", "Not in log"],
  );
  assert.equal(rows[0].entries[0].timeIn, "19:00");
  assert.equal(rows[0].plan[0].timeIn, "18:00");
});

test("keep each partial and acting officer interval without mutating either source", () => {
  const log = [
    entry("a", "00:00", "06:00", true),
    entry("a", "18:00", "00:00"),
  ];
  const plan = log.toReversed().map((r) => ({ ...r, actingOfficer: false }));
  const [row] = shiftRoster(log, plan);
  assert.equal(row.difference, null);
  assert.equal(row.entries.length, 2);
  assert.equal(row.entries[0].actingOfficer, true);
  assert.equal(row.plan[1].actingOfficer, false);
  assert.equal(shiftRoster(log, [entry("a")])[0].difference, "Different hours");
});

test("missing schedule data never marks a logged firefighter as unscheduled", () => {
  assert.equal(shiftRoster([entry("a")], undefined)[0].difference, null);
  assert.equal(shiftRoster([entry("a")], [])[0].difference, "Not scheduled");
  assert.deepEqual(shiftRoster([], undefined), []);
});

test("officer sign-in records only the reviewed shift and later corrections recalculate payroll", async () => {
  const f = await fixture(day);
  try {
    await f.pg.exec("CREATE UNIQUE INDEX shift_approval ON firehouse.daily_log_approvals(log_date,shift_key)");
    await f.prepare(day);
    const morning = { employeeId:"a", shiftKey:"morning", timeIn:"06:00", timeOut:"12:00", actingOfficer:false };
    const afternoon = { ...morning, employeeId:"b", shiftKey:"afternoon", timeIn:"12:00", timeOut:"18:00" };
    const hours = async () => (await f.pg.query("SELECT employee_id, hours::float AS hours FROM firehouse.time_entries WHERE work_date=$1 AND category='shift' ORDER BY employee_id",[day])).rows;
    const sign = (rows,extra={}) => f.handoff(day,{crewConfirmed:true,crewToAdd:rows,...extra});
    assert.equal((await f.post(day,[afternoon])).status,200);
    assert.equal((await sign([morning],{crewConfirmed:false})).status,400);
    assert.equal((await sign([afternoon])).status,400);
    assert.equal((await sign([morning,morning])).status,400);
    assert.equal((await sign([morning],{expectedVersion:0})).status,409);
    assert.deepEqual(await hours(),[{employee_id:"b",hours:6}]);
    const result=await sign([morning]);
    assert.equal(result.status,200,await result.text());
    assert.deepEqual(await hours(),[{employee_id:"a",hours:6},{employee_id:"b",hours:6}]);
    assert.equal((await sign([{...morning,timeIn:"12:00",timeOut:"12:30"}])).status,409);
    assert.deepEqual(await hours(),[{employee_id:"a",hours:6},{employee_id:"b",hours:6}]);
    // A later administrator must unlock a closed log before correcting it.
    await f.pg.exec("UPDATE firehouse.daily_logs SET locked=1");
    const corrected={...morning,timeOut:"11:30"};
    assert.equal((await f.post(day,[corrected,afternoon])).status,423);
    const unlock = await f.api.POST(new Request("https://fixture.invalid/api/logbook", {
      method:"POST", headers:{"content-type":"application/json"},
      body:JSON.stringify({action:"adminUnlock",logDate:day,expectedVersion:await f.version(day)}),
    }));
    assert.equal(unlock.status,200,await unlock.text());
    assert.equal((await f.post(day,[corrected,afternoon])).status,200);
    assert.deepEqual(await hours(),[{employee_id:"a",hours:5.5},{employee_id:"b",hours:6}]);
    await f.pg.exec("UPDATE firehouse.pay_periods SET status='finalized'");
    assert.equal((await f.post(day,[morning,afternoon])).status,409);
    assert.equal((await sign([{...morning,timeIn:"18:00",timeOut:"06:00",shiftKey:"overnight"}],{shiftKey:"overnight"})).status,409);
    assert.deepEqual(await hours(),[{employee_id:"a",hours:5.5},{employee_id:"b",hours:6}]);
    assert.equal((await f.pg.query("SELECT count(*)::int AS n FROM firehouse.daily_log_approvals WHERE sign_in_at IS NOT NULL")).rows[0].n,1);
  } finally {
    await f.pg.close();
  }
});
