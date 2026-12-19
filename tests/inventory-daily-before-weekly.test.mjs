import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {dailyBeforeWeekly} from '../app/inventory-rig-queue.ts';

test('Weekly review requires a valid same-rig Daily on the Chicago submission date',()=>{
  const now=new Date('2026-03-09T04:59:00Z'); // Still Sunday after the daylight saving change.
  const weekly={id:'w',apparatus_id:'engine',check_type:'weekly',status:'in_progress'};
  const daily={...weekly,check_type:'daily',id:'d'};
  const schedule={...daily,active:true,day_of_week:0};
  const rig={id:'engine',status:'in_service'};
  const done={...daily,status:'completed',completed_at:'2026-03-08T06:00:00Z',review_status:'pending'};
  const data={apparatus:[rig],checks:[weekly,daily],equipment:[],inspectionSchedules:[schedule],checkItems:[],scbaEntries:[],scbaTemplates:[]};
  const run=(changes={})=>dailyBeforeWeekly({...data,...changes},weekly,now);
  assert.equal(run().activeId,'d');
  assert.equal(run({checks:[done]}),undefined);
  for(const change of [{apparatus_id:'other'},{review_status:'changes_requested'},{completed_at:'2026-03-08T05:59:59Z'}]){
    assert.equal(run({checks:[{...done,...change}]}).type,'daily');
  }
  for(const change of [{active:false},{day_of_week:1},{apparatus_id:'other'}]){
    assert.equal(run({inspectionSchedules:[{...schedule,...change}]}),undefined);
  }
  assert.equal(run({apparatus:[{...rig,status:'Out of Service'}]}),undefined);
  assert.equal(dailyBeforeWeekly(data,daily,now),undefined);
  assert.equal(dailyBeforeWeekly(data,{...weekly,status:'completed'},now),undefined);
});

test('database blocks Weekly submission atomically and keeps saved work until Daily qualifies',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA private;
      CREATE TABLE public.inventory_checks(id text primary key,department_id uuid default '14a76771-4c24-481b-8def-e6cce005c17b',apparatus_id text,check_type text,status text,completed_at timestamptz,review_status text,notes text);
      CREATE TABLE public.inventory_inspection_schedules(department_id uuid,apparatus_id text,check_type text,day_of_week int,active boolean);
      CREATE TABLE public.department_apparatus(department_id uuid,id text,status text);
      INSERT INTO inventory_checks(id,apparatus_id,check_type,status,notes) VALUES ('w','rig','weekly','in_progress','Saved work'),('d','rig','daily','in_progress',null);
      INSERT INTO inventory_inspection_schedules SELECT department_id,apparatus_id,'daily',extract(dow from now() at time zone 'America/Chicago'),true FROM inventory_checks WHERE id='w';`);
    await db.exec(await readFile(new URL('../supabase/migrations/20261219042500_require_daily_before_weekly.sql',import.meta.url),'utf8'));
    const finish=()=>db.exec("UPDATE inventory_checks SET status='completed', completed_at=now() WHERE id='w'");
    const blocked=()=>assert.rejects(finish(),{code:'P1201'});
    await blocked();
    assert.deepEqual((await db.query("SELECT status,notes FROM inventory_checks WHERE id='w'")).rows,[{status:'in_progress',notes:'Saved work'}]);
    await db.exec("UPDATE inventory_checks SET status='completed',completed_at=now()-interval '2 days' WHERE id='d'");
    await blocked();
    await db.exec("UPDATE inventory_checks SET completed_at=now(),apparatus_id='other' WHERE id='d'");
    await blocked();
    await db.exec("UPDATE inventory_checks SET apparatus_id='rig',department_id=gen_random_uuid() WHERE id='d'");
    await blocked();
    await db.exec("UPDATE inventory_checks SET department_id=(SELECT department_id FROM inventory_checks WHERE id='w'),review_status='changes_requested' WHERE id='d'");
    await blocked();
    await db.exec("UPDATE inventory_checks SET review_status='pending' WHERE id='d'");
    await finish();
    await db.exec("UPDATE inventory_checks SET review_status='changes_requested' WHERE id='d'");
    await finish(); // Already submitted. A retry must not invalidate the report.
    await db.exec(`INSERT INTO inventory_checks(id,apparatus_id,check_type,status) VALUES ('no-daily','trailer','weekly','completed'),('count','rig','inventory','completed');
      INSERT INTO department_apparatus SELECT department_id,apparatus_id,'Out of Service' FROM inventory_checks WHERE id='w';
      UPDATE inventory_checks SET status='in_progress' WHERE id='w';`);
    await finish();
    await db.exec("UPDATE department_apparatus SET status='in_service';UPDATE inventory_inspection_schedules SET active=false;UPDATE inventory_checks SET status='in_progress' WHERE id='w'");
    await finish();
  } finally {await db.close();}
});
