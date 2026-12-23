import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
const migration = fs.readFileSync(
  new URL(
    "../supabase/migrations/20261216195741_crew_groups_notifications.sql",
    import.meta.url,
  ),
  "utf8",
);
const dept = "10000000-0000-4000-8000-000000000001",
  other = "10000000-0000-4000-8000-000000000002",
  user = "20000000-0000-4000-8000-000000000001",
  rig = "30000000-0000-4000-8000-000000000001",
  equipment = "40000000-0000-4000-8000-000000000001",
  order = "50000000-0000-4000-8000-000000000001";
const encoded = (j) => Buffer.from(JSON.stringify(j)).toString("base64");
async function fixture() {
  const pg = new PGlite();
  await pg.exec(`
 create role anon;create role authenticated;create schema firehouse;create schema auth;
 create table public.departments(id uuid primary key,slug text);insert into public.departments values('${dept}','stickney-fire-department'),('${other}','other');
 create table firehouse.pay_scales(id text primary key,label text);insert into firehouse.pay_scales values('ff','Firefighter');
 create table firehouse.employees(id text primary key,name text,active int,pay_scale_id text);insert into firehouse.employees values('a','Fixture A',1,'ff'),('b','Fixture B',1,'ff'),('ended','Fixture Ended',0,'ff');
 create table firehouse.employee_profiles(employee_id text primary key,email text,start_date text,end_date text,is_admin int);
 insert into firehouse.employee_profiles values('a','a@fixture.invalid','','',0),('b','b@fixture.invalid','','',0);
 create table firehouse.employee_permission_overrides(employee_id text,permission_key text,effect text);
 create table firehouse.rank_permissions(rank text,permission_key text,allowed int);
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 insert into auth.users values('${user}','a@fixture.invalid',now(),null,null);
 create table public.department_memberships(department_id uuid,user_id uuid,status text);insert into public.department_memberships values('${dept}','${user}','active');
 create table public.platform_owners(email text);
 create function firehouse.employee_id_for_login(p_email text) returns text language sql as $$select employee_id from firehouse.employee_profiles where email=p_email$$;
 create table firehouse.push_subscriptions(id text primary key,user_id text,department_id text,active int,endpoint text,p256dh text,auth text,updated_at text);
 insert into firehouse.push_subscriptions values('device','${user}','${dept}',1,'https://fixture.invalid/push','fixture-key','fixture-auth',now()::text);
 create table public.inventory_apparatus_profiles(id uuid primary key,department_id uuid,name text);insert into public.inventory_apparatus_profiles values('${rig}','${dept}','Fixture engine');
 create table public.inventory_equipment(id uuid primary key,department_id uuid,apparatus_id uuid,compartment_id uuid,name text,equipment_category text,check_types text[],scba_asset_kind text,retired_at timestamptz,retired_by text,retirement_reason text,service_status text default 'in_service',service_notes text,updated_at timestamptz default now(),quantity_required int default 1,parent_equipment_id uuid,expiration_date date,hydro_due_date date,last_serviced_date date,service_interval_months int);
 insert into public.inventory_equipment(id,department_id,apparatus_id,name,equipment_category,check_types) values('${equipment}','${dept}','${rig}','Fixture radio','equipment','{inventory}');
 create table public.inventory_work_orders(id uuid primary key,department_id uuid,apparatus_id uuid,equipment_id uuid,stock_item_id uuid,summary text,status text default 'new',due_at timestamptz,opened_at timestamptz default now(),closed_at timestamptz,closed_by text,linked_exception_id uuid,service_type text default 'repair',crew_log jsonb,verification text,resolution_notes text,assigned_employee_ids text[]);
 create table public.inventory_readiness_exceptions(id uuid primary key,department_id uuid,equipment_id uuid,result text,notes text,status text,issue_categories text[],out_of_service boolean);
 create table public.inventory_checks(id uuid primary key,department_id uuid,apparatus_id uuid,check_type text,status text,completed_at timestamptz);
 create table public.inventory_check_items(id uuid primary key,department_id uuid,check_id uuid,equipment_id uuid);
 create table public.inventory_scba_check_entries(id uuid primary key,department_id uuid,equipment_id uuid,result text,notes text);
 create table public.inventory_inspection_schedules(department_id uuid,apparatus_id uuid,check_type text,active boolean,day_of_week int,end_time time);
 create table public.inventory_transactions(id uuid primary key,department_id uuid,reason text,transaction_type text);
 create table public.inventory_stock_items(id uuid primary key,department_id uuid,name text);
 `);
  const verification = fs.readFileSync(
    new URL(
      "../supabase/migrations/20261213192904_inventory_rig_workspace.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await pg.exec(
    verification.slice(
      verification.indexOf(
        "create function public.inventory_queue_verification",
      ),
      verification.indexOf("-- A reassignment"),
    ),
  );
  await pg.exec(migration);
  await pg.exec(`
    create table public.inventory_compartments(id uuid primary key,department_id uuid,label text);
    alter table public.inventory_equipment add asset_number text, add serial_number text, add sku text, add barcode text;
    alter table public.inventory_stock_items add sku text, add barcode text;
    alter table public.inventory_scba_check_entries add check_id uuid;
    alter table public.inventory_transactions add stock_item_id uuid;
  `);
  await pg.exec(
    fs.readFileSync(
      new URL(
        "../supabase/migrations/20261216213400_inventory_group_routing.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await pg.exec("alter table public.inventory_equipment add item_type text default 'individual'");
  await pg.exec(fs.readFileSync("supabase/migrations/20261217041715_kit_compartments_and_supplies.sql","utf8"));
  const query = async (sql, args = []) => (await pg.query(sql, args)).rows;
  const save = async (body, manage = true, employee = "a", department = dept) =>
    query("select firehouse.crew_save($1,$2,$3,$4,$5)", [
      department,
      "a@fixture.invalid",
      employee,
      manage,
      encoded(body),
    ]);
  const group = (
    await query("select * from firehouse.crew_groups where name=$1", ["Radios"])
  )[0];
  async function join(
    actions = [
      "progress",
      "scheduled",
      "repaired",
      "replaced",
      "out_of_service",
      "retired",
    ],
  ) {
    await save({
      action: "group",
      id: group.id,
      version: 1,
      name: group.name,
      topics: ["radios"],
      events: ["deficiency", "repair", "inventory", "overdue", "check"],
      actions,
      members: ["a"],
      active: true,
    });
    await query(
      "insert into firehouse.crew_item_routes(department_id,kind,item_id,group_id,changed_by) values($1,'equipment',$2,$3,'fixture')",
      [dept, equipment, group.id],
    );
    await query(
      "update firehouse.crew_group_members set joined_at=now()-interval '1 minute'",
    );
  }
  async function work() {
    await query(
      `insert into public.inventory_work_orders(id,department_id,apparatus_id,equipment_id,summary) values($1,$2,$3,$4,'Fixture failed radio')`,
      [order, dept, rig, equipment],
    );
    return (
      await query(
        "select md5(to_jsonb(w)::text) version from public.inventory_work_orders w",
      )
    )[0].version;
  }
  const update = async (body) =>
    query("select firehouse.crew_update_work($1,$2,$3,false,$4)", [
      dept,
      "a@fixture.invalid",
      "a",
      encoded(body),
    ]);
  return { pg, query, save, group, join, work, update };
}

test("migration creates requested empty groups and no operational or notification fixtures", async () => {
  const f = await fixture();
  try {
    assert.equal(
      (await f.query("select count(*)::int n from firehouse.crew_groups"))[0].n,
      6,
    );
    for (const table of [
      "crew_group_members",
      "crew_events",
      "crew_deliveries",
    ])
      assert.equal(
        (await f.query(`select count(*)::int n from firehouse.${table}`))[0].n,
        0,
      );
    assert.equal(
      (
        await f.query(
          "select has_table_privilege('authenticated','firehouse.crew_groups','SELECT') allowed",
        )
      )[0].allowed,
      false,
    );
    assert.equal(
      (
        await f.query(
          "select has_function_privilege('authenticated','firehouse.crew_save(uuid,text,text,boolean,text)','EXECUTE') allowed",
        )
      )[0].allowed,
      false,
    );
  } finally {
    await f.pg.close();
  }
});
test("group edits require admin, current members, correct department and saved version", async () => {
  const f = await fixture();
  try {
    const body = {
      action: "group",
      id: f.group.id,
      version: 1,
      name: "Radio team",
      topics: ["radios"],
      events: ["repair"],
      actions: ["progress"],
      members: ["a"],
      active: true,
    };
    await assert.rejects(f.save(body, false));
    await assert.rejects(f.save({ ...body, members: ["ended"] }));
    await assert.rejects(f.save(body, true, "a", other));
    await f.save(body);
    await assert.rejects(f.save({ ...body, members: ["b"] }));
    assert.deepEqual(
      (
        await f.query("select employee_id from firehouse.crew_group_members")
      ).map((r) => r.employee_id),
      ["a"],
    );
  } finally {
    await f.pg.close();
  }
});
test("group-scoped repair updates are idempotent, optimistic, and preserve crew verification", async () => {
  const f = await fixture();
  try {
    await f.join(["progress", "repaired"]);
    const version = await f.work();
    const body = {
      id: order,
      version,
      requestId: crypto.randomUUID(),
      op: "repaired",
      note: "Fixture repaired",
    };
    await f.update(body);
    await f.update(body);
    const row = (
      await f.query(
        "select status,verification,jsonb_array_length(crew_log) n from public.inventory_work_orders",
      )
    )[0];
    assert.deepEqual(row, {
      status: "completed",
      verification: "pending",
      n: 1,
    });
    await assert.rejects(f.update({ ...body, note: "Different input" }));
    assert.equal(
      (
        await f.query("select service_status from public.inventory_equipment")
      )[0].service_status,
      "in_service",
    );
  } finally {
    await f.pg.close();
  }
});
test("unassigned and disallowed group actions cannot change a write-up or inventory", async () => {
  const f = await fixture();
  try {
    await f.join(["progress"]);
    const version = await f.work();
    await assert.rejects(
      f.update({
        id: order,
        version,
        requestId: crypto.randomUUID(),
        op: "retired",
        note: "Fixture",
      }),
    );
    await f.query("delete from firehouse.crew_group_members");
    await assert.rejects(
      f.update({
        id: order,
        version,
        requestId: crypto.randomUUID(),
        op: "progress",
        note: "Fixture",
      }),
    );
    assert.equal(
      (await f.query("select retired_at from public.inventory_equipment"))[0]
        .retired_at,
      null,
    );
    assert.equal(
      (await f.query("select crew_log from public.inventory_work_orders"))[0]
        .crew_log,
      null,
    );
  } finally {
    await f.pg.close();
  }
});
test("atomic event capture routes checks, deficiencies, inventory and repairs without replaying old data", async () => {
  const f = await fixture();
  try {
    await f.join();
    await f.work();
    await f.query(
      "update public.inventory_equipment set service_status=$1 where id=$2",
      ["out_of_service", equipment],
    );
    await f.query(
      `insert into public.inventory_readiness_exceptions values(gen_random_uuid(),$1,$2,'failed','Fixture deficiency','open','{equipment}',true)`,
      [dept, equipment],
    );
    const check = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_checks values($1,$2,$3,$4,$5,null)",
      [check, dept, rig, "inventory", "in_progress"],
    );
    await f.query(
      "insert into public.inventory_check_items values(gen_random_uuid(),$1,$2,$3)",
      [dept, check, equipment],
    );
    await f.query(
      "update public.inventory_checks set status='completed',completed_at=now() where id=$1",
      [check],
    );
    assert.deepEqual(
      (
        await f.query("select kind from firehouse.crew_events order by kind")
      ).map((r) => r.kind),
      ["check", "deficiency", "inventory", "repair"],
    );
    await f.query(
      "update public.inventory_checks set completed_at=now() where id=$1",
      [check],
    );
    assert.equal(
      (await f.query("select count(*)::int n from firehouse.crew_events"))[0].n,
      4,
    );
  } finally {
    await f.pg.close();
  }
});
test("overlapping groups deduplicate recipients and email requires personal opt-in", async () => {
  const f = await fixture();
  try {
    await f.join();
    const second = (
      await f.query(
        "select * from firehouse.crew_groups where name='Tool maintenance'",
      )
    )[0];
    await f.save({
      action: "group",
      id: second.id,
      version: 1,
      name: second.name,
      topics: ["radios"],
      events: ["repair"],
      actions: [],
      members: ["a"],
      active: true,
    });
    await f.query("delete from firehouse.crew_item_routes");
    await f.work();
    await f.query("select firehouse.crew_enqueue()");
    await f.query("select firehouse.crew_enqueue()");
    const jobs = await f.query("select channel from firehouse.crew_deliveries");
    assert.deepEqual(jobs, [{ channel: "push" }]);
    await f.save(
      {
        action: "preference",
        id: f.group.id,
        events: ["repair"],
        push: true,
        email: true,
      },
      false,
    );
    await f.query("select firehouse.crew_enqueue()");
    assert.equal(
      (
        await f.query(
          "select count(*)::int n from firehouse.crew_deliveries where channel='email'",
        )
      )[0].n,
      1,
    );
    const ready = await f.query("select firehouse.crew_claim(false,true) job");
    assert.equal(ready.length, 1);
    assert.equal(ready[0].job.channel, "push");
  } finally {
    await f.pg.close();
  }
});
test("a removed member, withdrawn preference, ended employee or disabled device is rechecked before delivery", async () => {
  for (const change of [
    "delete from firehouse.crew_group_members",
    "update firehouse.employees set active=0 where id='a'",
    "update firehouse.push_subscriptions set active=0",
    "insert into firehouse.employee_permission_overrides values('a','inventory.view','deny')",
  ]) {
    const f = await fixture();
    try {
      await f.join();
      await f.work();
      await f.query("select firehouse.crew_enqueue()");
      await f.query(change);
      assert.equal(
        (await f.query("select firehouse.crew_claim(true,true) job")).length,
        0,
      );
      assert.equal(
        (await f.query("select state from firehouse.crew_deliveries"))[0].state,
        "discarded",
      );
    } finally {
      await f.pg.close();
    }
  }
});
test("delivery completion requires the current lease and a failed send remains retryable", async () => {
  const f = await fixture();
  try {
    await f.join();
    await f.work();
    await f.query("select firehouse.crew_enqueue()");
    const job = (
      await f.query("select firehouse.crew_claim(false,true) job")
    )[0].job;
    await f.query("select firehouse.crew_finish($1)", [
      encoded([{ id: job.id, lease: crypto.randomUUID(), status: 201 }]),
    ]);
    assert.equal(
      (await f.query("select state from firehouse.crew_deliveries"))[0].state,
      "leased",
    );
    await f.query("select firehouse.crew_finish($1)", [
      encoded([{ id: job.id, lease: job.lease, status: 503 }]),
    ]);
    assert.equal(
      (await f.query("select state from firehouse.crew_deliveries"))[0].state,
      "pending",
    );
  } finally {
    await f.pg.close();
  }
});
test("past-due work produces one daily digest and never changes the work record", async () => {
  const f = await fixture();
  try {
    await f.join();
    await f.work();
    await f.query(
      "update public.inventory_work_orders set due_at=now()-interval '1 day'",
    );
    const before = await f.query(
      "select to_jsonb(w) original from public.inventory_work_orders w",
    );
    await f.query("select firehouse.crew_plan_overdue()");
    await f.query("select firehouse.crew_plan_overdue()");
    assert.equal(
      (
        await f.query(
          "select count(*)::int n from firehouse.crew_events where kind='overdue'",
        )
      )[0].n,
      1,
    );
    assert.deepEqual(
      await f.query(
        "select to_jsonb(w) original from public.inventory_work_orders w",
      ),
      before,
    );
  } finally {
    await f.pg.close();
  }
});
test("worker never turns exceptions or unconfirmed receipts into accepted delivery", async () => {
  const source = fs.readFileSync(
      new URL("../app/crew-notifications.ts", import.meta.url),
      "utf8",
    ),
    ast = ts.createSourceFile(
      "worker.ts",
      source,
      ts.ScriptTarget.Latest,
      true,
    ),
    fn = ast.statements
      .find(
        (s) => ts.isFunctionDeclaration(s) && s.name?.text === "drainCrewJobs",
      )
      .getText(ast);
  const mod = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(fn, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    { module: mod, exports: mod.exports },
  );
  const outcomes = await mod.exports.drainCrewJobs(
    [
      { id: "one", lease: "lease" },
      { id: "two", lease: "lease" },
    ],
    async (job) => {
      if (job.id === "one") throw Error("Unconfirmed");
      return 201;
    },
  );
  assert.equal(outcomes[0].status, 0);
  assert.equal(outcomes[1].status, 201);
});

test("SCBA entries notify only failures and corrections, including checks started blank", async () => {
  const f = await fixture();
  try {
    const entry = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_scba_check_entries(id,department_id,equipment_id) values($1,$2,$3)",
      [entry, dept, equipment],
    );
    assert.equal(
      (await f.query("select * from firehouse.crew_events")).length,
      0,
    );
    await f.query(
      "update public.inventory_scba_check_entries set result='failed',notes='Fixture pressure issue' where id=$1",
      [entry],
    );
    await f.query(
      "update public.inventory_scba_check_entries set result='passed' where id=$1",
      [entry],
    );
    const events = await f.query(
      "select kind,topics from firehouse.crew_events order by kind",
    );
    assert.deepEqual(events, [
      { kind: "deficiency", topics: ["airpacks"] },
      { kind: "repair", topics: ["airpacks"] },
    ]);
  } finally {
    await f.pg.close();
  }
});

test("scheduled repairs retain the date; saved replacements preserve originals and crew verification", async () => {
  const f = await fixture();
  try {
    await f.join();
    let version = await f.work();
    const scheduledAt = new Date(Date.now() + 86400000).toISOString();
    await f.update({
      id: order,
      version,
      requestId: crypto.randomUUID(),
      op: "scheduled",
      scheduledAt,
      note: "Fixture appointment",
    });
    const scheduled = (
      await f.query(
        "select status,due_at,md5(to_jsonb(w)::text) version from public.inventory_work_orders w",
      )
    )[0];
    assert.equal(scheduled.status, "in_progress");
    assert.equal(new Date(scheduled.due_at).toISOString(), scheduledAt);
    const replacement = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_equipment(id,department_id,apparatus_id,name,equipment_category,check_types) values($1,$2,$3,'Fixture spare radio','equipment','{inventory}')",
      [replacement, dept, rig],
    );
    version = scheduled.version;
    await f.update({
      id: order,
      version,
      requestId: crypto.randomUUID(),
      op: "replaced",
      replacement,
      note: "Fixture replacement installed",
    });
    const source = (
      await f.query(
        "select service_status,retired_at from public.inventory_equipment where id=$1",
        [equipment],
      )
    )[0];
    assert.equal(source.service_status, "out_of_service");
    assert.equal(source.retired_at, null);
    const saved = (
      await f.query(
        "select equipment_id,verification,crew_log from public.inventory_work_orders",
      )
    )[0];
    assert.equal(saved.equipment_id, equipment);
    assert.equal(saved.verification, "pending");
    assert.equal(saved.crew_log[1].replacement, replacement);
    assert.equal(
      (
        await f.query("select count(*)::int n from public.inventory_equipment")
      )[0].n,
      2,
    );
  } finally {
    await f.pg.close();
  }
});

test("retirement rejects active container contents and preserves the saved item after removal", async () => {
  const f = await fixture();
  try {
    await f.join();
    const version = await f.work(),
      child = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_equipment(id,department_id,apparatus_id,name,parent_equipment_id) values($1,$2,$3,'Fixture contents',$4)",
      [child, dept, rig, equipment],
    );
    const command = {
      id: order,
      version,
      requestId: crypto.randomUUID(),
      op: "retired",
      note: "Fixture retirement",
    };
    await assert.rejects(f.update(command), /contents/);
    await f.query(
      "update public.inventory_equipment set parent_equipment_id=null where id=$1",
      [child],
    );
    await f.update(command);
    const saved = (
      await f.query(
        "select service_status,retired_at,retirement_reason from public.inventory_equipment where id=$1",
        [equipment],
      )
    )[0];
    assert.equal(saved.service_status, "retired");
    assert.ok(saved.retired_at);
    assert.equal(saved.retirement_reason, command.note);
  } finally {
    await f.pg.close();
  }
});

