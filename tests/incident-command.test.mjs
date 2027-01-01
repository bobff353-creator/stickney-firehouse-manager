import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

async function loadCommandModule() {
  const source = await readFile(new URL("../app/incident-command-state.ts", import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

function context() {
  return {
    actor: "Authenticated Officer",
    now: "2026-07-29T15:00:00.000Z",
    validPersonnel: new Set(["employee-1"]),
    validUnits: new Set(["E1201", "T1204"]),
    validLevels: new Set(["Floor 2", "Floor 1", "Basement"]),
  };
}

test("interval edits preserve elapsed PAR, confirmations, pause and due status",async()=>{
  const {emptyIncidentCommandState,reduceIncidentCommandState}=await loadCommandModule();
  let state=emptyIncidentCommandState();
  const at=(minutes,change)=>{
    state=reduceIncidentCommandState(state,change,{...context(),now:new Date(Date.parse(context().now)+minutes*60000).toISOString()}).state;
  };
  at(0,{action:"toggle-par"});
  at(1,{action:"confirm-par-unit",unitId:"E1201"});
  at(3,{action:"set-par-interval",intervalMinutes:10});
  assert.equal(state.par.status,"running");
  assert.equal(state.par.remainingSeconds,420);
  at(4,{action:"toggle-par"});
  at(6,{action:"set-par-interval",intervalMinutes:20});
  assert.equal(state.par.status,"paused");
  assert.equal(state.par.remainingSeconds,960);
  at(7,{action:"toggle-par"});
  at(24,{action:"set-par-interval",intervalMinutes:30});
  assert.equal(state.par.remainingSeconds,0);
  assert.ok(state.par.confirmations.E1201);
});

test("RIT readiness cannot follow a responding, resting or reassigned crew",async()=>{
  const {emptyIncidentCommandState,reduceIncidentCommandState}=await loadCommandModule();
  const ctx=context(), start=emptyIncidentCommandState();
  const save=(state,change)=>reduceIncidentCommandState(state,change,ctx).state;
  const stage={action:"assign-unit",unitId:"E1201",assignment:"Staging",status:"On scene",floor:"",side:""};
  const ready={action:"set-rit",unitId:"E1201",readiness:"ready",chiefEmployeeId:""};
  const provider={action:"set-rehab-sector",providerUnitId:"E1201",assignmentNote:"",chiefEmployeeId:""};
  assert.throws(()=>save(save(start,{...stage,status:"Responding"}),ready),/Review RIT/);
  const arrived=save(start,stage);
  ctx.now="2026-07-29T15:06:00.000Z";
  const team=save(arrived,ready);
  assert.equal(team.units.E1201.assignmentStartedAt,ctx.now);
  assert.throws(()=>save(team,provider),/separate crews/);
  assert.throws(()=>save(save(arrived,provider),ready),/separate crews/);
  for(const move of [{assignment:"Rehab",status:"Rehab"},{assignment:"Fire Attack",floor:"Floor 1"}]){
    const moved=save(team,{...stage,...move});
    assert.equal(moved.rit.readiness,"not_reported");
    assert.equal(moved.rit.unitId,"E1201");
    assert.throws(()=>save(moved,ready),/Review RIT/);
  }
});

test("assignment clocks use saved moves, survive refresh and PAR, and flag 15 minutes", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState,normalizeIncidentCommandState,assignmentElapsed}=await loadCommandModule();
  let state=emptyIncidentCommandState();
  const start=Date.parse(context().now);
  const at=seconds=>new Date(start+seconds*1000).toISOString();
  const save=(seconds,action)=>{
    state=reduceIncidentCommandState(state,action,{...context(),now:at(seconds)}).state;
    state=normalizeIncidentCommandState(JSON.parse(JSON.stringify(state)));
    return state.units.E1201.assignmentStartedAt;
  };
  state.units.T1204={assignment:"Staging",status:"Staged",floor:"",side:"",crewStrength:null};
  const attack={action:"assign-unit",unitId:"E1201",assignment:"Fire Attack",floor:"Floor 1",status:"On scene"};
  const par=structuredClone(state.par);
  assert.equal(save(0,{...attack,assignmentStartedAt:at(-60)}),at(0));
  assert.equal(state.units.T1204.assignmentStartedAt,undefined);
  assert.equal(save(50,{...attack,crewNames:"Example",crewStrength:3}),at(0));
  assert.deepEqual(state.par,par);
  assert.equal(save(60,{action:"confirm-par-unit",unitId:"E1201"}),at(0));
  assert.equal(save(70,{...attack,unitId:"T1204"}),at(0));
  assert.deepEqual(assignmentElapsed(at(0),start+899999),{text:"14:59",highlight:false});
  assert.deepEqual(assignmentElapsed(at(0),start+900000),{text:"15:00",highlight:true});
  assert.equal(assignmentElapsed(at(0),start+3601000).text,"1:00:01");
  for(const value of [undefined,"invalid",at(1)]) assert.equal(assignmentElapsed(value,start),null);
  assert.equal(save(905,{...attack,floor:"Floor 2"}),at(905));
  assert.equal(save(910,{...attack,floor:"Floor 2",assignment:"Overhaul"}),at(910));
  assert.equal(save(920,{...attack,floor:"",side:"C"}),at(920));
  assert.equal(save(930,{...attack,floor:"",side:"D"}),at(930));
  assert.equal(save(940,{...attack,floor:"",crewStrength:4}),at(930));
  const rest={action:"set-rehab",unitIds:["E1201"],chiefEmployeeId:""};
  assert.equal(save(950,rest),at(950));
  assert.equal(save(960,rest),at(950));
  assert.equal(save(990,{...rest,unitIds:[]}),at(990));
  assert.equal(state.units.T1204.assignmentStartedAt,at(70));
});

test("command roles survive refreshes, keep legacy assignments, and clear only linked unit duties on release", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState,normalizeIncidentCommandState,positionList,positionLabel} = await loadCommandModule();
  let state = emptyIncidentCommandState();
  state.positions.Operations="manual:Existing";
  state.positions.Safety="employee-1";
  const roles=["Interior Chief","Staging Chief","Scribe","EMS Chief","Plans Chief","Alpha Side Chief","Bravo Side Chief","Charlie Side Chief","Delta Side Chief","Division 1","Division 2","Division 3","custom:Water Supply"];
  for (const position of roles) {
    state=reduceIncidentCommandState(state,{action:"assign-position",position,assignee:position==="Scribe"?"employee-1":"unit:E1201"},context()).state;
  }
  state=normalizeIncidentCommandState(JSON.parse(JSON.stringify(state)));
  for(const key of roles) assert.ok(positionList(state).includes(key));
  assert.equal(positionLabel("Division 2"),"Division 2 Chief / Floor 2");
  assert.throws(()=>reduceIncidentCommandState(state,{action:"assign-position",position:"Scribe / Plans",assignee:"unit:E1201"},context()));
  assert.equal(state.positions.Operations,"manual:Existing");
  assert.equal(state.positions.Safety,"employee-1");
  assert.deepEqual(state.units,{});
  assert.equal(state.building.floorCount,null);
  for(const position of ["custom:water supply","custom:IC","custom:Scribe","custom:Division 1","custom:","custom:"+"x".repeat(49),"__proto__","Division 0","Division 21"]) {
    assert.throws(()=>reduceIncidentCommandState(state,{action:"assign-position",position,assignee:"employee-1"},context()));
  }
  const released=reduceIncidentCommandState(state,{action:"assign-unit",unitId:"E1201",status:"Released",assignment:"Staging"},context()).state;
  assert.deepEqual(positionList(released).slice(5),["Scribe"]);
  assert.equal(released.positions.Scribe,"employee-1");
  assert.equal(released.positions.Safety,"employee-1");
  assert.throws(()=>reduceIncidentCommandState(released,{action:"assign-position",position:"Division 1",assignee:"unit:E1201"},context()));
});

