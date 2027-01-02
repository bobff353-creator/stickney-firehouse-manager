import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolve,dirname,extname} from 'node:path';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url);
test('private attachments round-trip, reject wrong contents and versions, and clean up failed metadata',async()=>{
 const h=await harness(),objects=new Map();
 const storage={from(bucket){assert.equal(bucket,'stickney-neris-pilot');return{async upload(key,bytes,options){objects.set(key,new Blob([bytes],{type:options.contentType}));return{error:null};},async download(key){return{data:objects.get(key),error:null};},async remove(keys){keys.forEach(k=>objects.delete(k));return{error:null};}};}};
 const load=loader({[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>h.db},[resolve('app/supabase-server.ts')]:{getSupabaseServerClient:async()=>({storage})}}),upload=load('app/api/neris/files/route.ts'),get=load('app/api/neris/files/[id]/route.ts');
 try{
  const saved=(await(await h.api.POST(h.request(report()))).json()).record;
  const send=(version=saved.version,contents='%PDF-1.4\nfictional attachment test',department='fixture-department')=>{const body=new FormData();body.set('recordId',saved.id);body.set('version',String(version));body.set('file',new File([contents],'test-evidence.pdf',{type:'application/pdf'}));return upload.POST(new Request('http://localhost/api/neris/files',{method:'POST',headers:{origin:'http://localhost','oai-authenticated-user-email':'bobff353@gmail.com','x-department-id':department},body}));};
  assert.equal((await send(saved.version,'wrong contents')).status,400);
  assert.equal((await send(0)).status,409);
  assert.equal((await send(saved.version,undefined,'other-department')).status,404);
  const response=await send();assert.equal(response.status,201,await response.clone().text());const file=(await response.json()).attachment;
  const download=await get.GET(h.request(null),{params:Promise.resolve({id:file.id})});assert.equal(download.status,200);assert.equal(await download.text(),'%PDF-1.4\nfictional attachment test');assert.equal(download.headers.get('X-Content-Type-Options'),'nosniff');assert.match(download.headers.get('Cache-Control'),/no-store/);
  assert.equal((await get.GET(h.request(null,'bobff353@gmail.com','other-department'),{params:Promise.resolve({id:file.id})})).status,404);
  h.fail(1);assert.equal((await send()).status,503);assert.equal(objects.size,1);assert.equal((await h.pg.query('select * from neris_pilot_files')).rows.length,1);
  const reviewed={...saved,data:valid()};reviewed.data.local.status='Reviewed';assert.equal((await h.api.POST(h.request(reviewed))).status,200);assert.equal((await send(2)).status,409);
 }finally{await h.close();}
});
function loader(overrides={}){const cache=new Map();function load(p){p=resolve(p);if(Object.hasOwn(overrides,p))return overrides[p];if(cache.has(p))return cache.get(p).exports;if(extname(p)==='.json')return JSON.parse(fs.readFileSync(p,'utf8'));const target={exports:{}};cache.set(p,target);const js=ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,resolveJsonModule:true}}).outputText;new Function('require','module','exports',js)(n=>n.startsWith('.')?load(resolve(dirname(p),extname(n)?n:n+'.ts')):require(n),target,target.exports);return target.exports;}return load;}

