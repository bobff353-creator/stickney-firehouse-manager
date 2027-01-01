import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { trainingModules } from './helpers/training-modules.mjs';

const load = trainingModules();
const recovery = load('app/incident-command-recovery.ts');
const state = load('app/incident-command-state.ts');
const draft = () => ({ scope:'verified-scope', incidentId:'fixture-call', expectedRevision:0, requestId:crypto.randomUUID(), mutation:{action:'set-radio',radioChannel:'Fictional channel'}, queuedAt:new Date().toISOString() });

test('offline drafts retain the original incident and revision across reload, conflict and expiry', () => {
  const d=draft();
  assert.deepEqual(recovery.parseCommandDraft(JSON.stringify(d),d.scope),d);
  assert.equal(recovery.parseCommandDraft(JSON.stringify(d),'other-account'),null);
  assert.equal(recovery.parseCommandDraft('{bad',d.scope),null);
  assert.match(recovery.commandDraftReview(d,'another-call',0),/another incident/);
  assert.match(recovery.commandDraftReview(d,d.incidentId,1),/board has changed/);
  assert.match(recovery.commandDraftReview(d,d.incidentId,0,Date.now()+25*3600000),/24 hours/);
  assert.equal(recovery.commandDraftReview(d,d.incidentId,0),'');
});
test('timed and critical actions cannot become offline drafts or replay later', () => {
  for(const action of ['set-mayday','mayday-details','end-call','record-benchmark','confirm-par-unit','call-par','toggle-par','reset-par','set-par-interval','set-search']) {
    assert.equal(recovery.canDraftCommand({action}),false);
    assert.equal(recovery.parseCommandDraft(JSON.stringify({...draft(),mutation:{action}}),'verified-scope'),null);
  }
  assert.equal(recovery.canDraftCommand({action:'assign-unit'}),true);
});
test('a draft is removed only by an exact server receipt for its save', () => {
  const d=draft(),receipt={ok:true,incidentId:d.incidentId,requestId:d.requestId,savedRevision:1};
  assert.equal(recovery.commandSaveConfirmed(d,receipt),true);
  for(const patch of [{ok:false},{incidentId:'other'},{requestId:'other'},{savedRevision:2}]) assert.equal(recovery.commandSaveConfirmed(d,{...receipt,...patch}),false);
  assert.equal(recovery.commandSaveConfirmed(d,{ok:true}),false);
});
test('an expired PAR remains due when its state is normalized and resumed', () => {
  const s=state.emptyIncidentCommandState();s.par.remainingSeconds=0;
  assert.equal(state.normalizeIncidentCommandState(s).par.remainingSeconds,0);
  const r=state.reduceIncidentCommandState(s,{action:'toggle-par'},{actor:'Fictional officer',now:new Date().toISOString(),validPersonnel:new Set(),validUnits:new Set(),validLevels:new Set()});
  assert.equal(r.state.par.remainingSeconds,0);
});
test('Command Board navigation keeps only the selected incident and clears it when leaving', () => {
  const nav=load('app/portal-navigation.ts');
  const url=nav.portalPageUrl('/','?page=respond&incident=stale','Command Board',{incident:'fixture & call'});
  assert.equal(new URL(url,'http://localhost').searchParams.get('incident'),'fixture & call');
  assert.equal(new URL(nav.portalPageUrl('/',url.split('?')[1],'Dashboard'),'http://localhost').searchParams.has('incident'),false);
});

