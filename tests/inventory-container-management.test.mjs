import * as groups from '../app/inventory-equipment-groups.ts';
import * as dailyModel from '../app/inventory-daily.ts';
import * as vehicleReadings from '../app/inventory-vehicle-readings.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as drug from '../app/inventory-drug-model.ts';
import * as recurrence from '../app/inventory-check-recurrence.ts';
import * as index from '../app/inventory-index.ts';
import {serviceScheduleInput} from '../app/inventory-service-schedule.ts';
import {airAssetInput,airSaveError} from '../app/inventory-air-input.ts';
import {privatePacketResponse} from '../app/lib/private-packet-response.ts';
const code=ts.transpileModule(readFileSync('app/api/operations/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(options={}){
 const rows=[{id:'box',department_id:'dept',apparatus_id:'rig',compartment_id:'place',item_type:'toolbox',name:'Box',retired_at:null,updated_at:'v1'},{id:'tool',department_id:'dept',apparatus_id:'rig',compartment_id:'place',parent_equipment_id:null,item_type:'individual',name:'Hammer',quantity_required:1,retired_at:null,updated_at:'v1',service_notes:'Keep service notes',check_types:['inventory'],serial_number:'Keep serial'}];
 const queries=[],history=[{equipment_id:'tool',equipment_name:'Original hammer',result:'pass'}];
 const db={from(table){const query={table,filters:[],changes:null};queries.push(query);const builder={select(){return builder;},eq(k,v){query.filters.push([k,v]);return builder;},is(k,v){return builder.eq(k,v);},update(changes){query.changes=changes;return builder;},async insert(record){if(rows.some(row=>row.id===record.id))return {error:{code:'23505'}};rows.push({retired_at:null,updated_at:null,...record});return {error:options.insertRace?{code:'23505'}:null};},async maybeSingle(){assert.ok(query.filters.some(([k,v])=>k==='department_id'&&v==='dept'),'every lookup/write is department scoped');const row=table==='inventory_compartments'?{id:'place',apparatus_id:'rig'}:rows.find(r=>query.filters.every(([k,v])=>r[k]===v));if(!row)return {data:null};if(query.changes){if(options.race)return {data:null};if(options.fail)return {error:Error('Fixture write failure')};Object.assign(row,query.changes);}return {data:structuredClone(row)};}};return builder;}};
 const imports={'../../inventory-equipment-groups':groups,'../../inventory-daily':dailyModel,'../../inventory-vehicle-readings':vehicleReadings, '../../inventory-drug-model':drug,'../../inventory-check-recurrence':recurrence,'../../inventory-index':index,'../../lib/private-packet-response':{privatePacketResponse},'../../inventory-service-schedule':{serviceScheduleInput},'../../inventory-air-input':{airAssetInput,airSaveError},'../../lib/supabase-server':{createInventorySupabaseClient:async()=>db},'../../lib/inventory-session':{verifyInventoryRequest:async()=>({ok:true,context:{department:{id:'dept'},user:{id:'user',email:'fixture@example.test'}}}),sameOriginInventoryRequest:()=>!options.foreignOrigin,canMutateInventory:(_c,p)=>{assert.equal(p,'inventory.setup.manage');return !options.member;},sessionFailureResponse:()=>Response.json({}, {status:401})}};
 const exports={};new Function('require','exports',code)(n=>{assert.ok(n in imports,n);return imports[n];},exports);
 return {rows,queries,history,post:body=>exports.POST(new Request('https://fixture.test/api/operations',{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}))};
}
const request=(operation,version='v1',extra={})=>({action:'manage_container_item',containerId:'box',equipmentId:'tool',operation,expectedUpdatedAt:version,...extra});
test('container add, edit and removal preserve IDs, service fields, location and saved check history',async()=>{
 const f=fixture(),before=structuredClone(f.history);
 assert.equal((await f.post(request('add'))).status,200);
 const tool=f.rows[1];assert.equal(tool.parent_equipment_id,'box');
 assert.equal((await f.post(request('edit',tool.updated_at,{name:'Claw hammer',quantityRequired:2}))).status,200);
 assert.equal(tool.name,'Claw hammer');assert.equal(tool.quantity_required,2);assert.equal(tool.serial_number,'Keep serial');assert.equal(tool.service_notes,'Keep service notes');
 assert.equal((await f.post(request('remove',tool.updated_at))).status,200);assert.equal(tool.parent_equipment_id,null);assert.equal(tool.compartment_id,'place');assert.deepEqual(f.history,before);assert.ok(f.queries.every(q=>!q.table.includes('check')));
});
test('container controls reject stale, foreign, nested, unassigned and denied changes without modifying equipment',async()=>{
 for(const option of [{member:true},{foreignOrigin:true}]){const f=fixture(option);assert.equal((await f.post(request('add'))).status,403);assert.equal(f.queries.length,0);}
 for(const mutate of [f=>f.rows[1].department_id='other',f=>f.rows[0].department_id='other']){const f=fixture();mutate(f);assert.equal((await f.post(request('add'))).status,404);}
 for(const mutate of [f=>f.rows[1].compartment_id='other',f=>f.rows[1].item_type='toolbox',f=>f.rows[0].item_type='individual']){const f=fixture();mutate(f);assert.equal((await f.post(request('add'))).status,400);}
 const f=fixture();assert.equal((await f.post(request('add','stale'))).status,409);assert.equal((await f.post(request('remove'))).status,409);assert.equal(f.rows[1].parent_equipment_id,null);
 for(const option of [{race:true},{fail:true}]){const f=fixture(option);assert.equal((await f.post(request('add'))).status,option.race?409:503);assert.equal(f.rows[1].parent_equipment_id,null);}
});
test('new contained items are created with a validated parent in their saved compartment',async()=>{
 const f=fixture(),body={action:'create_equipment',compartmentId:'place',name:'New tool',parentEquipmentId:'box',itemType:'individual',checkTypes:['inventory']};
 assert.equal((await f.post(body)).status,201);assert.equal(f.rows.at(-1).parent_equipment_id,'box');
 const invalid=fixture();invalid.rows[0].compartment_id='other';assert.equal((await invalid.post(body)).status,400);assert.equal(invalid.rows.length,2);
});
test('contained-item create retries reuse the saved ID without duplicates or overwriting changed work',async()=>{
 const id='c98de1b0-3aae-4b44-908f-96e63fe43b68';
 const body={action:'create_equipment',compartmentId:'place',name:'New tool',parentEquipmentId:'box',itemType:'individual',checkTypes:['inventory'],quantityRequired:2,createAttemptId:id};
 const f=fixture();assert.equal((await f.post(body)).status,201);assert.equal((await f.post(body)).status,200);assert.equal(f.rows.length,3);assert.equal(f.rows.at(-1).id,id);
 assert.equal((await f.post({...body,name:'Changed request'})).status,409);assert.equal(f.rows.length,3);assert.equal(f.rows.at(-1).name,'New tool');
 f.rows.at(-1).service_notes='Newer saved work';assert.equal((await f.post(body)).status,409);assert.equal(f.rows.at(-1).service_notes,'Newer saved work');
 const race=fixture({insertRace:true});assert.equal((await race.post(body)).status,200);assert.equal(race.rows.length,3);
 const foreign=fixture();foreign.rows.push({...f.rows.at(-1),department_id:'other'});assert.equal((await foreign.post(body)).status,503);assert.equal(foreign.rows.length,3);
 assert.equal((await fixture().post({...body,createAttemptId:'bad'})).status,400);
});

test('container edits save required per-unit fields with scope/CAS and reject invalid configurations',async()=>{
 const f=fixture();await f.post(request('add'));
 const tool=f.rows[1];const before=structuredClone(f.history);
 assert.equal((await f.post(request('edit',tool.updated_at,{name:'Cylinder',quantityRequired:2,responseType:'equipment_readings',requiredFields:['expiration_date','psi','fill_level']}))).status,200);
 assert.deepEqual(tool.check_fields,['expiration_date','psi','fill_level']);assert.equal(tool.response_type,'equipment_readings');assert.equal(tool.quantity_required,2);assert.deepEqual(f.history,before);
 const version=tool.updated_at;
 for(const invalid of [{requiredFields:['forged']},{responseType:'forged'},{quantityRequired:101}])assert.equal((await f.post(request('edit',version,{name:'Cylinder',quantityRequired:2,responseType:'equipment_readings',requiredFields:['psi'],...invalid}))).status,400);
 assert.deepEqual(tool.check_fields,['expiration_date','psi','fill_level']);
});

test('full equipment editor and new contained equipment retain validated per-unit requirements',async()=>{
 const f=fixture();f.rows[1].parent_equipment_id='box';
 const body={action:'update_equipment',equipmentId:'tool',compartmentId:'place',parentEquipmentId:'box',name:'Two cylinders',quantityRequired:2,responseType:'equipment_readings',requiredFields:['expiration_date','psi'],checkTypes:['inventory'],itemType:'individual',expectedUpdatedAt:'v1'};
 assert.equal((await f.post(body)).status,200);assert.deepEqual(f.rows[1].check_fields,['expiration_date','psi']);
 assert.equal((await f.post({...body,expectedUpdatedAt:f.rows[1].updated_at,requiredFields:['forged']})).status,400);
 const create={action:'create_equipment',compartmentId:'place',parentEquipmentId:'box',name:'New two units',quantityRequired:2,responseType:'equipment_readings',requiredFields:['expiration_date','fill_level'],itemType:'individual',createAttemptId:'f5b18662-1852-470a-b220-c2035070f995'};
 assert.equal((await f.post(create)).status,201);assert.equal((await f.post(create)).status,200);assert.deepEqual(f.rows.at(-1).check_fields,['expiration_date','fill_level']);
 assert.equal((await f.post({...create,requiredFields:['psi']})).status,409);
});

test('setup saves a kit, then a dated item inside it, without rewriting history', async () => {
 const f=fixture(), history=structuredClone(f.history);
 const kit={action:'create_equipment',compartmentId:'place',name:'Demo AED kit',itemType:'kit',quantityRequired:1,checkTypes:['inventory'],createAttemptId:'a2da98e1-a822-4890-8e49-95427cdb7710'};
 assert.equal((await f.post(kit)).status,201);
 assert.equal((await f.post(kit)).status,200);
 const item={...kit,name:'Demo adult pads',itemType:'individual',quantityRequired:2,createAttemptId:'bc4637cb-bc60-4ccb-a00a-ff587fa51d5d',parentEquipmentId:kit.createAttemptId,expirationDate:'2027-12-31',responseType:'equipment_readings',requiredFields:['expiration_date']};
 for(const invalid of [{expirationDate:'2027-12'},{expirationDate:'2027-02-29'},{quantityRequired:1.5},{quantityRequired:101}]) {
  assert.equal((await f.post({...item,...invalid})).status,400);
 }
 assert.equal((await f.post(item)).status,201);
 const saved=f.rows.at(-1);
 assert.equal(saved.parent_equipment_id,kit.createAttemptId);
 assert.equal(saved.expiration_date,'2027-12-31');
 assert.deepEqual(saved.check_fields,['expiration_date']);
 assert.equal(saved.response_type,'equipment_readings');
 assert.deepEqual(f.history,history);
});

import {kitStatus} from '../app/inventory-kit-model.ts';
test('kit setup keeps a stable pouch and stock target through retries, moves, restock and rename',async()=>{
 const f=fixture(), id='c98de1b0-3aae-4b44-908f-96e63fe43b68';
 const pouch={action:'kit_pouch',operation:'add',pouchId:id,containerId:'box',name:'Upper',expectedUpdatedAt:'v1'};
 assert.equal((await f.post(pouch)).status,200);
 assert.equal((await f.post(pouch)).status,200);
 assert.equal(f.rows[0].kit_pouches.length,1);
 assert.equal((await f.post({...pouch,operation:'rename',name:'Side'})).status,409);
 assert.equal((await f.post({...pouch,operation:'rename',name:'Side',expectedUpdatedAt:f.rows[0].updated_at})).status,200);
 assert.equal((await f.post(request('add','v1',{pouchId:id}))).status,200);
 const create={action:'create_equipment',createAttemptId:'1b3b8f40-9655-419b-a40c-8819af74af09',compartmentId:'place',parentEquipmentId:'box',itemType:'consumable',name:'Pads',quantityRequired:5,pouchId:id,responseType:'quantity',
 batches:[{quantity:2,date:'2026-12-15'},{quantity:3,date:'2027-01-15'}]};
 assert.equal((await f.post(create)).status,201);
 assert.equal((await f.post(create)).status,200);
 assert.equal(f.rows.length,3);
 const pads=f.rows[2];
 assert.equal(pads.kit_pouch_id,f.rows[1].kit_pouch_id);
 assert.equal(pads.expiration_date,'2026-12-15');
 assert.deepEqual(kitStatus(pads,Date.parse('2026-12-17T02:00Z')),{onHand:5,short:2,warnings:['Expired','Expires within 30 days','Short 2']});
 const restock={...create,batches:[{date:'',quantity:0},{date:'2028-01-01',quantity:5}]};
 assert.equal((await f.post(restock)).status,409);
 assert.equal((await f.post(request('edit',null,{...restock,action:'manage_container_item',equipmentId:pads.id}))).status,200);
 assert.equal(pads.expiration_date,'2028-01-01');
 assert.equal((await f.post(request('remove',f.rows[1].updated_at))).status,200);
 assert.equal(f.rows[1].kit_pouch_id,null);
});
test('kit writes reject unauthorized, cross-kit, invalid and stale data',async()=>{
 const pouch={action:'kit_pouch',operation:'add',containerId:'box',pouchId:'c98de1b0-3aae-4b44-908f-96e63fe43b68',expectedUpdatedAt:'v1',name:'Outer'};
 for(const opt of [{member:true},{foreignOrigin:true}]){
  const f=fixture(opt);assert.equal((await f.post(pouch)).status,403);assert.equal(f.queries.length,0);
 }
 const f=fixture();
 assert.equal((await f.post(request('add','v1',{pouchId:pouch.pouchId}))).status,400);
 const supply={action:'create_equipment',compartmentId:'place',parentEquipmentId:'box',itemType:'consumable',name:'Pads',quantityRequired:2,batches:[{quantity:0,date:''}]};
 for(const bad of [{quantityRequired:0},{pouchId:pouch.pouchId},{batches:[]},{batches:[{quantity:-1,date:''}]},{batches:[{quantity:1.5,date:''}]},{batches:[{quantity:2,date:'2027-02-29'}]}]){
  assert.equal((await f.post({...supply,...bad})).status,400);
 }
 assert.equal(f.rows.length,2);
});

test('item notification rules save with their matching readings and respect sessions, stale writes and validation',async()=>{
 const checkAlert={targets:['board','duty'],groupId:null,missing:false,broken:false,failed:false,expired:true,op:'lt',level:3};
 const body={action:'update_equipment',equipmentId:'tool',compartmentId:'place',name:'Check reading',quantityRequired:2,responseType:'equipment_readings',requiredFields:['expiration_date','fill_level'],checkTypes:['inventory'],itemType:'individual',expectedUpdatedAt:'v1',checkAlert};
 for(const options of [{member:true},{foreignOrigin:true},{race:true}]){
  const f=fixture(options);
  assert.ok([403,409].includes((await f.post(body)).status));
  assert.equal(f.rows[1].check_alert,undefined);
 }
 const f=fixture();
 assert.equal((await f.post({...body,requiredFields:['expiration_date']})).status,400);
 assert.equal((await f.post({...body,checkAlert:{...checkAlert,targets:['email']}})).status,400);
 assert.equal((await f.post({...body,checkAlert:{...checkAlert,level:0}})).status,400);
 assert.equal((await f.post(body)).status,200);
 assert.deepEqual(f.rows[1].check_alert,checkAlert);
 assert.equal((await f.post({...body,checkAlert:null})).status,409);
 assert.equal((await f.post({...body,checkAlert:null,expectedUpdatedAt:f.rows[1].updated_at})).status,200);
 assert.equal(f.rows[1].check_alert,null);
});

test("a missing air pack is recorded as a failure with notes, never a fabricated PSI",async()=>{
 const entry={id:"line",check_id:"check",section:"pack",asset_number:"PACK",mounted_asset_number:"BOTTLE",checked_at:null};
 const check={id:"check",status:"in_progress",check_type:"air_pack"};
 const db={from(name){
  const row=name==="inventory_checks"?check:entry;
  const filters=[];let changes;
  return {select(){return this;},eq(key,value){filters.push([key,value]);return this;},is(key,value){return this.eq(key,value);},
   update(values){changes=values;return this;},async maybeSingle(){
    assert.ok(filters.some(([key,v])=>key==="department_id"&&v==="department"));
    if(changes)Object.assign(row,changes);
    return {data:structuredClone(row)};
   }};
 }};
 const imports={'../../inventory-equipment-groups':groups,'../../inventory-daily':dailyModel,'../../inventory-vehicle-readings':vehicleReadings,'../../inventory-drug-model':drug,'../../inventory-check-recurrence':recurrence,'../../inventory-index':index,'../../lib/private-packet-response':{privatePacketResponse},'../../inventory-service-schedule':{serviceScheduleInput},'../../inventory-air-input':{airAssetInput,airSaveError},'../../lib/supabase-server':{createInventorySupabaseClient:async()=>db},'../../lib/inventory-session':{verifyInventoryRequest:async()=>({ok:true,context:{department:{id:'department'},user:{id:'user',email:'fixture@example.test'}}}),sameOriginInventoryRequest:()=>true,canMutateInventory:(_c,p)=>p==='inventory.check'}};
 const api={};new Function("require","exports",code)(n=>imports[n],api);
 const save=patch=>api.POST(new Request("https://fixture.invalid/api/operations",{method:"POST",body:JSON.stringify({action:"record_scba_entry",entryId:"line",result:"failed",issueKind:"missing",expectedCheckedAt:null,harnessNumber:"PACK",cylinderNumber:"BOTTLE",notes:"Fixture missing",...patch})}));
 assert.equal((await save({notes:""})).status,400);
 assert.equal((await save({result:"pass"})).status,400);
 assert.equal((await save({issueKind:null,result:"pass"})).status,400);
 assert.equal((await save({cylinderNumber:"WRONG"})).status,409);
 assert.equal((await save({})).status,200);
 assert.equal(entry.issue_kind,"missing");
 assert.equal(entry.result,"failed");
 assert.equal(entry.psi,null);
 assert.equal((await save({})).status,409);
 assert.equal((await save({issueKind:"damaged",expectedCheckedAt:entry.checked_at,psi:"3890"})).status,200);
 assert.equal(entry.issue_kind,"damaged");
 assert.equal(entry.psi,3890);
});

test('saved group stays independent of checklist, issue type and kit membership',async()=>{
 const f=fixture();
 const create={action:'create_equipment',compartmentId:'place',parentEquipmentId:'box',name:'Fog nozzle',quantityRequired:1,itemType:'individual',equipmentGroup:'nozzles',equipmentCategory:'equipment',checkTypes:['inventory'],createAttemptId:'f5b18662-1852-470a-b220-c2035070f995'};
 assert.equal((await f.post(create)).status,201);
 const nozzle=f.rows.at(-1);
 assert.equal(nozzle.equipment_group,'nozzles');
 assert.equal(nozzle.equipment_category,'equipment');
 assert.deepEqual(nozzle.check_types,['inventory']);
 assert.equal((await f.post({...create,equipmentGroup:'hand_tools'})).status,409);
 assert.equal((await f.post({...create,equipmentGroup:'invalid'})).status,400);
 const edit={action:'manage_container_item',operation:'edit',equipmentId:nozzle.id,containerId:'box',name:nozzle.name,quantityRequired:1,expectedUpdatedAt:null};
 assert.equal((await f.post({...edit,equipmentGroup:'hose'})).status,200);
 assert.equal(nozzle.equipment_group,'hose');
 assert.equal(nozzle.parent_equipment_id,'box');
 assert.equal((await f.post({...edit,expectedUpdatedAt:nozzle.updated_at})).status,200);
 assert.equal(nozzle.equipment_group,'hose');
 assert.equal((await f.post({...edit,expectedUpdatedAt:nozzle.updated_at,equipmentGroup:''})).status,200);
 assert.equal(nozzle.equipment_group,null);
});

test('daily tool setup preserves inventory membership and rejects invalid settings, stale writes and incompatible readings',async()=>{
 const f=fixture(),tool=f.rows[1];
 const setup={section:"tools",level:"fuel",question:"Runs properly"};
 const body={action:"update_equipment",equipmentId:"tool",compartmentId:"place",name:"Saw",quantityRequired:1,responseType:"pass_fail",checkTypes:["inventory","daily"],dailySetup:setup,itemType:"individual",expectedUpdatedAt:"v1"};
 for (const extra of [{responseType:"numeric"},{checkTypes:["inventory"]},{dailySetup:{...setup,level:"bad"}}]) {
   assert.equal((await f.post({...body,...extra})).status,400);
   assert.deepEqual(tool.check_types,["inventory"]);
 }
 assert.equal((await f.post(body)).status,200);
 assert.deepEqual(tool.check_types,["inventory","daily"]);
 assert.deepEqual(tool.daily_setup,setup);
 assert.equal((await f.post({...body,dailySetup:null})).status,409);
 assert.equal((await f.post({...body,expectedUpdatedAt:tool.updated_at,dailySetup:null,checkTypes:["inventory"]})).status,200);
 assert.deepEqual(tool.check_types,["inventory"]);
 assert.equal(tool.daily_setup,null);
});