const core=loader(),model=core('app/neris/model.ts'),access=core('app/neris/access.ts'),validation=core('app/neris/validation.ts');
const setupModel=core('app/neris/setup-model.ts');
test('department setup rejects invented states, malformed IDs and duplicate administrators',()=>{
 const data=model.newReport().data;data.setup=setupModel.emptySetup();assert.deepEqual(model.normalizeData(data).setup,data.setup);
 for(const patch of [{departmentId:'FD-made-up'},{departmentConfirmed:true},{reportingMethod:'Connected automatically'},{dispatchPlan:'Anything'},{leadId:'member-1',backupId:'member-1'},{tasks:{}},{notes:500}]){
  const changed=structuredClone(data);Object.assign(changed.setup,patch);assert.throws(()=>model.normalizeData(changed),JSON.stringify(patch));
 }
});
test('saved department choices are isolated, versioned and do not alter incident facts',async()=>{
 const h=await harness();try{
  const incident=report();assert.equal((await h.api.POST(h.request(incident))).status,201);
  const settings={...model.newReport(),id:'neris-setup-fixture-department',kind:'settings'};settings.data.payload={};settings.data.setup={...setupModel.emptySetup(),departmentId:'FD00000000',departmentConfirmed:true,reportingMethod:'NERIS portal'};
  const response=await h.api.POST(h.request(settings));assert.equal(response.status,201,await response.clone().text());const saved=(await response.json()).record;
  const all=await(await h.api.GET(h.request(null))).json();assert.deepEqual(all.records.find(r=>r.id===settings.id).data.setup,settings.data.setup);assert.deepEqual(all.records.find(r=>r.id===incident.id).data.payload,incident.data.payload);
  const competing=structuredClone(settings);competing.data.setup.reportingMethod='ESO';assert.equal((await h.api.POST(h.request(competing))).status,409);
  saved.data.setup.tasks.profile='Confirmed';assert.equal((await h.api.POST(h.request(saved))).status,200);
  assert.equal((await h.api.POST(h.request(saved,'other@example.invalid'))).status,403);
  const other=await(await h.api.GET(h.request(null,'bobff353@gmail.com','other-department'))).json();assert.equal(other.records.length,0);
 }finally{await h.close();}
});
test('draft shape rejects malformed local data before it can break a saved editor',()=>{const data=model.newReport().data;for(const key of ['title','writer','changeReason']){const changed=structuredClone(data);changed.local[key]={};assert.throws(()=>model.normalizeData(changed));}const changed=structuredClone(data);changed.local.personnel=[{id:'bad'}];assert.throws(()=>model.normalizeData(changed));});
const report=()=>{const r=model.newReport();r.data.local.title='test/NERIS verification';r.data.local.test=true;return r;};
test('saved review packet requires exact saved version, remains private and includes local checks without storage keys',async()=>{
 const h=await harness();try{
  const r=report();r.data.local.cadSourceId='TEST-CAD-001';const saved=(await(await h.api.POST(h.request(r))).json()).record;
  await h.pg.query('INSERT INTO neris_pilot_files VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',['fixture-file','fixture-department',saved.id,'private-storage-key','fictional-evidence.pdf','application/pdf',100,'2026-10-05T23:00:00Z','fixture']);
  const request=(version=saved.version,department='fixture-department',email='bobff353@gmail.com')=>new Request(`http://localhost/api/neris?export=${saved.id}&exportMode=handoff&version=${version}`,{headers:h.request(null,email,department).headers});
  assert.equal((await h.api.GET(request(0))).status,409);assert.equal((await h.api.GET(request(1,'other-department'))).status,404);assert.equal((await h.api.GET(request(1,undefined,'other@example.invalid'))).status,403);
  const before=(await h.pg.query('SELECT count(*) AS count FROM neris_pilot_audit')).rows[0].count;
  const response=await h.api.GET(request()),packet=await response.json();assert.equal(response.status,200);assert.equal(packet.version,2);assert.deepEqual(packet.record,saved);assert.equal(packet.savedVersion.version,1);assert.equal(packet.source.cadSourceId,'TEST-CAD-001');assert.equal(packet.delivery.submitted,false);assert.equal(packet.delivery.receipt,null);assert.equal(packet.validation.officialValidation,false);assert.ok(packet.validation.issues.length>0);assert.equal(packet.attachments[0].downloadUrl,'/api/neris/files/fixture-file');assert.ok(!JSON.stringify(packet).includes('private-storage-key'));assert.match(response.headers.get('cache-control'),/private.*no-store/);
  assert.equal((await h.pg.query('SELECT count(*) AS count FROM neris_pilot_audit')).rows[0].count,before);
  let change=true;const racingDb={prepare(sql){const statement=h.db.prepare(sql);if(!sql.includes('FROM neris_pilot_files'))return statement;return{bind(...values){const bound=statement.bind(...values);return{async all(){const result=await bound.all();if(change){change=false;await h.pg.query('UPDATE neris_pilot_records SET version=version+1 WHERE id=$1',[saved.id]);}return result;}};}};}};
  const racingApi=loader({[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>racingDb}})('app/api/neris/route.ts');assert.equal((await racingApi.GET(request())).status,409);
 }finally{await h.close();}
});
test('reporting desk reads saved CAD IDs, excludes another department and refuses incomplete report coverage',async()=>{
 const h=await harness();try{
  await h.pg.exec('CREATE TABLE dispatch_incidents(incident_id text,call_type text,address text,city text,narrative text,responding_units text,dispatched_at text,source_system text);');
  await h.pg.query('INSERT INTO dispatch_incidents VALUES($1,$2,$3,$4,$5,$6,$7,$8)',['TEST-CAD-001','Fictional call','100 Fictional Way','Fictional','Preview only','','2026-10-05T23:00:00Z','fixture']);
  const r=report();r.data.local.test=false;r.data.local.title='Fictional isolated verification';r.data.local.cadSourceId='TEST-CAD-001';await h.api.POST(h.request(r));
  const api=loader({[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>h.db}})('app/api/neris/desk/route.ts');let body=await(await api.GET(h.request(null))).json();assert.equal(body.rows[0].state,'Draft');assert.equal(body.hasOlderCalls,false);assert.ok(body.scope.includes('manual Daily Log calls'));
  body=await(await api.GET(h.request(null,'bobff353@gmail.com','other-department'))).json();assert.equal(body.rows[0].state,'No local report');assert.equal(body.rows[0].reports.length,0);assert.equal((await api.GET(h.request(null,'other@example.invalid'))).status,403);
  await h.pg.exec("INSERT INTO neris_pilot_records SELECT 'limit-'||i,'fixture-department','incident','{}',1,0,'','', '' FROM generate_series(1,2001) i;");assert.equal((await api.GET(h.request(null))).status,503);
 }finally{await h.close();}
});
const valid=()=>{const d=report().data;d.local.writer='Fictional writer';d.local.reviewed=true;d.payload={base:{department_neris_id:'FD00000000',incident_number:'TEST-001',location:{street:'Test Way',number:100}},incident_types:[{primary:true,type:'MEDICAL||ILLNESS'}],dispatch:{incident_number:'TEST-001',location:{},call_arrival:'2026-09-29T10:00:00-05:00',call_answered:'2026-09-29T10:00:05-05:00',call_create:'2026-09-29T10:00:10-05:00',unit_responses:[]}};return d;};
test('private reporting is not grantable to another administrator',()=>{assert.equal(access.nerisPilotAccess(' BOBFF353@gmail.com '),true);for(const e of ['',null,'admin@stickneyfire.com','bobff353@gmail.com.evil'])assert.equal(access.nerisPilotAccess(e),false);const nav=core('app/portal-menu-items.ts'),p=core('app/permissions.ts');assert.ok(!nav.portalNavigationForPermissions(p.defaultPermissionsForRank('Firefighter',true)).includes('NERIS Reporting'));assert.ok(nav.portalNavigationForPermissions(['neris.pilot']).includes('NERIS Reporting'));assert.ok(!p.permissionCatalog.some(x=>x.key==='neris.pilot'));});
test('all official incident and base fields have a form section; no default incident facts',()=>{const paths=model.sections.flatMap(s=>s.paths);for(const k of Object.keys(model.schemas.IncidentPayload.properties)){if(k==='base')continue;assert.ok(paths.includes(k),k);}for(const k of Object.keys(model.schemas.IncidentBasePayload.properties))assert.ok(paths.includes('base.'+k),k);assert.equal(Object.keys(model.schemas).length,150);const r=report();assert.equal(model.getAt(r.data.payload,'base.people_present'),undefined);assert.equal(model.getAt(r.data.payload,'base.animals_rescued'),undefined);assert.equal(model.getAt(r.data.payload,'dispatch.call_create'),undefined);assert.deepEqual(r.data.payload.incident_types,[]);});
test('official schema accepts a valid fictional minimum and rejects invented codes and missing offset',()=>{assert.deepEqual(validation.validateReport(valid()),[]);const d=valid();d.payload.incident_types[0].type='MADE_UP';assert.ok(validation.validateReport(d).length);d.payload.incident_types[0].type='MEDICAL||ILLNESS';d.payload.dispatch.call_create='2026-09-29T10:00:10';assert.ok(validation.validateReport(d).some(i=>i.path.includes('call_create')));});
test('cross-field rules enforce ordering, primary uniqueness, aid identity and module applicability',()=>{const d=valid();d.payload.dispatch.call_answered='2026-09-29T09:00:00-05:00';d.payload.incident_types.push({primary:true,type:'MEDICAL||ILLNESS'});d.payload.aids=[{department_neris_id:'FD00000000',aid_type:'SUPPORT_AID',aid_direction:'GIVEN'}];d.payload.fire_detail={};const issues=validation.validateReport(d);for(const text of ['primary','only once','cannot be after','itself','requires a FIRE'])assert.ok(issues.some(i=>i.message.includes(text)),text);});
test('structure fire requires alarm modules except support-only aid given',()=>{const d=valid();d.payload.incident_types=[{type:'FIRE||STRUCTURE_FIRE||CONFINED_COOKING_APPLIANCE_FIRE'}];const issues=validation.validateReport(d);for(const p of ['smoke_alarm','fire_alarm','other_alarm','fire_suppression','cooking_fire_suppression'])assert.ok(issues.some(i=>i.path==='/'+p));d.payload.aids=[{department_neris_id:'FD00000001',aid_type:'SUPPORT_AID',aid_direction:'GIVEN'}];assert.ok(!validation.validateReport(d).some(i=>i.message.includes('require')));});
test('NONE cannot mix with PPE, actions, fire investigation or suppression choices',()=>{const d=valid();d.payload.fire_detail={investigation_types:['NONE','OTHER'],suppression_appliances:['NONE','OTHER']};assert.equal(validation.validateReport(d).filter(i=>i.message==='None cannot be combined with another choice.').length,2);});
test('durations never guess missing or reversed timestamps; export never claims delivery',()=>{assert.equal(model.elapsedSeconds('2026-09-29T10:00:00-05:00','2026-09-29T10:00:23-05:00'),23);assert.equal(model.elapsedSeconds('',null),null);assert.equal(model.elapsedSeconds('2026-09-29T10:10:00Z','2026-09-29T10:00:00Z'),null);const packet=model.reviewPackage(report());assert.equal(packet.delivery.submitted,false);assert.equal(packet.delivery.receipt,null);assert.equal(packet.delivery.state,'not_connected');});
async function harness(){const pg=new PGlite();await pg.exec('CREATE SCHEMA firehouse;CREATE ROLE anon;CREATE ROLE authenticated;SET search_path=firehouse;CREATE TABLE employees(id text primary key,name text,active integer,pay_scale_id text);CREATE TABLE pay_scales(id text primary key,label text);');const ddl=fs.readFileSync('supabase/migrations/20260929182752_neris_private_reporting_pilot.sql','utf8').split('CREATE OR REPLACE FUNCTION')[0];await pg.exec(ddl);let failAt=-1;const base=loader({[resolve('app/supabase-server.ts')]:{},[resolve('app/department-portal.ts')]:{getPortalDepartment:async()=>({id:'fixture-department',isolated:false})}});const db=base('db/postgres-adapter.ts').createPostgresD1Adapter(async()=>({rpc:async(name,args)=>{try{const run=async(tx,s)=>{const r=await tx.query(s.sql);if(s.requiredChanges!=null&&r.affectedRows!==s.requiredChanges)throw Error('SAVE_CONFLICT');return s.mode==='first'?r.rows[0]??null:s.mode==='all'?r.rows:{success:true,meta:{changes:r.affectedRows}};};const result=name.endsWith('_batch')?await pg.transaction(async tx=>{const rows=[];for(const[i,s]of args.p_statements.entries()){if(i===failAt){failAt=-1;throw Error('Simulated transaction failure');}rows.push(await run(tx,s));}return rows;}):await run(pg,{sql:args.p_sql,mode:args.p_mode});return{data:result,error:null};}catch(e){return{data:null,error:{message:e.message}};}}}));const api=loader({[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>db}})('app/api/neris/route.ts');const request=(body,email='bobff353@gmail.com',department='fixture-department',origin='http://localhost')=>new Request('http://localhost/api/neris',{method:body?'POST':'GET',headers:{'content-type':'application/json','oai-authenticated-user-email':email,'x-department-id':department,origin},...(body?{body:JSON.stringify(body)}:{})});return{pg,db,api,request,fail(index){failAt=index;},close:()=>pg.close()};}
test('API denies other accounts, missing department and cross-origin writes',async()=>{const h=await harness();try{assert.equal((await h.api.GET(h.request(null,'other@example.invalid'))).status,403);assert.equal((await h.api.GET(h.request(null,'bobff353@gmail.com',''))).status,403);assert.equal((await h.api.POST(h.request(report(),'bobff353@gmail.com','fixture-department','https://evil.invalid'))).status,403);}finally{await h.close();}});
test('atomic save, identical retry, conflict protection, department isolation and archive history',async()=>{const h=await harness();try{const r=report();let response=await h.api.POST(h.request(r));assert.equal(response.status,201,await response.clone().text());const saved=(await response.json()).record;response=await h.api.POST(h.request(r));assert.equal((await response.json()).record.version,1);r.data.local.title='test/competing draft';assert.equal((await h.api.POST(h.request(r))).status,409);assert.equal((await h.api.POST(h.request({...saved,archived:true}))).status,200);assert.equal((await h.pg.query('select * from neris_pilot_audit')).rows.length,2);const other=await(await h.api.GET(h.request(null,'bobff353@gmail.com','other-department'))).json();assert.equal(other.records.length,0);}finally{await h.close();}});
test('failed audit rolls back report; reviewed records require correction and valid facts',async()=>{const h=await harness();try{h.fail(1);const r=report();assert.equal((await h.api.POST(h.request(r))).status,503);assert.equal((await h.pg.query('select * from neris_pilot_records')).rows.length,0);r.data=valid();r.data.local.status='Reviewed';let response=await h.api.POST(h.request(r));assert.equal(response.status,201,await response.clone().text());const saved=(await response.json()).record;saved.data.local.title='test/changed';assert.equal((await h.api.POST(h.request(saved))).status,400);saved.data.local.status='Draft';saved.data.local.changeReason='Correcting fictional test';assert.equal((await h.api.POST(h.request(saved))).status,200);}finally{await h.close();}});
test('attachment endpoints deny other accounts before touching storage',async()=>{const never=async()=>{throw Error('must not reach backend');};const load=loader({[resolve('db/bootstrap.ts')]:{ensureDatabase:never},[resolve('app/supabase-server.ts')]:{getSupabaseServerClient:never}}),headers={'oai-authenticated-user-email':'other@example.invalid','x-department-id':'fixture-department'};assert.equal((await load('app/api/neris/files/route.ts').POST(new Request('http://localhost/api/neris/files',{method:'POST',headers}))).status,403);assert.equal((await load('app/api/neris/files/[id]/route.ts').GET(new Request('http://localhost/api/neris/files/id',{headers}),{params:Promise.resolve({id:'id'})})).status,403);});