async function harness(){
  const pg=new PGlite();
  const schema=`
    CREATE TABLE dispatch_incidents(incident_id text primary key,call_type text,address text,city text,responding_units text,longitude float,latitude float,dispatched_at text,source_system text,received_at text,active bigint,cleared_at text);
    CREATE TABLE daily_log_calls(report_number text,call_type text,address text,responding_units text,log_date text,time_out text,time_in text,sort_order bigint);
    CREATE TABLE employees(id text primary key,name text,pay_scale_id text,active bigint);
    CREATE TABLE pay_scales(id text primary key,label text);
    CREATE TABLE employee_profiles(employee_id text);
    CREATE FUNCTION employee_id_for_login(text) RETURNS text LANGUAGE sql AS $$SELECT 'fixture-person'::text$$;
    CREATE TABLE arrival_preplan_records(id text,kind text,payload text);
    CREATE TABLE field_preplans(id text,business_name text,address text,latitude float,longitude float,floor_count bigint,construction text,access_info text,knox_box text,alarm_system text,riser text,fdc text,sprinkler_system text,status text,updated_at text,publication_status text);
    INSERT INTO field_preplans(id,address,publication_status) VALUES ('unapproved','Fictional address','draft');
    CREATE TABLE incident_command_boards(incident_id text primary key,board_state text,revision bigint,updated_by text,updated_at text);
    CREATE TABLE incident_command_events(id text primary key,incident_id text,revision bigint,event_type text,summary text,actor text,event_payload text,created_at text,UNIQUE(incident_id,revision));
    INSERT INTO pay_scales VALUES('fixture-rank','Officer');INSERT INTO employees VALUES('fixture-person','Fictional Officer','fixture-rank',1);INSERT INTO employee_profiles VALUES('fixture-person');
    INSERT INTO dispatch_incidents VALUES('fixture-call','Fixture response','Fictional address','Test city','TEST1',null,null,'2020-01-01','CIS CAD','2020-01-01',1,null),('fixture-newer','Fixture response','New fictional address','Test city','TEST2',null,null,'2099-01-01','CIS CAD','2099-01-01',1,null);
  `;
  await pg.exec('CREATE SCHEMA firehouse; SET search_path=firehouse;'+schema+'CREATE SCHEMA other;SET search_path=other;'+schema+'SET search_path=firehouse;');
  let department={id:'fixture-department',isolated:false},permission=true,failEvent=false,beforeBatch=null;
  const overrides={ [resolve('app/supabase-server.ts')]:{}, [resolve('app/department-portal.ts')]:{getPortalDepartment:async()=>department} };
  const db=trainingModules(overrides)('db/postgres-adapter.ts').createPostgresD1Adapter(async()=>({rpc:async(name,args)=>{
    try{
      const tableSchema=args.p_department==='other-department'?'other':'firehouse';
      await pg.exec(`SET search_path=${tableSchema}`);
      if(name.endsWith('_batch')&&beforeBatch){const callback=beforeBatch;beforeBatch=null;await callback(pg);}
      const run=async(tx,s)=>{if(failEvent&&s.sql.includes('INSERT INTO incident_command_events')){failEvent=false;throw Error('Injected event failure');}const r=await tx.query(s.sql);if(s.requiredChanges!=null&&r.affectedRows!==s.requiredChanges)throw Error('SAVE_CONFLICT');return s.mode==='first'?r.rows[0]??null:s.mode==='all'?r.rows:{success:true,meta:{changes:r.affectedRows}};};
      return{data:name.endsWith('_batch')?await pg.transaction(async tx=>{const out=[];for(const s of args.p_statements)out.push(await run(tx,s));return out;}):await run(pg,{sql:args.p_sql,mode:args.p_mode}),error:null};
    }catch(e){return{data:null,error:{message:e.message}};}
  }}));
  const api=trainingModules({...overrides,[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>db},[resolve('app/server-permissions.ts')]:{hasPermission:async()=>permission}})('app/api/incident-command/route.ts');
  const request=(body,person='officer@example.invalid')=>new Request('http://localhost/api/incident-command',{method:'POST',headers:{'oai-authenticated-user-email':person},body:JSON.stringify(body)});
  const body=()=>({incidentId:'fixture-call',expectedRevision:0,requestId:crypto.randomUUID(),mutation:{action:'set-radio',radioChannel:'Fictional channel'}});
  const get=(selected='')=>api.GET(new Request(`http://localhost/api/incident-command${selected?'?incident='+encodeURIComponent(selected):''}`,{headers:{'oai-authenticated-user-email':'officer@example.invalid'}}));
  return{pg,api,request,body,get,close:()=>pg.close(),permission(v){permission=v;},department(v){department=v;},fail(){failEvent=true;},race(cb){beforeBatch=cb;}};
}

