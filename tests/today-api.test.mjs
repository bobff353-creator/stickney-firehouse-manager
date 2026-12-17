import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function routeFixture(permissions, failFleet = false, employee = null, transferred = []) {
  const inventoryCalls = [];
  let queries = 0;
  const db = { prepare(sql) {
    queries++;
    return { bind() { return this; }, async run() {}, async first() { if(sql.includes("employee_id_for_login"))return {id:employee};return sql.includes('pay_periods') ? {count:3} : {}; }, async all() {
      if (sql.includes('daily_log_staffing s')) return {results:[{employeeId:'crew',name:'Test Crew',rank:'Firefighter',timeIn:'0600',timeOut:'1800',actingOfficer:0}]};
      if (sql.includes('daily_log_approvals a')) return {results:[{shiftKey:'morning',officerName:'Test Officer',signInAt:'fixture',signInEquipment:JSON.stringify({Saw:{status:'Broken',detail:'Handoff private'}}),signInNote:'Private handoff'}]};
      if (sql.includes('SELECT report_number')) return {results:[{reportNumber:'fixture-call',timeOut:'0700',timeIn:'',callType:'Test incident',address:'Test location'}]};
      return {results:[]};
    }};
  }};
  const client = { from(table) {
    const row = { select() {return this;}, eq(key,value) {inventoryCalls.push([table,key,value]); return this;}, order() {return this;}, in(key,values) {assert.equal(key,"check_type");assert.ok(values.includes("weekly"));return this;}, not(key,op,values){assert.equal(key,"status");assert.equal(op,"in");assert.match(values,/closed/);return this;}, limit(n){assert.equal(n,5);return this;}, then(resolve,reject) {
      const result={data:table==='inventory_apparatus_profiles'?[{id:'u',name:'Test unit'}]:[{id:'u',status:'in_service'}],error:failFleet?{message:'fixture failure'}:null};
      return Promise.resolve(result).then(resolve,reject);
    }};
    return row;
  }};
  const exports = {};
  const dependencies = {
    '../../background-database':{backgroundDatabase:()=>({prepare:()=>({bind:(d,destination)=>({first:async()=>{
      assert.equal(d,'department-fixture');
      return {transferred,alerts:[...(!transferred.includes('issue')?[{id:'issue',item:'Test defect',status:'Combined alert',detail:'Broken'}]:[]),{id:'new',item:destination,status:'Check alert',detail:'Fill ½'}]};
    }})})})},
    '../../server-permissions': { permissionsForEmail: async()=>new Set(permissions), hasAnyPermission:async(_request,_db,required)=>required.some(value=>permissions.includes(value)) },
    '../../../db/bootstrap': {ensureDatabase:async()=>db},
    '../../dispatch-daily-log': {projectDispatchIntoDailyLog:async()=>{}},
    '../../department-schedule': {scheduleQueryDates:()=>[],scheduledStaffingForLog:()=>[]},
    '../../operational-day': {chicagoOperationalContext:()=>({operationalDate:'2026-10-05',calendarDate:'2026-10-05',minutes:420})},
    '../../lib/fleet-projections': {openFleetEquipmentIssues:async(_client,department)=>{inventoryCalls.push(['issues','department_id',department]);if(failFleet)throw Error('Fixture unavailable');return [{id:'issue',item:'Test defect',status:'high priority',detail:'Repair private'}];},pendingDailyFleetChecks:async()=>[{id:'check'}]},
    '../../lib/supabase-server': {createInventorySupabaseClient:async()=>client},
    '../../operational-deadlines': {nextOperationalDeadline:()=>null},
  };
  vm.runInNewContext(ts.transpileModule(readFileSync('app/api/dashboard/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Response,URL,console:{error(){}},require:name=>{assert.ok(name in dependencies,name);return dependencies[name];}});
  return {GET:exports.GET,inventoryCalls,queries:()=>queries};
}
const request = () => new Request('https://portal.test/api/dashboard?scope=today',{headers:{'oai-authenticated-user-email':'fixture@example.test','x-department-id':'department-fixture'}});

test('Today rejects absent dashboard access before any records are read', async()=>{
  for(const grants of [[],['operations_board.view'],['inventory.view']]) {
    const fixture=routeFixture(grants),response=await fixture.GET(request());
    assert.equal(response.status,403);
    assert.equal(fixture.queries(),0);
    assert.equal(fixture.inventoryCalls.length,0);
  }
});
test('server redacts log, fleet, payroll and response without module grants',async()=>{
  const fixture=routeFixture(['dashboard.view']),response=await fixture.GET(request()),data=await response.json();
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  assert.equal(data.onDuty.length,1);
  assert.equal(data.fleet,null);assert.equal(data.checksDue,null);assert.equal(data.activeCalls,null);assert.equal(data.previousShift,null);
  assert.equal(data.approvals.logs,null);assert.equal(data.approvals.payroll,null);
  assert.equal(fixture.inventoryCalls.length,0);
  assert.doesNotMatch(JSON.stringify(data),/private|Test defect|Test incident|Test Officer/);
});
test('authorized sources are scoped to the verified department and omit full incident payloads',async()=>{
  const fixture=routeFixture(['dashboard.view','inventory.view','daily_log.view','payroll.manage','field_preplans.view']),response=await fixture.GET(request()),data=await response.json();
  assert.equal(response.status,200);assert.equal(data.fleet[0].id,'u');assert.equal(data.fleetIssuesAvailable,true);assert.equal(data.checksDue,1);
  assert.equal(data.equipmentIssues.length,2);assert.equal(data.approvals.payroll,3);assert.equal(data.activeCalls.length,1);
  assert.deepEqual(Object.keys(data.activeCalls[0]).sort(),['address','callType','reportNumber']);
  assert.ok(fixture.inventoryCalls.length>=3);
  for (const table of ['issues','inventory_apparatus_profiles','department_apparatus','inventory_checks','inventory_work_orders']) {
    assert.ok(fixture.inventoryCalls.some(([name,key,value])=>name===table&&key==='department_id'&&value==='department-fixture'),table);
  }
  for(const [name,key,value] of fixture.inventoryCalls){
    if(key==='department_id') assert.equal(value,'department-fixture');
    else assert.deepEqual([name,key,value],['inventory_checks','status','in_progress']);
  }
});
test('failed fleet reads are unknown, not an empty operational all-clear',async()=>{
  const fixture=routeFixture(['dashboard.view','inventory.view'],true),data=await (await fixture.GET(request())).json();
  assert.equal(data.fleet,null);assert.equal(data.checksDue,null);assert.equal(data.fleetIssuesAvailable,false);
});

test('station board uses saved Daily Log staffing and equipment without exporting payroll or handoff notes',async()=>{
  const fixture=routeFixture(['operations_board.view']);
  const response=await fixture.GET(new Request('https://portal.test/api/dashboard?scope=live-operations',{headers:request().headers}));
  const board=await response.json();
  assert.equal(response.status,200);
  assert.equal(board.staffingSource,'daily_log');
  assert.equal(board.onDuty[0].employeeId,'crew');
  assert.equal(board.officerInCharge,'Test Officer');
  assert.equal(board.activeCalls[0].reportNumber,'fixture-call');
  assert.ok(board.equipmentIssues.some(row=>row.item==='Saw'));
  assert.ok(board.equipmentIssues.some(row=>row.item==='board'));
  assert.equal(board.equipmentIssues.filter(row=>row.id==='issue').length,1);
  assert.match(board.equipmentIssues.find(row=>row.id==='issue').detail,/Combined alert.*Repair private/);
  assert.equal(board.approvals,undefined);
  assert.equal(board.previousShift,undefined);
  assert.equal(board.fleetIssuesAvailable,true);
  assert.deepEqual(fixture.inventoryCalls,[['issues','department_id','department-fixture']]);
});

test('only the current roster receives on-duty check alerts in Today',async()=>{
  for(const employee of ['crew','other',null]){
    const fixture=routeFixture(['dashboard.view','inventory.view'],false,employee);
    const result=await (await fixture.GET(request())).json();
    assert.equal(result.equipmentIssues.some(row=>row.item==='duty'),employee==='crew');
  }
});

test('handed-off findings leave Live Ops without hiding unrelated check and shift issues',async()=>{
  const fixture=routeFixture(['operations_board.view'],false,null,['issue']);
  const result=await (await fixture.GET(new Request('https://portal.test/api/dashboard?scope=live-operations',{headers:request().headers}))).json();
  assert.equal(result.equipmentIssues.some(issue=>issue.id==='issue'),false);
  assert.ok(result.equipmentIssues.some(issue=>issue.item==='board'));
  assert.ok(result.equipmentIssues.some(issue=>issue.item==='Saw'));
});
