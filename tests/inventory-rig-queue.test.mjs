import assert from "node:assert/strict";
import test from "node:test";
import { rigQueue, otherRigChecks, rigReportsSavedToday } from "../app/inventory-rig-queue.ts";
import { incompleteRequiredFleetChecks, pendingDailyFleetChecks, weeklyDutyCheckMap } from "../app/lib/fleet-projections.ts";

const now = new Date("2026-11-21T15:00:00Z");
const rig = { id: "engine", name: "Engine", status: "in_service" };
const reserve = { id: "reserve", name: "Reserve", status: "out_of_service" };
const schedule = (apparatus_id, check_type, day_of_week = 6) => ({
  apparatus_id, check_type, day_of_week, active: true,
  start_time: "06:00", end_time: "12:00",
  feeds_operations_board: true, require_officer_signoff: true,
});
const records = {
  apparatus: [rig, reserve],
  equipment: [{ id: "radio", apparatus_id: rig.id, check_types: ["daily", "weekly", "inventory"] }],
  inspectionSchedules: [schedule(rig.id, "daily"), schedule(rig.id, "weekly"), schedule(reserve.id, "daily"), schedule(rig.id, "drug", 0)],
  checks: [
    { id: "daily", apparatus_id: rig.id, check_type: "daily", status: "in_progress", started_at: "2026-11-20T14:00:00Z" },
    { id: "weekly", apparatus_id: rig.id, check_type: "weekly", status: "completed", completed_at: "2026-11-16T06:30:00Z", review_status: "pending" },
    { id: "count", apparatus_id: rig.id, check_type: "inventory", status: "in_progress" },
  ],
  checkItems: [{ check_id: "daily", result: "pass" }, { check_id: "daily", result: "pending" }],
  scbaTemplates: [], scbaEntries: [],
};

test("Checks offers configured optional work without duplicating due/resumable checks or inventing items", () => {
  assert.deepEqual(otherRigChecks(records, rig.id, now).map(job => job.type), ["weekly"]);
  const empty = { ...records, equipment: [], scbaTemplates: [] };
  assert.deepEqual(otherRigChecks(empty, rig.id, now), []);
  assert.deepEqual(otherRigChecks(records, "foreign-rig", now), []);
  assert.deepEqual(otherRigChecks({ ...records, equipment: [{ id: "old", apparatus_id: rig.id, check_types: ["drug"], retired_at: "2026-01-01" }] }, rig.id, now), []);
  const reserveData = { ...records, equipment: [{ id: "reserve-radio", apparatus_id: reserve.id, check_types: ["daily", "weekly", "inventory"] }] };
  const optional = otherRigChecks(reserveData, reserve.id, now);
  assert.equal(optional.some(job => job.type === "daily"), false);
});

function mockSupabase(data) {
  const tables = {
    inventory_meter_status: data.meters || [],
    inventory_inspection_schedules: data.inspectionSchedules,
    inventory_apparatus_profiles: data.apparatus,
    department_apparatus: data.apparatus,
    inventory_checks: data.checks,
  };
  return { from(table) {
    let rows = tables[table];
    const query = {
      select: () => query,
      eq(key, value) { if (key !== "department_id") rows = rows.filter(row => row[key] === value); return query; },
      in(key, list) { rows = rows.filter(row => list.includes(row[key])); return query; },
      or: () => query,
      range: (from, to) => { rows = rows.slice(from, to + 1); return query; },
      order: () => query,
      limit: () => query,
      then(resolve) { resolve({ data: rows, error: null }); },
    };
    return query;
  } };
}

test("same completion and service exemptions as officer sign-out and Live Operations", async () => {
  const queue = rigQueue(records, rig.id, now);
  const board = await pendingDailyFleetChecks(mockSupabase(records), "test", "2026-11-21");
  const required = await incompleteRequiredFleetChecks(mockSupabase(records), "test", "2026-11-21");
  assert.deepEqual(queue.due.map(job => job.type), board.map(job => job.checkType));
  assert.deepEqual(queue.due.filter(job => job.signOutRequired).map(job => job.type), required.map(job => job.checkType));
  assert.deepEqual(queue.due.map(job => [job.activeId, job.total, job.pending]), [["daily", 2, 1]]);
  assert.deepEqual(queue.unfinished.map(job => job.activeId), ["count"]);
  assert.deepEqual(rigQueue(records, reserve.id, now).exempt, ["daily"]);
});

test("board duty links respect the board switch and out-of-service exemptions independently of Daily Duties", async()=>{
  const data={...records,checks:[],inspectionSchedules:[
    {...schedule(rig.id,"weekly"),feeds_daily_duties:true,feeds_operations_board:false},
    schedule(reserve.id,"daily"),schedule(reserve.id,"weekly"),schedule(reserve.id,"drug")
  ]};
  const args=[mockSupabase(data),"test",[{id:"today",dayOfWeek:6}],"2026-11-21"];
  const links=await weeklyDutyCheckMap(...args,"feeds_operations_board");
  assert.deepEqual(links.get("today").map(c=>[c.checkType,c.status]),[["daily","not_needed"],["weekly","not_needed"],["drug","pending"]]);
  assert.deepEqual((await pendingDailyFleetChecks(args[0],"test",args[3])).map(c=>c.checkType),["drug"]);
  assert.deepEqual((await weeklyDutyCheckMap(...args)).get("today").map(c=>c.unit),["Engine"]);
});