test("API rejects unauthenticated, cross-origin and unprivileged group writes before database access", async () => {
  const source = fs.readFileSync(
    new URL("../app/api/crew-groups/route.ts", import.meta.url),
    "utf8",
  );
  let session = { ok: false },
    origin = true,
    databases = 0;
  const mod = { exports: {} };
  const imports = {
    "../../lib/inventory-session": {
      verifyInventoryRequest: async () => session,
      sameOriginInventoryRequest: () => origin,
      sessionFailureResponse: () => new Response(null, { status: 401 }),
    },
    "../../../db/bootstrap": {
      ensureDatabase: () => {
        databases++;
        throw Error("Unexpected database access");
      },
    },
    "../../background-database": {
      backgroundDatabase: () => {
        databases++;
        throw Error("Unexpected database access");
      },
    },
    "../../crew-groups-model": {
      crewCommand: {
        safeParse: () => ({ success: true, data: { action: "group" } }),
      },
    },
    "../../crew-notifications": {
      crewDeliveryConfig: () => ({}),
      wakeCrewNotifications: () => {},
    },
  };
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      module: mod,
      exports: mod.exports,
      require: (name) => imports[name],
      Response,
      Buffer,
    },
  );
  const request = () =>
    new Request("https://fixture.invalid/api/crew-groups", {
      method: "POST",
      body: "{}",
    });
  assert.equal((await mod.exports.POST(request())).status, 401);
  session = {
    ok: true,
    context: {
      department: { id: dept },
      user: { email: "a@fixture.invalid" },
      grants: [],
    },
  };
  origin = false;
  assert.equal((await mod.exports.POST(request())).status, 403);
  origin = true;
  assert.equal((await mod.exports.POST(request())).status, 403);
  assert.equal(databases, 0);
});