test("a dispatch roster change cannot erase or orphan an assigned crew", async () => {
  const h = await harness();
  try {
    const post = (expectedRevision,mutation) => h.api.POST(h.request({...h.body(),expectedRevision,mutation}));
    assert.equal((await post(0,{action:"set-building",floorCount:2,basement:"none"})).status,200);
    const crew = {action:"assign-unit",unitId:"TEST1",assignment:"Fire Attack",status:"On scene",floor:"Floor 2",crewNames:"Test crew",crewStrength:4};
    assert.equal((await post(1,crew)).status,200);
    await h.pg.exec("UPDATE firehouse.dispatch_incidents SET responding_units='TEST2' WHERE incident_id='fixture-call'");
    const current = await (await h.get("fixture-call")).json();
    assert.deepEqual(state.incidentRoster(current.state,current.cadUnits),["TEST2","TEST1"]);
    assert.equal((await post(2,{action:"add-manual-unit",unitId:"TEST1"})).status,400);
    const moved = await (await post(2,{...crew,assignment:"Ventilation",floor:"Floor 1",crewNames:undefined})).json();
    assert.equal(moved.state.units.TEST1.crewNames,"Test crew");
    assert.equal((await post(3,{...crew,status:"Released"})).status,200);
  } finally { await h.close(); }
});

test('Command identifies a unique published building without crossing apartment or town boundaries', () => {
  const { rankCommandPreplan } = load('app/respond-match.ts');
  const call = { address:'4319 S Harlem Ave #4, Stickney', latitude:41.81, longitude:-87.78 };
  const building = { id:'building', address:'4319 Harlem, STICKNEY, IL', latitude:41.81, longitude:-87.78 };
  const find = (...addresses) => rankCommandPreplan(call, addresses.map(address => ({...building,address})));
  assert.equal(find(building.address)?.method, 'building');
  assert.equal(find('4319 South Harlem Avenue, Stickney IL')?.method,'building');
  const unit = '4319 South Harlem Avenue, Apt. 4, Stickney, IL';
  assert.equal(find(building.address, unit)?.plan.address,unit);
  assert.equal(find(unit)?.method,'address');
  assert.equal(find(unit,unit),null);
  assert.equal(find(building.address,building.address),null);
  for(const addr of ['4319 N Harlem Ave, Stickney','4319 Harlem Rd, Stickney','4319 S Harlem Ave #5, Stickney','4319 S Harlem Ave Unit 5, Stickney','4319 Harlem, Lyons','4319 Harlem','4319A Harlem, Stickney','4321 Harlem, Stickney','4319 Harlem, Stickney, IN']) assert.equal(find(addr),null,addr);
  assert.equal(rankCommandPreplan({...call,city:'Lyons'},[building]),null);
  assert.equal(rankCommandPreplan({address:'4319 South Harlem Avenue Suite 4',city:'Stickney'},[building])?.method,'building');
});

test('Command can open an approved plan with no map pin and ignores working addresses', async () => {
  const h=await harness();
  try {
    const read=async()=>{const res=await h.get("fixture-call");const body=await res.json();assert.equal(res.status,200,body.error);return body.preplan;};
    await h.pg.exec(`UPDATE firehouse.dispatch_incidents SET address='100 S Example Ave #4, Test City' WHERE incident_id='fixture-call';
      INSERT INTO firehouse.arrival_preplan_records VALUES
      ('draft','plan','{"working":{"address":"100 Example","city":"Test City"},"published":null}'),
      ('changed','plan','{"working":{"address":"100 Example","city":"Test City"},"published":{"address":"200 Example","city":"Test City"}}');`);
    assert.equal(await read(),null);
    await h.pg.exec(`INSERT INTO firehouse.arrival_preplan_records VALUES
      ('approved','plan','{"working":{"address":"300 Example","city":"Test City"},"published":{"address":"100 Example","city":"Test City","region":"IL"}}');`);
    const match=await read();
    assert.equal(match.id,'approved');
    assert.equal(match.match.method,'building');
    assert.equal(match.floorCount,null);
    assert.doesNotMatch(JSON.stringify(match),/300 Example/);
    await h.pg.exec("INSERT INTO firehouse.field_preplans(id,address,publication_status,floor_count) VALUES ('approved','100 Example, Test City, IL','published',9)");
    assert.equal((await read()).floorCount,null);
    await h.pg.exec("UPDATE firehouse.field_preplans SET publication_status='draft' WHERE id='approved'");
    assert.equal(await read(),null);
  } finally {await h.close();}
});

