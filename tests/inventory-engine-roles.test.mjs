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
    WHERE department_id=$1 AND apparatus_id=$2 AND retired_at IS NULL AND $3=ANY(check_types))) opened`, [dept, rig, type]);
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
  await verifyFirstOutMeters(pg, start, swap);
});

async function verifyFirstOutMeters(pg, start, swap) {
  const truck = id(201);
  const form = JSON.stringify({version:1,title:"Weekly meter inspection",source:"Aladtec Meter Weekly Inspection · Form 458",instructions:"Test"});
  const setup = migration("20261030165652_weekly_meter_checks");
  await pg.exec(`
    RESET ROLE;
    ALTER TABLE inventory_equipment ADD COLUMN updated_at timestamptz, ADD COLUMN meter_template_version int DEFAULT 0;
    CREATE TABLE inventory_deficiency_photos(id uuid,department_id uuid,check_item_id uuid,apparatus_id uuid);
    INSERT INTO inventory_apparatus_profiles VALUES ('${truck}','${dept}','1204','Truck');
    INSERT INTO department_apparatus VALUES ('${truck}','${dept}','in_service');
    INSERT INTO inventory_compartments(department_id,apparatus_id,label) VALUES ('${dept}','${truck}','Cab');
    ${setup.slice(setup.indexOf("ALTER TABLE public.inventory_check_items"),setup.indexOf("CREATE FUNCTION public.inventory_save_meter_atomic"))}
    INSERT INTO inventory_equipment(id,department_id,apparatus_id,compartment_id,name,source_key,check_types,meter_template,meter_template_version)
    SELECT m.equipment::uuid,c.department_id,c.apparatus_id,c.id,'5 gas meter (fully charged)',m.source,
      CASE WHEN m.installed THEN ARRAY['inventory','weekly'] ELSE ARRAY['inventory'] END,
      CASE WHEN m.installed THEN '${form}' END, m.installed::int
    FROM inventory_compartments c JOIN (VALUES
      ('${engineA}','73f50dda-16c8-469b-869c-70079b3ea35b','form-248-022',false),
      ('${engineB}','141b52d1-4596-4cbc-a0a2-9d8df49769a1','frontline-251-023',true),
      ('${truck}','a7a753cb-6783-40b3-8666-84bc6665ffaa','form-439-023',true),
      ('${other}','${id(202)}','form-248-022',false)
    ) m(rig,equipment,source,installed) ON m.rig::uuid=c.apparatus_id WHERE c.label='Cab';
  `);
  const rule = migration("20261223170000_inventory_first_out_meter");
  const snapshot = async () => (await pg.query("SELECT * FROM inventory_check_items ORDER BY id")).rows;
  const original = await snapshot();
  await pg.exec("UPDATE inventory_equipment SET meter_template_version=2 WHERE source_key='form-248-022' AND department_id='"+dept+"'");
  await assert.rejects(pg.exec(rule),/changed 1201/);
  await pg.exec("UPDATE inventory_equipment SET meter_template_version=0 WHERE source_key='form-248-022' AND department_id='"+dept+"'");
  await pg.exec(rule);
  assert.deepEqual(await snapshot(), original);
  assert.deepEqual((await pg.query("SELECT check_types,meter_template FROM inventory_equipment WHERE department_id=$1 AND source_key='form-248-022'",[other])).rows,
    [{check_types:["inventory"],meter_template:null}]);
  await pg.exec("SET ROLE authenticated");
  const open = async (rig,type="weekly") => (await start(rig,type)).rows[0].opened.checkId;
  const meters = async check => (await pg.query("SELECT meter_template,result FROM inventory_check_items WHERE check_id=$1 AND meter_template IS NOT NULL",[check])).rows;
  const finish = () => pg.query("UPDATE inventory_checks SET status='completed' WHERE department_id=$1 AND check_type='weekly'",[dept]);
  const one = [{meter_template:form,result:"pending"}];
  await finish();
  const prior = await open(engineB);
  assert.deepEqual(await meters(prior),one);
  assert.deepEqual(await meters(await open(engineA)),[]);
  assert.deepEqual(await meters(await open(truck)),one);
  await swap("1201",2);
  assert.equal(await open(engineB),prior);
  assert.deepEqual(await meters(prior),one);
  await finish();
  assert.deepEqual(await meters(await open(engineB)),[]);
  assert.deepEqual(await meters(await open(engineA)),one);
  assert.deepEqual(await meters(await open(truck)),one);
  for (const rig of [engineA,engineB,truck]) {
    const inventory = await open(rig,"inventory");
    assert.deepEqual(await meters(inventory),[]);
    assert.equal((await pg.query("SELECT 1 FROM inventory_check_items i JOIN inventory_equipment e ON i.equipment_id=e.id WHERE i.check_id=$1 AND e.meter_template IS NOT NULL",[inventory])).rows.length,1);
  }
  // The same first-out order (1201) now applies to the daily charge line.
  await pg.exec(`
    RESET ROLE;
    INSERT INTO inventory_equipment(id,department_id,apparatus_id,compartment_id,name,source_key,check_types)
    SELECT m.equipment::uuid,c.department_id,c.apparatus_id,c.id,'5 gas meter - fully charged',m.source,ARRAY['daily']
    FROM inventory_compartments c JOIN (VALUES
      ('${engineB}','c26b338d-32b9-454a-bb6c-56d196697c2b','form-254-017'),
      ('${truck}','367cb6e1-f076-494d-82bd-15a1e1a9310a','form-431-020')
    ) m(rig,equipment,source) ON m.rig::uuid=c.apparatus_id WHERE c.label='Cab';
  `);
  const beforeDaily = await snapshot();
  await pg.exec(migration("20261223180000_inventory_daily_meter_status"));
  assert.deepEqual(await snapshot(),beforeDaily);
  await pg.exec("SET ROLE authenticated");
  const dailyRows = async () => (await pg.query("SELECT apparatus_id,check_id,result FROM inventory_meter_status WHERE department_id=$1 AND check_type='daily' ORDER BY apparatus_id",[dept])).rows;
  const planned = async () => (await dailyRows()).filter(r=>!r.check_id).map(r=>r.apparatus_id);
  const finishDaily = () => pg.query("UPDATE inventory_checks SET status='completed' WHERE department_id=$1 AND check_type='daily'",[dept]);
  await finishDaily();
  assert.deepEqual(await planned(),[engineA,truck]);
  for (const rig of [engineA,engineB,truck]) {
    const check = await open(rig,"daily");
    assert.equal((await dailyRows()).filter(r=>r.check_id===check && r.result==="pending").length,rig===engineB?0:1);
    assert.deepEqual(await meters(check),[],"full weekly meter form never appears on daily");
  }
  const beforeSwap = (await dailyRows()).filter(r=>r.check_id);
  await swap("1203",3);
  assert.deepEqual((await dailyRows()).filter(r=>r.check_id),beforeSwap);
  assert.deepEqual(await planned(),[engineB,truck]);
  await finishDaily();
  assert.equal((await dailyRows()).length,2);
  for(const rig of [engineA,engineB,truck]) {
    const check=await open(rig,"daily");
    assert.equal((await dailyRows()).filter(r=>r.check_id===check).length,rig===engineA?0:1);
  }
  assert.equal((await pg.query("SELECT count(*)::int n FROM inventory_meter_status WHERE department_id=$1",[other])).rows[0].n,0);
  assert.equal((await pg.query("SELECT has_table_privilege('anon','inventory_meter_status','select') AS allowed")).rows[0].allowed,false);
  await finishDaily();
  await pg.exec(`
    RESET ROLE;
    INSERT INTO inventory_equipment(department_id,apparatus_id,compartment_id,name,source_key,check_types)
      SELECT department_id,apparatus_id,id,'R.I.T. bag - cylinder at 4500 PSI',
        CASE WHEN apparatus_id='${engineA}' THEN 'form-256-020' ELSE 'form-254-020' END,ARRAY['daily']
      FROM inventory_compartments WHERE label='Cab' AND apparatus_id IN ('${engineA}','${engineB}');
    UPDATE inventory_equipment SET check_types=ARRAY['daily','air_pack'],id='ef9b4637-bbbc-4200-802f-e8e6fc99955d'
      WHERE apparatus_id='${engineA}' AND source_key='engine-weekly:r.i.t. bag - 60 minute scba bottle';
    INSERT INTO inventory_checks(id,department_id,apparatus_id,check_type,status)
      VALUES ('35bb7520-6266-4393-a0cc-32001458044d','${dept}','${engineA}','daily','in_progress');
    INSERT INTO inventory_check_items(id,department_id,check_id,equipment_id,result)
      VALUES ('c066d60a-0b72-4370-aa14-fced0e1ffd46','${dept}','35bb7520-6266-4393-a0cc-32001458044d','ef9b4637-bbbc-4200-802f-e8e6fc99955d','pending');
    INSERT INTO inventory_check_items(department_id,check_id,equipment_id,result)
      SELECT department_id,'35bb7520-6266-4393-a0cc-32001458044d',id,'pass' FROM inventory_equipment WHERE source_key='form-256-020';
  `);
  const beforeRit = await snapshot();
  await pg.exec(migration("20261223190000_inventory_first_out_daily_rit"));
  assert.deepEqual(await snapshot(),beforeRit);
  const correction = migration("20261223190500_preserve_reserve_rit_item");
  const itemId="c066d60a-0b72-4370-aa14-fced0e1ffd46";
  const originalItem=beforeRit.find(item=>item.id===itemId);
  await pg.exec(`BEGIN; UPDATE inventory_check_items SET notes='new work' WHERE id='${itemId}'; ${correction}`);
  assert.equal((await snapshot()).find(item=>item.id===itemId).notes,"new work");
  await pg.exec("ROLLBACK");
  await pg.exec(`BEGIN; UPDATE inventory_engine_weekly_roles SET first_out='1201' WHERE department_id='${dept}'; ${correction}`);
  assert.deepEqual(await snapshot(),beforeRit);
  await pg.exec("ROLLBACK");
  await pg.exec(correction);
  assert.deepEqual(await snapshot(),beforeRit.filter(item=>item.id!==itemId));
  assert.deepEqual((await pg.query("SELECT original_item FROM private.inventory_excluded_check_items")).rows,[{original_item:originalItem}]);
  await pg.exec("SET ROLE authenticated");
  await finishDaily();
  const rit = async rig => (await pg.query("SELECT count(*)::int AS n FROM inventory_check_items i JOIN inventory_equipment e ON e.id=i.equipment_id WHERE i.check_id=$1 AND e.name LIKE 'R.I.T.%'",[await open(rig,"daily")])).rows[0].n;
  assert.equal(await rit(engineA),0);
  assert.equal(await rit(engineB),1);
  await swap("1201",4);
  assert.equal(await rit(engineA),0,"existing reserve snapshot is unchanged");
  await finishDaily();
  assert.equal(await rit(engineA),2);
  assert.equal(await rit(engineB),0);
  assert.deepEqual(await planned(),[engineA,truck]);
  await finishDaily();
  await pg.exec(`
    RESET ROLE;
    ALTER TABLE inventory_check_items ADD COLUMN daily_setup jsonb;
    ALTER TABLE inventory_equipment ADD COLUMN daily_setup jsonb;
    INSERT INTO inventory_equipment(department_id,apparatus_id,compartment_id,name,source_key,check_types,updated_at)
    SELECT c.department_id,c.apparatus_id,c.id,
      CASE WHEN visual THEN 'Visually check all other hose, tools and equipment' ELSE 'Run and operate all power tools' END,
      CASE WHEN visual THEN other_key ELSE power END,ARRAY['daily'],'2026-08-25 05:25:55.41337+00'
      FROM inventory_compartments c JOIN (VALUES
        ('${engineA}','form-256-024','form-256-025'),('${engineB}','form-254-024','form-254-025'),
        ('${truck}','form-431-027','form-431-028'),('${other}','form-256-024','form-256-025')
      ) src(rig,power,other_key) ON c.apparatus_id=rig::uuid
      CROSS JOIN (VALUES(true),(false)) k(visual) WHERE c.label='Cab';
    INSERT INTO inventory_checks(id,department_id,apparatus_id,check_type,status)
      VALUES ('a0099808-a6bc-467e-a6be-2278ef16180c','${dept}','${truck}','daily','in_progress');
    INSERT INTO inventory_check_items(id,department_id,check_id,equipment_id,result)
      SELECT CASE WHEN source_key='form-431-027' THEN '7cc2c601-162b-436f-8914-80fd00f5bc5e'::uuid
        ELSE '878946d3-b416-45cb-8739-c525fd6a4918'::uuid END,department_id,'a0099808-a6bc-467e-a6be-2278ef16180c',id,'pending'
      FROM inventory_equipment WHERE source_key IN ('form-431-027','form-431-028');
  `);
  const removeGeneral = migration("20261223193000_inventory_retire_general_daily_prompts");
  const originals = await snapshot();
  const preserved = originals.filter(i=>i.check_id!=='a0099808-a6bc-467e-a6be-2278ef16180c');
  const exclusions = async () => (await pg.query("SELECT original_item FROM private.inventory_excluded_check_items WHERE check_id=$1",['a0099808-a6bc-467e-a6be-2278ef16180c'])).rows;
  await pg.exec(`BEGIN; UPDATE inventory_check_items SET result='pass' WHERE id='7cc2c601-162b-436f-8914-80fd00f5bc5e'; ${removeGeneral}`);
  assert.equal((await exclusions()).length,1);
  assert.equal((await snapshot()).find(i=>i.id==='7cc2c601-162b-436f-8914-80fd00f5bc5e').result,'pass');
  await pg.exec('ROLLBACK');
  await pg.exec(`BEGIN; UPDATE inventory_checks SET status='completed' WHERE id='a0099808-a6bc-467e-a6be-2278ef16180c'; ${removeGeneral}`);
  assert.deepEqual(await snapshot(),originals);
  await pg.exec('ROLLBACK');
  const otherRows = async () => (await pg.query("SELECT * FROM inventory_equipment WHERE department_id<>$1 OR source_key IS NULL OR source_key NOT IN ('form-256-024','form-256-025','form-254-024','form-254-025','form-431-027','form-431-028') ORDER BY id",[dept])).rows;
  const before = await otherRows();
  await pg.exec(removeGeneral);
  assert.deepEqual(await snapshot(),preserved);
  assert.equal((await exclusions()).length,2);
  assert.deepEqual(await otherRows(),before);
  assert.equal((await pg.query("SELECT count(*)::int n FROM inventory_equipment WHERE department_id=$1 AND source_key IN ('form-256-024','form-256-025','form-254-024','form-254-025','form-431-027','form-431-028') AND cardinality(check_types)=0",[dept])).rows[0].n,6);

  const repair = migration("20261223195500_inventory_1204_weekly_meter");
  await pg.exec("RESET ROLE");
  await assert.rejects(pg.exec(repair),/original 1204 weekly/);
  await pg.exec("UPDATE inventory_equipment SET retired_at=now() WHERE source_key='form-439-023'");
  const beforeRepair = await snapshot();
  await pg.exec(repair);
  assert.deepEqual(await snapshot(),beforeRepair);
  await assert.rejects(pg.exec(repair),/already has an active weekly/);
  await pg.exec("SET ROLE authenticated");
  await finish();
  await finishDaily();
  const newWeekly = await open(truck);
  assert.deepEqual(await meters(newWeekly),one);
  const newDaily = await open(truck,"daily");
  assert.deepEqual(await meters(newDaily),[]);
  for (const check of [newWeekly,newDaily]) {
    assert.equal((await pg.query("SELECT equipment_id FROM inventory_check_items WHERE check_id=$1 AND equipment_id='367cb6e1-f076-494d-82bd-15a1e1a9310a'",[check])).rows.length,1);
  }
}

test("the weekly role filter leaves other check types alone", () => {
  const role = engineWeeklyRole("1201", {first_out:"1203",revision:1});
  assert.equal(role, "reserve");
  assert.equal(matchesWeeklyRole({daily_first_out_only:true}, "daily", role),false);
  assert.equal(matchesWeeklyRole({daily_first_out_only:true}, "daily", "frontline"),true);
  assert.equal(matchesWeeklyRole({daily_first_out_only:true}, "inventory", role),true);
  assert.equal(matchesWeeklyRole({daily_first_out_only:true}, "daily", null),false);
  assert.equal(matchesWeeklyRole({daily_meter_role:"first_out"}, "daily", role),false);
  assert.equal(matchesWeeklyRole({daily_meter_role:"always"}, "daily", null),true);
  assert.equal(matchesWeeklyRole({daily_meter_role:"first_out"}, "inventory", role),true);
  assert.equal(matchesWeeklyRole({weekly_engine_role:"frontline"}, "weekly", role), false);
  assert.equal(matchesWeeklyRole({weekly_engine_role:"frontline"}, "inventory", role), true);
  assert.equal(engineWeeklyRole("1205", {first_out:"1203",revision:1}), null);
});