test("real SQL adapter transports boolean arguments for workspace, saves and notification claims", async () => {
  const f = await fixture();
  function load(relative, imports) {
    const mod = { exports: {} };
    const source = fs.readFileSync(new URL(relative, import.meta.url), "utf8");
    vm.runInNewContext(
      ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      }).outputText,
      {
        module: mod,
        exports: mod.exports,
        require: (name) => {
          if (!(name in imports)) throw Error("Unexpected import: " + name);
          return imports[name];
        },
        Response,
        Buffer,
        TextEncoder,
        URL,
        process: { env: {} },
        console,
      },
    );
    return mod.exports;
  }
  try {
    await installAlertSchema(f);
    await f.pg.exec("set search_path=firehouse,public");
    const literal = load("../db/sql-literal.ts", {});
    const factory = async () => ({
      rpc: async (_name, args) => {
        try {
          const rows = await f.query(args.p_sql);
          return {
            data: args.p_mode === "first" ? rows[0] : rows,
            error: null,
          };
        } catch (error) {
          return { data: null, error: { message: error.message } };
        }
      },
    });
    const adapter = load("../db/postgres-adapter.ts", {
      "../app/supabase-server": { getSupabaseServerClient: factory },
      "./sql-literal": literal,
      "../app/department-portal": {
        getPortalDepartment: async () => ({ id: dept, isolated: false }),
      },
    });
    const db = adapter.createPostgresD1Adapter(
      factory,
      "firehouse_server_sql",
      "fixture-only",
    );
    const model = load("../app/crew-groups-model.ts", {
      zod: await import("zod"),
    });
    const grants = ["employees.manage"];
    const api = load("../app/api/crew-groups/route.ts", {
      "../../locker/store": { memberAlerts: async () => [] },
      "../../lib/inventory-session": {
        verifyInventoryRequest: async () => ({
          ok: true,
          context: {
            department: { id: dept },
            user: { email: "a@fixture.invalid" },
            grants,
          },
        }),
        sameOriginInventoryRequest: () => true,
      },
      "../../../db/bootstrap": {
        ensureDatabase: async () => ({
          prepare: () => ({
            bind: () => ({ first: async () => ({ id: "a" }) }),
          }),
        }),
      },
      "../../background-database": { backgroundDatabase: () => db },
      "../../crew-groups-model": model,
      "../../crew-notifications": {
        crewDeliveryConfig: () => ({ push: true, email: false }),
        wakeCrewNotifications: () => {},
      },
    });
    const response = await api.GET(
      new Request("https://fixture.invalid/api/crew-groups"),
    );
    assert.equal(response.status, 200);
    const workspace = await response.json();
    assert.equal(workspace.groups.length, 6);
    assert.deepEqual(workspace.checkAlerts,[]);
    let allowed=false,origin=false;
    const alerts=load("../app/api/check-alerts/route.ts",{
      "../../lib/inventory-session":{
        verifyInventoryRequest:async()=>({ok:true,context:{department:{id:dept},user:{id:user},grants}}),
        sameOriginInventoryRequest:()=>origin,canMutateInventory:()=>allowed,
      },
      "../../background-database":{backgroundDatabase:()=>db},
      "../../inventory-drug-model":load("../app/inventory-drug-model.ts",{}),
    });
    const url="https://fixture.invalid/api/check-alerts";
    const postAlert=(version,rule)=>alerts.POST(new Request(url,{method:"POST",body:JSON.stringify({scope:"inventory",version,rule,departmentId:rig})}));
    const rule={targets:["signout","board"],missing:true,broken:true,failed:false,expired:false,groupId:null,op:null,level:null};
    assert.equal((await alerts.GET(new Request(url))).status,403);
    allowed=true;
    assert.equal((await postAlert(0,rule)).status,403);
    origin=true;
    assert.equal((await postAlert(0,{...rule,targets:[]})).status,400);
    assert.equal((await postAlert(0,rule)).status,200);
    assert.equal((await postAlert(0,rule)).status,409);
    assert.deepEqual((await (await alerts.GET(new Request(url))).json()).defaults.inventory.rule,rule);
    const transfer=load("../app/api/check-alerts/repair/route.ts",{
      "../../../lib/inventory-session":{
        verifyInventoryRequest:async()=>({ok:true,context:{department:{id:dept},user:{id:user},grants}}),
        sameOriginInventoryRequest:()=>origin,canMutateInventory:(_,permission)=>permission==="inventory.check"&&allowed,
      },
      "../../../../db/bootstrap":{ensureDatabase:async()=>db},
    });
    const sendRepair=body=>transfer.POST(new Request(url+"/repair",{method:"POST",body:JSON.stringify(body)}));
    const inspection=(await f.query("insert into public.inventory_checks values(gen_random_uuid(),$1,$2,'inventory','in_progress',null) returning id",[dept,rig]))[0].id;
    await f.query("insert into public.inventory_check_items(id,department_id,equipment_id,check_id,result,checked_at) values(gen_random_uuid(),$1,$2,$3,'missing',now())",[dept,equipment,inspection]);
    const source=(await f.query("select firehouse.check_alerts($1,'signout',null) alerts",[dept]))[0].alerts[0].recheck;
    const input={...source,departmentId:other,apparatus:other,equipment:other,note:"Missing · O'Brien; recheck at shift change"};
    allowed=false;
    assert.equal((await sendRepair(input)).status,403);
    allowed=true;origin=false;
    assert.equal((await sendRepair(input)).status,403);
    origin=true;
    assert.equal((await sendRepair({...input,note:"  "})).status,400);
    assert.equal((await sendRepair({...input,row:other})).status,409);
    const created=await sendRepair(input);
    assert.equal(created.status,200);
    const saved=await created.json();
    assert.equal((await (await sendRepair(input)).json()).workOrderId,saved.workOrderId);
    assert.equal((await sendRepair({...input,note:"New note"})).status,409);
    const repair=(await f.query("select * from public.inventory_work_orders where id=$1",[saved.workOrderId]))[0];
    assert.equal(repair.department_id,dept);
    assert.equal(repair.apparatus_id,rig);
    assert.equal(repair.equipment_id,equipment);
    assert.ok(repair.details.includes(input.note));
    assert.equal((await postAlert(1,null)).status,200);
    assert.ok(workspace.employees.find((e) => e.id === "a").eligible);
    assert.ok(workspace.employees.find((e) => e.id === "a").device);
    assert.equal(workspace.employees.find((e) => e.id === "b").eligible, false);
    const assignment = () =>
      api.POST(
        new Request("https://fixture.invalid/api/crew-groups", {
          method: "POST",
          body: JSON.stringify({
            action: "assign",
            requestId: crypto.randomUUID(),
            groupId: f.group.id,
            groupVersion: 1,
            items: workspace.routes,
          }),
        }),
      );
    assert.equal((await assignment()).status, 403);
    grants.push("inventory.setup.manage");
    assert.equal((await assignment()).status, 200);
    assert.equal((await assignment()).status, 409);
    await f.query("delete from firehouse.crew_item_routes");
    await f.join();
    const post = await api.POST(
      new Request("https://fixture.invalid/api/crew-groups", {
        method: "POST",
        body: JSON.stringify({
          action: "preference",
          id: f.group.id,
          version: 0,
          events: ["repair"],
          push: true,
          email: false,
        }),
      }),
    );
    assert.equal(post.status, 200);
    const worker = load("../app/crew-notifications.ts", {
      "server-only": {},
      "next/server": { after: () => {} },
      "./background-database": { backgroundDatabase: () => db },
      "./cad-push": { webPushPublicConfig: () => ({ configured: false }) },
    });
    const result = await worker.runCrewNotifications();
    assert.equal(result.accepted, 0);
    assert.equal(result.failed, 0);
  } finally {
    await f.pg.close();
  }
});