test("chiefs use arrived, available incident units across Command Positions, RIT and Rehab", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState,positionAssignee,positionList,availableChief}=await loadCommandModule();
  const apply=(state,change)=>reduceIncidentCommandState(state,change,context()).state;
  const state=emptyIncidentCommandState();
  const unit={assignment:"Staging",floor:"",side:"",status:"On scene",crewStrength:null};
  const rit={action:"set-rit",unitId:"E1201",chiefEmployeeId:"unit:T1204",readiness:"ready"};
  const rehab={action:"set-rehab-sector",providerUnitId:"",chiefEmployeeId:"unit:T1204",assignmentNote:"North"};
  const position={action:"assign-position",position:"RIT Chief",assignee:"unit:T1204"};
  for(const input of [undefined,{status:"Responding"},{status:"Rehab"},{status:"Released"},{floor:"Floor 2"},{side:"B"},
    {assignment:"Primary Search"},{assignment:"Ventilation",status:"Staged"}]){
    if(input)state.units.T1204={...unit,...input};
    for(const change of [rit,rehab,position])assert.throws(()=>apply(state,change));
  }
  state.units.T1204=unit;
  state.units.E1201={...unit,status:"Staged"};
  for(const chiefEmployeeId of ["employee-1","manual:BC","unit:OTHER"])assert.throws(()=>apply(state,{...rit,chiefEmployeeId}));
  const occupied=[
    apply(state,{...position,position:"Safety"}),
    apply(state,{...rehab,chiefEmployeeId:"",providerUnitId:"T1204"}),
    apply(state,{...rit,chiefEmployeeId:"",unitId:"T1204"}),
    apply(state,{...rit,chiefEmployeeId:"",additionalUnitIds:["T1204"]}),
    apply(state,{action:"set-rehab",unitIds:["T1204"],chiefEmployeeId:""})
  ];
  for(const board of occupied)for(const sector of ["rit","rehab"])assert.equal(availableChief(board,"T1204",sector),false);
  assert.throws(()=>apply(state,{...rit,unitId:"T1204"}));
  assert.throws(()=>apply(state,{...rehab,providerUnitId:"T1204"}));
  const team=apply(state,rit);
  assert.equal(positionAssignee(team,"RIT Chief"),"unit:T1204");
  assert.equal(apply(state,position).rit.chiefEmployeeId,"unit:T1204");
  assert.throws(()=>apply(team,rehab));
  assert.throws(()=>apply(team,{...position,position:"Safety"}));
  assert.throws(()=>apply(team,{action:"assign-unit",unitId:"T1204",assignment:"Fire Attack",floor:"Floor 2"}));
  const cleared=apply(team,{...position,assignee:""});
  assert.equal(cleared.rit.unitId,"E1201");
  assert.equal(cleared.rit.readiness,"ready");
  assert.ok(!positionList(cleared).includes("RIT Chief"));
  assert.throws(()=>apply(team,{...rehab,chiefEmployeeId:"unit:E1201"}));
  const staffed=apply(apply(state,position),{...rehab,chiefEmployeeId:"unit:E1201"});
  assert.equal(staffed.rehab.chiefEmployeeId,"unit:E1201");
  for(const [board,sector] of [[team,"rit"],[apply(state,rehab),"rehab"]]){
    const released=apply(board,{action:"assign-unit",unitId:"T1204",assignment:"Staging",status:"Released"});
    assert.equal(released[sector].chiefEmployeeId,"");
  }
});

