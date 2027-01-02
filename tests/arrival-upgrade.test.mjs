import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';
import * as domain from '../app/arrival/lib/preplan.ts';
import * as model from '../app/arrival/lib/native-model.ts';
import * as imports from '../app/arrival/lib/imports.ts';
import * as observations from '../app/arrival/lib/observations.ts';
import * as activity from '../app/arrival/lib/hydrant-activity.ts';
import {sqlLiteral} from '../db/sql-literal.ts';

const require=createRequire(import.meta.url);
function load(path,mocks){const compiledModule={exports:{}};vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{module:compiledModule,exports:compiledModule.exports,require:name=>mocks[name]??require(name),process,Buffer,console,Request,Response,Headers,URL,FormData,File,TextEncoder,TextDecoder,crypto,structuredClone,AbortSignal,Set,Map,Date});return compiledModule.exports;}
const nativeFixture=()=>({id:'10000000-0000-4000-8000-000000000001',businessName:'QA Original Building',address:'100 Training Lane, Stickney, IL',publicationStatus:'published',updatedAt:'2026-11-22T12:00:00Z',updatedBy:'QA',latitude:41.8189,longitude:-87.7734,footprint:[],contactInfo:'Legacy contact notes',construction:'Unknown',accessInfo:'A-side door',floorCount:0,constructionType:'unknown',alarmSystem:'Unknown',knoxBox:'None',riser:'Unknown',fdc:'Unknown',sprinklerSystem:'Unknown',photos:[],features:[]});

test('native conversion preserves identity, unknown facts and all photo references',()=>{
  const native=nativeFixture();native.photos=[{id:'a',side:'A',filename:'front.jpg',caption:'Front'},{id:'a2',side:'A',filename:'front2.png',caption:'Second front'},{id:'feature',side:'FEATURE',featureId:'knox',filename:'equipment.jpg',caption:'Key box'}];
  const original=structuredClone(native),converted=model.toArrival(native,[{id:'doc',filename:'plan.pdf',caption:'Floor plan',contentType:'application/pdf',sizeBytes:10}]);
  assert.deepEqual(native,original);assert.equal(converted.id,native.id);assert.equal(converted.working.floorCount,undefined);assert.equal(converted.working.floors,'');assert.equal(converted.working.basement,'Unknown');assert.equal(converted.working.addressConfirmed,false);assert.equal(converted.working.systems.keybox.answer,'No');assert.equal(converted.working.systems.alarm.answer,'Unknown');
  assert.deepEqual(converted.working.photos.map(p=>[p.id,p.side]),[['native-photo-a','A'],['native-photo-a2','Overview'],['native-photo-feature','Overview'],['native-asset-doc','Plan']]);
  assert.equal(domain.planSchema.safeParse(converted.working).success,true);
});
test('hydrant dates describe the same current flow value shown to crews',()=>{
  const native={id:'hydrant',hydrantNumber:'1',address:'QA',latitude:41.8,longitude:-87.7,serviceStatus:'in_service',reportedFlow:800,reportedFlowDate:'2020-01-01',notes:'',flushes:[],flowTests:[{availableFlow:1500,testedAt:'2026-01-01'}]};
  const current=model.toHydrant(native);assert.equal(current.reportedFlow,1500);assert.equal(current.flowSourceDate,'2026-01-01');assert.equal(current.flowTestDate,'2026-01-01');
});