const cad=core('app/neris/cad-location.ts');
test('CAD address fills explicit elements without inventing missing address facts',()=>{
 const source={id:'TEST-CAD',address:'3924 WISCONSIN, STICKNEY',city:'STICKNEY'};
 assert.deepEqual(cad.cadLocation(source),{additional_info:source.address,postal_community:'STICKNEY',number:3924,street:'WISCONSIN'});
 const detailed={address:'100 W Test St, Apt 2B, Fictional, IL 60402-1234',city:'Fictional'};
 const actual=cad.cadLocation(detailed);
 assert.deepEqual(actual,{additional_info:detailed.address,postal_community:'Fictional',state:'IL',postal_code:'60402',postal_code_extension:'1234',unit_prefix:'APT',unit_value:'2B',street_prefix_direction:'W',street_postfix:'STREET',number:100,street:'Test'});
 const d=newReportData();d.payload.base.location=actual;
 assert.equal(validation.validateReport(d).filter(i=>i.path.startsWith('/base/location/')).length,0);
 assert.deepEqual(cad.cadLocation({address:'42A Test Ave NW, Fictional IL 60402',city:''}),{additional_info:'42A Test Ave NW, Fictional IL 60402',postal_community:'Fictional',state:'IL',postal_code:'60402',street_postfix_direction:'NW',street_postfix:'AVENUE',number:42,number_suffix:'A',street:'Test'});
 assert.deepEqual(cad.cadLocation({address:'',city:''}),{});
});
function newReportData(){return model.newReport().data;}
test('ambiguous CAD locations preserve source text for review instead of making a street address',()=>{
 for(const address of ['39TH & WISCONSIN','3900 BLOCK WISCONSIN','3900-4000 WISCONSIN','100 Test St, behind library','100 TEST ST AT FIRST AVE']){
  assert.deepEqual(cad.cadLocation({address,city:'Fictional'}),{additional_info:address,postal_community:'Fictional'},address);
 }
});
test('CAD import fills a blank final location and preserves unrelated report facts and dispatch history',()=>{
 const d=newReportData(),source={id:'TEST-CAD',address:'100 Test Way',city:'Fictional'};
 d.local.title='test/CAD address';d.payload.dispatch={incident_number:'TEST-CAD',location:{additional_info:source.address,postal_community:source.city}};
 const original=structuredClone(d),changed=cad.withCadLocation(d,source);
 assert.equal(changed.payload.base.location.number,100);assert.equal(changed.payload.base.location.street_postfix,'WAY');
 assert.deepEqual(d,original);assert.deepEqual(changed.payload.dispatch,original.payload.dispatch);
 assert.deepEqual(changed.local.cadLocation,source);assert.deepEqual(model.normalizeData(changed),changed);
 assert.equal(changed.local.cadSourceId,'');assert.deepEqual(changed.payload.incident_types,[]);
 changed.payload.base.location.street='Corrected';assert.equal(changed.payload.dispatch.location.additional_info,'100 Test Way');
 assert.deepEqual(cad.recordedDispatchSource(original),source);
 for(const path of ['base.location.number','base.location.additional_info','base.point.x','base.polygon.type']){
  const entered={...original,payload:model.setAt(original.payload,path,path.endsWith('number')||path.endsWith('x')?0:'User entry')};
  assert.equal(cad.withCadLocation(entered,source),entered,path);
 }
 assert.equal(cad.withCadLocation(original,{id:'EMPTY',address:'',city:''}),original);
});
test('CAD source metadata rejects malformed data and remains optional for old reports',()=>{
 assert.doesNotThrow(()=>model.normalizeData(newReportData()));
 for(const bad of [null,[],{}, {id:5,address:'Test',city:''},{id:'TEST',address:'x'.repeat(2001),city:''},{id:'TEST',address:'Test',city:'',other:'bad'}]){
  const d=newReportData();d.local.cadLocation=bad;assert.throws(()=>model.normalizeData(d),/CAD address source/);
 }
});
test('CAD-prefilled draft and a corrected final address persist through the versioned API',async()=>{
 const h=await harness();try{
  const r=report(),source={id:'TEST-CAD-1',address:'100 Test Way',city:'Fictional'};
  r.data=cad.withCadLocation(r.data,source);
  let response=await h.api.POST(h.request(r));assert.equal(response.status,201,await response.clone().text());
  const saved=(await response.json()).record;saved.data.payload.base.location.street='Corrected Test';
  response=await h.api.POST(h.request(saved));assert.equal(response.status,200,await response.clone().text());
  const reloaded=(await(await h.api.GET(h.request())).json()).records.find(x=>x.id===r.id);
  assert.equal(reloaded.version,2);assert.equal(reloaded.data.payload.base.location.street,'Corrected Test');
  assert.deepEqual(reloaded.data.local.cadLocation,source);
 }finally{await h.close();}
});