test('older assignment clocks use verified moves, not resaves, and never rewrite the saved call',async()=>{
  const h=await harness();
  try {
    const read=async()=> (await (await h.get("fixture-call")).json());
    const start=async()=> (await read()).state.units.TEST1.assignmentStartedAt;
    const attack={action:"assign-unit",unitId:"TEST1",assignment:"Fire Attack",status:"On scene",floor:"Floor 1",side:""};
    const moves=[
      {action:"set-building",floorCount:2,basement:"present"},
      {...attack,assignmentStartedAt:"1999-01-01T00:00:00Z"},
      {action:"confirm-par-unit",unitId:"TEST1"},
      {...attack,crewStrength:3},
    ];
    const send=async(expectedRevision,mutation)=>{
      const res=await h.api.POST(h.request({...h.body(),expectedRevision,mutation,...expectedRevision===1&&{requestId:undefined}}));
      const packet=await res.json();
      assert.equal(res.status,200,packet.error);
      return packet.state;
    };
    const removeStamp=async()=>h.pg.exec(`UPDATE firehouse.incident_command_boards SET board_state=(board_state::jsonb #- '{units,TEST1,assignmentStartedAt}')::text WHERE incident_id='fixture-call'`);
    for (const [i,m] of moves.entries()) await send(i,m);
    await h.pg.exec(`UPDATE firehouse.incident_command_events SET created_at=CASE WHEN revision<=2 THEN '2020-01-01 17:10:28' ELSE '2020-01-01 17:35:10+00' END`);
    await removeStamp();
    const board=await read();
    assert.equal(board.state.units.TEST1.assignmentStartedAt,"2020-01-01T17:10:28.000Z");
    assert.doesNotMatch(JSON.stringify(board.events),/eventPayload|event_payload|expectedRevision|mutation|1999/);
    assert.doesNotMatch((await h.pg.query("SELECT board_state FROM firehouse.incident_command_boards")).rows[0].board_state,/assignmentStartedAt/);
    const repeat=await send(4,attack);
    assert.equal(state.withAssignmentStarts(repeat,board.state).units.TEST1.assignmentStartedAt,await start());
    const move=await send(5,{...attack,floor:"Floor 2"});
    const back=await send(6,attack);
    assert.equal(await start(),back.units.TEST1.assignmentStartedAt);
    assert.equal(state.withAssignmentStarts(back,move).units.TEST1.assignmentStartedAt,back.units.TEST1.assignmentStartedAt);
    await removeStamp();
    await h.pg.exec("UPDATE firehouse.incident_command_events SET created_at='2020-01-01 18:00:00' WHERE revision IN (5,6); UPDATE firehouse.incident_command_events SET created_at='2020-01-01 18:15:00+00' WHERE revision=7");
    assert.equal(await start(),"2020-01-01T18:15:00.000Z");
    for (const sql of [
      "UPDATE firehouse.incident_command_events SET created_at='bad' WHERE revision=7",
      "UPDATE firehouse.incident_command_events SET created_at='2999-01-01 00:00:00' WHERE revision=7",
      "UPDATE firehouse.incident_command_events SET event_payload='bad' WHERE revision=6",
      "UPDATE firehouse.incident_command_events SET event_payload=replace(event_payload,'Floor 1','Roof') WHERE revision=7",
      "DELETE FROM firehouse.incident_command_events WHERE revision=3",
    ]) {
      await h.pg.exec("BEGIN;"+sql);
      assert.equal(await start(),undefined,sql);
      await h.pg.exec("ROLLBACK");
    }
  } finally { await h.close(); }
});

test('incident notes require a nonblank entry, retain their author and do not duplicate on retry',async()=>{
  const h=await harness();
  try {
    const send=async body=>h.api.POST(h.request(body));
    for (const note of [" ","x".repeat(1001),123,"bad\u0000note"]) {
      const response=await send({...h.body(),mutation:{action:"add-note",note}});
      assert.equal(response.status,400);
    }
    const body={...h.body(),mutation:{action:"add-note",note:"Fixture note\nLine two"}};
    const result=await (await send(body)).json();
    assert.equal(result.event.incidentNote,body.mutation.note);
    assert.equal((await (await send(body)).json()).replayed,true);
    const packet=await (await h.get(body.incidentId)).json();
    assert.equal(packet.events.length,1);
    assert.ok(packet.events[0].actor && packet.events[0].createdAt);
    assert.equal(packet.events[0].incidentNote,body.mutation.note);
    assert.equal(packet.events[0].summary,"Incident note");
    assert.equal((await (await h.get("fixture-newer")).json()).events.length,0);
  } finally { await h.close(); }
});

