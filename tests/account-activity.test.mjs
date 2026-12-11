import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { canViewAccountActivity } from "../app/account-activity-access.ts";
import { resolveEmployeePermissions } from "../app/permissions.ts";

function load(path, modules) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, Buffer, URL, Response,
    process: { env: { FIREHOUSE_DATABASE_SECRET: "fixture" } },
    require(name) { assert.ok(name in modules, name); return modules[name]; },
  });
  return exports;
}

const department = { id: "10000000-0000-4000-8000-000000000001", isolated: false };
const otherDepartment = { id: "10000000-0000-4000-8000-000000000002", isolated: false };
const user = { id: "20000000-0000-4000-8000-000000000001", email: "drop+crew@example.invalid" };
const required = ["settings.manage", "system_health.view", "account_activity.view"];

test("account activity is individually granted and obeys revocation for administrators", () => {
  const chief = { rank: "Chief", isAdmin: 0 };
  const rankGrant = [{ permissionKey: "account_activity.view", allowed: 1 }];
  const override = effect => [{ permissionKey: "account_activity.view", effect }];
  assert.equal(canViewAccountActivity(resolveEmployeePermissions(chief, rankGrant, [])), false);
  assert.equal(canViewAccountActivity(resolveEmployeePermissions(chief, [], override("allow"))), true);
  assert.equal(canViewAccountActivity(resolveEmployeePermissions({ ...chief, isAdmin: 1 }, [], override("deny"))), false);
  assert.equal(canViewAccountActivity(resolveEmployeePermissions({ rank: "Firefighter", isAdmin: 0 }, [], override("allow"))), false);
});

test("the account activity API denies direct access before reading private history", async () => {
  let permissions = [];
  let scope = department;
  let reads = 0;
  const { GET } = load("../app/api/account-activity/route.ts", {
    "../../../db/bootstrap": { ensureDatabase: async () => ({}) },
    "../../account-activity-access": { canViewAccountActivity },
    "../../department-portal": { getPortalDepartment: async () => scope },
    "../../server-permissions": { permissionsForEmail: async () => permissions },
    "../../account-activity-server": {
      readAccountActivity: async verifiedDepartment => {
        assert.equal(verifiedDepartment, department);
        reads += 1;
        return { entries: [], nextBefore: null };
      },
    },
  });
  const url = "https://portal.test/api/account-activity?department=" + otherDepartment.id;
  const request = (suffix = "") => new Request(url + suffix, {
    headers: { "oai-authenticated-user-email": "fixture@example.invalid" },
  });
  assert.equal((await GET(new Request(url))).status, 401);
  for (const missing of required) {
    permissions = required.filter(permission => permission !== missing);
    assert.equal((await GET(request())).status, 403);
  }
  permissions = required;
  scope = { ...otherDepartment, isolated: true };
  assert.equal((await GET(request())).status, 403);
  scope = department;
  assert.equal((await GET(request("&before=9223372036854775808"))).status, 400);
  assert.equal(reads, 0);
  const response = await GET(request());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /private, no-store/);
  assert.equal(reads, 1);
});

test("the migrated store pages within one department and denies direct client grants", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA firehouse;
      GRANT USAGE ON SCHEMA firehouse TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA firehouse GRANT SELECT, INSERT ON TABLES TO anon, authenticated, service_role;
      CREATE TABLE public.departments(id uuid PRIMARY KEY);
      INSERT INTO public.departments VALUES ('${department.id}'), ('${otherDepartment.id}');
    `);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261211213021_add_portal_account_activity.sql", import.meta.url), "utf8"));
    const { recordAccountActivity, readAccountActivity } = load("../app/account-activity-server.ts", {
      "../db/postgres-adapter": { createPostgresD1Adapter: () => ({
        prepare(text) {
          let parameter = 0;
          const sql = text.replaceAll("?", () => "$" + ++parameter).replace("portal_account_activity", "firehouse.portal_account_activity");
          return { bind: (...values) => ({
            run: () => db.query(sql, values),
            all: async () => ({ results: (await db.query(sql, values)).rows }),
          }) };
        },
      }) },
      "./department-portal": { getPortalDepartment: async () => department },
      "./supabase-system": {},
    });
    await recordAccountActivity(user, "sign_in");
    await recordAccountActivity({ ...user, email: "other@example.invalid" }, "pin_setup", otherDepartment);
    await db.query(`
      INSERT INTO firehouse.portal_account_activity(department_id, account_user_id, account_email, kind)
      SELECT $1::uuid, $2::uuid, $3, 'pin_unlock' FROM generate_series(1, 50)
    `, [department.id, user.id, user.email]);
    const newest = await readAccountActivity(department, null);
    assert.equal(newest.entries.length, 50);
    assert.ok(newest.entries.every(entry => entry.email === user.email && entry.kind === "pin_unlock"));
    const older = await readAccountActivity(department, newest.nextBefore);
    assert.equal(older.entries.length, 1);
    assert.equal(older.entries[0].kind, "sign_in");
    assert.ok(Number.isFinite(Date.parse(older.entries[0].occurredAt)));
    assert.equal(older.nextBefore, null);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(db.query("SELECT account_email FROM firehouse.portal_account_activity"), { code: "42501" });
      await db.exec("RESET ROLE");
    }
  } finally {
    await db.close();
  }
});
