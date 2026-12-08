import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { otherRigChecks, rigQueue } from "../app/inventory-rig-queue.ts";

const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const dept = "14a76771-4c24-481b-8def-e6cce005c17b";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("unanswered old air checks are archived with their original item rows and no new checks", async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA auth;
    CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION private.inventory_can_admin(d uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE inventory_apparatus_profiles(id uuid PRIMARY KEY, department_id uuid, name text);
    CREATE TABLE inventory_checks(id uuid PRIMARY KEY, department_id uuid, apparatus_id uuid, check_type text, status text, started_at timestamptz DEFAULT now(), completed_at timestamptz, review_status text);
    CREATE TABLE inventory_equipment(id uuid PRIMARY KEY, department_id uuid, name text, compartment_id uuid, item_order int);
    CREATE TABLE inventory_compartments(id uuid PRIMARY KEY,department_id uuid,label text,sort_order int);
    CREATE TABLE inventory_check_items(id uuid PRIMARY KEY, department_id uuid, check_id uuid, equipment_id uuid, result text, checked_at timestamptz, checked_by text, numeric_reading numeric, notes text);
    CREATE TABLE inventory_scba_check_entries(id uuid PRIMARY KEY, department_id uuid, check_id uuid, section text, label text, sort_order int,
      result text, checked_at timestamptz, checked_by text, psi numeric, notes text, equipment_id uuid, harness_number text, cylinder_number text);
    CREATE TABLE inventory_scba_templates(department_id uuid, apparatus_id uuid, pack_positions text[], spare_bottle_count int, active bool);
    CREATE TABLE inventory_readiness_exceptions(department_id uuid, check_item_id uuid);
    CREATE TABLE inventory_check_archives(check_id uuid PRIMARY KEY, department_id uuid, replacement_check_id uuid NOT NULL,
      archived_at timestamptz DEFAULT now(), archived_by text, reason text);
    CREATE FUNCTION public.inventory_guard_archive_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
    CREATE TRIGGER archive_guard BEFORE INSERT ON inventory_check_archives FOR EACH ROW EXECUTE FUNCTION inventory_guard_archive_insert();
    CREATE FUNCTION public.inventory_guard_archived_item() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS(SELECT 1 FROM inventory_check_archives WHERE check_id=OLD.check_id) THEN RAISE EXCEPTION 'Archived check entries are read only'; END IF;
        RETURN NEW;
      END $$;
    INSERT INTO inventory_apparatus_profiles VALUES ('${id(1)}','${dept}','1201'), ('${id(2)}','${dept}','1207'),
      ('${id(3)}','${dept}','1203'), ('${id(4)}','${dept}','1207'), ('${id(5)}','${id(5)}','1201');
    INSERT INTO inventory_checks(id,department_id,apparatus_id,check_type,status)
    SELECT id,department_id,id,'air_pack','in_progress' FROM inventory_apparatus_profiles;
    INSERT INTO inventory_scba_templates
    SELECT department_id,id,ARRAY['Driver','Passenger','Decontamination SCBA'],1,true FROM inventory_apparatus_profiles;
    INSERT INTO inventory_compartments VALUES ('${id(11)}','${dept}','Cab',1);
    INSERT INTO inventory_equipment VALUES ('${id(12)}','${dept}','Officer pack','${id(11)}',1);
    INSERT INTO inventory_check_items(id,department_id,check_id,equipment_id,result)
    VALUES ('${id(13)}','${dept}','${id(1)}','${id(12)}','pending');
    INSERT INTO inventory_scba_check_entries(id,department_id,check_id,section,label,result,sort_order,psi)
    VALUES ('${id(14)}','${dept}','${id(2)}','pack','Rear Right','pending',1,NULL),
      ('${id(15)}','${dept}','${id(4)}','pack','Rear Right','pending',1,4200);
  `);
  await pg.exec(migration("20261208040215_archive_unanswered_old_air_checks"));
  const states = (await pg.query("SELECT status FROM inventory_checks ORDER BY id")).rows.map(row => row.status);
  assert.deepEqual(states, ["cancelled", "cancelled", "in_progress", "in_progress", "in_progress"]);
  assert.equal((await pg.query("SELECT count(*)::int n FROM inventory_check_archives")).rows[0].n, 2);
  assert.equal((await pg.query("SELECT count(*)::int n FROM inventory_check_items")).rows[0].n, 1);
  assert.equal((await pg.query("SELECT count(*)::int n FROM inventory_scba_check_entries")).rows[0].n, 2);
  const report = check => pg.query("SELECT inventory_check_report($1,$2) report", [dept, check]);
  assert.equal((await report(id(1))).rows[0].report.items[0].equipment_name, "Officer pack");
  assert.equal((await report(id(2))).rows[0].report.items[0].equipment_name, "Rear Right");
  await assert.rejects(pg.query("UPDATE inventory_scba_check_entries SET psi=4500 WHERE id=$1", [id(14)]), /read only/);
});

test("a configured air check is available off schedule without making it due", () => {
  const data = {
    apparatus: [{id:"rig", status:"in_service"}], equipment:[], checks:[], checkItems:[], scbaEntries:[],
    scbaTemplates:[{apparatus_id:"rig", active:true, pack_positions:["Driver","Passenger"], spare_bottle_count:1}],
    inspectionSchedules:[{apparatus_id:"rig", active:true, check_type:"air_pack", day_of_week:2}],
  };
  const monday = new Date("2026-12-07T18:00:00Z");
  assert.deepEqual(rigQueue(data,"rig",monday).due,[]);
  assert.deepEqual(otherRigChecks(data,"rig",monday).map(({type,configured})=>[type,configured]),[["air_pack",3]]);
});
