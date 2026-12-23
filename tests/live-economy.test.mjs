import * as groups from '../app/inventory-equipment-groups.ts';
import { staffingSlot, boardReadDue } from '../app/board-cadence.ts';
import * as dailyModel from '../app/inventory-daily.ts';
import * as vehicleReadings from '../app/inventory-vehicle-readings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { privatePacketResponse } from '../app/lib/private-packet-response.ts';
import { createConditionalJsonReader } from '../app/conditional-json-reader.ts';
import { synchronizedSlide } from '../app/board-sync-clock.ts';
import * as inventoryIndex from '../app/inventory-index.ts';
import * as inventoryDrugModel from '../app/inventory-drug-model.ts';
import * as inventoryRecurrence from '../app/inventory-check-recurrence.ts';

const source = path => readFileSync(path, 'utf8');
function compileRoute(path, mocks) {
  const compiledModule = {exports:{}};
  vm.runInNewContext(ts.transpileModule(source(path), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {
    module:compiledModule,exports:compiledModule.exports,require:id=>{assert.ok(id in mocks,id);return mocks[id];},Request,Response,URL,console,
  });
  return compiledModule.exports;
}
test('bundled board rechecks all original scopes; unchanged content sends no payload',async()=>{
  const checks=[],state={call:'FIRST',denied:false,failed:false}; let stamp=0;
  const handler = kind => async request => {
    checks.push({kind,scope:new URL(request.url).searchParams.get('scope'),department:request.headers.get('x-department-id')});
    if(state.denied&&kind==='fleet')return Response.json({error:'Denied'},{status:403});
    if(state.failed&&kind==='duties')return Response.json({error:'Unavailable'},{status:503});
    return Response.json(kind==='dashboard'?{asOf:String(++stamp),activeCalls:[{reportNumber:state.call}]}:{items:[kind]});
  };
  const api=compileRoute('app/api/live-operations/route.ts',{
    '../dashboard/route':{GET:handler('dashboard')},'../daily-duties/route':{GET:handler('duties')},'../suite-context/route':{GET:handler('fleet')},
    '../../lib/private-packet-response':{privatePacketResponse},
    '../../lib/inventory-session':{verifyInventoryRequest:async()=>({ok:true,context:{grants:['operations_board.view']}})},
  });
  const request=revision=>new Request('https://fixture.invalid/api/live-operations',{headers:{'x-department-id':'fixture',...(revision?{'x-content-revision':revision}:{})}});
  const first=await api.GET(request());assert.equal(first.status,200);
  const revision=first.headers.get('x-content-revision');assert.ok(revision);
  const second=await api.GET(request(revision));assert.equal(second.status,204);assert.equal(await second.text(),'');
  assert.equal(checks.length,6);assert.ok(checks.every(check=>check.scope==='live-operations'&&check.department==='fixture'));
  state.call='NEW';const changed=await api.GET(request(revision));assert.equal(changed.status,200);assert.equal((await changed.json()).dashboard.payload.activeCalls[0].reportNumber,'NEW');
  state.denied=true;const denied=await api.GET(request(revision));assert.equal(denied.status,403);assert.doesNotMatch(await denied.text(),/FIRST|NEW|items/);
  state.denied=false;state.failed=true;const failed=await api.GET(request(revision));assert.equal(failed.status,200);assert.equal(failed.headers.get('x-content-revision'),null);assert.equal((await failed.json()).duties.status,503);
});

test('conditional reader reuses only confirmed content; denial/error never become cached success',async()=>{
  const calls=[];let status=200,payload={call:'ONE'};
  const reader=createConditionalJsonReader(async(url,init)=>{
    const request=new Request('https://fixture.invalid'+url,init);calls.push(request);
    if(status!==200)return new Response(status===204?null:JSON.stringify({error:'Denied'}),{status});
    return privatePacketResponse(request,payload);
  });
  assert.deepEqual(await (await reader.read('/api/example')).json(),payload);
  assert.deepEqual(await (await reader.read('/api/example')).json(),payload);
  assert.ok(calls[1].headers.get('x-content-revision'));
  payload={call:'TWO'};assert.deepEqual(await (await reader.read('/api/example')).json(),payload);
  status=403;assert.equal((await reader.read('/api/example')).status,403);
  status=204;await assert.rejects(reader.read('/api/example'),/no saved packet/);
  assert.equal(calls.at(-1).headers.get('x-content-revision'),null);
});

test('aborted or cleared reads cannot populate a later user/component packet',async()=>{
  let resolve;const reader=createConditionalJsonReader(()=>new Promise(done=>{resolve=done;}));
  const pending=reader.read('/api/example');reader.clear();resolve(Response.json({private:'old'},{headers:{'x-content-revision':'old'}}));
  await assert.rejects(pending,/canceled/);
  const controller=new AbortController();const aborted=reader.read('/api/example',{signal:controller.signal});controller.abort();resolve(Response.json({private:'old'}));await assert.rejects(aborted,/canceled/);
});

test('all TVs derive the same rotations from time, without a network timer',()=>{
  for(const duration of [8000,10000,12000]) for(const now of [0,59999,60000,Date.parse('2026-11-01T07:00:00Z')]) {
    assert.equal(synchronizedSlide(now,duration,7),Math.floor(now/duration)%7);
  }
  for(const file of ['operations-board','chief-board-panel','staffing-rotation'])assert.match(source(`app/${file}.tsx`),/synchronizedSlide\(Date.now\(\)/);
  assert.doesNotMatch(source('app/board-sync-clock.ts'),/fetch\(/);
});

test('Home summaries require document access but do not read document bodies or history',async()=>{
  const sql=[];let allowed=true;
  const db={prepare(query){sql.push(query);return{first:async()=>({count:17})};}};
  const api=compileRoute('app/api/resources/route.ts',{'../../box-card-save':{},'../../document-workflow-store':{},'../../document-workflow':{},'../../../db/bootstrap':{ensureDatabase:async()=>db},'../../server-permissions':{hasPermission:async()=>allowed}});
  const request=new Request('https://fixture.invalid/api/resources?type=policy&summary=1');
  assert.deepEqual(await (await api.GET(request)).json(),{count:17});assert.deepEqual(sql,['SELECT COUNT(*) count FROM policies']);
  allowed=false;assert.equal((await api.GET(request)).status,403);assert.equal(sql.length,1);
});

test('Inventory confirms unchanged packets only after fresh scoped reads; changes and errors stay visible',async()=>{
  const state={allowed:true,fail:false,name:'Fixture unit',reads:0};
  const rows={
    inventory_equipment:[{id:'item',compartment_id:'cabinet'},{id:'without-photo'},{id:'retired',retired_at:'2026-01-01'}],
    inventory_compartments:[{id:'cabinet',label:'Cabinet 1'}],
    inventory_photo_views:[{id:'newest',equipment_id:'item'},{id:'older',equipment_id:'item'}],
    inventory_stock_items:[{id:'stock',name:'Test gloves',unit:'boxes'},{id:'empty',name:'No lots',unit:'each'}],
    inventory_stock_lots:[{id:'lot-a',stock_item_id:'stock',quantity_on_hand:0},{id:'lot-b',stock_item_id:'stock',quantity_on_hand:5}],
    inventory_transactions:[{id:'request',stock_item_id:'stock'},{id:'orphan-request',stock_item_id:'removed'}],
  };
  const db={async rpc(name,args){
    assert.equal(name,'inventory_live_check_packet');assert.equal(args.p_department,'fixture');state.reads++;
    return {data:{checks:[],checkItems:[],scbaEntries:[]},error:state.fail?'Unavailable':null};
  },from(table){
    const filters=[];
    const query={
      select(){return query;},eq(key,value){filters.push([key,value]);return query;},order(){return query;},range(){return query;},
      in(){return query;},neq(){return query;},not(){return query;},is(){return query;},limit(){return query;},
      then(resolve,reject){
        state.reads++;assert.ok(filters.some(([key,value])=>key==='department_id'&&value==='fixture'));
        return Promise.resolve({data:table==='inventory_apparatus_profiles'?[{id:'rig',name:state.name}]:(rows[table]||[]),error:state.fail?'Unavailable':null}).then(resolve,reject);
      },
    };return query;
  }};
  const api=compileRoute('app/api/operations/route.ts',{
    '../../inventory-equipment-groups':groups,'../../inventory-daily':dailyModel,'../../inventory-vehicle-readings':vehicleReadings, '../../inventory-drug-model':inventoryDrugModel,
    '../../inventory-check-recurrence':inventoryRecurrence,
    '../../lib/supabase-server':{createInventorySupabaseClient:async()=>db},'../../inventory-air-input':{},'../../inventory-service-schedule':{},
    '../../lib/private-packet-response':{privatePacketResponse},
    '../../inventory-index':inventoryIndex,
    '../../lib/inventory-session':{verifyInventoryRequest:async()=>({ok:state.allowed,context:{department:{id:'fixture'},user:{email:'local@example.invalid'},role:'member'}}),sessionFailureResponse:()=>Response.json({error:'Denied'},{status:403})},
  });
  const request=revision=>new Request('https://fixture.invalid/api/operations',{headers:revision?{'x-content-revision':revision}:{}});
  const first=await api.GET(request());assert.equal(first.status,200);const revision=first.headers.get('x-content-revision');assert.ok(revision);
  const packet=await first.json();
  assert.deepEqual(packet.equipment.map(item=>[item.id,item.photo_url]),[['item','/api/digital-twin/media/newest'],['without-photo',null]]);
  assert.deepEqual(packet.retiredEquipment.map(item=>item.id),['retired']);
  assert.deepEqual(packet.stock.map(item=>[item.id,item.lot_id,item.quantity_on_hand]),[['stock','lot-a',0],['stock','lot-b',5],['empty',null,0]]);
  assert.deepEqual(packet.restockRequests.map(item=>[item.stock_item_name,item.unit]),[['Test gloves','boxes'],['Supply','units']]);
  const reads=state.reads;assert.equal((await api.GET(request(revision))).status,204);assert.equal(state.reads,reads*2);
  state.name='Changed fixture unit';const changed=await api.GET(request(revision));assert.equal(changed.status,200);assert.match(await changed.text(),/Changed fixture unit/);
  state.fail=true;assert.equal((await api.GET(request(revision))).status,503);
  state.allowed=false;const before=state.reads;assert.equal((await api.GET(request(revision))).status,403);assert.equal(state.reads,before);
  assert.match(source('app/inventory-operations.tsx'),/packetReader.current.read\('\/api\/operations'/);
});

test('poll safety, provider-cache freshness, and hidden noncritical panels retain their boundaries',()=>{
  assert.match(source('app/operations-board.tsx'),/fallbackMs: 30_000/);
  assert.match(source('app/respond.tsx'),/fallbackMs: 10_000/);
  assert.match(source('app/use-permissions.ts'),/setInterval\(refresh, 15000\)/);
  assert.match(source('app/inventory-operations.tsx'),/background && \(document.visibilityState === "hidden" \|\| !navigator.onLine\)/);
  assert.match(source('app/api/river-gauge/route.ts'),/next: \{ revalidate: 300 \}/);
  assert.doesNotMatch(source('app/api/river-gauge/route.ts'),/cacheEverything/);
  assert.match(source('app/chief-board-panel.tsx'),/fetch\("\/api\/river-gauge", \{ signal \}\)/);
});

test('Chicago schedule checks six times, including DST switch dates, and uses saved changes between slots',()=>{
  for(const date of ['2026-03-08','2026-11-01','2026-12-16']){
    const minutes=[];
    for(let m=1;m<1440;m++)if(staffingSlot(date,m)!==staffingSlot(date,m-1))minutes.push(m);
    assert.deepEqual(minutes,[345,600,705,900,1065,1260]);
  }
  assert.equal(staffingSlot('2026-12-15',1439),staffingSlot('2026-12-16',0));
  const due=(key,elapsed,healthy=true,boundary=false,slot=false,deadline=false)=>boardReadDue(key,elapsed,elapsed,elapsed,healthy,false,30000,boundary,slot,deadline);
  const board='dashboard,duties,fleet';
  assert.equal(due('chief',86400000),'none');
  assert.equal(due('chief',600000,false),'full');
  assert.equal(due('staffing',300000),'none');
  assert.equal(due('staffing',12000,true,false,true),'full');
  assert.equal(due('staffing',1000,true,false,false,true),'full');
  assert.equal(due(board,30000,false),'calls');
  assert.equal(due(board,300000,true),'calls');
  assert.equal(due(board,600000,false),'full');
  assert.equal(boardReadDue(board,40000,40000,600000,false,false,30000,false,false,false,true),'calls');
  assert.equal(boardReadDue('chief',600000,0,0,false,false,30000,false,false,false,true),'none');
  assert.equal(due(board,1000,true,true),'full');
  assert.equal(due('respond',300000,true),'full');
});
test('call-only reconciliation uses the manual and CAD projection, skips all schedule and inventory reads, and rechecks access',async()=>{
  const seen=[];
  let authorized=true;
  const db={prepare(query){
    seen.push(query);
    const q={bind:()=>q,run:async()=>({}),all:async()=>({results:query.startsWith('SELECT report_number')?[{reportNumber:'manual',timeOut:'1015'},{reportNumber:'closed',timeOut:'0800',timeIn:'0830'}]:query.includes('narrative')?[{reportNumber:'cad'},{reportNumber:'manual'}]:[]})};return q;
  }};
  const route=compileRoute('app/api/dashboard/route.ts',{
    '../../background-database':{backgroundDatabase:()=>assert.fail('Call-only refresh must skip alerts')},
    '../../server-permissions':{hasAnyPermission:async()=>authorized},'../../../db/bootstrap':{ensureDatabase:async()=>db},
    '../../dispatch-daily-log':{},'../../department-schedule':{},'../../lib/fleet-projections':{},'../../lib/supabase-server':{},
    '../../operational-day':{chicagoOperationalContext:()=>({operationalDate:'2026-12-16',minutes:700})},
    '../../operational-deadlines':{nextOperationalDeadline:()=>99}
  });
  const req=new Request('https://fixture.invalid/api/dashboard?scope=live-operations&calls=1');
  const data=await (await route.GET(req)).json();
  assert.deepEqual(data.activeCalls.map(call=>call.reportNumber),['cad','manual']);
  assert.equal(data.nextChangeAt,99);
  assert.equal(seen.length,4);
  assert.doesNotMatch(seen.join(' '),/inventory|station_shift|staffing|pay_periods|employee_profiles/);
  authorized=false;assert.equal((await route.GET(req)).status,403);assert.equal(seen.length,4);
});