test("a member can choose email only, then opt out before queued delivery", async () => {
  const f = await fixture();
  try {
    await f.join();
    await f.save(
      {
        action: "preference",
        id: f.group.id,
        version: 0,
        events: ["repair"],
        push: false,
        email: true,
      },
      false,
    );
    await f.work();
    await f.query("select firehouse.crew_enqueue()");
    assert.deepEqual(
      await f.query("select channel from firehouse.crew_deliveries"),
      [{ channel: "email" }],
    );
    await f.save(
      {
        action: "preference",
        id: f.group.id,
        version: 1,
        events: ["repair"],
        push: false,
        email: false,
      },
      false,
    );
    assert.equal(
      (await f.query("select firehouse.crew_claim(true,true) job")).length,
      0,
    );
    assert.equal(
      (await f.query("select state from firehouse.crew_deliveries"))[0].state,
      "discarded",
    );
  } finally {
    await f.pg.close();
  }
});

test("Stickney automatic ownership handles medical terms, RIT packs, radios, vehicle and tools with one match", async () => {
  const f = await fixture();
  try {
    for (const [
      name,
      expected,
      category = "equipment",
      checks = [],
      place = "",
    ] of [
      ["radio", "radios"],
      ["Portable radios - charged and on channel 1", "radios"],
      ["Radiator", "tools"],
      ["Air pack", "airpacks"],
      ["R.I.T. bag - wire cutters", "airpacks"],
      ["RIT PACK", "airpacks"],
      ["RIT-PAK", "airpacks"],
      ["Spare", "airpacks", "equipment", [], "R.I.T. Bag"],
      ["Jump bag - O2", "ems"],
      ["Suction catheters", "ems"],
      ["Handheld suction", "ems"],
      ["Hard suction spanner", "tools"],
      ["10 foot hard suction", "tools"],
      ["Needle nose pliers", "tools"],
      ["21g needle", "ems"],
      ["AED pads", "ems"],
      ["Adult BVM", "ems"],
      ["Spare", "ems", "equipment", ["drug"]],
      ["Cot battery charged", "ems"],
      ["Oil", "vehicle", "vehicle"],
      ["Saw", "tools"],
      ["Spare gloves", "ems", "equipment", [], "Jump Bag"],
      ["Pump", "tools"],
      ["SCBA", "airpacks"],
      ["Blank", "tools"],
      ["Gear", "tools"],
    ]) {
      const r = await f.query(
        "select firehouse.crew_item_topic(lower($1),lower($2),$3,false,$4,'{}') topic",
        [name, place, category, checks],
      );
      assert.equal(r[0].topic, expected, name);
    }
  } finally {
    await f.pg.close();
  }
});
test("batch routes reject stale, foreign, duplicate and retired items, replay safely, preserve history and restore automatic rules", async () => {
  const f = await fixture();
  try {
    const list = () =>
      f.query("select * from firehouse.crew_route_list($1)", [dept]);
    const assign = (b, manage = true, d = dept) =>
      f.query("select firehouse.crew_assign_items($1,'actor','a',$2,$3)", [
        d,
        manage,
        encoded(b),
      ]);
    const stock = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_stock_items(id,department_id,name) values($1,$2,'AED pads')",
      [stock, dept],
    );
    const items = await list(),
      groupId = (
        await f.query("select id from firehouse.crew_groups where name='Gear'")
      )[0].id;
    const body = {
      action: "assign",
      groupId,
      groupVersion: 1,
      items,
      requestId: crypto.randomUUID(),
    };
    assert.equal(items.length, 2);
    assert.deepEqual(items.map((i) => i.topic).sort(), ["ems", "radios"]);
    await assert.rejects(assign(body, false));
    await assert.rejects(assign(body, true, other));
    await assert.rejects(assign({ ...body, groupId: crypto.randomUUID() }));
    await assert.rejects(assign({ ...body, groupVersion: 3 }));
    await assert.rejects(assign({ ...body, items: [items[0], items[0]] }));
    await assert.rejects(
      assign({
        ...body,
        items: [items[0], { ...items[1], version: "invalid" }],
      }),
    );
    assert.equal(
      (await list()).some((i) => i.owner),
      false,
    );
    await assign(body);
    await assign(body);
    assert.equal(
      (await list()).every((i) => i.topic === "group:" + groupId),
      true,
    );
    await assert.rejects(assign({ ...body, requestId: crypto.randomUUID() }));
    await assert.rejects(assign({ ...body, groupId: null }));
    assert.equal(
      (await f.query("select * from firehouse.crew_action_receipts")).length,
      1,
    );
    await assign({
      ...body,
      items: await list(),
      groupId: null,
      requestId: crypto.randomUUID(),
    });
    assert.deepEqual((await list()).map((i) => i.topic).sort(), [
      "ems",
      "radios",
    ]);
    const current = await list();
    await f.query("update public.inventory_equipment set retired_at=now()");
    await assert.rejects(
      assign({ ...body, items: current, requestId: crypto.randomUUID() }),
    );
    assert.equal((await list()).length, 1);
    assert.equal(
      (
        await f.query(
          "select has_table_privilege('authenticated','firehouse.crew_item_routes','SELECT') ok",
        )
      )[0].ok,
      false,
    );
    assert.equal(
      (
        await f.query(
          "select has_function_privilege('anon','firehouse.crew_assign_items(uuid,text,text,boolean,text)','EXECUTE') ok",
        )
      )[0].ok,
      false,
    );
  } finally {
    await f.pg.close();
  }
});
test("direct owner alone sees and acts on linked work and receives missing, repair, SCBA, completed check, overdue and return-to-service events", async () => {
  const f = await fixture();
  try {
    await f.join();
    await f.query("update firehouse.crew_groups set topics='{}' where id=$1", [
      f.group.id,
    ]);
    await f.query(
      "insert into firehouse.crew_group_members(department_id,employee_id,group_id) select department_id,'b',id from firehouse.crew_groups where name='Airpacks'",
    );
    await f.query(
      "update public.inventory_equipment set equipment_category='air_pack',service_status='out_of_service'",
    );
    const check = crypto.randomUUID(),
      issue = crypto.randomUUID();
    await f.query(
      "insert into public.inventory_readiness_exceptions(id,department_id,equipment_id,result,notes,status,issue_categories) values($1,$2,$3,'missing','Fixture','open','{air_pack}')",
      [issue, dept, equipment],
    );
    await f.query(
      "insert into public.inventory_work_orders(id,department_id,apparatus_id,linked_exception_id,summary,due_at) values($1,$2,$3,$4,'Fixture',now()-interval '1 day')",
      [order, dept, rig, issue],
    );
    await f.query(
      "insert into public.inventory_scba_check_entries(id,department_id,check_id,equipment_id,result) values(gen_random_uuid(),$1,$2,$3,'failed')",
      [dept, check, equipment],
    );
    await f.query(
      "insert into public.inventory_checks(id,department_id,apparatus_id,check_type,status) values($1,$2,$3,'air_pack','completed')",
      [check, dept, rig],
    );
    await f.query(
      "update public.inventory_equipment set service_status='in_service'",
    );
    const workspace = async (employee) =>
      (
        await f.query("select firehouse.crew_workspace($1,$2,false) w", [
          dept,
          employee,
        ])
      )[0].w;
    const a = await workspace("a"),
      b = await workspace("b");
    assert.equal(a.routes, null);
    assert.equal(a.work.length, 1);
    assert.equal(b.work.length, 0);
    const command = {
      id: order,
      op: "progress",
      note: "Fixture",
      version: a.work[0].version,
      requestId: crypto.randomUUID(),
    };
    await assert.rejects(
      f.query("select firehouse.crew_update_work($1,'fixture','b',false,$2)", [
        dept,
        encoded(command),
      ]),
    );
    await f.update(command);
    await f.query("select firehouse.crew_enqueue()");
    const events = await f.query(
      "select kind,topics,title from firehouse.crew_events",
    );
    assert.ok(events.some((e) => e.title === "Item returned to service"));
    assert.ok(events.some((e) => e.title === "Missing inventory item"));
    assert.deepEqual([...new Set(events.map((e) => e.kind))].sort(), [
      "check",
      "deficiency",
      "inventory",
      "overdue",
      "repair",
    ]);
    assert.ok(
      events.every(
        (e) => e.topics.length === 1 && e.topics[0] === "group:" + f.group.id,
      ),
    );
    assert.equal(
      (await f.query("select * from firehouse.crew_deliveries")).length,
      events.length,
    );
  } finally {
    await f.pg.close();
  }
});