test("Live Ops follows the first-out meter across engine swaps without changing open inspections", async()=>{
  for(const [first,second] of [["1201","1203"],["1203","1201"]]){
    const apparatus=[first,second,"1204"].map(name=>({id:"rig-"+name,name,status:"in_service"}));
    const [lead,other,truck]=apparatus.map(a=>a.id);
    const assigned=apparatus_id=>({apparatus_id,check_type:"weekly",check_id:null,result:"due"});
    const pending={...assigned(other),check_id:"old",result:"pending"};
    const data={apparatus,inspectionSchedules:apparatus.map(a=>schedule(a.id,"weekly")),
      checks:[{apparatus_id:other,check_type:"weekly",id:"old",status:"in_progress"}],
      meters:[assigned(lead),assigned(truck),pending]};
    const rows=async(source="live-operations")=>Object.fromEntries((await pendingDailyFleetChecks(mockSupabase(data),"test","2026-11-21",source)).map(c=>[c.unit,c.meterStatus]));
    assert.deepEqual(await rows(),{[first]:"MSA + Sensit due",[second]:undefined,"1204":"MSA + Sensit due"});
    assert.equal((await rows("check"))[second],"MSA + Sensit not done");
    pending.result="failed";
    assert.equal((await rows())[second],"MSA + Sensit issue");
    apparatus[1].status="out_of_service";
    assert.equal(Object.hasOwn(await rows(),second),false);
    data.checks.push({apparatus_id:lead,check_type:"weekly",id:"started-as-reserve",status:"in_progress"});
    assert.equal((await rows())[first],"MSA + Sensit · verify assignment");
    data.meters.push({...assigned(lead),check_id:"started-as-reserve",result:"pending"});
    assert.equal((await rows())[first],"MSA + Sensit not done");
  }
});

test("a scheduled sign-out requirement without a template stays visible", () => {
  const { due } = rigQueue({ ...records, equipment: [], checks: [] }, rig.id, now);
  assert.deepEqual(due.map(job => [job.type, job.configured, job.signOutRequired]), [["daily", 0, true], ["weekly", 0, true]]);
  assert.deepEqual(rigQueue(records, "unknown-unit", now).due, []);
});

test("saved reports show only the selected rig's submissions today in Chicago, including changes requested", () => {
  const report = (id, completed_at, overrides = {}) => ({ id, apparatus_id: rig.id, check_type: "daily", status: "completed", completed_at, ...overrides });
  const rows = [
    report("previous-day", "2026-11-21T05:59:59Z"),
    report("midnight", "2026-11-21 06:00:00+00"),
    report("different-rig", now.toISOString(), { apparatus_id: reserve.id }),
    report("unfinished", now.toISOString(), { status: "in_progress" }),
    report("invalid", "not a timestamp"),
    report("return-for-changes", now.toISOString(), { review_status: "changes_requested" }),
  ];
  assert.deepEqual(rigReportsSavedToday(rows, rig.id, now).map(row => [row.id, row.reviewStatus]), [
    ["return-for-changes", "changes_requested"], ["midnight", ""],
  ]);
});

test("board and officer log pair a meter with its parent without adding another required check", async () => {
  const data={...records,apparatus:[rig],checks:[],inspectionSchedules:[schedule(rig.id,"daily"),schedule(rig.id,"weekly")],
    meters:["daily","weekly"].map(check_type=>({apparatus_id:rig.id,check_type,check_id:null,result:"due"}))};
  const check = async expected => {
    for(const project of [pendingDailyFleetChecks,incompleteRequiredFleetChecks]){
      const rows=await project(mockSupabase(data),"test","2026-11-21");
      assert.deepEqual(rows.map(row=>row.meterStatus),expected);
    }
  };
  await check(["5-gas meter due","MSA + Sensit due"]);
  data.checks.push({apparatus_id:rig.id,check_type:"daily",id:"open",status:"in_progress"});
  await check([undefined,"MSA + Sensit due"]);
  const item={apparatus_id:rig.id,check_type:"daily",check_id:"open",result:"pending"};
  data.meters.push(item);
  await check(["5-gas meter not done","MSA + Sensit due"]);
  item.result="pass";
  await check(["5-gas meter saved","MSA + Sensit due"]);
  item.result="failed";
  await check(["5-gas meter issue","MSA + Sensit due"]);
  Object.assign(data.checks[0],{status:"completed",completed_at:now.toISOString()});
  await check(["MSA + Sensit due"]);
});