const reportTools=core('app/neris/report-tools.ts');

test('review acknowledgment goes under Review and never increases the Incident count',()=>{
 const issues=validation.validateReport(model.newReport().data);
 assert.equal(issues.find(i=>i.path==='/local/reviewed').section,'review');
 assert.equal(issues.find(i=>i.path==='/local/writer').section,'core');
 assert.equal(issues.find(i=>i.path==='/base/location').section,'location');
});

test('section shortcuts follow incident types and retain recorded modules after reclassification',()=>{
 const details=model.sections.find(s=>s.id==='details'),payload=model.newReport().data.payload;
 assert.deepEqual(reportTools.visiblePaths(details,payload),[]);
 payload.incident_types=[{type:'MEDICAL||ILLNESS||SICK_CASE'}];
 payload.fire_detail={};
 const paths=reportTools.visiblePaths(details,payload);
 assert.deepEqual(paths,['fire_detail','medical_details']);
 assert.deepEqual(reportTools.sectionLinks('details',paths).map(link=>link.path),['/fire_detail','/medical_details']);
 const dispatch=reportTools.sectionLinks('dispatch',[]);
 for(const link of dispatch)assert.ok(Object.keys(model.schemaAt(link.path.slice(1).replaceAll('/','.'))).length,link.path);
 assert.ok(dispatch.some(link=>link.path==='/tactic_timestamps'));
 assert.ok(dispatch.some(link=>link.path==='/dispatch/tactic_timestamps'));
});