test("Overhaul and write-in assignments keep their names through saved state and history", async () => {
  const { emptyIncidentCommandState, normalizeIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const overhaul = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "assign-unit", unitId: "E1201", assignment: "Overhaul" }, context());
  assert.equal(overhaul.state.units.E1201.assignment, "Overhaul");
  const writeIn = reduceIncidentCommandState(overhaul.state, { action: "assign-unit", unitId: "E1201", assignment: "write-in", customAssignment: "  Salvage  South  " }, context());
  assert.equal(normalizeIncidentCommandState(JSON.parse(JSON.stringify(writeIn.state))).units.E1201.assignment, "Salvage South");
  assert.match(writeIn.summary, /assigned to Salvage South/);
  assert.deepEqual(writeIn.state.rehab.unitIds, []);
  assert.deepEqual(writeIn.state.searches, {});
  for (const customAssignment of [" ", "x".repeat(61), "rehab"]) {
    assert.throws(() => reduceIncidentCommandState(overhaul.state, { action: "assign-unit", unitId: "E1201", assignment: "write-in", customAssignment }, context()));
  }
  assert.equal(overhaul.state.units.E1201.assignment, "Overhaul");
});

test("an outside side assignment clears the prior floor and keeps the unit assignment auditable", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const inside = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "assign-unit", unitId: "E1201", assignment: "Fire Attack", floor: "Floor 1" }, context());
  for (const side of ["A", "B", "C", "D"]) {
    const outside = reduceIncidentCommandState(inside.state, { action: "assign-unit", unitId: "E1201", assignment: "Overhaul", floor: "", side, status: "On scene" }, context());
    assert.deepEqual(outside.state.units.E1201, { assignment: "Overhaul", floor: "", side, status: "On scene", crewStrength: null, assignmentStartedAt:context().now });
    assert.match(outside.summary, new RegExp(`outside on Side ${side}`));
    assert.deepEqual(outside.state.searches, {});
  }
});

test("command state separates CAD units from audited manual on-scene units", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const empty = emptyIncidentCommandState();
  assert.throws(() => reduceIncidentCommandState(empty, { action: "assign-unit", unitId: "DEMO-1", assignment: "Fire Attack" }, context()), /incident or manually added unit/);
  const manualUnit = reduceIncidentCommandState(empty, { action: "add-manual-unit", unitId: "  bc 1  " }, context());
  assert.deepEqual(manualUnit.state.manualUnits, ["BC 1"]);
  assert.equal(manualUnit.state.units["BC 1"].status, "On scene");
  assert.equal(manualUnit.state.units["BC 1"].assignment, "Staging");
  assert.match(manualUnit.summary, /manually added on scene/);
  assert.throws(() => reduceIncidentCommandState(manualUnit.state, { action: "add-manual-unit", unitId: "E1201" }, context()), /already listed/);
  const cadPosition = reduceIncidentCommandState(empty, { action: "assign-position", position: "Incident Commander", assignee: "unit:E1201" }, context());
  assert.equal(cadPosition.state.positions["Incident Commander"], "unit:E1201");
  const assigned = reduceIncidentCommandState(empty, { action: "assign-unit", unitId: "E1201", assignment: "Fire Attack", status: "On scene", floor: "Floor 1", side: "A" }, context());
  assert.equal(assigned.state.units.E1201.assignment, "Fire Attack");
  assert.equal(assigned.state.units.E1201.floor, "Floor 1");
  assert.equal(assigned.state.revision, 1);
  const positioned = reduceIncidentCommandState(assigned.state, { action: "assign-position", position: "Incident Commander", assignee: "unit:E1201" }, context());
  assert.equal(positioned.state.positions["Incident Commander"], "unit:E1201");
  const manual = reduceIncidentCommandState(positioned.state, { action: "assign-position", position: "Safety", assignee: "manual:Chief Smith / BC-1" }, context());
  assert.equal(manual.state.positions.Safety, "manual:Chief Smith / BC-1");
});