test('actual migration and API preserve published records, reject conflicts, and enforce review access',async()=>{
  const pg=new PGlite();let permissions=new Set(['field_preplans.view','field_preplans.edit','field_preplans.review','field_preplans.publish','field_preplans.manage_attachments']);
  try{
    await pg.exec(`CREATE SCHEMA firehouse;CREATE SCHEMA private;CREATE ROLE anon;CREATE ROLE authenticated;
      CREATE FUNCTION firehouse.has_department_access() RETURNS boolean LANGUAGE sql AS 'select true';
      CREATE FUNCTION private.portal_server_request() RETURNS boolean LANGUAGE sql AS 'select true';`);
    await pg.exec(readFileSync(new URL('../supabase/migrations/20261123065339_arrival_preplan_upgrade.sql',import.meta.url),'utf8'));
    await pg.exec(`SET search_path=firehouse,public;CREATE TABLE field_preplans(id text primary key,business_name text,address text,access_info text,construction text,alarm_system text,knox_box text,fdc text,sprinkler_system text,updated_by text,updated_at text,publication_status text);
      CREATE TABLE field_preplan_assets(id text,preplan_id text,original_filename text,caption text,mime_type text,file_size integer,archived integer);
      CREATE TABLE field_hydrants(id text,hydrant_number text,address text,latitude double precision,longitude double precision,service_status text,updated_by text,updated_at text,reported_flow double precision,reported_flow_date text);`);
    const native=nativeFixture();await pg.query('INSERT INTO field_preplans VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[native.id,native.businessName,native.address,native.accessInfo,native.construction,native.alarmSystem,native.knoxBox,native.fdc,native.sprinklerSystem,native.updatedBy,native.updatedAt,native.publicationStatus]);
    await pg.exec(`ALTER TABLE field_preplans ADD COLUMN construction_profile text DEFAULT '{}';ALTER TABLE field_preplans ADD COLUMN occupancy_profile text DEFAULT '{}';
      CREATE TABLE field_preplan_levels(id text,preplan_id text,name text,archived integer);
      CREATE TABLE field_preplan_alerts(id text,preplan_id text,title text,instructions text,effective_at text,expires_at text,expiration_action text,archived integer);
      CREATE TABLE field_preplan_hazmat(preplan_id text);CREATE TABLE field_preplan_spaces(preplan_id text);CREATE TABLE field_preplan_annotations(preplan_id text);CREATE TABLE field_preplan_hose_lays(preplan_id text);`);
    const department={id:'qa-department',name:'QA department',isolated:false};
    const execute=async(tx,sql,mode)=>{const r=await tx.query(sql);return mode==='all'?r.rows:mode==='first'?(r.rows[0]||null):{success:true,meta:{changes:r.affectedRows||0}};};
    const client={rpc:async(name,args)=>{try{if(name.endsWith('_batch')){const data=await pg.transaction(async tx=>{const values=[];for(const statement of args.p_statements){const value=await execute(tx,statement.sql,statement.mode);if(statement.requiredChanges!==null&&statement.requiredChanges!==undefined&&value.meta?.changes!==statement.requiredChanges)throw Error('Conflict');values.push(value);}return values;});return {data,error:null};}return {data:await execute(pg,args.p_sql,args.p_mode),error:null};}catch(error){return {data:null,error:{message:error.message}};}}};
    const adapter=load('../db/postgres-adapter.ts',{'../app/supabase-server':{getSupabaseServerClient:async()=>client},'../app/department-portal':{getPortalDepartment:async()=>department},'./sql-literal':{sqlLiteral}});
    const db=new adapter.PostgresD1Adapter(async()=>client);
    const server=load('../app/arrival/lib/server.ts',{'../../../db/bootstrap':{ensureDatabase:async()=>db},'../../department-portal':{getPortalDepartment:async()=>department},'../../server-permissions':{permissionsForEmail:async()=>permissions}});
    const nativeGet=async()=>{const row=(await pg.query('SELECT * FROM field_preplans WHERE id=$1',[native.id])).rows[0];return Response.json({preplans:[{...native,businessName:row.business_name,address:row.address,accessInfo:row.access_info,updatedAt:row.updated_at}],imports:[]});};
    const records=load('../app/arrival/lib/native-records.ts',{'../../api/field-preplans/route':{GET:nativeGet},'../../api/field-hydrants/route':{GET:async()=>Response.json({hydrants:[]})},'./native-model':model,'./server':server});
    const route=load('../app/api/arrival/[...path]/route.ts',{'../../../arrival/lib/server':server,'../../../arrival/lib/native-records':records,'../../../arrival/lib/preplan':domain,'../../../arrival/lib/imports':imports,'../../../arrival/lib/observations':observations,'../../../arrival/lib/hydrant-activity':activity,'../../../portal-storage':{getPortalStorage:()=>({})},'../../field-preplans/photos/[photoId]/route':{GET:async()=>new Response(null,{status:404})},'../../field-preplans/assets/[assetId]/route':{GET:async()=>new Response(null,{status:404})},'../../field-preplans/observations/route':{GET:async()=>Response.json({observations:[]}),POST:async()=>Response.json({})},'../../../upload-security':{isSafePhoto:async()=>true},'../../field-hydrants/service/route':{GET:async()=>Response.json({events:[]})},'../../field-preplans/observations/photo/route':{GET:async()=>new Response(null,{status:404})}});
    async function call(method,path,body,origin='https://portal.test'){const req=new Request('https://portal.test/api/arrival/'+path,{method,headers:{origin,'oai-authenticated-user-email':'qa@example.test','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const response=await route[method](req,{params:Promise.resolve({path:path.split('/')})});return {status:response.status,body:await response.json()};}
    await pg.exec(`INSERT INTO field_hydrants(id,hydrant_number,address,latitude,longitude,service_status) VALUES
      ('actual','1','Test',41.82,-87.77,'out_of_service'),
      ('unknown','2','Test',41.82,-87.76,'unknown'),
      ('missing','3','Test',NULL,-87.77,'in_service'),
      ('archived','4','Test',41.82,-87.77,'archived');`);
    const originalPermissions=permissions;
    permissions=new Set();
    assert.equal((await call('GET','roof-hydrants')).status,403);
    permissions=new Set(['field_preplans.view']);
    const overlay=await call('GET','roof-hydrants');
    assert.equal(overlay.status,200);
    assert.deepEqual(overlay.body.hydrants.map(h=>h.id),['actual','unknown']);
    assert.deepEqual(overlay.body.hydrants[0],{id:'actual',number:'1',address:'Test',latitude:41.82,longitude:-87.77,status:'out_of_service'});
    assert.equal((await call('POST','roof-hydrants',{})).status,404);
    permissions=originalPermissions;
    const first=await call('GET','plans/'+native.id);assert.equal(first.status,200);assert.equal(first.body.plan.published.name,native.businessName);assert.equal((await pg.query('SELECT count(*)::int n FROM arrival_preplan_records')).rows[0].n,0,'reading legacy records must not create mirrors');
    const draft={...first.body.plan.working,name:'QA Updated Building',city:'Stickney',region:'IL',addressConfirmed:true,visited:'2026-11-22',entrance:'A-side door',hydrant:'Unknown',hydrantStatus:'Unknown',hazardStatus:'Unknown'};
    draft.footprint={rings:[[[-87.77,41.82],[-87.7698,41.82],[-87.7698,41.8202],[-87.77,41.8202]]],source:"traced",checked:true,checkedAt:"2026-11-22T12:00:00Z",sourceYear:"Unknown",sourceId:null,sourceAreaSqFt:null};
    draft.latitude="41.8201000"; draft.longitude="-87.7699000"; draft.frontFacing="S";
    draft.frontWall=draft.footprint.rings[0].slice(0,2);
    draft.pins=[{id:"test-pin",label:"FDC",point:[-87.7699,41.82],x:50,y:83}];
    assert.equal(domain.blockers(draft).length,0);
    assert.equal((await call('PUT','plans/'+native.id,{revision:1,data:draft},'https://other.test')).status,403);
    const saved=await call('PUT','plans/'+native.id,{revision:1,data:draft});assert.equal(saved.status,200);assert.equal(saved.body.plan.revision,2);assert.equal(saved.body.plan.published.name,native.businessName);assert.equal((await pg.query('SELECT business_name FROM field_preplans')).rows[0].business_name,native.businessName);
    assert.equal((await call('PUT','plans/'+native.id,{revision:1,data:{...draft,name:'Stale'}})).status,409);
    const restored=(await call('GET','plans/'+native.id)).body.plan;
    assert.deepEqual(restored.working.footprint,draft.footprint);
    assert.deepEqual(restored.working.frontWall,draft.frontWall);
    assert.deepEqual(restored.working.pins,draft.pins);
    assert.equal(restored.working.latitude,draft.latitude);
    assert.equal(restored.working.longitude,draft.longitude);
    assert.equal(restored.published.footprint,undefined);
    const beforeBrief=await call('GET','brief/'+native.id);
    assert.equal(beforeBrief.body.plan.name,native.businessName);
    assert.equal(beforeBrief.body.plan.frontWall,undefined);
    assert.equal(beforeBrief.body.plan.working,undefined);
    const submitted=await call('POST','plans/'+native.id+'/transition',{revision:2,action:'submit'});assert.equal(submitted.status,200);assert.equal(submitted.body.plan.status,'review');
    permissions=new Set(['field_preplans.view','field_preplans.edit']);assert.equal((await call('POST','plans/'+native.id+'/transition',{revision:3,action:'publish',acknowledged:true})).status,403);
    permissions=new Set(['field_preplans.view']);const reader=await call('GET','plans/'+native.id);assert.equal(reader.body.plan.working.name,native.businessName,'read-only users receive the approved snapshot');
    permissions=new Set(['field_preplans.view','field_preplans.edit','field_preplans.publish']);
    const published=await call('POST','plans/'+native.id+'/transition',{revision:3,action:'publish',acknowledged:true});assert.equal(published.status,200);assert.equal(published.body.plan.published.name,draft.name);assert.equal((await pg.query('SELECT business_name FROM field_preplans')).rows[0].business_name,draft.name);
    const afterBrief=await call("GET","brief/"+native.id);
    assert.deepEqual(afterBrief.body.plan.frontWall,draft.frontWall);
    assert.deepEqual(afterBrief.body.plan.pins,draft.pins);
    assert.equal(published.body.plan.published.frontFacing,"S");
    assert.deepEqual(published.body.plan.published.frontWall,draft.frontWall);
    assert.deepEqual(published.body.plan.published.pins,draft.pins);
    assert.deepEqual(published.body.plan.published.footprint,draft.footprint);
    const count=(await pg.query("SELECT count(*)::int n FROM arrival_preplan_records WHERE kind='event'")).rows[0].n;assert.equal(count,3,'failed writes create no audit events');
    const path='plans/'+native.id;
    const transition=(revision,action,acknowledged=true)=>call('POST',path+'/transition',{revision,action,acknowledged});
    const partial={...published.body.plan.working,entrance:"",addressConfirmed:false,hazardStatus:"",hydrant:"",city:""};
    assert.deepEqual(domain.blockers(partial),[]);
    for(const invalid of [{name:""},{address:""},{flow:"-1"},{floors:"-1"},{visited:"2099-01-01"},{hazardStatus:"None observed",hazards:["Fixture tag"]}]){
      assert.ok(domain.blockers({...partial,...invalid}).length>0);
    }
    assert.equal((await call("PUT",path,{revision:4,data:partial})).status,200);
    assert.equal((await transition(5,"submit-and-publish",false)).status,422);
    const queued=await transition(5,"submit");
    assert.equal(queued.body.plan.status,"review");
    assert.equal(queued.body.plan.working.entrance,"");
    assert.equal(queued.body.plan.published.entrance,draft.entrance);
    assert.equal((await transition(6,"publish",false)).status,422);
    const complete={...partial,name:"QA Confirmed",streetViewReference:{side:"C",location:[partial.address,partial.city,partial.region].filter(Boolean).join(", ")}};
    assert.equal((await call("PUT",path,{revision:6,data:complete})).status,200);
    permissions=new Set(["field_preplans.view","field_preplans.edit"]);
    assert.equal((await transition(7,"submit-and-publish")).status,403);
    permissions=originalPermissions;
    assert.equal((await transition(7,"submit-and-publish",false)).status,422);
    assert.equal((await transition(6,"submit-and-publish")).status,409);
    assert.equal((await transition(7,"publish")).status,422);
    assert.equal((await call("GET",path)).body.plan.revision,7);
    // Force the last native write to fail after the approval and history statements.
    await pg.exec("ALTER TABLE field_preplans ADD CONSTRAINT fixture_failure CHECK (business_name <> 'QA Confirmed')");
    assert.equal((await transition(7,"submit-and-publish")).status,409);
    const retained=(await call("GET",path)).body.plan;
    assert.equal(retained.revision,7);
    assert.equal(retained.status,"draft");
    assert.equal(retained.published.name,draft.name);
    assert.equal(retained.working.name,complete.name);
    await pg.exec("ALTER TABLE field_preplans DROP CONSTRAINT fixture_failure");
    const approved=await transition(7,"submit-and-publish");
    assert.equal(approved.status,200,JSON.stringify(approved.body.error));
    assert.equal(approved.body.plan.status,"published");
    assert.equal(approved.body.plan.publishedRevision,9);
    assert.deepEqual(approved.body.plan.published.streetViewReference,complete.streetViewReference);
    assert.deepEqual(approved.body.plan.published.photos,partial.photos);
    assert.equal(domain.planSchema.safeParse({...complete,streetViewReference:{side:"E",location:partial.address}}).success,false);
    assert.equal((await call("GET",path)).body.plan.published.name,complete.name);
    assert.equal((await transition(7,"submit-and-publish")).status,409);
    assert.equal((await pg.query("SELECT count(*)::int n FROM arrival_preplan_records WHERE kind='event'")).rows[0].n,8);
    assert.equal(approved.body.plan.published.entrance,"");
    assert.equal(approved.body.plan.published.hydrant,"");
    assert.equal(approved.body.plan.published.addressConfirmed,false);
    assert.ok(domain.unknowns(approved.body.plan.published).includes("Main entrance"));
    const queuedData={...approved.body.plan.working,notes:"Partial queue test"};
    assert.equal((await call("PUT",path,{revision:9,data:queuedData})).status,200);
    assert.equal((await transition(10,"submit")).status,200);
    const viaQueue=await transition(11,"publish");
    assert.equal(viaQueue.status,200);
    assert.equal(viaQueue.body.plan.published.entrance,"");
    assert.equal(viaQueue.body.plan.published.hydrant,"");
    assert.equal(viaQueue.body.plan.published.notes,queuedData.notes);
    assert.equal((await call("PUT",path,{revision:12,data:{...viaQueue.body.plan.working,floors:"-1"}})).status,200);
    assert.equal((await transition(13,"submit-and-publish")).status,422);
    assert.equal((await call("GET",path)).body.plan.publishedRevision,12);
    await verifyObservationPrivacy(pg,route,call);
    const policies=(await pg.query("select policyname,permissive from pg_policies where schemaname='firehouse' and tablename='arrival_preplan_records'")).rows;assert.equal(policies.length,2);assert.ok(policies.some(p=>p.permissive==='RESTRICTIVE'));
  }finally{await pg.close();}
});

async function verifyObservationPrivacy(pg,route,call) {
  // Creation, retries, listing and review share the same public observation.
  // Only the saved row should carry storage references and the retry hash.
  await pg.exec("CREATE TABLE field_preplan_observations(id text, status text)");
  const observation={id:"test-observation",planId:null,address:"Test address",text:"Gate closed",priority:"note"};
  async function postObservation(data) {
    const body=new FormData();
    body.set("data",JSON.stringify(data));
    const request=new Request("https://portal.test/api/arrival/observations",{
      method:"POST",headers:{origin:"https://portal.test","oai-authenticated-user-email":"qa@example.test"},body,
    });
    return route.POST(request,{params:Promise.resolve({path:["observations"]})});
  }
  const created=await postObservation(observation);
  assert.equal(created.status,201);
  const first=(await created.json()).observation;
  assert.equal(first.id,observation.id);
  assert.equal("requestHash" in first,false);
  const stored=async()=>JSON.parse((await pg.query("SELECT payload FROM arrival_preplan_records WHERE kind='observation' AND id=$1",[observation.id])).rows[0].payload);
  const original=await stored();
  assert.ok(original.requestHash);
  const withPhoto={...original,hasPhoto:true,photoKey:"private/test-photo"};
  await pg.query("UPDATE arrival_preplan_records SET payload=$1 WHERE kind='observation' AND id=$2",[JSON.stringify(withPhoto),observation.id]);
  const retry=await postObservation(observation);
  assert.equal(retry.status,200);
  assert.deepEqual((await retry.json()).observation,{...first,hasPhoto:true});
  assert.equal((await postObservation({...observation,text:"Different"})).status,409);
  const listed=await call("GET","observations");
  assert.deepEqual(listed.body.observations,[{...first,hasPhoto:true}]);
  const review=await call("PATCH","observations/"+observation.id,{state:"reviewed",revision:1});
  assert.equal(review.status,200);
  assert.equal(review.body.observation.state,"reviewed");
  assert.equal("photoKey" in review.body.observation,false);
  assert.equal("requestHash" in review.body.observation,false);
  const savedReview=await stored();
  assert.equal(savedReview.photoKey,withPhoto.photoKey);
  assert.equal(savedReview.requestHash,original.requestHash);
}