test('choice search finds words across categories, labels and official codes',()=>{
 const actions=model.schemas.TypeActionTacticValue.enum;
 const find=q=>actions.filter(code=>reportTools.matchesChoice(code,q));
 assert.deepEqual(find('incident establish'),['COMMAND_AND_CONTROL||ESTABLISH_INCIDENT_COMMAND']);
 assert.deepEqual(find('EMERGENCY_MEDICAL_CARE||PATIENT_ASSESSMENT'),['EMERGENCY_MEDICAL_CARE||PATIENT_ASSESSMENT']);
 assert.deepEqual(find('not-a-known-option'),[]);
 assert.deepEqual(find('   '),actions);
});

function incident15() {
  const data=valid();
  Object.assign(data.payload.base,{
    person_experiencing_homelessness:false,
    location_use:{use_type:'COMMERCIAL||DATA_CENTER',secondary_use:'RESIDENTIAL||DETACHED_GARAGE',location_modifiers:['EXCESSIVE_FUEL','HOARDING']},
  });
  data.payload.dispatch.tactic_timestamps={rapid_intervention_established:'2026-10-01T10:20:00-05:00'};
  Object.assign(data.payload,{
    tactic_timestamps:{rapid_intervention_established:'2026-10-01T10:25:00-05:00'},
    incident_types:[{type:'FIRE||TRANSPORTATION_FIRE||VEHICLE_FIRE_AGRICULTURAL',primary:true},{type:'RESCUE||WATER||ICE_RESCUE'}],
    special_modifiers:['CIVIL_UNREST'],
    actions_tactics:{action_noaction:{type:'ACTION',actions:['LADDERS||AERIAL_LADDER_USE','COMMAND_AND_CONTROL||RAPID_INTERVENTION_ESTABLISHED','CONTROL_UTILITIES']}},
    fire_detail:{location_detail:{type:'OUTSIDE',cause:'EQUIPMENT_VEHICLE_USE',violated_local_ordinance:false},water_supply:'TANK_WATER',investigation_needed:'YES',investigation_types:['INVESTIGATED_BY_FIRE_AND_EXPLOSION_INVESTIGATOR'],suppression_appliances:['AERIAL_MASTER_STREAM']},
    powergen_hazards:[{pv_other:{type:'PHOTOVOLTAICS',pv_type:'PLUG_IN_PHOTOVOLTAICS'}}],
    exposures:[{location:{street:'Exposure Way'},location_detail:{type:'INTERNAL_EXPOSURE'},damage_type:'INACCESSIBLE',location_use:{location_modifiers:['SHORT_TERM_RENTAL']}}],
  });
  return data;
}