test("kit expirations follow current EMS staff and Chicago dates, including separate batches",async()=>{
 const f=await fixture();
 try {
  const kit='60000000-0000-4000-8000-000000000001',pouch='70000000-0000-4000-8000-000000000001',location='80000000-0000-4000-8000-000000000001';
  await f.query("insert into public.inventory_equipment(id,department_id,apparatus_id,compartment_id,name,item_type,kit_pouches) values($1,$2,$3,$4,'Fixture case','container',$5)",[kit,dept,rig,location,JSON.stringify([{id:pouch,name:'Side'}])]);
  const alerts=async(employee='a',department=dept,manage=false)=>(await f.query('select firehouse.kit_expirations($1,$2,$3) as result',[department,employee,manage]))[0].result;
  assert.equal((await alerts('a',dept,true)).staffed,false);
  assert.equal((await alerts('a',dept,true)).datedItems,0);
  await f.query("insert into firehouse.crew_group_members(department_id,group_id,employee_id) select department_id,id,'a' from firehouse.crew_groups where name='EMS'");
  const batches=(await f.query("select jsonb_agg(jsonb_build_object('date',(now() at time zone 'America/Chicago')::date+n,'quantity',case when n=-2 then 0 else 2 end)) rows from unnest(array[-2,-1,0,30,31]) n"))[0].rows;
  const put=(id,rows)=>f.query("update public.inventory_equipment set item_type='consumable',parent_equipment_id=$1,kit_pouch_id=$2,compartment_id=$3,supply_batches=$4 where id=$5",[kit,id,location,JSON.stringify(rows),equipment]);
  await assert.rejects(put(kit,batches));
  await assert.rejects(put(pouch,[{date:'',quantity:-1}]));
  await put(pouch,[...batches,{date:'',quantity:3}]);
  await assert.rejects(f.query("update public.inventory_equipment set kit_pouches='[]' where id=$1",[kit]));
  const result=await alerts();
  assert.equal(result.datedItems,1);
  assert.deepEqual(result.items.map(i=>i.days),[-1,0,30]);
  assert.equal(result.items[0].pouch,'Side');
  assert.equal(await alerts('b'),null);assert.equal(await alerts('a',other),null);
  assert.deepEqual((await alerts('a',other,true)).items,[]);
  await put(pouch,[batches[4]]);
  assert.deepEqual((await alerts()).items,[]);
  await f.query("update firehouse.crew_groups set active=false where name='EMS'");
  assert.equal(await alerts(),null);
  assert.equal((await f.query("select count(*)::int n from firehouse.crew_deliveries"))[0].n,0);
 } finally {await f.pg.close();}
});