test("previous chief names and employee links are retained until cleared, never offered for new assignments", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState:reduce}=await loadCommandModule();
  const saved=emptyIncidentCommandState();
  saved.rit.chiefEmployeeId="employee-1";
  saved.rehab.chiefEmployeeId="manual:Outside chief";
  const rit={action:"set-rit",...saved.rit,unitId:"E1201"};
  const rehab={action:"set-rehab",unitIds:[],chiefEmployeeId:saved.rehab.chiefEmployeeId};
  for (const change of [rit,rehab]) {
    assert.throws(()=>reduce(emptyIncidentCommandState(),change,context()));
    const same=reduce(saved,change,context()).state;
    assert.equal(same.rit.chiefEmployeeId,"employee-1");
    assert.equal(same.rehab.chiefEmployeeId,"manual:Outside chief");
  }
});

test("PAR is confirmed separately for each CAD unit", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const first = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "confirm-par-unit", unitId: "E1201" }, context());
  assert.deepEqual(Object.keys(first.state.par.confirmations), ["E1201"]);
  const second = reduceIncidentCommandState(first.state, { action: "confirm-par-unit", unitId: "T1204" }, context());
  assert.deepEqual(Object.keys(second.state.par.confirmations).sort(), ["E1201", "T1204"]);
  assert.equal(second.state.revision, 2);
});

test("calling for PAR clears only the current checkmarks and leaves a running or paused timer alone", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState: reduce } = await loadCommandModule();
  for (const running of [false, true]) {
    const start = emptyIncidentCommandState();
    const timed = running ? reduce(start, {action:"toggle-par"}, context()).state : start;
    const first = reduce(timed, {action:"confirm-par-unit",unitId:"E1201"}, context()).state;
    const before = reduce(first, {action:"confirm-par-unit",unitId:"T1204"}, context()).state;
    assert.throws(() => reduce(before, {action:"call-par"}, context()), /Confirm/);
    const result = reduce(before, {action:"call-par",confirmation:"CALL FOR PAR"}, context());
    assert.equal(result.eventType,"call-par");
    assert.match(result.summary,/2 previous confirmations/);
    assert.deepEqual(result.state.par, {...before.par, confirmations:{}});
    assert.equal(result.state.revision, before.revision+1);
    assert.equal(Object.keys(before.par.confirmations).length,2);
    const again = reduce(result.state, {action:"confirm-par-unit",unitId:"T1204"}, context());
    assert.deepEqual(Object.keys(again.state.par.confirmations), ["T1204"]);
  }
});

test("MAYDAY information belongs to its activation and retains a reported floor", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState:reduce, tacticalLevels, blankMayday } = await loadCommandModule();
  const initial=emptyIncidentCommandState(), ctx=context();
  const activate={action:"set-mayday",active:true,confirmation:"CONFIRM MAYDAY"};
  const active=reduce(initial,activate,ctx).state;
  const update={action:"mayday-details",activatedAt:ctx.now,details:{...blankMayday,floor:"Floor 2",crew:"E1201",names:"Fixture One",channel:"Red",extraAmbulance:"No",notes:"First line\nSecond line"}};
  assert.throws(()=>reduce(initial,update,ctx),/current MAYDAY/);
  assert.throws(()=>reduce(active,{...update,activatedAt:"stale"},ctx),/current MAYDAY/);
  assert.throws(()=>reduce(active,{...update,details:{...update.details,floor:"Floor 5"}},ctx),/building level/);
  assert.throws(()=>reduce(active,{...update,details:{...update.details,alarmUpgraded:"maybe"}},ctx),/valid alarm/);
  const saved=reduce(active,update,ctx);
  assert.equal(saved.state.mayday.details.alarmUpgraded,"Unknown");
  assert.ok(!saved.summary.includes("Fixture One"));
  assert.equal(saved.state.radioChannel,"");
  assert.ok(tacticalLevels(saved.state).includes("Floor 2"));
  const resolve={action:"set-mayday",active:false,confirmation:"RESOLVE MAYDAY"};
  assert.throws(()=>reduce(saved.state,resolve,ctx),/Confirm the recorded/);
  const resolution={confirmedNames:"Fixture One",transported:"No",notes:"Separate note"};
  assert.throws(()=>reduce(saved.state,{...resolve,resolution:{...resolution,confirmedNames:"Another"}},ctx),/Confirm the recorded/);
  assert.throws(()=>reduce(saved.state,{...resolve,resolution:{...resolution,transported:"maybe"}},ctx),/transport answer/);
  for (const notes of ["a".repeat(1001),"bad\u0000text",42]) {
    assert.throws(()=>reduce(active,{...update,details:{...update.details,notes}},ctx),/notes/);
    assert.throws(()=>reduce(saved.state,{...resolve,resolution:{...resolution,notes}},ctx),/notes/);
  }
  const older=reduce(saved.state,{...update,details:{...update.details,notes:undefined}},ctx);
  assert.equal(older.state.mayday.details.notes,update.details.notes);
  assert.equal(reduce(saved.state,{...update,details:{...update.details,notes:""}},ctx).state.mayday.details.notes,"");
  assert.equal(reduce(active,resolve,ctx).state.mayday.resolution.transported,"Unknown");
  const closed=reduce(saved.state,{...resolve,resolution},ctx).state;
  assert.deepEqual(closed.mayday.resolution,resolution);
  assert.equal(reduce(closed,activate,ctx).state.mayday.resolution,undefined);
  assert.deepEqual(closed.mayday.details,update.details);
  assert.throws(()=>reduce(closed,update,ctx),/current MAYDAY/);
  assert.equal(reduce(closed,activate,ctx).state.mayday.details,undefined);
});