test('NERIS 1.5 fields, choices and optional answers match the incident model',()=>{
  const blank=model.newReport().data;
  assert.equal(blank.schemaVersion,'1.5');
  assert.equal(model.schemaInfo.openApiBase.version,'1.4.78');
  assert.equal(model.currentChoices(model.schemas.TypeIncidentValue.enum).length,139);
  assert.equal(model.schemas.TypeActionTacticValue.enum.length,99);
  assert.equal(model.currentChoices(model.schemas.TypeLocationUseValue.enum).length,86);
  assert.deepEqual(model.schemas.TypeLocationModifierValue.enum,['EXCESSIVE_FUEL','HOARDING','SHORT_TERM_RENTAL']);
  for(const path of ['base.person_experiencing_homelessness','base.location_use.location_modifiers','dispatch.tactic_timestamps.rapid_intervention_established','tactic_timestamps.rapid_intervention_established']){
    assert.equal(model.getAt(blank.payload,path),undefined);
    assert.ok(model.schemaAt(path).anyOf.some(option=>option.type==='null'));
  }
  for(const name of ['TypeFireBldgDamageValue','TypeExposureDamageValue']){
    for(const value of ['AFFECTED','INACCESSIBLE'])assert.ok(model.schemas[name].enum.includes(value));
  }
  assert.deepEqual(validation.validateReport(incident15()),[]);
});

