import assert from 'node:assert/strict';
import test from 'node:test';
import {resolve} from 'node:path';
import {trainingModules} from './helpers/training-modules.mjs';
const root=resolve(import.meta.dirname,'..');
function api({allowed=true}={}){
 const updates=[];
 const db={from(table){let changes;const filters=[];return{update(value){changes=value;return this;},eq(key,value){filters.push([key,value]);return this;},select(){return this;},maybeSingle:async()=>{assert.equal(table,'department_apparatus');assert.ok(filters.some(([key,value])=>key==='department_id'&&value==='verified-dept'));updates.push(changes);return{data:{id:'trailer',status:changes.status}};},insert:async()=>({error:null})};}};
 const route=trainingModules({[resolve(root,'app/lib/supabase-server.ts')]:{createInventorySupabaseClient:async()=>db},[resolve(root,'app/lib/inventory-session.ts')]:{verifyInventoryRequest:async()=>({ok:true,context:{department:{id:'verified-dept'},user:{id:'actor',email:'fixture@example.test'}}}),sameOriginInventoryRequest:()=>true,canMutateInventory:()=>allowed}})('app/api/digital-twin/route.ts');
 return{updates,post:status=>route.POST(new Request('https://fixture.test/api/digital-twin',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'update_apparatus_status',apparatusId:'trailer',status,departmentId:'forged'})}))};
}
test('actual Fleet API accepts all three requested trailer statuses with existing setup authorization',async()=>{
 for(const status of ['in_service','out_of_service','deployed']){const h=api();assert.equal((await h.post(status)).status,200);assert.equal(h.updates[0].status,status);}
 const invalid=api();assert.equal((await invalid.post('invented')).status,400);assert.equal(invalid.updates.length,0);
 const denied=api({allowed:false});assert.equal((await denied.post('deployed')).status,403);assert.equal(denied.updates.length,0);
});

test('setup separates imported inspection sections from storage and retains their photo links', async () => {
 const department='14a76771-4c24-481b-8def-e6cce005c17b';
 const linked={item_type:'individual',check_types:['weekly'],source_form:'Stickney Engine 1204 weekly pump checklist'};
 const records={
   inventory_apparatus_profiles:[{id:'test-engine',name:'1204'}],
   department_apparatus:[{id:'test-engine',status:'in_service'}],
   inventory_compartments:[
     {id:'pump',apparatus_id:'test-engine',label:'Pump / Booster Tank',entries:[linked]},
     {id:'empty',apparatus_id:'test-engine',label:'1',entries:[]},
     {id:'tools',apparatus_id:'test-engine',label:'Tools & Equipment',entries:[linked,{...linked,check_types:['inventory']}]},
   ],
   inventory_photo_views:[{id:'test-photo',compartment_id:'pump'}],
   inventory_photo_hotspots:[],
 };
 const queries=new Map();
 const db={from(table){
   const filters={}; queries.set(table,filters);
   return {select(columns){filters.columns=columns;return this},eq(key,value){filters[key]=value;return this},
     is(key,value){filters[key]=value;return this},order(){return this},
     then(ok){ok({data:records[table]})}};
 }};
 const route=trainingModules({
   [resolve(root,'app/lib/supabase-server.ts')]:{createInventorySupabaseClient:async()=>db},
   [resolve(root,'app/lib/inventory-session.ts')]:{verifyInventoryRequest:async()=>({ok:true,context:{department:{id:department}}})},
 })('app/api/digital-twin/route.ts');
 const response=await route.GET(new Request('https://fixture.test/api/digital-twin?apparatusId=test-engine&departmentId=other'));
 assert.equal(response.status,200);
 const result=await response.json();
 const query=queries.get('inventory_compartments');
 assert.match(query.columns,/entries:inventory_equipment/);
 assert.equal(query.department_id,department);
 assert.equal(query['entries.department_id'],department);
 assert.equal(query['entries.apparatus_id'],'test-engine');
 assert.equal(query['entries.retired_at'],null);
 assert.deepEqual(result.compartments.map(c=>[c.id,c.checklist_only]),[['pump',true],['empty',false],['tools',false]]);
 assert.equal(result.photos[0].compartment_id,'pump');
 assert.ok(result.compartments.every(row=>!('entries' in row)));
 records.inventory_apparatus_profiles[0].name='1203';
 records.inventory_compartments[1].created_at='2026-07-31T12:00:00+00:00';
 const readEmpty = async () => {
   const response=await route.GET(new Request('https://fixture.test/api/digital-twin?apparatusId=test-engine'));
   return (await response.json()).compartments[1].empty_placeholder;
 };
 assert.equal(await readEmpty(),true);
 records.inventory_photo_views.push({id:'linked',compartment_id:'empty'});
 assert.equal(await readEmpty(),false);
 records.inventory_photo_views.pop();
 records.inventory_photo_hotspots.push({id:'pin',compartment_id:'empty'});
 assert.equal(await readEmpty(),false);
});