test('MAYDAY history uses each event’s names and separate notes without exposing receipts or changing summaries',async()=>{
  const h=await harness();
  try {
    const send=async(expectedRevision,mutation,legacy=false)=>{
      const response=await h.api.POST(h.request({...h.body(),expectedRevision,mutation,...legacy && {requestId:undefined}}));
      const packet=await response.json();
      assert.equal(response.status,200,packet.error);
      return packet;
    };
    const active=await send(0,{action:'set-mayday',active:true,confirmation:'CONFIRM MAYDAY'});
    const update={action:'mayday-details',activatedAt:active.state.mayday.activatedAt,details:{...state.blankMayday,names:'First',notes:'Entry\nline two'}};
    const older=await send(1,update,true);
    assert.equal(older.event.firefighterNames,'First');
    await send(2,{...update,details:{...update.details,names:'Second, Third'}});
    const resolution={confirmedNames:'Second, Third',transported:'Yes',notes:'Separate resolution'};
    const result=await send(3,{action:'set-mayday',active:false,confirmation:'RESOLVE MAYDAY',resolution});
    assert.equal(result.event.transported,'Yes');
    const board=await (await h.get('fixture-call')).json();
    assert.deepEqual(board.state.mayday.resolution,resolution);
    assert.equal(board.state.mayday.details.notes,update.details.notes);
    assert.deepEqual(board.events.map(e=>e.firefighterNames),['Second, Third','Second, Third','First',undefined]);
    assert.equal(board.events[0].maydayNotes,resolution.notes);
    assert.equal(board.events[1].maydayNotes,update.details.notes);
    for(const event of board.events){
      assert.doesNotMatch(event.summary,/First|Second|Entry|Separate/);
      assert.doesNotMatch(JSON.stringify(event),/eventPayload|event_payload|expectedRevision|mutation/);
    }
    assert.equal((await (await h.get('fixture-newer')).json()).events.length,0);
  } finally { await h.close(); }
});

