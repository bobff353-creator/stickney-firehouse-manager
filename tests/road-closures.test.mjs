import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { trainingModules } from "./helpers/training-modules.mjs";

const api = await readFile(new URL("../app/api/road-closures/route.ts", import.meta.url), "utf8");
const board = await readFile(new URL("../app/operations-board.tsx", import.meta.url), "utf8");
const page = await readFile(new URL("../app/road-closures.tsx", import.meta.url), "utf8");
const shell = await readFile(new URL("../app/payroll-app.tsx", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20260826204400_operational_road_closures.sql", import.meta.url), "utf8");
const optionalBypassMigration = await readFile(new URL("../supabase/migrations/20261211025342_road_closure_optional_bypass.sql", import.meta.url), "utf8");

test("road closure mutations require same-origin incident command access", () => {
  assert.match(api, /sameOriginInventoryRequest\(request\)/);
  assert.match(api, /incident_command\.manage/);
});

test("closure creation requires a traced segment and offers an optional bypass", () => {
  assert.match(api, /path\.length < 2/);
  assert.match(page, />Finish trace</);
  assert.match(page, /Add bypass \(optional\)/);
  assert.match(page, /disabled=\{busy\|\|!ready\}/);
});

test("optional bypass saves and reloads without changing existing coordinates or granting new access", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE ROLE authenticated; CREATE SCHEMA firehouse; SET search_path=firehouse;
      CREATE FUNCTION firehouse.has_department_access() RETURNS boolean LANGUAGE SQL AS 'SELECT false';`);
    await pg.exec(migration);
    await pg.exec(`INSERT INTO road_closures (id,road_name,detour_latitude,detour_longitude,created_by,updated_by)
      VALUES ('existing','Existing fixture',41.81,-87.77,'fixture','fixture');`);
    await pg.exec(optionalBypassMigration);
    const adapter = trainingModules({ [resolve("app/supabase-server.ts")]: {}, [resolve("app/department-portal.ts")]: { getPortalDepartment: async () => ({ id: "fixture", isolated: false }) } });
    const db = adapter("db/postgres-adapter.ts").createPostgresD1Adapter(async () => ({ rpc: async (_name, args) => {
      try { const result = await pg.query(args.p_sql); return { data: result.rows, error: null }; }
      catch (error) { return { data: null, error: { message: error.message } }; }
    }}));
    const route = trainingModules({
      [resolve("db/bootstrap.ts")]: { ensureDatabase: async () => db },
      [resolve("app/lib/inventory-session.ts")]: { sameOriginInventoryRequest: () => true },
      [resolve("app/server-permissions.ts")]: { hasPermission: async () => true },
    })("app/api/road-closures/route.ts");
    const url = "http://localhost/api/road-closures";
    const path = [{ lat: 41.818, lng: -87.774 }, { lat: 41.819, lng: -87.774 }];
    const create = (detourPoint) => route.POST(new Request(url, { method: "POST", body: JSON.stringify({ action: "create", roadName: "New fixture", detourPoint, path }) }));
    const result = await create(null);
    assert.equal(result.status, 200, await result.clone().text());
    assert.equal((await create({ lat: null, lng: -87.77 })).status, 400);
    const saved = (await (await route.GET(new Request(url))).json()).closures;
    const newClosure = saved.find(row => row.roadName === "New fixture");
    assert.deepEqual(newClosure.path, path);
    assert.equal(newClosure.detourPoint, null);
    assert.deepEqual(saved.find(row => row.id === "existing").detourPoint, { lat: 41.81, lng: -87.77 });
    const reopened = await route.POST(new Request(url, { method: "POST", body: JSON.stringify({ action: "clear", id: newClosure.id, clearNote: "Fixture reopened" }) }));
    assert.equal(reopened.status, 200, await reopened.clone().text());
    const history = (await reopened.json()).closures.find(row => row.id === newClosure.id);
    assert.equal(history.status, "cleared");
    assert.equal(history.clearNote, "Fixture reopened");
    assert.deepEqual(history.path, path);
    await assert.rejects(pg.exec("UPDATE road_closures SET detour_latitude=NULL WHERE id='existing'"), /bypass_coordinates_pair/);
    await pg.exec("GRANT USAGE ON SCHEMA firehouse TO authenticated; SET ROLE authenticated");
    assert.equal((await pg.query("SELECT count(*)::int AS count FROM road_closures")).rows[0].count, 0);
  } finally {
    await pg.close();
  }
});

test("guided map supports road lookup and movement while tracing", () => {
  assert.match(api, /action === "locate"/);
  assert.match(api, /maps\.googleapis\.com\/maps\/api\/geocode/);
  assert.match(page, /Find on map/);
  assert.match(page, /Use current location/);
  assert.match(page, /Recenter map on Stickney/);
  assert.doesNotMatch(page, />Center Stickney</);
  assert.match(page, /onPointerMove/);
  assert.match(page, /drag to move/);
  assert.doesNotMatch(page, /window\.prompt/);
});

test("reopening preserves history instead of deleting the record", () => {
  assert.match(api, /UPDATE road_closures SET status='cleared'/);
  assert.doesNotMatch(api, /DELETE FROM road_closures/);
});

test("Live Operations shows active road closure and detour", () => {
  assert.match(board, /ROAD OUT OF SERVICE/);
  assert.match(board, /OPEN DETOUR/);
  assert.match(board, /waypoints=/);
});

test("road closures have a field navigation entry", async () => {
  assert.match(await readFile(new URL("../app/portal-menu-items.ts", import.meta.url), "utf8"), /label: "Road Closures", page: "Road Closures"/);
});

test("Supabase road closure table is protected and explicitly granted", () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /has_department_access/);
  assert.match(migration, /grant select, insert, update/i);
});