test('NERIS 1.5 validation points to the affected section for each new field',()=>{
  for(const [path,value,section] of [
    ['base.person_experiencing_homelessness','no','location'],
    ['base.location_use.location_modifiers',['MADE_UP'],'location'],
    ['exposures.0.location_use.location_modifiers',['HOARDING','HOARDING'],'exposures'],
    ['tactic_timestamps.rapid_intervention_established','2026-10-01T10:25:00','dispatch'],
    ['dispatch.tactic_timestamps.rapid_intervention_established','bad','dispatch'],
    ['fire_detail.location_detail.violated_local_ordinance','yes','details'],
    ['actions_tactics.action_noaction.actions',['INVALID'],'actions'],
  ]){
    const d=incident15();
    d.payload=model.setAt(d.payload,path,value);
    const issues=validation.validateReport(d);
    assert.ok(issues.some(i=>i.path.startsWith('/'+path.replaceAll('.','/'))&&i.section===section),path);
  }
});

test('superseded 1.4 codes stay readable and cannot be added twice under different spellings',()=>{
  const d=valid();
  const old='HAZSIT||HAZARD_NONCHEM||ELEC_POWER_LINE_DOWN_ARCHING_MALFUNC';
  const next=old.replace('ARCHING','ARCING');
  d.payload.incident_types=[{type:old,primary:true}];
  d.payload.base.location_use={use_type:'RESIDENTIAL||DETATCHED_SINGLE_FAMILY_DWELLING',secondary_use:'RESIDENTIAL||DETATCHED_GARAGE'};
  assert.deepEqual(validation.validateReport(d),[]);
  assert.equal(model.currentCode(old),next);
  assert.ok(!model.currentChoices(model.schemas.TypeIncidentValue.enum).includes(old));
  for(const code of Object.values(d.payload.base.location_use)){
    const choices=model.currentChoices(model.schemas.TypeLocationUseValue.enum);
    assert.ok(!choices.includes(code)&&choices.includes(model.currentCode(code)));
  }
  d.payload.incident_types.push({type:next});
  assert.ok(validation.validateReport(d).some(i=>i.message.includes('only once')));
});