test("new RIT additions must still be in staging when saved, existing crews stay linked",async()=>{
  const {emptyIncidentCommandState,reduceIncidentCommandState:reduce}=await loadCommandModule();
  const ctx=context(), start=emptyIncidentCommandState();
  start.units.E1201={assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  const add={action:"set-rit",unitId:"E1201",additionalUnitIds:["T1204"],chiefEmployeeId:"",readiness:"assembling"};
  const move=(state,assignment,status)=>reduce(state,{action:"assign-unit",unitId:"T1204",assignment,status},ctx).state;
  assert.throws(()=>reduce(start,add,ctx),/staging/);
  const staged=move(start,"Staging","Staged");
  for (const changed of [move(staged,"Staging","Responding"),move(staged,"Ventilation","On scene"),
    move(staged,"Rehab","Rehab"),{...staged,rehab:{...staged.rehab,providerUnitId:"T1204"}}]) {
    assert.throws(()=>reduce(changed,add,ctx),/staging/);
  }
  const team=reduce(staged,add,ctx).state;
  const changed=move(team,"RIT","On scene");
  assert.deepEqual(reduce(changed,{...add,readiness:"ready"},ctx).state.rit.additionalUnitIds,["T1204"]);
});

test("RIT validates every additional unit and release leaves the rest assigned for review",async()=>{
  const {emptyIncidentCommandState, reduceIncidentCommandState:reduce}=await loadCommandModule();
  const ctx=context(), start=emptyIncidentCommandState();
  start.rit.chiefEmployeeId="employee-1";
  start.units.E1201={assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  const set={action:"set-rit",unitId:"E1201",chiefEmployeeId:"employee-1",readiness:"ready"};
  start.units.T1204={assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  const team=reduce(start,{...set,additionalUnitIds:["T1204"]},ctx).state;
  assert.deepEqual(reduce(team,set,ctx).state.rit.additionalUnitIds,["T1204"]);
  for(const additionalUnitIds of [["E1201"],["not-authorized"],["T1204","T1204"]]) {
    assert.throws(()=>reduce(start,{...set,additionalUnitIds},ctx));
  }
  for(const unitId of ["T1204","E1201"]){
    const released=reduce(team,{action:"assign-unit",unitId,status:"Released",assignment:"Staging",floor:"",side:""},ctx).state;
    assert.equal(released.rit.unitId,unitId==="E1201"?"T1204":"E1201");
    assert.deepEqual(released.rit.additionalUnitIds,[]);
    assert.equal(released.rit.readiness,"not_reported");
    assert.equal(released.rit.chiefEmployeeId,"employee-1");
  }
});

test("Mayday activation and resolution require intentional confirmation phrases", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const empty = emptyIncidentCommandState();
  assert.throws(() => reduceIncidentCommandState(empty, { action: "set-mayday", active: true, confirmation: "yes" }, context()), /CONFIRM MAYDAY/);
  const activated = reduceIncidentCommandState(empty, { action: "set-mayday", active: true, confirmation: "CONFIRM MAYDAY" }, context());
  assert.equal(activated.state.mayday.active, true);
  assert.equal(activated.eventType, "mayday-activated");
  assert.throws(() => reduceIncidentCommandState(activated.state, { action: "set-mayday", active: false, confirmation: "done" }, context()), /RESOLVE MAYDAY/);
});

test("search completion, support, and tactical profile changes are revisioned", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState, tacticalLevels } = await loadCommandModule();
  const profile = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "set-building", floorCount: 2, basement: "present" }, context());
  assert.deepEqual(tacticalLevels(profile.state, 1), ["Floor 2", "Floor 1", "Basement"]);
  const search = reduceIncidentCommandState(profile.state, { action: "set-search", level: "Floor 1", phase: "primary", status: "confirmed" }, context());
  const support = reduceIncidentCommandState(search.state, { action: "set-support", resource: "Gas", status: "called" }, context());
  assert.equal(search.state.searches["Floor 1"].primary, "confirmed");
  assert.equal(support.state.support.Gas, "called");
  assert.equal(support.state.revision, 3);
});

