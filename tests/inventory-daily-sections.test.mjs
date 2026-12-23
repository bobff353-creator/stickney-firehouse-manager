import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { dailyBadge, dailySetup, dailySection, dailyTool, savedToolLevel, toolNotes, validToolResult } from "../app/inventory-daily.ts";

const tool = {section:"tools", level:"fuel", question:"Starts and runs"};
test("legacy daily locations keep their response, overrides apply to one rig item", () => {
  for (const [location, label] of [["Vehicle","Vehicle"], ["Engine Compartment","Vehicle"], ["Pump / Booster Tank","Pump / Booster"],
    ["Pump / Booster & Foam Tank","Pump / Booster"], ["Cab","Equipment"], ["Tools & Equipment","Small tools & electronics"]]) {
    const row = {compartment_label:location};
    assert.equal(dailySection(row),label);
    assert.equal(dailyTool(row,"daily"),null);
    assert.equal(dailySection({...row,daily_setup:{section:"equipment"}}),"Equipment");
  }
  assert.equal(dailyTool({daily_setup:tool},"inventory"),null);
  assert.equal(dailyBadge({check_types:["inventory"]}), "Daily check · Off");
  for (const input of [{...tool,section:"bad"}, {...tool,level:"diesel"}, {...tool,question:" "}, {section:"pump",question:"a"}]) assert.equal(dailySetup(input),null);
});

test("cab fuel and odometer readings belong to Vehicle in setup, preview and resumed daily checks", () => {
  const cab = {compartment_label:"Cab", check_types:["daily"], daily_setup:null};
  const rigs = [
    ["35e82fda-62b1-445b-a5c2-d74dd2740bc6", "Record miles"],
    ["7c876af3-9658-4d9d-bed3-0e9e6a51dda7", "Record miles"],
    ["0361330e-6cf9-454c-8356-f5d9f968da35", "Record mileage"],
    ["6e5c8802-db7b-4379-95a2-8a7108f0a2bc", "Record mileage"],
  ];
  for (const [fuelId, mileage] of rigs) {
    for (const [id, name] of [[fuelId,"Fuel - fill at 3/4"],["odometer",mileage]]) {
      assert.equal(dailyBadge({...cab,id,name}), "Daily · Vehicle");
      for (const result of ["pending","pass"]) {
        const row = {...cab,id:"check-item",equipment_id:id,equipment_name:name,result};
        assert.equal(dailySection(row),"Vehicle");
        assert.equal(dailySection({...row,daily_setup:{section:"equipment"}}),"Equipment");
      }
    }
  }
  for (const name of ["Knox Box keys","Fuel card and PIN","Saw fuel level","Resource books"]) {
    assert.equal(dailySection({...cab,equipment_name:name}),"Equipment");
  }
  assert.equal(dailySection({...cab,name:"Saw",daily_setup:tool}),"Small tools & electronics");
});

test("Postgres captures same-rig daily settings only, freezes them and validates readings with actual crew note format", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create table inventory_equipment(id int,department_id int,apparatus_id int,response_type text default 'pass_fail');
    create table inventory_checks(id int,department_id int,apparatus_id int,check_type text);
    create table inventory_check_items(id int,department_id int,check_id int,equipment_id int,result text default 'pending',notes text);
    insert into inventory_check_items values(0,1,1,1,'pass','old');
    insert into inventory_checks values(1,1,1,'daily'),(2,1,1,'weekly'),(3,1,2,'daily'),(4,2,1,'daily');
    insert into inventory_equipment(id,department_id,apparatus_id) values(1,1,1);
  `);
  await db.exec(fs.readFileSync("supabase/migrations/20261223160000_inventory_daily_sections.sql","utf8"));
  const update = config => db.query("update inventory_equipment set daily_setup=$1",[JSON.stringify(config)]);
  await assert.rejects(update({...tool,question:""}));
  await assert.rejects(update({...tool,level:"bogus"}));
  await update(tool);
  await db.exec(`insert into inventory_check_items(id,department_id,check_id,equipment_id,daily_setup)
    select id,department_id,id,1,'{}' from inventory_checks`);
  const rows = (await db.query("select daily_setup from inventory_check_items order by id")).rows;
  assert.deepEqual(rows.map(row=>row.daily_setup),[null,tool,null,null,null]);
  await assert.rejects(db.exec("update inventory_check_items set daily_setup=null where id=1"));
  await assert.rejects(db.exec("update inventory_check_items set check_id=2 where id=1"));
  const record = (result, notes) => db.query("update inventory_check_items set result=$1,notes=$2 where id=1",[result,notes]);
  await assert.rejects(record("pass","Starts and runs: Pass"));
  await assert.rejects(record("pass","Fuel level: Unknown · Starts and runs: Pass"));
  await update({...tool, level:"battery"});
  await assert.rejects(record("pass","Battery charge: Full · Starts and runs: Pass"));
  for (const result of ["pass","failed","missing","damaged","not_applicable"]) {
    const reading = result==="pass" || result==="failed" ? "3/4" : "";
    const notes = toolNotes(tool,reading,result) + (result==="failed" ? "\nStopped running" : "");
    assert.equal(savedToolLevel(tool,notes),reading);
    assert.ok(validToolResult(tool,notes,result));
    await record(result,notes);
  }
  await db.exec("insert into inventory_check_items(id,department_id,check_id,equipment_id) values (5,1,1,1)");
  await db.exec("update inventory_check_items set result='pass',notes='Battery charge: 75% · Starts and runs: Pass' where id=5");
  assert.equal((await db.query("select notes from inventory_check_items where id=0")).rows[0].notes, "old");
});
