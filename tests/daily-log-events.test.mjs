import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fixture } from "./helpers/ao-dst-db.mjs";
import { trainingModules } from "./helpers/training-modules.mjs";
import { occurrences, draftFor } from "../app/log-events.ts";
import { shiftEvents } from "../app/log-shift-plan.ts";
const d = {
  date: "2032-12-14",
  title: "Test event",
  body: "Training room",
  first: "morning",
  last: "morning",
  from: "10:30",
  to: "12:00",
  repeat: "once",
  count: 1,
};
test("daily and weekly events use local days, obey overnight boundaries and reject ambiguous times", () => {
  const days = occurrences({
    ...d,
    date: "2026-03-07",
    repeat: "daily",
    count: 2,
  });
  assert.deepEqual(
    days.map((e) => e.startsAt),
    ["2026-03-07T16:30:00.000Z", "2026-03-08T15:30:00.000Z"],
  );
  const spans = occurrences({ ...d, last: "afternoon", to: "13:00" });
  for (const key of ["morning", "afternoon"])
    assert.equal(shiftEvents(spans, d.date, key).length, 1);
  assert.equal(shiftEvents(spans, d.date, "overnight").length, 0);
  const night = {
    ...d,
    first: "overnight",
    last: "overnight",
    from: "01:30",
    to: "06:00",
  };
  const [one] = occurrences(night);
  assert.deepEqual(draftFor({ ...night, ...one }), night);
  assert.throws(() => occurrences({ ...night, date: "2026-10-31" }));
  assert.throws(() => occurrences({ ...d, repeat: "daily", count: 53 }));
  assert.throws(() => occurrences({ ...d, to: "13:00" }));
  assert.throws(() => occurrences({ ...d, first: "overnight" }));
});
test("scoped admin calendar saves in one transaction, preserves history, protects newer versions and does not touch payroll", async () => {
  const f = await fixture(d.date);
  try {
    await f.pg.exec(`SET search_path=firehouse;
 CREATE TABLE chief_board_items(id text PRIMARY KEY,item_type text,title text,body text,event_date text,starts_at text,ends_at text,invite_status text,active int,created_by text,created_at text,updated_at text);
 CREATE UNIQUE INDEX event_rev ON record_revisions(record_type,record_id,revision_number);`);
    const permission = new Set([
      "daily_log.view",
      "daily_log.manage",
      "settings.manage",
    ]);
    const api = trainingModules({
      [resolve("db/bootstrap.ts")]: { ensureDatabase: async () => f.db },
      [resolve("app/server-permissions.ts")]: {
        hasPermission: async (req, db, k) => permission.has(k),
      },
    })("app/api/logbook/events/route.ts");
    const host = "https://fixture.invalid",
      url = host + "/api/logbook/events";
    const headers = {
      "oai-authenticated-user-email": "test@example.test",
      origin: host,
    };
    const post = (body, origin = host) =>
      api.POST(
        new Request(url, {
          method: "POST",
          headers: { ...headers, origin },
          body: JSON.stringify(body),
        }),
      );
    const get = () => api.GET(new Request(url, { headers }));
    const list = async () => (await (await get()).json()).events;
    const payroll = async () =>
      (await f.pg.query("SELECT * FROM firehouse.time_entries ORDER BY id"))
        .rows;
    const baseline = await payroll();
    const payload = {
      action: "add",
      requestId: crypto.randomUUID(),
      draft: { ...d, count: 3, repeat: "weekly" },
    };
    assert.equal((await post(payload, "https://other.invalid")).status, 403);
    for (const key of [...permission]) {
      permission.delete(key);
      assert.equal((await post(payload)).status, 403);
      assert.equal((await get()).status, 403);
      permission.add(key);
    }
    assert.equal(
      (await post({ ...payload, draft: { ...d, date: "2020-01-01" } })).status,
      400,
    );
    assert.equal((await post(payload)).status, 200);
    assert.equal((await post(payload)).status, 200);
    assert.equal((await post({ ...payload, draft: d })).status, 409);
    const rows = await list();
    assert.equal(rows.length, 3);
    assert(rows.every((r) => r.source === "board-only"));
    const { id, version } = rows[0];
    const edit = {
      action: "edit",
      id,
      version,
      requestId: crypto.randomUUID(),
      draft: { ...d, title: "Revised training", date: "2032-12-15" },
    };
    assert.equal((await post(edit)).status, 200);
    assert.equal((await post(edit)).status, 200);
    assert.equal(
      (await post({ ...edit, requestId: crypto.randomUUID() })).status,
      409,
    );
    const next = (await list())[0];
    assert.equal(next.title, "Revised training");
    assert.equal(next.id, id);
    const cancel = {
      id,
      version: next.version,
      requestId: crypto.randomUUID(),
      action: "cancel",
    };
    assert.equal((await post(cancel)).status, 200);
    assert.equal((await post(cancel)).status, 200);
    assert.equal((await list()).length, 2);
    const count = async (table) =>
      (await f.pg.query("SELECT count(*)::int n FROM firehouse." + table))
        .rows[0].n;
    assert.equal(await count("record_revisions"), 5);
    assert.equal(await count("chief_board_items"), 3);
    assert.deepEqual(await payroll(), baseline);
    await f.pg.exec(
      "UPDATE firehouse.chief_board_items SET invite_status='sent' WHERE active=1",
    );
    assert.equal(
      (
        await post({
          ...cancel,
          requestId: crypto.randomUUID(),
          id: rows[1].id,
          version: rows[1].version,
        })
      ).status,
      409,
    );
    await f.pg.exec(
      "ALTER TABLE firehouse.chief_board_items ADD CONSTRAINT simulated_failure CHECK (event_date <> '2033-01-08')",
    );
    assert.equal(
      (
        await post({
          ...payload,
          requestId: crypto.randomUUID(),
          draft: { ...payload.draft, date: "2033-01-01" },
        })
      ).status,
      503,
    );
    assert.equal(await count("chief_board_items"), 3);
    assert.equal(await count("record_revisions"), 5);
  } finally {
    await f.pg.close();
  }
});