test("opt-in item and checklist alerts use confirmed readings and current recipients without duplicate delivery",async()=>{
  const f=await fixture();
  try {
    await f.join();
    await installAlertSchema(f);
    const query=f.query;
    const alerts=async(target='board',employee=null)=>(await query('select firehouse.check_alerts($1,$2,$3) a',[dept,target,employee]))[0].a;
    const rule={targets:['board','group','signout','duty'],groupId:f.group.id,missing:true,broken:true,failed:false,expired:true,op:'lt',level:3};
    const put=async(version,r=rule)=>(await query("select firehouse.save_check_default($1,'inventory',$2,$3,$4) v",[dept,r?JSON.stringify(r):null,version,user]))[0].v;
    const setup=(await query('select firehouse.check_alert_setup($1,true) s',[dept]))[0].s;
    assert.equal(setup.groups.find(g=>g.id===f.group.id).eligible,1);
    assert.deepEqual(setup.defaults,{});
    const check=(await query("insert into public.inventory_checks values(gen_random_uuid(),$1,$2,'inventory','in_progress',null) returning id",[dept,rig]))[0].id;
    const item=(await query("insert into public.inventory_check_items(id,department_id,equipment_id,check_id,result,checked_at) values(gen_random_uuid(),$1,$2,$3,'missing',now()-interval '1 hour') returning id",[dept,equipment,check]))[0].id;
    const update=async(result,mode=null,response={})=>query("update public.inventory_check_items set checked_at=now()+interval '1 second',result=$1,drug_schema=$2,drug_response=$3 where id=$4",[result,mode?JSON.stringify({mode,requiredFields:['fill_level','expiration_date'],expectedQuantity:2}):null,JSON.stringify(response),item]);
    assert.deepEqual(await alerts(),[]);
    await assert.rejects(put(0,{...rule,groupId:rig}),/active group/);
    assert.equal(await put(0),1);
    assert.equal(await put(0),null);
    assert.deepEqual(await alerts(),[]);
    await update('missing');
    for(const dst of ['signout','board','duty']) assert.match((await alerts(dst))[0].detail,/Missing/);
    assert.equal((await alerts('group','a')).length,1);
    assert.deepEqual(await alerts('group','b'),[]);
    assert.deepEqual(await alerts('unknown'),[]);
    await update('damaged');
    assert.match((await alerts())[0].detail,/Broken/);
    await update('failed');
    assert.deepEqual(await alerts(),[]);
    assert.equal(await put(1,{...rule,failed:true}),2);
    assert.match((await alerts())[0].detail,/Failed/);
    assert.equal(await put(2,rule),3);
    await query("update public.inventory_checks set check_type='daily'");
    assert.deepEqual(await alerts(),[]);
    await query('update public.inventory_equipment set check_alert=$1 where id=$2',[JSON.stringify(rule),equipment]);
    await update('pending','fill_level',{value:'empty'});
    assert.deepEqual(await alerts(),[]);
    await update('pass','fill_level',{value:'three_quarters'});
    assert.deepEqual(await alerts(),[]);
    await update('pass','equipment_readings',{count:'2',fillLevels:['full','half']});
    assert.match((await alerts())[0].detail,/Fill ½/);
    await query("update public.inventory_checks set check_type='inventory'");
    await update('failed','medication',{count:'1',expirations:['2000-01-01']});
    assert.equal((await alerts()).length,1);
    assert.match((await alerts())[0].detail,/Expired · Short/);
    await update('failed','medication',{count:'2',expirations:['unknown','2099-12-31']});
    assert.deepEqual(await alerts(),[]);
    await update('pass','fill_level',{value:'quarter'});
    assert.equal((await alerts()).length,1);
    await query("delete from firehouse.crew_group_members");
    assert.deepEqual(await alerts('group','a'),[]);
    await update('pass','fill_level',{value:'full'});
    assert.deepEqual(await alerts(),[]);
    assert.equal(await put(3,null),4);
    assert.equal(await put(1),null);
    const master={...rule,targets:['board'],psiBelow:4000,groupId:null};
    await query("select firehouse.save_check_default($1,'equipment',$2,0,$3)",[dept,JSON.stringify(master),user]);
    await query("update public.inventory_equipment set check_alert=null where id=$1",[equipment]);
    await update('missing');
    for(const type of ['daily','weekly','inventory','drug']){
      await query("update public.inventory_checks set check_type=$1",[type]);
      assert.equal((await alerts()).length,['inventory','drug'].includes(type)?1:0);
    }
    await update('pass');
    await query("update public.inventory_checks set check_type='air_pack'");
    await query("insert into public.inventory_scba_check_entries(id,department_id,check_id,section,label,mounted_equipment_id,result,issue_kind,checked_at) values(gen_random_uuid(),$1,$2,'pack','Seat 1',$3,'failed','missing',now()+interval '1 second')",[dept,check,equipment]);
    assert.match((await alerts())[0].detail,/Missing/);
    await query("update public.inventory_scba_check_entries set issue_kind='damaged',psi=4000");
    assert.match((await alerts())[0].detail,/Broken/);
    await query("update public.inventory_scba_check_entries set issue_kind=null,result='pass',psi=3900");
    assert.match((await alerts())[0].detail,/3900 PSI/);
    await query("update public.inventory_equipment set check_alert=$1 where id=$2",[JSON.stringify({...master,targets:['duty']}),equipment]);
    assert.match((await alerts('duty'))[0].detail,/3900 PSI/);
    await query("update public.inventory_scba_check_entries set psi=4000");
    assert.deepEqual(await alerts(),[]);
    assert.deepEqual(await alerts('duty'),[]);
    assert.equal((await query("select has_function_privilege('authenticated','firehouse.check_alerts(uuid,text,text)','execute') ok"))[0].ok,false);
  } finally {await f.pg.close();}
});

