import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drugErrors, drugIssues } from "../app/inventory-drug-model.ts";
import { engineWeeklyRole, matchesWeeklyRole } from "../app/inventory-check-recurrence.ts";

const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const dept = "14a76771-4c24-481b-8def-e6cce005c17b";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const engineA = id(1), engineB = id(2), ambulance = id(3), squad = id(4), other = id(5);

test("both engine orders, authorized saves, existing snapshots, rig-specific air checks and RIT readings", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(100)}'::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"email":"fixture@example.test"}'::jsonb $$;
    CREATE FUNCTION private.inventory_can_access(d uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT d = '${dept}'::uuid $$;
    CREATE FUNCTION private.inventory_can_write(d uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT private.inventory_can_access(d) $$;
    CREATE FUNCTION private.inventory_can_admin(d uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT private.inventory_can_access(d) AND current_setting('fixture.setup', true) = 'allowed' $$;
    CREATE FUNCTION private.portal_has_permission(text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.departments (id uuid PRIMARY KEY);
    CREATE TABLE public.inventory_apparatus_profiles (id uuid PRIMARY KEY, department_id uuid, name text, asset_type text);
    CREATE TABLE public.department_apparatus (id uuid PRIMARY KEY, department_id uuid, status text);
    CREATE TABLE public.inventory_compartments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), department_id uuid, apparatus_id uuid, label text);
    CREATE TABLE public.inventory_equipment (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), department_id uuid, apparatus_id uuid, compartment_id uuid,
      name text, equipment_category text, item_type text DEFAULT 'individual', check_types text[], source_key text, source_form text,
      quantity_required integer DEFAULT 1, parent_equipment_id uuid, retired_at timestamptz, created_at timestamptz DEFAULT now(),
      weekly_recurrence text DEFAULT 'every_week', meter_template text, response_type text DEFAULT 'pass_fail',
      check_fields text[] DEFAULT '{}' CONSTRAINT inventory_equipment_check_fields_check CHECK (cardinality(check_fields) <= 4),
      scba_asset_kind text, asset_number text, scba_check_slot text);
    CREATE TABLE public.inventory_checks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), department_id uuid, apparatus_id uuid,
      shift_id text, check_type text, status text, started_by text, completed_at timestamptz);
    CREATE UNIQUE INDEX open_check ON public.inventory_checks (department_id, apparatus_id, check_type) WHERE status = 'in_progress';
    CREATE TABLE public.inventory_check_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), department_id uuid, check_id uuid, equipment_id uuid,
      result text, drug_schema text, drug_response text, drug_response_version int DEFAULT 0, drug_photo_id uuid,
      notes text, numeric_reading numeric, checked_by text, checked_at timestamptz);
    CREATE TABLE public.inventory_check_archives (check_id uuid, department_id uuid, replacement_check_id uuid, reason text, archived_by text);
    CREATE TABLE public.inventory_scba_templates (department_id uuid, apparatus_id uuid,
      pack_positions text[], spare_bottle_count int, include_rit boolean, active boolean, updated_at timestamptz);
    CREATE TABLE public.inventory_scba_check_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), department_id uuid, check_id uuid, section text,
      label text, sort_order int, equipment_id uuid, asset_number text, location_snapshot text, harness_number text, cylinder_number text);
    INSERT INTO public.departments VALUES ('${dept}'), ('${other}');
    INSERT INTO public.inventory_apparatus_profiles VALUES ('${engineA}','${dept}','1201','engine'),
      ('${engineB}','${dept}','1203','engine'), ('${ambulance}','${dept}','1205','ambulance'),
      ('${squad}','${dept}','1208','utility'), ('${other}','${other}','1201','engine');
    INSERT INTO public.department_apparatus SELECT id, department_id, 'in_service' FROM public.inventory_apparatus_profiles;
    INSERT INTO public.inventory_compartments(department_id,apparatus_id,label)
      SELECT p.department_id,p.id, label FROM public.inventory_apparatus_profiles p
      CROSS JOIN unnest(ARRAY['Cab','Cab - Cabinet','Cab - Glove Box','Compartment 5','Compartment 2','Compartment 1 (Bottom)']) label;
    INSERT INTO public.inventory_equipment (department_id,apparatus_id,compartment_id,name,check_types)
      SELECT department_id,apparatus_id,id,'Vehicle baseline row',ARRAY['daily','weekly'] FROM public.inventory_compartments WHERE label='Cab';
    INSERT INTO public.inventory_equipment (id,department_id,apparatus_id,compartment_id,name,check_types)
      SELECT '${id(43)}',department_id, apparatus_id, id, 'Old Hurst power unit', ARRAY['inventory']
      FROM public.inventory_compartments WHERE apparatus_id='${engineA}' AND label='Compartment 5';
    INSERT INTO public.inventory_scba_templates (department_id,apparatus_id,pack_positions,spare_bottle_count,include_rit,active)
      SELECT department_id,id,ARRAY['Old position'],7,true,true FROM public.inventory_apparatus_profiles;
    GRANT USAGE ON SCHEMA public, auth, private TO authenticated;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
  `);
  await pg.exec("BEGIN;\n" + migration("20261208033559_inventory_engine_weekly_roles") + "\nCOMMIT;");
  await pg.exec("BEGIN;\n" + migration("20261208034022_inventory_rig_specific_scba_and_rit_cylinders") + "\nCOMMIT;");
  await pg.exec("SET ROLE authenticated; SET fixture.setup = 'denied'");
  const swap = (rig, revision, department = dept) =>
    pg.query("SELECT inventory_set_first_out($1,$2,$3) saved", [department, rig, revision]);
  await assert.rejects(swap("1203", 0), /setup permission/);
  await pg.exec("SET fixture.setup = 'allowed'");
  await assert.rejects(swap("1205", 0), /1201 or Engine 1203/);
  await assert.rejects(swap("1203", 0, other), /setup permission/);
  const start = (rig, type = "weekly") => pg.query(`
    SELECT inventory_start_check_atomic($1,$2,$3,NULL,(SELECT array_agg(id) FROM inventory_equipment
    WHERE department_id=$1 AND apparatus_id=$2 AND $3=ANY(check_types))) opened`, [dept, rig, type]);
  const savedItems = async check => (await pg.query(`
    SELECT e.id,e.name,e.weekly_engine_role FROM inventory_check_items i JOIN inventory_equipment e ON e.id=i.equipment_id
    WHERE i.check_id=$1 ORDER BY e.name`, [check])).rows;
  const original = (await start(engineA)).rows[0].opened;
  assert.ok((await savedItems(original.checkId)).every(row => row.weekly_engine_role === null));
  assert.equal((await swap("1201", 0)).rows[0].saved.revision, 1);
  assert.equal((await swap("1201", 0)).rows[0].saved.revision, 1, "retry is idempotent");
  await assert.rejects(swap("1203", 0), /Refresh/);
  const reserve = (await start(engineB)).rows[0].opened;
  const reserveRows = await savedItems(reserve.checkId);
  assert.ok(reserveRows.some(item => item.name === "Hydraulic power unit"));
  assert.ok(!reserveRows.some(item => item.name === "Airbag control unit"));
  await swap("1203", 1);
  assert.deepEqual((await start(engineB)).rows[0].opened, { checkId: reserve.checkId, resumed: true });
  assert.deepEqual(await savedItems(reserve.checkId), reserveRows);
  assert.deepEqual((await start(engineA)).rows[0].opened, { checkId: original.checkId, resumed: true });
  await pg.query("UPDATE inventory_checks SET status='completed' WHERE id=ANY($1)", [[reserve.checkId, original.checkId]]);
  const a = await savedItems((await start(engineA)).rows[0].opened.checkId);
  const b = await savedItems((await start(engineB)).rows[0].opened.checkId);
  assert.equal(a.filter(item => item.name === "Old Hurst power unit")[0].id, id(43));
  assert.ok(b.some(item => item.name === "Airbag control unit"));
  assert.ok(!b.some(item => item.name === "Hydraulic power unit"));
  assert.deepEqual((await savedItems((await start(engineA, "daily")).rows[0].opened.checkId)).map(row => row.name), ["Vehicle baseline row"]);

  for (const [rig, packs, spares] of [[engineB, 5, 7], [ambulance, 3, 1], [squad, 1, 0]]) {
    const result = await pg.query("SELECT inventory_start_air_check($1,$2) opened", [dept, rig]);
    const entries = (await pg.query("SELECT section,label FROM inventory_scba_check_entries WHERE check_id=$1", [result.rows[0].opened.checkId])).rows;
    assert.equal(entries.filter(entry => entry.section === "pack").length, packs);
    assert.equal(entries.filter(entry => entry.section === "spare").length, spares);
    if (rig === engineB) assert.ok(entries.some(entry => entry.label === "Compartment 3 · Cylinder 3"));
  }
  const cylinders = (await pg.query("SELECT check_types,check_fields FROM inventory_equipment WHERE name='R.I.T. bag - 60 minute SCBA bottle'")).rows;
  assert.equal(cylinders.length, 2);
  assert.ok(cylinders.every(row => row.check_types.includes("inventory") && row.check_fields.join(",") === "bottle_number,psi"));
  const schema = {version:1,title:"R.I.T. bottle",mode:"equipment_readings",expectedQuantity:2,location:"R.I.T. bag",requiredFields:["bottle_number","psi"]};
  const response = {condition:"satisfactory",count:"2",bottleNumbers:["A_01","B_02"],pressures:["4500","4500"],expirations:[],locations:[],value:"",notes:""};
  const record = response => pg.query("SELECT inventory_drug_outcome($1,$2,true) result", [schema,response]);
  assert.equal((await record(response)).rows[0].result, "pass");
  await assert.rejects(record({...response, bottleNumbers:["A_01"]}), /bottle_number/);
  assert.equal((await record({...response, pressures:["4500","4300"],notes:"Second bottle low"})).rows[0].result, "failed");
  assert.match(drugErrors(schema, {...response,bottleNumbers:["A_01"]}, "2026-12-07").join(" "), /Bottle number/);
  assert.match(drugIssues(schema, {...response,pressures:["4500","4300"]}, "2026-12-07").join(" "), /4300 PSI/);
});

test("the weekly role filter leaves other check types alone", () => {
  const role = engineWeeklyRole("1201", {first_out:"1203",revision:1});
  assert.equal(role, "reserve");
  assert.equal(matchesWeeklyRole({weekly_engine_role:"frontline"}, "weekly", role), false);
  assert.equal(matchesWeeklyRole({weekly_engine_role:"frontline"}, "inventory", role), true);
  assert.equal(engineWeeklyRole("1205", {first_out:"1203",revision:1}), null);
});
