import assert from "node:assert/strict";
import test from "node:test";
import { fleetCheckShift, fleetChecksForShift } from "../app/fleet-check-shift.ts";
import { incompleteRequiredFleetChecks } from "../app/lib/fleet-projections.ts";

test("deadlines belong to the shift ending at the boundary", () => {
  for (const [time, shift] of [["06:00", "overnight"], ["06:01", "morning"], ["12:00", "morning"], ["12:01", "afternoon"], ["18:00", "afternoon"], ["18:01", "overnight"], ["00:00", "overnight"], ["03:30:00", "overnight"]]) {
    assert.equal(fleetCheckShift(time), shift, time);
  }
});
test("morning requirements do not block afternoon or overnight", () => {
  const checks = [{ id: "daily", endTime: "12:00" }, { id: "weekly", endTime: "17:00" }, { id: "night", endTime: "23:00" }];
  assert.deepEqual(fleetChecksForShift(checks, "morning").map(x => x.id), ["daily"]);
  assert.deepEqual(fleetChecksForShift(checks, "afternoon").map(x => x.id), ["weekly"]);
  assert.deepEqual(fleetChecksForShift(checks, "overnight").map(x => x.id), ["night"]);
});
test("invalid deadlines cannot be silently assigned to a shift", () => {
  for (const time of ["", "24:00", "12:60", "bad"]) assert.equal(fleetCheckShift(time), null);
});

test("Sunday log includes Monday early-morning requirements and their completion", async () => {
  const schedules = [
    { apparatus_id: "unit", check_type: "daily", day_of_week: 0, start_time: "06:00", end_time: "12:00" },
    { apparatus_id: "unit", check_type: "air_pack", day_of_week: 1, start_time: "00:00", end_time: "05:00" },
    { apparatus_id: "unit", check_type: "inventory", day_of_week: 0, start_time: "00:00", end_time: "05:00" },
    { apparatus_id: "unit", check_type: "weekly", day_of_week: 1, start_time: "06:00", end_time: "12:00" },
  ];
  const checks = [];
  const tables = { inventory_meter_status: [], inventory_inspection_schedules: schedules, inventory_apparatus_profiles: [{ id: "unit", name: "1201" }], department_apparatus: [{ id: "unit", status: "in_service" }], inventory_checks: checks };
  const supabase = { from(table) {
    const query = { select() { return query; }, eq() { return query; }, in() { return query; }, or() { return query; }, range() { return query; }, order() { return query; }, limit() { return query; }, then(resolve) { return Promise.resolve({ data: tables[table], error: null }).then(resolve); } };
    return query;
  } };
  const pending = await incompleteRequiredFleetChecks(supabase, "department", "2026-09-06");
  assert.deepEqual(pending.map(x => x.checkType), ["daily", "air_pack"]);
  checks.push({ apparatus_id: "unit", check_type: "air_pack", status: "completed", completed_at: "2026-09-07T10:00:00Z" });
  const remaining = await incompleteRequiredFleetChecks(supabase, "department", "2026-09-06");
  assert.deepEqual(remaining.map(x => x.checkType), ["daily"]);
});

const types = ["daily","weekly","drug","inventory","air_pack"];
for (const type of types) {
  test(type + " clears only its own rig after submission, including before approval",async()=>{
    const date = "2026-12-16";
    const ids = ["unit-a", "unit-b"];
    const fleet = ids.map(id => ({ id, name:id, status:"in_service" }));
    const schedules = ids.flatMap(id => types.map(check_type => ({
      apparatus_id:id, check_type, day_of_week:3, start_time:"06:00", end_time:"12:00",
    })));
    const record = { id:"saved", apparatus_id:ids[0], check_type:type, status:"in_progress", review_status:"pending", completed_at:null };
    const checks = [...Array.from({length:1002},(_,i)=>({id:String(i),apparatus_id:"other",check_type:"daily",status:"in_progress"})),record];
    const tables={inventory_meter_status:[],inventory_inspection_schedules:schedules, inventory_apparatus_profiles:fleet, department_apparatus:fleet, inventory_checks:checks};
    let fail=false;
    const db={from(table){
      let rows=tables[table],scoped=false;
      const q={select:()=>q,in:()=>q,order:()=>q,
        eq(key,value){if(key==="department_id")scoped=value==="test";return q;},
        or(expression){assert.match(expression,/status.eq.completed/);return q;},
        range(from,to){rows=rows.slice(from,to+1);return q;},
        then(resolve){assert.ok(scoped);resolve(fail&&table==="inventory_checks"?{data:null,error:Error("Unavailable")}:{data:rows,error:null});},
      };return q;
    }};
    const outstanding=()=>incompleteRequiredFleetChecks(db,"test",date);
    const start=await outstanding();
    assert.equal(start.length,10);
    assert.equal(start.find(x=>x.apparatusId==="unit-a"&&x.checkType===type).status,"in_progress");
    record.status="completed";
    record.completed_at="2026-12-16T15:00:00Z";
    assert.deepEqual(await outstanding(),start.filter(x=>x.apparatusId!=="unit-a"||x.checkType!==type));
    record.review_status="changes_requested";
    assert.equal((await outstanding()).length,10);
    record.review_status="approved";
    record.completed_at="2026-12-14T16:00:00Z";
    assert.equal((await outstanding()).length,type==="weekly"?9:10);
    record.completed_at="2026-12-12T16:00:00Z";
    assert.equal((await outstanding()).length,10);
    fail=true;
    await assert.rejects(outstanding(),/Unavailable/);
  });
}