async function installAlertSchema(f){
    await f.pg.exec(`
      alter table public.inventory_scba_check_entries add mounted_equipment_id uuid,add checked_at timestamptz,add section text,add label text,add psi smallint,add asset_number text,add mounted_asset_number text;
      alter table public.inventory_readiness_exceptions add check_item_id uuid;
      alter table public.inventory_check_items add checked_at timestamptz,add result text, add drug_response text,add drug_schema text,add numeric_reading numeric;
      alter table public.inventory_equipment add response_type text default 'pass_fail';
    `);
    await f.pg.exec(fs.readFileSync("supabase/migrations/20261217171904_check_notification_rules.sql","utf8"));
    await f.pg.exec(fs.readFileSync("supabase/migrations/20261217190820_check_alert_group_roster_counts.sql","utf8"));
    await f.pg.exec(`
      create table fixture_signals(section text);
      create function firehouse.notify_operational_change() returns trigger language plpgsql as $$
      begin insert into public.fixture_signals values(tg_argv[0]); return null; end $$;
    `);
    await f.pg.exec(fs.readFileSync("supabase/migrations/20261217195457_check_alert_rechecks.sql","utf8"));
    await f.pg.exec(`
      create schema private;
      create function auth.uid() returns uuid language sql as $$select '${user}'::uuid$$;
      create function private.portal_server_request() returns boolean language sql as $$select true$$;
      create function private.inventory_can_write(d uuid) returns boolean language sql as $$select d='${dept}'::uuid$$;
      create function private.portal_has_permission(p text) returns boolean language sql as $$select p='inventory.check' and current_setting('test.deny',true) is distinct from '1'$$;
      alter table public.inventory_readiness_exceptions add priority text;
      alter table public.inventory_work_orders add details text,add priority text,add opened_by text;
    `);
    await f.pg.exec(fs.readFileSync("supabase/migrations/20261217220759_check_alert_repair_handoff.sql","utf8"));
}

test("check alert groups match Employees assignments separately from sign-in access", async () => {
  const f = await fixture();
  try {
    await installAlertSchema(f);
    await f.join();
    const groups = async (manager, department = dept) =>
      (await f.query("select firehouse.check_alert_setup($1,$2)->'groups' as options", [department, manager]))[0].options;
    await f.query(
      "insert into firehouse.crew_group_members(department_id,group_id,employee_id) select department_id,id,'b' from firehouse.crew_groups where department_id=$1 and name in ('Radios','Vehicle maintenance')",
      [dept],
    );
    const roster = (await f.query("select firehouse.crew_workspace($1,null,true)->'groups' as roster", [dept]))[0].roster;
    const options = await groups(true);
    for (const group of roster.filter(g => g.active)) {
      assert.equal(options.find(g => g.id === group.id).assigned, group.members.length);
    }
    const radio = options.find(g => g.id === f.group.id);
    assert.equal(radio.assigned, 2);
    assert.equal(radio.eligible, 1);
    assert.deepEqual(radio.names, ["Fixture A"]);
    const fleet = options.find(g => g.name === "Vehicle maintenance");
    assert.equal(fleet.assigned, 1);
    assert.equal(fleet.eligible, 0);
    assert.equal(options.find(g => g.name === "EMS").assigned, 0);
    assert.deepEqual(await groups(false), options.map(g => ({...g, names:null})));
    assert.deepEqual(await groups(true, other), []);
    assert.equal((await f.query("select has_function_privilege('authenticated','firehouse.check_alert_setup(uuid,boolean)','execute') ok"))[0].ok,false);
    await f.query("delete from firehouse.crew_group_members where department_id=$1 and group_id=$2 and employee_id='a'", [dept, radio.id]);
    assert.deepEqual((await groups(true)).find(g => g.id === radio.id), {...radio, assigned:1, eligible:0, names:null});
  } finally {
    await f.pg.close();
  }
});

test("four checklist alerts survive shift changes, clear independently and leave repair history intact",async()=>{
  const f=await fixture();
  try {
    await installAlertSchema(f);
    const q=f.query;
    const group=async name=>(await q("select id from firehouse.crew_groups where department_id=$1 and name=$2",[dept,name]))[0].id;
    const ems=await group("EMS"),fleet=await group("Vehicle maintenance");
    await q("insert into firehouse.crew_group_members(department_id,employee_id,group_id) values ($1,'a',$2),($1,'b',$3)",[dept,ems,fleet]);
    const alerts=async(target,member=null)=>(await q("select firehouse.check_alerts($1,$2,$3) as result",[dept,target,member]))[0].result;
    const data={};
    for(const type of ["daily","weekly","drug","air_pack"]){
      const drug=type==="drug",weekly=type==="weekly",air=type==="air_pack";
      const rule={missing:true,broken:!drug,failed:false,expired:drug,op:air||drug?null:"lt",level:air||drug?null:3,psiBelow:air?4100:null,
        groupId:drug?ems:weekly?fleet:null,targets:drug?["signout","group"]:weekly?["duty","signout","board","group"]:["duty","signout","board"]};
      await q("select firehouse.save_check_default($1,$2,$3,0,$4)",[dept,type,JSON.stringify(rule),user]);
      const id=(await q("insert into public.inventory_checks values(gen_random_uuid(),$1,$2,$3,'in_progress',null) returning id",[dept,rig,type]))[0].id;
      const name={daily:"Tank level",weekly:"Work light",air_pack:"Officer seat",drug:"Practice medication"}[type];
      const item=(await q("insert into public.inventory_equipment(id,department_id,apparatus_id,name,quantity_required) values(gen_random_uuid(),$1,$2,$3,2) returning id",[dept,rig,name]))[0].id;
      if(air){
        const row=(await q("insert into public.inventory_scba_check_entries(id,department_id,check_id,equipment_id,section,label,result) values(gen_random_uuid(),$1,$2,$3,'pack',$4,'pending') returning id",[dept,id,item,name]))[0].id;
        data[type]={id,item,row};
      }else{
        const schema=drug?{mode:"medication",expectedQuantity:2}:weekly?null:{mode:"fill_level"};
        const row=(await q("insert into public.inventory_check_items(id,department_id,check_id,equipment_id,result,drug_schema) values(gen_random_uuid(),$1,$2,$3,'pending',$4) returning id",[dept,id,item,schema?JSON.stringify(schema):null]))[0].id;
        data[type]={id,item,row};
      }
    }
    await q("update firehouse.check_alert_defaults set changed_at=now()-interval '5 days' where department_id=$1",[dept]);
    assert.deepEqual(await alerts("board"),[]);
    const change=(type,result,response,old=false)=>q("update public.inventory_check_items set result=$2,drug_response=$3,checked_at=now()-$4::int*interval '1 day' where id=$1",[data[type].row,result,JSON.stringify(response),old?3:0]);
    await change("daily","pass",{value:"half"},true);
    await change("weekly","damaged",{},true);
    await change("drug","failed",{count:"1",expirations:["2000-01-01"]},true);
    await q("update public.inventory_scba_check_entries set checked_at=now()-interval '3 days',result='pass',psi=4000 where id=$1",[data.air_pack.row]);
    const finding=(await q("insert into public.inventory_readiness_exceptions(id,department_id,equipment_id,check_item_id,status,issue_categories,result) values(gen_random_uuid(),$1,$2,$3,'open',array['equipment'],'damaged') returning id",[dept,data.weekly.item,data.weekly.row]))[0].id;
    const repair=(await q("insert into public.inventory_work_orders(id,department_id,equipment_id,apparatus_id,linked_exception_id) values(gen_random_uuid(),$1,$2,$3,$4) returning id",[dept,data.weekly.item,rig,finding]))[0].id;
    await q("update public.inventory_checks set status='completed',completed_at=now()-interval '3 days' where id=$1",[data.daily.id]);
    const board=await alerts("board"),signout=await alerts("signout");
    const types=rows=>rows.map(a=>a.recheck.type).sort();
    assert.deepEqual(types(board),["air_pack","daily","weekly"]);
    assert.deepEqual(types(await alerts("duty")),types(board));
    assert.deepEqual(types(signout),["air_pack","daily","drug","weekly"]);
    assert.deepEqual(types(await alerts("group","a")),["drug"]);
    assert.deepEqual(types(await alerts("group","b")),["weekly"]);
    assert.deepEqual(await alerts("group","ended"),[]);
    const byType=type=>signout.find(a=>a.recheck.type===type);
    assert.equal(byType("weekly").recheck.repair,repair);
    assert.equal(byType("weekly").id,finding);
    assert.equal(byType("daily").recheck.open,false);
    assert.equal(byType("daily").recheck.fill,"below ¾");
    assert.match(byType("drug").detail,/Expired.*Short/);
    assert.equal(byType("air_pack").recheck.pressure,4100);
    assert.equal((await q("select * from fixture_signals where section='dashboard'")).length,4);
    if(process.env.CHECK_ALERT_DEMO==="1"){
      fs.mkdirSync("outputs/recheck",{recursive:true});
      fs.writeFileSync("outputs/recheck/fictional.json",JSON.stringify({board,signout}));
    }
    await q("update public.inventory_scba_check_entries set psi=4100,checked_at=now() where id=$1",[data.air_pack.row]);
    assert.deepEqual(types(await alerts("board")),["daily","weekly"]);
    await change("drug","failed",{count:"2",expirations:["2000-01-01","2099-01-01"]});
    assert.match((await alerts("group","a"))[0].detail,/Expired/);
    await change("drug","pass",{count:"2",expirations:["2099-01-01","2099-01-01"]});
    assert.deepEqual(await alerts("group","a"),[]);
    await change("weekly","pass",{});
    assert.deepEqual(await alerts("group","b"),[]);
    assert.equal((await q("select status from public.inventory_work_orders where id=$1",[repair]))[0].status,"new");
    assert.deepEqual(types(await alerts("signout")),["daily"]);
    const next=(await q("insert into public.inventory_checks values(gen_random_uuid(),$1,$2,'daily','in_progress',null) returning id",[dept,rig]))[0].id;
    await q("insert into public.inventory_check_items(id,department_id,check_id,equipment_id,result,drug_schema) select gen_random_uuid(),department_id,$1,equipment_id,'pending',drug_schema from public.inventory_check_items where id=$2",[next,data.daily.row]);
    assert.deepEqual(types(await alerts("board")),["daily"]);
    await q("update public.inventory_check_items set checked_at=now(),result='pass',drug_response=$1 where check_id=$2",[JSON.stringify({value:"three_quarters"}),next]);
    for(const dst of ["signout","board","duty"])assert.deepEqual(await alerts(dst),[]);
    assert.equal((await q("select drug_response from public.inventory_check_items where id=$1",[data.daily.row]))[0].drug_response,JSON.stringify({value:"half"}));
  } finally { await f.pg.close(); }
});