test("tactical assignment automates search and rehab without losing the audited unit location", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const searching = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "assign-unit", unitId: "E1201", assignment: "Primary Search", status: "On scene", floor: "Floor 1", side: "A" }, context());
  assert.equal(searching.state.searches["Floor 1"].primary, "in_progress");
  assert.match(searching.summary, /primary search started/);
  const rehab = reduceIncidentCommandState(searching.state, { action: "assign-unit", unitId: "E1201", assignment: "Rehab", status: "Rehab", floor: "", side: "" }, context());
  assert.deepEqual(rehab.state.rehab.unitIds, ["E1201"]);
  assert.equal(rehab.state.units.E1201.status, "Rehab");
});

test("hazards and incident closeout are validated, timestamped, and locked", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState } = await loadCommandModule();
  const hazard = reduceIncidentCommandState(emptyIncidentCommandState(), { action: "add-hazard", label: "Electrical", floor: "Floor 1", side: "" }, context());
  assert.equal(hazard.state.hazards[0].label, "Electrical");
  assert.equal(hazard.state.hazards[0].floor, "Floor 1");
  assert.equal(hazard.state.hazards[0].status, "active");
  assert.throws(() => reduceIncidentCommandState(hazard.state, { action: "update-hazard", hazardId: hazard.state.hazards[0].id, status: "mitigated", mitigationNote: "" }, context()), /Describe how/);
  const mitigated = reduceIncidentCommandState(hazard.state, { action: "update-hazard", hazardId: hazard.state.hazards[0].id, status: "mitigated", mitigationNote: "Power isolated at the disconnect" }, context());
  assert.equal(mitigated.state.hazards[0].status, "mitigated");
  assert.equal(mitigated.state.hazards[0].mitigationNote, "Power isolated at the disconnect");
  assert.equal(mitigated.state.hazards[0].createdBy, "Authenticated Officer");
  assert.match(mitigated.summary, /marked mitigated/);
  assert.throws(() => reduceIncidentCommandState(mitigated.state, { action: "end-call", confirmation: "yes" }, context()), /END INCIDENT/);
  const ended = reduceIncidentCommandState(mitigated.state, { action: "end-call", confirmation: "END INCIDENT" }, context());
  assert.equal(ended.eventType, "incident-ended");
  assert.equal(ended.state.closeout.endedBy, "Authenticated Officer");
  assert.ok(ended.state.benchmarks["Incident terminated"]);
  assert.throws(() => reduceIncidentCommandState(ended.state, { action: "set-radio", radioChannel: "Fireground" }, context()), /incident is closed/i);
});

test("Command Board is under Field, permission gated, durable, and contains no copied demo identity", async () => {
  const [page, styles, route, permissions, bootstrap, migration] = await Promise.all([
    readFile(new URL("../app/incident-command-board.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/incident-command-board.module.css", import.meta.url), "utf8"),
    readFile(new URL("../app/api/incident-command/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/permissions.ts", import.meta.url), "utf8"),
    readFile(new URL("../db/bootstrap.ts", import.meta.url), "utf8"),
    readFile(new URL("../drizzle/0028_incident_command_board.sql", import.meta.url), "utf8"),
  ]);
  const menu = await readFile(new URL("../app/portal-menu-items.ts", import.meta.url), "utf8");
  assert.match(menu, /label: "Field".*page: "Command Board"/);
  assert.match(menu, /"Command Board": "incident_command\.view"/);
  assert.match(permissions, /incident_command\.manage/);
  assert.match(route, /dispatch_incidents/);
  assert.match(route, /field_preplans/);
  assert.match(route, /expectedRevision/);
  assert.match(route, /state\.manualUnits/);
  assert.match(bootstrap, /incident_command_events/);
  assert.match(migration, /incident_command_event_revision_idx/);
  assert.match(page, /confirm-par-unit/);
  assert.match(page, /requestFullscreen/);
  assert.match(page, /dropUnitOnFloor/);
  assert.match(page, /update-hazard/);
  assert.match(page, /icb-floor-unit/);
  assert.match(page, /searchExpanded/);
  assert.match(styles, /252px minmax\(470px, 1fr\) 292px/);
  assert.match(styles, /\.searchPanel\.expanded/);
  assert.match(page, /Tap a floor, side or Rehab/);
  assert.match(page, /<PositionEditor/);
  assert.match(page, /\+ Add position/);
  assert.match(page, /\+ ADD UNIT/);
  assert.match(page, /icb-add-unit-form/);
  assert.match(page, /add-manual-unit/);
  assert.match(page, /chiefPicker\("rehab",rehabChiefs\)/);
  assert.match(page, /chiefPicker\("rit",ritChiefs\)/);
  assert.match(page, /icb-idle-body/);
  assert.match(page, /icb-panel-toggle/);
  assert.match(page, /dropUnitOnSide/);
  assert.match(page, /dropUnitInRehab/);
  assert.match(page, /Primary Search.*primary search/si);
  assert.match(page, /armAlertTone/);
  assert.match(page, /icb-hazard-editor/);
  assert.match(page, /icb-history-drawer/);
  assert.match(page, /setConfirm\(\{ kind: "end-call", scope: editorScope, revision: state\.revision \}\)[^\n]*>End Call<\/button>/);
  assert.match(page, /Print Report/);
  assert.match(route, /UPDATE dispatch_incidents SET active=0,cleared_at/);
  assert.match(page, /ACTIVE-INCIDENT LAYOUT/);
  assert.match(page, /PREVIEW · NOT ACTIVE/);
  assert.match(page, /PAR \/ ACCOUNTABILITY/);
  assert.match(page, /manual:/);
  for (const side of ["A", "B", "C", "D"]) {
    assert.ok(page.includes(`outsideSide("${side}")`));
    assert.ok(styles.includes(`[data-side="${side}"]`));
  }
  assert.doesNotMatch(page, /360 Incident Command|Command 360|E-201|T-204|DEMO INCIDENT/i);
});