test('existing 1.4 reviews, archives, corrections, packets and retries preserve the original version',async()=>{
  const h=await harness();
  try{
    const original={...report(),data:valid(),version:1};
    original.data.schemaVersion='1.4.78';
    original.data.local.status='Reviewed';
    const json=JSON.stringify(original.data);
    await h.pg.query("INSERT INTO neris_pilot_records VALUES($1,'fixture-department','incident',$2,1,0,'','','fixture')",[original.id,json]);
    await h.pg.query("INSERT INTO neris_pilot_audit VALUES('old','fixture-department',$1,1,'incident',$2,0,'fixture','')",[original.id,json]);
    const post=record=>h.api.POST(h.request(record));
    const load=async()=> (await(await h.api.GET(h.request())).json()).records[0];
    const packet=async version=>(await(await h.api.GET(new Request('http://localhost/api/neris?export='+original.id+'&exportMode=handoff&version='+version,{headers:h.request(null).headers}))).json());
    assert.deepEqual((await load()).data,original.data);
    const oldPacket=await packet(1);
    assert.equal(oldPacket.schema.version,'1.4.78');
    assert.equal(oldPacket.validation.schemaVersion,'1.5');
    assert.equal(oldPacket.validation.officialValidation,false);
    assert.equal((await post({...original,data:model.forCurrentSchema(original.data)})).status,400);
    const archived=(await(await post({...original,archived:true})).json()).record;
    assert.deepEqual(archived.data,original.data);
    const restored=(await(await post({...archived,archived:false})).json()).record;
    const correction={...restored,data:model.forCurrentSchema(restored.data)};
    correction.data.local={...correction.data.local,status:'Draft',reviewed:false,changeReason:'Correct incident details'};
    assert.equal((await post(correction)).status,200);
    assert.deepEqual((await load()).data.payload,original.data.payload);
    const draft=await load();
    draft.data=incident15();
    draft.data.local.changeReason=correction.data.local.changeReason;
    draft.data.local.status='Reviewed';
    assert.equal((await post(draft)).status,200);
    assert.equal((await post(draft)).status,200);
    const saved=await load();
    assert.equal(saved.version,5);
    const current=await packet(5);
    assert.equal(current.schema.version,'1.5');
    assert.deepEqual(current.record.data,draft.data);
    assert.equal(current.delivery.submitted,false);
    assert.deepEqual(current.validation.issues,[]);
    assert.equal((await post({...saved,data:original.data})).status,400);
    const rows=(await h.pg.query('SELECT payload FROM neris_pilot_audit ORDER BY version')).rows;
    assert.equal(rows.length,5);
    assert.equal(rows[0].payload,json);
    assert.throws(()=>model.normalizeData({...original.data,schemaVersion:'unrecognized'}),/different schema/);
  }finally{await h.close();}
});
