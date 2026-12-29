import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {trainingModules} from './helpers/training-modules.mjs';
import {fixture} from './helpers/ao-dst-db.mjs';
import * as clock from '../app/operational-day.ts';

test('TV duty, daily checks and weekly checks share the Daily Log date through 05:59 Chicago',async()=>{
  const f=await fixture();
  try{
    await f.pg.exec(`SET search_path=firehouse;
      CREATE TABLE daily_duties(id text,day_of_week int,shift_key text,duty text,updated_by text,updated_at text);
      INSERT INTO daily_duties VALUES ('mon',1,'night','Monday overnight','private',''),('tue',2,'morning','Tuesday morning','private','');`);
    const seen=[];
    let instant,allowed=true;
    const api=trainingModules({
      [resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>f.db},
      [resolve('app/server-permissions.ts')]:{hasAnyPermission:async()=>allowed},
      [resolve('app/operational-day.ts')]:{chicagoOperationalContext:()=>clock.chicagoOperationalContext(instant)},
      [resolve('app/lib/supabase-server.ts')]:{createInventorySupabaseClient:async()=>({})},
      [resolve('app/lib/fleet-projections.ts')]:{
        pendingDailyFleetChecks:async(_,department,date)=>{seen.push([department,date]);return [];},
        weeklyDutyCheckMap:async(_,department,rows,date)=>{seen.push([department,date]);return new Map(rows.map(r=>[r.id,[{unit:r.id}]]));}
      }
    })('app/api/daily-duties/route.ts');
    const get=()=>api.GET(new Request('https://fixture.invalid/api/daily-duties?scope=live-operations',{headers:{'x-department-id':'fixture'}}));
    for(const [utc,date,duty,id] of [
      ['2026-12-15T11:59:59Z','2026-12-14','Monday overnight','mon'],
      ['2026-12-15T12:00:00Z','2026-12-15','Tuesday morning','tue']]){
      instant=new Date(utc);
      const response=await get(),body=await response.json();
      assert.equal(response.status,200,JSON.stringify(body));
      assert.equal(body.currentDuty.duty,duty);
      assert.equal(body.currentDuty.fleetChecks[0].unit,id);
      assert.equal(body.operationalDate,date);
      assert.equal(body.dailyConfirmed&&body.weeklyConfirmed,true);
      assert.deepEqual(seen.splice(0),[['fixture',date],['fixture',date]]);
      assert.doesNotMatch(JSON.stringify(body),/private|updatedBy/);
    }
    allowed=false;
    assert.equal((await get()).status,403);
    assert.equal(seen.length,0);
  }finally{await f.pg.close();}
});

test('Live Ops shows scheduled inspections instead of old reminders and keeps real chores and original records',async()=>{
  const cases=[
    ['Weekly checks on 1203. Bump MSA Altair x5, Operate Sensit and Log in Aladtec.', ''],
    ['Weekly checks on 1204. Bump MSA Altair x5, Operate Sensit and Log in Aladtec.', ''],
    ['Weekly checks on 1208, 1209, 1211.', ''],
    ['Weekly checks on 1205. Complete disinfection of all equipment and vehicle.', '1205 · Complete disinfection of all equipment and vehicle.'],
    ['Clean board. Weekly check on 1210.', 'Clean board.'],
    ['Weekly checks on station alarms. Log results.', 'Weekly checks on station alarms. Log results.'],
    ['Service cascade system.', 'Service cascade system.']
  ];
  const row={id:'tue',dayOfWeek:2,shiftKey:'morning',duty:''};
  const feeds=[];
  const api=trainingModules({
    [resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>({prepare:()=>({all:async()=>({results:[row]})})})},
    [resolve('app/server-permissions.ts')]:{hasAnyPermission:async()=>true,hasPermission:async()=>false},
    [resolve('app/operational-day.ts')]:{chicagoOperationalContext:()=>({operationalDate:'2026-12-29',minutes:480})},
    [resolve('app/lib/supabase-server.ts')]:{createInventorySupabaseClient:async()=>({})},
    [resolve('app/lib/fleet-projections.ts')]:{
      pendingDailyFleetChecks:async()=>[{unit:'1201',checkType:'weekly',meterStatus:'MSA + Sensit due'}],
      weeklyDutyCheckMap:async(_client,_dept,_rows,_date,feed)=>{feeds.push(feed);return new Map();}
    }
  })('app/api/daily-duties/route.ts');
  const get=async scope=>(await api.GET(new Request('https://fixture.invalid/api/daily-duties'+scope,{headers:{'x-department-id':'fixture'}}))).json();
  for(const [original,expected] of cases){
    row.duty=original;
    const board=await get('?scope=live-operations');
    assert.equal(board.currentDuty.duty,expected);
    assert.deepEqual(board.dailyFleetChecks,[{unit:'1201',checkType:'weekly',meterStatus:'MSA + Sensit due'}]);
    assert.equal((await get('')).currentDuty.duty,original);
    assert.deepEqual(feeds.splice(0),['feeds_operations_board','feeds_daily_duties']);
  }
});

test('a long Daily Log series cannot crowd out an active Chief note or its photo',async()=>{
  const f=await fixture();
  try{
    await f.pg.exec(`SET search_path=firehouse;
      CREATE TABLE chief_board_items(id text PRIMARY KEY,item_type text,title text,body text,event_date text,starts_at text,ends_at text,expires_at text DEFAULT '',invite_status text,active int,officer_employee_id text,officer_name text,created_by text,created_at text);
      CREATE TABLE chief_board_attachments(id text,item_id text,filename text,content_type text,size_bytes int,created_at text);
      INSERT INTO chief_board_items(id,item_type,title,active,starts_at,ends_at) SELECT 'event'||n,'event','Scheduled',1,(now()+n*interval '1 day')::text,(now()+n*interval '1 day'+interval '1 hour')::text FROM generate_series(1,52)n;
      INSERT INTO chief_board_items(id,item_type,title,active) VALUES ('note','note','Welcome',1),('hidden','note','Withdrawn',0);
      INSERT INTO chief_board_attachments VALUES('photo','note','fixture.jpg','image/jpeg',5,'');`);
    const api=trainingModules({
      [resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>f.db},
      [resolve('app/server-permissions.ts')]:{hasAnyPermission:async()=>true,hasPermission:async()=>false},
      [resolve('app/portal-storage.ts')]:{}
    })('app/api/chief-board/route.ts');
    const response=await api.GET(new Request('https://fixture.invalid/api/chief-board'));
    const body=await response.json();
    assert.equal(response.status,200,JSON.stringify(body));
    assert.equal(body.items.length,21);
    assert.equal(body.items[0].id,'event1');
    assert.equal(body.items.at(-1).id,'note');
    assert.equal(body.items.at(-1).attachments[0].url,'/api/chief-board/attachments/photo');
  }finally{await f.pg.close();}
});