test("Roof crews retain timers and move off the roof without creating a floor search", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState,tacticalLevels,normalizeIncidentCommandState,freeIncidentUnit}=await loadCommandModule();
  const initial=emptyIncidentCommandState();
  const ctx=context();
  const move={action:"assign-unit",unitId:"E1201",assignment:"Primary Search",floor:"Roof",status:"On scene"};
  assert.throws(()=>reduceIncidentCommandState(initial,{...move,side:"B"},ctx),/Roof or/);
  const roof=normalizeIncidentCommandState(JSON.parse(JSON.stringify(reduceIncidentCommandState(initial,move,ctx).state)));
  assert.equal(roof.units.E1201.floor,"Roof");
  assert.equal(roof.units.E1201.assignmentStartedAt,ctx.now);
  assert.deepEqual(tacticalLevels(roof,1),["Floor 1"]);
  assert.deepEqual(roof.searches,{});
  assert.equal(freeIncidentUnit(roof,"E1201"),false);
  const next={...ctx,now:"2026-07-29T15:04:00.000Z"};
  const floor=reduceIncidentCommandState(roof,{...move,floor:"Floor 2"},next).state;
  assert.equal(floor.units.E1201.assignmentStartedAt,next.now);
  assert.equal(floor.searches["Floor 2"].primary,"in_progress");
  assert.equal(floor.searches.Roof,undefined);
});

test("free crews exclude responders, released units and sector, RIT and command assignments",async()=>{
  const {emptyIncidentCommandState,freeIncidentUnit}=await loadCommandModule();
  const state=emptyIncidentCommandState();
  const id="E1201";
  assert.equal(freeIncidentUnit(state,id),false);
  for(const status of ["Responding","Released","Rehab","Staged","On scene"]){
    state.units[id]={assignment:"Staging",status,floor:"",side:"",crewStrength:4};
    assert.equal(freeIncidentUnit(state,id),["Staged","On scene"].includes(status));
  }
  for(const update of [{rit:{...state.rit,unitId:id}},{rit:{...state.rit,additionalUnitIds:[id]}},
    {rehab:{...state.rehab,providerUnitId:id}},{rehab:{...state.rehab,chiefEmployeeId:"unit:"+id}},
    {rit:{...state.rit,chiefEmployeeId:"unit:"+id}},{positions:{Safety:"unit:"+id}}]){
    assert.equal(freeIncidentUnit({...state,...update},id),false);
  }
});

test("Roof is a hazard location independent of floor count, assignments and search levels", async () => {
  const { emptyIncidentCommandState, reduceIncidentCommandState, tacticalLevels, normalizeIncidentCommandState } = await loadCommandModule();
  const initial = emptyIncidentCommandState();
  const add = { action: "add-hazard", label: "Solar panels", floor: "Roof", side: "" };
  const result = reduceIncidentCommandState(initial, add, context());
  assert.match(result.summary, /on the roof/);
  const state = normalizeIncidentCommandState(JSON.parse(JSON.stringify(result.state)));
  assert.equal(state.hazards[0].floor, "Roof");
  assert.deepEqual(tacticalLevels(state), tacticalLevels(initial));
  assert.deepEqual(tacticalLevels(state, 2), ["Floor 2", "Floor 1"]);
  assert.throws(() => reduceIncidentCommandState(state, {...add, side:"A"}, context()), /Roof or/);
  assert.throws(() => reduceIncidentCommandState(state, {...add, floor:"Floor 7"}, context()), /valid hazard/);
  const update = reduceIncidentCommandState(state, {action:"update-hazard", hazardId:state.hazards[0].id, status:"resolved", mitigationNote:"Test note"}, context());
  assert.equal(update.state.hazards[0].status, "resolved");
  assert.equal(update.state.hazards[0].floor, "Roof");
  assert.match(update.summary, /on the roof/);
});