test("all five check types transfer only a current alert, preserve original observations and reuse an existing repair",async()=>{
  const f=await fixture();
  try{
    await installAlertSchema(f);
    await f.join();
    const q=f.query;
    const alerts=async(destination="board")=>(await q("select firehouse.check_alerts($1,$2,'a') as a",[dept,destination]))[0].a;
    const send=async(input,d=dept)=>(await q("select firehouse.transfer_check_alert($1,$2) as a",[d,encoded(input)]))[0].a;
    const orders=()=>q("select * from public.inventory_work_orders where department_id=$1",[dept]);
    const hidden=async()=>(await q("select firehouse.handed_off_findings($1) h",[dept]))[0].h;
    const rule={targets:["signout","board","group","duty"],groupId:f.group.id,missing:true,broken:true,failed:false,expired:true,op:null,level:null,psiBelow:null};
    let count=0;
    for(const type of ["weekly","daily","inventory","drug","air_pack"]){
      const air=type==="air_pack";
      await q("select firehouse.save_check_default($1,$2,$3,0,$4)",[dept,type,JSON.stringify(air?{...rule,psiBelow:4100}:rule),user]);
      const check=(await q("insert into public.inventory_checks values(gen_random_uuid(),$1,$2,$3,'completed',now()) returning id",[dept,rig,type]))[0].id;
      const table=air?"inventory_scba_check_entries":"inventory_check_items";
      const row=air?(await q("insert into public.inventory_scba_check_entries(id,department_id,check_id,section,label,psi,result,checked_at) values(gen_random_uuid(),$1,$2,'pack','Officer seat',4000,'pass',now()) returning id",[dept,check]))[0].id:
        (await q("insert into public.inventory_check_items(id,department_id,check_id,equipment_id,result,checked_at,drug_schema,drug_response) values(gen_random_uuid(),$1,$2,$3,$4,now(),$5,$6) returning id",[dept,check,equipment,type==="weekly"?"damaged":type==="drug"?"failed":"missing",type==="drug"?JSON.stringify({mode:"medication",expectedQuantity:1}):null,type==="drug"?JSON.stringify({count:"1",expirations:["2000-01-01"]}):null]))[0].id;
      const snapshot=async()=>(await q("select to_jsonb(i) data from public."+table+" i where id=$1",[row]))[0].data;
      const before=await snapshot();
      if(type==="weekly"){
        await q("insert into public.inventory_readiness_exceptions(id,department_id,equipment_id,check_item_id,status,issue_categories,result) values($1,$2,$3,$4,'open',array['equipment'],'damaged')",[order,dept,equipment,row]);
        await q("insert into public.inventory_work_orders(id,department_id,apparatus_id,equipment_id,linked_exception_id,details,status,priority) values($1,$2,$3,$4,$1,'Original note','in_progress','high')",[order,dept,rig,equipment]);
      }
      const a=(await alerts())[0];
      assert.equal(a.recheck.type,type);
      const input={check,row,at:a.recheck.at,note:"Test issue · keep open"};
      assert.equal((await send({...input,at:'2001-01-01T00:00:00Z'})).conflict,true);
      if(!count){
        await assert.rejects(send(input,other),/permission/);
        await f.pg.exec("set test.deny='1'");
        await assert.rejects(send(input),/permission/);
        await f.pg.exec("set test.deny='0'");
        await assert.rejects(send({...input,note:" "}),/Invalid/);
      }
      if(type==="daily"){
        await f.pg.exec("alter table firehouse.check_repair_handoffs add constraint fail_receipt check (check_type<>'daily')");
        await assert.rejects(send(input),/fail_receipt/);
        assert.equal((await orders()).length,count);
        assert.equal((await alerts()).length,1);
        await f.pg.exec("alter table firehouse.check_repair_handoffs drop constraint fail_receipt");
      }
      const result=await send(input);
      assert.ok(result.workOrderId);
      assert.equal(result.reused,type==="weekly");
      const retry=await send(input);
      assert.equal(retry.replayed,true);
      assert.equal(retry.workOrderId,result.workOrderId);
      assert.equal((await send({...input,note:"Different note"})).conflict,true);
      assert.equal((await orders()).length,++count);
      assert.deepEqual(await snapshot(),before);
      for(const destination of ["signout","duty","board"])assert.deepEqual(await alerts(destination),[]);
      assert.ok((await alerts("group")).some(x=>x.recheck.transferred===result.workOrderId));
      const saved=(await orders()).find(o=>o.id===result.workOrderId);
      if(type==="weekly"){
        assert.equal(result.workOrderId,order);
        assert.equal(saved.status,"in_progress");
        assert.equal(saved.priority,"high");
        assert.equal(saved.details,"Original note");
        assert.equal(saved.crew_log.length,1);
        assert.match(saved.crew_log[0].note,/Test issue/);
        assert.deepEqual(await hidden(),[order]);
        await q("update public.inventory_check_items set checked_at=clock_timestamp() where id=$1",[row]);
        assert.deepEqual(await hidden(),[]);
        const next=(await alerts())[0].recheck;
        assert.equal(next.row,row);
        assert.equal((await send({...input,at:next.at})).workOrderId,order);
      }else{
        assert.match(saved.details,/Test issue/);
        assert.equal(saved.apparatus_id,rig);
        assert.equal(saved.equipment_id,air?null:equipment);
      }
    }
    assert.equal((await q("select has_function_privilege('authenticated','firehouse.transfer_check_alert(uuid,text)','execute') or has_table_privilege('authenticated','firehouse.check_repair_handoffs','select') as allowed"))[0].allowed,false);
  }finally{await f.pg.close()}
});