test('verified incident selection stays on the chosen call and does not fall back when it clears',async()=>{const h=await harness();try{
  assert.equal((await(await h.get()).json()).incident.incidentId,'fixture-newer');
  const packet=await(await h.get('fixture-call')).json();assert.equal(packet.incident.incidentId,'fixture-call');assert.equal(packet.preplan,null);assert.match(packet.connection.label,/not independently verified/);assert.equal(packet.connection.status,'stale');
  await h.pg.exec("UPDATE firehouse.dispatch_incidents SET active=0,cleared_at='fixture' WHERE incident_id='fixture-call'");
  assert.equal((await(await h.get('fixture-call')).json()).incident,null);
  assert.equal((await h.api.POST(h.request(h.body()))).status,409);
  assert.equal((await(await h.get("fixture-call' OR 1=1 --")).json()).incident,null);
}finally{await h.close();}});
test('call picker is read-only, scoped, deduplicated and never mixes call records',async()=>{const h=await harness();try{
  const packet=async id=>(await h.get(id)).json();
  const {chicagoOperationalContext}=load('app/operational-day.ts');
  const date=chicagoOperationalContext().operationalDate;
  await h.pg.exec(`INSERT INTO firehouse.daily_log_calls VALUES
    ('fixture-call','Linked','Same address','','${date}','0900','',1),
    ('log-1','Medical','Fictional address','','${date}','0901','',2),
    ('closed','Closed','Closed','','${date}','0902','0905',3),
    ('assigned','No time out','Pending','','${date}','','',4);
    INSERT INTO firehouse.dispatch_incidents VALUES ('closed','Closed','Closed','','',null,null,'2020-01-01','CIS CAD','2020-01-01',1,null);`);
  const logId='daily-log:'+date+':log-1';
  const calls=(await packet()).activeCalls;
  assert.deepEqual(calls.map(c=>c.incidentId),['fixture-newer','fixture-call',logId]);
  assert.deepEqual(Object.keys(calls[0]).sort(),['address','callType','city','incidentId','reportNumber']);
  assert.equal((await packet('log-1')).incident.incidentId,logId);
  assert.equal((await packet(logId)).incident.incidentId,logId);
  assert.equal((await h.pg.query("SELECT active FROM firehouse.dispatch_incidents WHERE incident_id='closed'")).rows[0].active,1);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,0);
  assert.equal((await h.api.POST(h.request(h.body()))).status,200);
  assert.equal((await packet('fixture-call')).state.radioChannel,'Fictional channel');
  assert.equal((await packet('fixture-newer')).state.radioChannel,'');
  assert.equal((await packet(logId)).events.length,0);
  h.department({id:'other-department',isolated:true});
  assert.equal((await packet()).activeCalls.length,2);
  h.permission(false);
  assert.equal((await h.get()).status,403);
}finally{await h.close();}});
test('lost-response retries confirm one event, while request reuse and receipt-only checks cannot write',async()=>{const h=await harness();try{
  const b=h.body(),r=await h.api.POST(h.request(b));assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).savedRevision,1);
  const retry=await h.api.POST(h.request(b));assert.equal(retry.status,200);assert.equal((await retry.json()).replayed,true);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,1);
  assert.equal((await h.api.POST(h.request({...b,mutation:{action:'set-radio',radioChannel:'Different'}}))).status,409);
  assert.equal((await h.api.POST(h.request({...h.body(),receiptOnly:true}))).status,409);
  assert.equal((await h.pg.query('SELECT revision FROM firehouse.incident_command_boards')).rows[0].revision,1);
  assert.equal((await h.api.POST(h.request(b,'other-officer@example.invalid'))).status,409);
}finally{await h.close();}});
test('concurrent initial creation and stale updates cannot produce orphan events or overwrite a board',async()=>{const h=await harness();try{
  h.race(pg=>pg.query('INSERT INTO firehouse.incident_command_boards VALUES($1,$2,1,$3,$4)',['fixture-call',JSON.stringify({...state.emptyIncidentCommandState(),revision:1,radioChannel:'Other device'}),'Other device','fixture']));
  assert.equal((await h.api.POST(h.request(h.body()))).status,409);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,0);
  const b={...h.body(),expectedRevision:1};
  h.race(pg=>pg.exec('UPDATE firehouse.incident_command_boards SET revision=2'));
  assert.equal((await h.api.POST(h.request(b))).status,409);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,0);
}finally{await h.close();}});
test('an incident clearing during save stops the entire transaction',async()=>{const h=await harness();try{
  h.race(pg=>pg.exec("UPDATE firehouse.dispatch_incidents SET active=0,cleared_at='fixture' WHERE incident_id='fixture-call'"));
  assert.equal((await h.api.POST(h.request(h.body()))).status,409);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_boards')).rows.length,0);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,0);
}finally{await h.close();}});
test('event failure rolls back board changes and leaves the same request safe to retry',async()=>{const h=await harness();try{
  const b=h.body();h.fail();assert.equal((await h.api.POST(h.request(b))).status,503);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_boards')).rows.length,0);
  assert.equal((await h.api.POST(h.request(b))).status,200);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,1);
}finally{await h.close();}});
test('closing an incident remains idempotent after it leaves the active-call list',async()=>{const h=await harness();try{
  const b={...h.body(),mutation:{action:'end-call',confirmation:'END INCIDENT'}};
  const r=await h.api.POST(h.request(b));assert.equal(r.status,200,await r.clone().text());
  assert.equal((await(await h.get('fixture-call')).json()).incident,null);
  const repeat=await h.api.POST(h.request({...b,receiptOnly:true}));assert.equal(repeat.status,200);assert.equal((await repeat.json()).replayed,true);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,1);
  assert.equal((await h.api.POST(h.request({...h.body(),expectedRevision:-1}))).status,400);
  assert.equal((await h.api.POST(h.request({...h.body(),requestId:'unsafe'}))).status,400);
}finally{await h.close();}});
test('permission and department scope protect both drafts and retry receipts',async()=>{const h=await harness();try{
  const b=h.body();const one=await(await h.get('fixture-call')).json();assert.equal((await h.api.POST(h.request(b))).status,200);
  h.permission(false);assert.equal((await h.api.POST(h.request(b))).status,403);assert.equal((await h.get()).status,403);
  h.permission(true);h.department({id:'other-department',isolated:true});const two=await(await h.get('fixture-call')).json();assert.notEqual(one.draftScope,two.draftScope);
  assert.equal((await h.api.POST(h.request(b))).status,200);
  assert.equal((await h.pg.query('SELECT * FROM firehouse.incident_command_events')).rows.length,1);
  assert.equal((await h.pg.query('SELECT * FROM other.incident_command_events')).rows.length,1);
}finally{await h.close();}});