test("Released removes active duties and PAR and preserves incident history until an explicit return", async () => {
  const {emptyIncidentCommandState, reduceIncidentCommandState, tacticalLevels, normalizeIncidentCommandState}=await loadCommandModule();
  const ctx=context();
  const move=(state,mutation)=>reduceIncidentCommandState(state,mutation,ctx);
  const id="E1201";
  const active=emptyIncidentCommandState();
  active.positions.Safety="unit:E1201";
  active.positions.Operations="manual:Other";
  active.rit={unitId:id,chiefEmployeeId:"employee-1",readiness:"ready"};
  active.par.confirmations[id]={confirmedBy:"Test",confirmedAt:ctx.now};
  active.rehab.unitIds=[id];
  active.units[id]={status:"Rehab",assignment:"Rehab",floor:"",side:"",crewStrength:3};
  const result=move(active,{action:"assign-unit",unitId:id,status:"Released",assignment:"Rehab"});
  assert.match(result.summary,/E1201 released/);
  assert.equal(active.units[id].status,"Rehab");
  const released=normalizeIncidentCommandState(JSON.parse(JSON.stringify(result.state)));
  assert.equal(released.units[id].status,"Released");
  assert.equal(released.rit.readiness,"not_reported");
  assert.equal(released.rit.unitId,"");
  assert.equal(released.positions.Safety,"");
  assert.equal(released.positions.Operations,"manual:Other");
  assert.deepEqual(released.rehab.unitIds,[]);
  assert.deepEqual(released.par.confirmations,{});
  for(const mutation of [
    {action:"confirm-par-unit",unitId:id},
    {action:"set-rit",unitId:id,chiefEmployeeId:"",readiness:"ready"},
    {action:"set-rehab",unitIds:[id],chiefEmployeeId:""},
    {action:"assign-position",position:"Safety",assignee:"unit:"+id},
    {action:"assign-unit",unitId:id,assignment:"Staging",status:"On scene"}
  ])assert.throws(()=>move(released,mutation),/incident or manually added unit/);
  const back=move(released,{action:"return-unit",unitId:id});
  assert.deepEqual(back.state.units[id],{status:"On scene",assignment:"Staging",floor:"",side:"",crewStrength:null,assignmentStartedAt:context().now});
  assert.throws(()=>move(back.state,{action:"return-unit",unitId:id}),/released unit/);
  const old=structuredClone(active);
  old.units[id].status="Released";
  old.units[id].floor="Floor 2";
  assert.deepEqual(tacticalLevels(old),["Level unknown"]);
  assert.equal(normalizeIncidentCommandState(old).rit.unitId,"");
  assert.equal(old.rit.unitId,id);
  const primary=move(back.state,{action:"assign-unit",unitId:id,assignment:"Primary Search",floor:"Floor 2",status:"Released"});
  assert.deepEqual(primary.state.searches,{});
});

test("crew names stay optional, preserve partial lists through moves, and clear independently of headcount", async () => {
  const {emptyIncidentCommandState,reduceIncidentCommandState}=await loadCommandModule();
  const assign=(s,options)=>reduceIncidentCommandState(s,{action:"assign-unit", unitId:"E1201",assignment:"Staging",...options},context()).state;
  const saved=assign(emptyIncidentCommandState(),{crewStrength:3,crewNames:" Test One, Test Two "});
  assert.equal(saved.units.E1201.crewStrength,3);
  const moved=assign(saved,{floor:"Floor 2",assignment:"Fire Attack"});
  assert.equal(moved.units.E1201.crewNames,"Test One, Test Two");
  assert.throws(()=>assign(moved,{crewNames:"x".repeat(501)}),/500/);
  const cleared=assign(moved,{crewNames:" "});
  assert.equal(cleared.units.E1201.crewNames,undefined);
  assert.equal(cleared.units.E1201.crewStrength,3);
  const noCount=assign(emptyIncidentCommandState(),{crewNames:"Test One"});
  assert.equal(noCount.units.E1201.crewStrength,null);
});

test("the unit running Rehab remains separate from resting crews, including older board edits",async()=>{
  const {reduceIncidentCommandState,emptyIncidentCommandState,normalizeIncidentCommandState}=await loadCommandModule();
  const change=(s,m)=>reduceIncidentCommandState(s,m,context()).state;
  const rested=change(emptyIncidentCommandState(),{action:"assign-unit",unitId:"E1201",assignment:"Rehab"});
  const sector={action:"set-rehab-sector",providerUnitId:"T1204",assignmentNote:"North",chiefEmployeeId:""};
  const result=normalizeIncidentCommandState(change(rested,sector));
  assert.deepEqual(result.rehab.unitIds,["E1201"]);
  assert.equal(result.rehab.providerUnitId,"T1204");
  assert.deepEqual(result.units,rested.units);
  assert.throws(()=>change(result,{...sector,providerUnitId:"E1201"}),/resting/);
  assert.throws(()=>change(result,{...sector,providerUnitId:"not-on-scene"}),/incident or manually/);
  assert.throws(()=>change(result,{action:"assign-unit",unitId:"T1204",assignment:"Rehab"}),/running Rehab/);
  assert.throws(()=>change(result,{action:"set-rehab",unitIds:["T1204"],chiefEmployeeId:""}),/running Rehab/);
  assert.equal(change(result,{action:"set-rehab",unitIds:[],chiefEmployeeId:""}).rehab.providerUnitId,"T1204");
  const released=change(result,{action:"assign-unit",unitId:"T1204",status:"Released",assignment:"Staging"});
  assert.equal(released.rehab.providerUnitId,"");
  assert.deepEqual(released.rehab.unitIds,["E1201"]);
  assert.throws(()=>change(released,sector),/incident or manually/);
});
