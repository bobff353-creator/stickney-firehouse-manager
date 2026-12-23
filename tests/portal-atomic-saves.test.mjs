import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { resolve } from 'node:path';
import ts from 'typescript';
import { webcrypto } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { roundPayrollToCent } from '../app/payroll-rounding.ts';
import { dailyLogPayrollEntries, dailyLogPayrollTotals } from '../app/payroll-hours.ts';
import { trainingModules } from './helpers/training-modules.mjs';
const {actingOfficerSaveGuards,historicalStaffingPayGuard}=trainingModules()('app/staffing-payroll-server.ts');
import { completedDispatchReportNumbers } from '../app/dispatch-closure.ts';

// Runs the actual migration and adapter against an isolated PostgreSQL engine.
// No production credentials, records, or network requests are used.
const migration = fs.readFileSync(new URL('../supabase/migrations/20260908032620_portal_atomic_saves.sql', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../db/postgres-adapter.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
const sandbox = { exports: {}, Error, getPortalDepartment: async () => ({ id: 'synthetic', isolated: false }), getSupabaseServerClient: () => { throw new Error('No production client in tests'); }, sqlLiteral: v => v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'` };
vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox);

async function setup() {
  const pg = new PGlite();
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA firehouse;
    CREATE TABLE firehouse.pay_periods(start_date text PRIMARY KEY,end_date text,status text);
    CREATE TABLE firehouse.time_entries(id text PRIMARY KEY,period_start text REFERENCES firehouse.pay_periods(start_date),hours numeric);
    CREATE TABLE firehouse.daily_logs(log_date text PRIMARY KEY,shift_notes text);
    CREATE TABLE firehouse.daily_log_staffing(id text PRIMARY KEY,log_date text);
    CREATE TABLE firehouse.daily_log_calls(id text PRIMARY KEY,log_date text);
    CREATE FUNCTION public.firehouse_sql(p_sql text,p_mode text DEFAULT 'all',p_secret text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SET search_path=firehouse AS $$
    DECLARE result jsonb; affected bigint;
    BEGIN
      IF p_secret IS DISTINCT FROM 'test-only' THEN RAISE EXCEPTION 'Denied'; END IF;
      IF p_mode='run' THEN EXECUTE p_sql; GET DIAGNOSTICS affected=ROW_COUNT; RETURN jsonb_build_object('success',true,'meta',jsonb_build_object('changes',affected)); END IF;
      IF p_mode='first' THEN EXECUTE 'SELECT to_jsonb(r) FROM ('||p_sql||') r LIMIT 1' INTO result; RETURN result; END IF;
      EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) FROM ('||p_sql||') r' INTO result; RETURN result;
    END $$;
    CREATE FUNCTION public.firehouse_server_sql(p_sql text,p_mode text DEFAULT 'all',p_secret text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.firehouse_sql(p_sql,p_mode,p_secret) $$;`);
  await pg.exec(`CREATE FUNCTION firehouse.employee_id_for_login(login_email text) RETURNS text LANGUAGE plpgsql AS $$
    DECLARE member_id text;
    BEGIN EXECUTE 'SELECT employee_id FROM firehouse.employee_profiles WHERE lower(email)=lower($1)' INTO member_id USING login_email; RETURN member_id; END $$;`);
  await pg.exec(migration);
  await pg.exec(fs.readFileSync(new URL('../supabase/migrations/20261017004550_explicit_chicago_time_instants.sql',import.meta.url),'utf8'));
  await pg.exec(`CREATE FUNCTION public.inventory_save_air_asset(uuid,uuid,timestamp with time zone,jsonb)
    RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Fixture stale asset' USING ERRCODE='40001'; END $$;`);
  await pg.exec(fs.readFileSync(new URL('../supabase/migrations/20260923215051_nonretryable_save_conflicts.sql',import.meta.url),'utf8'));
  const calls=[];
  const batches=[];
  const client={async rpc(name,args) {
    calls.push(name);
    try {
      const batch=name.endsWith('_batch');
      if (batch) batches.push(args.p_statements);
      const {rows}=await pg.query(batch ? `SELECT public.${name}($1::jsonb,$2) AS result` : `SELECT public.${name}($1,$2,$3) AS result`,batch ? [JSON.stringify(args.p_statements),args.p_secret] : [args.p_sql,args.p_mode,args.p_secret]);
      return {data:rows[0].result,error:null};
    } catch(error) { return {data:null,error}; }
  }};
  const db=sandbox.exports.createPostgresD1Adapter(async()=>client,'firehouse_sql','test-only');
  return {pg,db,calls,batches};
}

test('stale saves return nonretryable HTTP conflict and atomically roll back both batch wrappers',async()=>{
  const {pg}=await setup();
  try {
    for(const rpc of ['firehouse_sql_batch','firehouse_server_sql_batch']) {
      const statements=[
        {sql:"INSERT INTO pay_periods VALUES ('fixture-period','fixture-end','draft')",mode:'run'},
        {sql:"UPDATE pay_periods SET status='changed' WHERE start_date='missing'",mode:'run',requiredChanges:1},
      ];
      await assert.rejects(pg.query(`SELECT public.${rpc}($1::jsonb,$2)`,[JSON.stringify(statements),'test-only']),error=>error.code==='PT409'&&/SAVE_CONFLICT/.test(error.message));
      assert.equal((await pg.query('SELECT count(*)::int n FROM firehouse.pay_periods')).rows[0].n,0);
      await assert.rejects(pg.query(`SELECT public.${rpc}($1::jsonb,$2)`,[JSON.stringify(statements),'wrong-secret']),/Denied/);
    }
    await assert.rejects(pg.query('SELECT public.inventory_save_air_asset(null,null,null,null)'),error=>error.code==='PT409');
    const identity=(await pg.query("SELECT prosecdef FROM pg_proc WHERE proname IN ('firehouse_sql_batch','firehouse_server_sql_batch')")).rows;
    assert.ok(identity.every(row=>!row.prosecdef));
  }finally{await pg.close();}
});

test('payroll rate validation and database failures never partially save settings or rates',async()=>{
  const {pg,db}=await setup();
  try {
    await pg.exec(`
      CREATE TABLE firehouse.employees(id text PRIMARY KEY,name text,active int);
      CREATE TABLE firehouse.employee_profiles(employee_id text,email text,is_admin int);
      CREATE TABLE firehouse.payroll_settings(id int PRIMARY KEY,overtime_threshold numeric,acting_officer_premium numeric,dpw_multiplier numeric,updated_at text);
      CREATE TABLE firehouse.pay_scales(id text PRIMARY KEY,regular_rate numeric NOT NULL,overtime_rate numeric NOT NULL,holiday_rate numeric NOT NULL);
      CREATE TABLE firehouse.pay_rate_history(id text PRIMARY KEY,pay_scale_id text REFERENCES firehouse.pay_scales(id),effective_date text,regular_rate numeric,overtime_rate numeric,holiday_rate numeric,created_by text,created_at text,UNIQUE(pay_scale_id,effective_date));
      CREATE TABLE firehouse.record_revisions(id text PRIMARY KEY,record_type text,record_id text,revision_number int,action text,summary text,actor text);
      INSERT INTO firehouse.payroll_settings VALUES(1,106,1,1.5,NULL);
      INSERT INTO firehouse.pay_scales VALUES('first',20,30,30),('second',22,33,33);
    `);
    let allowed=true;
    const route=fs.readFileSync(new URL('../app/api/payroll/route.ts',import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?\n/gm,'');
    const context={exports:{},Error,Response,URL,crypto:webcrypto,ensureDatabase:async()=>db,roundPayrollToCent,ACTING_OFFICER_STIPEND_PER_HOUR:1,permissionsForEmail:async()=>new Set(allowed?['payroll.manage']:[])};
    vm.runInNewContext(ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
    const body={action:'saveRules',overtimeThreshold:100,dpwMultiplier:1.5,effectiveDate:'2099-01-11',payScales:[{id:'first',regularRate:24},{id:'second',regularRate:25}]};
    const post=body=>context.exports.POST(new Request('https://fixture.test/api/payroll',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
    const unchanged=async()=>{
      assert.equal(Number((await pg.query('SELECT overtime_threshold FROM firehouse.payroll_settings')).rows[0].overtime_threshold),106);
      assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.pay_rate_history')).rows[0].n,0);
      assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.record_revisions')).rows[0].n,0);
    };
    for (const change of [
      {payScales:[body.payScales[0],{id:'second',regularRate:-1}]},
      {payScales:[body.payScales[0],{id:'second',regularRate:''}]},
      {payScales:[body.payScales[0],body.payScales[0]]},
      {overtimeThreshold:-1},{dpwMultiplier:null},{dpwMultiplier:2.25},{effectiveDate:'2026-13-11'},
    ]) {assert.equal((await post({...body,...change})).status,400); await unchanged();}
    assert.equal((await post({...body,payScales:[body.payScales[0],{id:'missing',regularRate:25}]})).status,500);
    await unchanged();
    allowed=false; assert.equal((await post(body)).status,403); await unchanged(); allowed=true;
    assert.equal((await post(body)).status,200);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.pay_rate_history')).rows[0].n,2);
    // Future rates do not null out current pay scales with no older history.
    assert.equal(Number((await pg.query("SELECT regular_rate FROM firehouse.pay_scales WHERE id='first'")).rows[0].regular_rate),20);
    assert.equal(Number((await pg.query("SELECT overtime_rate FROM firehouse.pay_rate_history WHERE pay_scale_id='first'")).rows[0].overtime_rate),36);
    for (const action of ['saveEntry','setPeriodStatus']) {
      assert.equal((await post({action,periodStart:'2026-13-11'})).status,400);
      assert.equal((await post({action})).status,400);
    }
  } finally {await pg.close();}
});

test('batch rolls back earlier writes when a later statement fails',async()=>{
  const {pg,db,calls}=await setup();
  try {
    await assert.rejects(db.batch([db.prepare("INSERT INTO daily_logs(log_date) VALUES (?)").bind('test-day'),db.prepare('INSERT INTO nonexistent VALUES (1)')]),/nonexistent/);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.daily_logs')).rows[0].n,0);
    assert.deepEqual(calls,['firehouse_sql_batch']);
  } finally {await pg.close();}
});

test('saving an existing last day reopens only that employee’s upcoming seats and preserves record history', async()=>{
  const {pg,db}=await setup();
  try {
    const bootstrap=fs.readFileSync(new URL('../db/bootstrap.ts',import.meta.url),'utf8');
    for (const name of ['pay_scales','employees','employee_profiles','record_revisions','station_shift_types','station_schedule_entries','station_shift_slots','station_shift_claims','station_trade_requests','station_ot_offers','station_standing_assignments','system_meta']) {
      const line=bootstrap.split('\n').find(row=>row.includes(`CREATE TABLE IF NOT EXISTS ${name} (`));
      const sql=JSON.parse(line.match(/db\.prepare\((".*")\)/)[1]).replace(`EXISTS ${name}`,`EXISTS firehouse.${name}`).replace(/REFERENCES (\w+)\(/g,'REFERENCES firehouse.$1(')
        .replaceAll('DEFAULT CURRENT_TIMESTAMP',"DEFAULT ''");
      await pg.exec(sql);
    }
    await pg.exec(`SET search_path TO firehouse,public;
      ALTER TABLE employee_profiles ADD COLUMN IF NOT EXISTS single_role int DEFAULT 0;
      ALTER TABLE station_trade_requests ADD COLUMN IF NOT EXISTS return_slot_id text;
      ALTER TABLE station_shift_slots ADD COLUMN IF NOT EXISTS request_deadline text;
      INSERT INTO pay_scales VALUES('ff','Firefighter',20,30,30,1);
      INSERT INTO employees(id,name,pay_scale_id,sort_order) VALUES('former','Former member','ff',1),('current','Current member','ff',2);
      INSERT INTO employee_profiles(employee_id,end_date) VALUES('former','2099-01-02');
      INSERT INTO station_shift_types(id,name,start_time,end_time,anchor_date,repeat_every_days) VALUES
        ('crew','Fixture crew','06:00','12:00','2099-01-01',3),('retired','Retired crew','06:00','12:00','2099-01-01',3);
      UPDATE station_shift_types SET active=0 WHERE id='retired';
      INSERT INTO station_standing_assignments(id,employee_id,shift_type_id,role) VALUES
        ('old-rule','former','crew','FF/Attendant'),('other-rule','current','crew','Engine Driver');
      INSERT INTO station_schedule_entries(id,entry_date,shift_type_id) VALUES
        ('past','2020-01-01','crew'),('last','2099-01-02','crew'),('future','2099-01-03','crew'),('inactive','2099-01-03','retired');
      INSERT INTO station_shift_slots(id,entry_id,role,employee_id,status) VALUES
        ('past','past','FF/Attendant','former','filled'),('last','last','FF/Attendant','former','filled'),
        ('future','future','FF/Attendant','former','filled'),('other','future','Engine Driver','current','filled'),
        ('inactive','inactive','FF/Attendant','former','filled');
      INSERT INTO station_shift_claims(id,slot_id,employee_id,role,status) VALUES
        ('waiting','future','current','FF/Attendant','pending'),('history','future','former','FF/Attendant','approved');
      INSERT INTO station_trade_requests(id,slot_id,return_slot_id,role,from_employee_id,status)
        VALUES('trade','other','future','Engine Driver','current','awaiting_acceptance');
      INSERT INTO station_ot_offers(id,slot_id,employee_id,mode) VALUES('offer','future','current','voluntary');`);
    const {POST}=trainingModules({
      [resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>db},
      [resolve('app/server-permissions.ts')]:{permissionsForEmail:async email=>new Set(email==='manager@example.invalid'?['employees.manage','permissions.manage']:[])},
    })('app/api/payroll/route.ts');
    const body={action:'saveEmployee',id:'former',firstName:'Former',lastName:'Member',payScaleId:'ff',startDate:'2019-01-01',endDate:'2099-01-02'};
    const post=(fields={}, email='manager@example.invalid')=>POST(new Request('https://fixture.test/api/payroll',{method:'POST',headers:{'oai-authenticated-user-email':email},body:JSON.stringify({...body,...fields})}));
    const upcoming=async()=>(await pg.query("SELECT id,employee_id,status FROM station_shift_slots WHERE id='future'")).rows[0];

    assert.equal((await post({},'member@example.invalid')).status,403);
    assert.equal((await post({endDate:'2099-02-30'})).status,400);
    await pg.exec("ALTER TABLE record_revisions ADD CONSTRAINT simulate_failure CHECK (action<>'employment_ended')");
    assert.equal((await post({endDate:'2099-01-01'})).status,500);
    assert.equal((await pg.query("SELECT end_date FROM employee_profiles WHERE employee_id='former'")).rows[0].end_date,body.endDate);
    assert.equal((await upcoming()).employee_id,'former');
    assert.equal((await pg.query("SELECT status FROM station_shift_claims WHERE id='waiting'")).rows[0].status,'pending');
    assert.equal((await pg.query("SELECT active FROM station_standing_assignments WHERE id='old-rule'")).rows[0].active,1);
    await pg.exec('ALTER TABLE record_revisions DROP CONSTRAINT simulate_failure');

    const response=await post();
    assert.equal(response.status,200,await response.clone().text());
    assert.equal((await response.json()).openedShifts,1);
    assert.deepEqual((await pg.query('SELECT id,active FROM station_standing_assignments ORDER BY id')).rows,[{id:'old-rule',active:0},{id:'other-rule',active:1}]);
    assert.deepEqual(await upcoming(),{id:'future',employee_id:null,status:'open'});
    assert.deepEqual((await pg.query("SELECT id,employee_id FROM station_shift_slots WHERE id<>'future' ORDER BY id")).rows,[
      {id:'inactive',employee_id:'former'},{id:'last',employee_id:'former'},{id:'other',employee_id:'current'},{id:'past',employee_id:'former'},
    ]);
    assert.deepEqual((await pg.query('SELECT id,status FROM station_shift_claims ORDER BY id')).rows,[{id:'history',status:'approved'},{id:'waiting',status:'cancelled'}]);
    for(const table of ['station_trade_requests','station_ot_offers']) assert.equal((await pg.query(`SELECT status FROM ${table}`)).rows[0].status,'cancelled');
    assert.deepEqual((await pg.query('SELECT record_id,action FROM record_revisions')).rows,[{record_id:'future',action:'employment_ended'}]);
    assert.equal((await (await post()).json()).openedShifts,0);
    assert.equal((await pg.query('SELECT COUNT(*)::int AS count FROM record_revisions')).rows[0].count,1);
  }finally{await pg.close();}
});

test('stale version rejects an entire second save and keeps first editor data',async()=>{
  const {pg,db}=await setup();
  try {
    await pg.exec("INSERT INTO firehouse.daily_logs(log_date) VALUES('day')");
    const save=note=>db.batch([db.prepare('UPDATE daily_logs SET shift_notes=? WHERE log_date=? AND save_version=?').bind(note,'day',0).expectChanges(1),db.prepare('INSERT INTO daily_log_calls(id,log_date) VALUES(?,?)').bind(note,'day')]);
    const results=await Promise.allSettled([save('first'),save('second')]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.match(results.find(x=>x.status==='rejected').reason.message,/SAVE_CONFLICT/);
    assert.equal((await pg.query("SELECT shift_notes FROM firehouse.daily_logs WHERE log_date='day'")).rows[0].shift_notes,'first');
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.daily_log_calls')).rows[0].n,1);
  } finally {await pg.close();}
});

test('finalized periods reject insert, update and delete, including rollback of linked log changes',async()=>{
  const {pg,db}=await setup();
  try {
    await pg.exec("INSERT INTO firehouse.pay_periods VALUES('period','end','draft'); INSERT INTO firehouse.time_entries VALUES('entry','period',6); UPDATE firehouse.pay_periods SET status='finalized'; INSERT INTO firehouse.daily_logs(log_date) VALUES('day')");
    for(const sql of ["INSERT INTO time_entries VALUES('new','period',1)","UPDATE time_entries SET hours=12 WHERE id='entry'","DELETE FROM time_entries WHERE id='entry'"]) {
      await assert.rejects(db.batch([db.prepare("UPDATE daily_logs SET shift_notes='should rollback'"),db.prepare(sql)]),/PAYROLL_FINALIZED/);
      assert.equal((await pg.query('SELECT shift_notes FROM firehouse.daily_logs')).rows[0].shift_notes,null);
      assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),6);
    }
  } finally {await pg.close();}
});

test('batch preserves inserted counts, first results, quoting, and authentication failure',async()=>{
  const {pg,db}=await setup();
  try {
    const result=await db.batch([db.prepare('INSERT OR IGNORE INTO daily_logs(log_date,shift_notes) VALUES(?,?)').bind('day',"Officer's notes"),db.prepare('INSERT OR IGNORE INTO daily_logs(log_date) VALUES(?)').bind('day'),db.prepare('SELECT shift_notes AS shiftNotes FROM daily_logs').batchFirst()]);
    assert.equal(result[0].meta.changes,1); assert.equal(result[1].meta.changes,0); assert.equal(result[2].shiftNotes,"Officer's notes");
    await assert.rejects(pg.query('SELECT public.firehouse_sql_batch($1::jsonb,$2)',[JSON.stringify([{sql:'DELETE FROM daily_logs',mode:'run'}]),'invalid']),/Denied/);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.daily_logs')).rows[0].n,1);
  } finally {await pg.close();}
});

test('actual callback review route rolls back approval on payroll failure and preserves manual baseline on retry',async()=>{
  const {pg,db}=await setup();
  try {
    await pg.exec(`
      ALTER TABLE firehouse.pay_periods ADD updated_by text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD employee_id text, ADD work_date text, ADD category text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD UNIQUE(employee_id,work_date,category);
      CREATE TABLE firehouse.employees(id text PRIMARY KEY,name text,pay_scale_id text,active int);
      CREATE TABLE firehouse.pay_scales(id text PRIMARY KEY,label text);
      CREATE TABLE firehouse.employee_profiles(employee_id text,email text,is_admin int DEFAULT 1);
      CREATE TABLE firehouse.record_revisions(id text PRIMARY KEY,record_type text,record_id text,revision_number int,action text,summary text,actor text);
      CREATE TABLE firehouse.callback_payroll_aggregates(employee_id text,work_date text,manual_baseline_hours numeric,updated_at timestamptz,PRIMARY KEY(employee_id,work_date));
      CREATE TABLE firehouse.daily_log_callback_submissions(id text PRIMARY KEY,employee_id text,reviewer_employee_id text,log_date text,status text,suggested_hours numeric,approved_hours numeric DEFAULT 0,reviewed_at timestamptz,reviewed_by text,review_note text);
      INSERT INTO firehouse.employees VALUES('reviewer','Fixture Reviewer','captain',1);
      INSERT INTO firehouse.pay_scales VALUES('captain','Captain');
      INSERT INTO firehouse.employee_profiles(employee_id,email) VALUES('reviewer','fixture@example.test');
      INSERT INTO firehouse.pay_periods(start_date,end_date,status) VALUES('2026-08-26','2026-09-10','draft');
      INSERT INTO firehouse.time_entries(id,period_start,hours,employee_id,work_date,category) VALUES('manual','2026-08-26',4,'member','2026-09-07','callback');
      INSERT INTO firehouse.daily_log_callback_submissions(id,employee_id,reviewer_employee_id,log_date,status,suggested_hours) VALUES('submission','member','reviewer','2026-09-07','pending',2);
      ALTER TABLE firehouse.time_entries ADD CONSTRAINT simulated_payroll_failure CHECK(hours<=4);
    `);
    const routeSource=fs.readFileSync(new URL('../app/api/callbacks/route.ts',import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?\n/gm,'');
    let permitted=true;
    const context={exports:{},actingOfficerSaveGuards,historicalStaffingPayGuard,Error,Response,URL,crypto:webcrypto,console:{error(){}},ensureDatabase:async()=>db,hasPermission:async()=>permitted};
    vm.runInNewContext(ts.transpileModule(routeSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
    const request=()=>new Request('https://fixture.test/api/callbacks',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({action:'review',id:'submission',status:'approved',approvedHours:2})});
    const fractionalRequest = new Request('https://fixture.test/api/callbacks', {method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({action:'review',id:'submission',status:'approved',approvedHours:2.1})});
    assert.equal((await context.exports.POST(fractionalRequest)).status,400);
    assert.equal((await pg.query('SELECT status FROM firehouse.daily_log_callback_submissions')).rows[0].status,'pending');
    assert.equal((await context.exports.POST(request())).status,500);
    assert.equal((await pg.query('SELECT status FROM firehouse.daily_log_callback_submissions')).rows[0].status,'pending');
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM firehouse.callback_payroll_aggregates')).rows[0].n,0);
    await pg.exec('ALTER TABLE firehouse.time_entries DROP CONSTRAINT simulated_payroll_failure');
    assert.equal((await context.exports.POST(request())).status,200);
    assert.equal((await context.exports.POST(request())).status,200);
    assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),6);
    assert.equal(Number((await pg.query('SELECT manual_baseline_hours FROM firehouse.callback_payroll_aggregates')).rows[0].manual_baseline_hours),4);
    const payrollSource=fs.readFileSync(new URL('../app/api/payroll/route.ts',import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?\n/gm,'');
    const payrollContext={exports:{},Error,Response,URL,crypto:webcrypto,ensureDatabase:async()=>db,permissionsForEmail:async()=>new Set(['payroll.manage'])};
    vm.runInNewContext(ts.transpileModule(payrollSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,payrollContext);
    const manualRequest=hours=>new Request('https://fixture.test/api/payroll',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({action:'saveEntry',periodStart:'2026-08-26',employeeId:'member',workDate:'2026-09-07',category:'callback',hours})});
    assert.equal((await payrollContext.exports.POST(manualRequest(1))).status,409);
    assert.equal((await payrollContext.exports.POST(manualRequest(10))).status,200);
    assert.equal((await context.exports.POST(request())).status,200);
    assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),10);
    assert.equal(Number((await pg.query('SELECT manual_baseline_hours FROM firehouse.callback_payroll_aggregates')).rows[0].manual_baseline_hours),8);
    permitted=false;
    assert.equal((await context.exports.POST(request())).status,403);
    permitted=true;
    await pg.exec("UPDATE firehouse.pay_periods SET status='finalized'");
    assert.equal((await context.exports.POST(request())).status,409);
    assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),10);
  } finally {await pg.close();}
});

test('actual Daily Log and payroll entry routes reject stale, finalized and unauthorized writes',async()=>{
  const {pg,db}=await setup();
  try {
    await pg.exec(`
      ALTER TABLE firehouse.pay_periods ADD updated_by text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD employee_id text, ADD work_date text, ADD category text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD UNIQUE(employee_id,work_date,category);
      ALTER TABLE firehouse.daily_logs ADD locked int DEFAULT 0, ADD locked_by text, ADD locked_at text, ADD admin_unlocked int DEFAULT 0, ADD updated_by text, ADD updated_at text;
      ALTER TABLE firehouse.daily_log_staffing ADD shift_key text, ADD employee_id text, ADD time_in text, ADD time_out text, ADD acting_officer int, ADD sort_order int;
      CREATE TABLE firehouse.employees(id text PRIMARY KEY,name text,pay_scale_id text,active int);
      CREATE TABLE firehouse.pay_scales(id text PRIMARY KEY,label text);
      CREATE TABLE firehouse.employee_profiles(employee_id text,email text,is_admin int,is_dpw int DEFAULT 0,acting_officer_eligible int DEFAULT 0);
      CREATE TABLE firehouse.record_revisions(id text PRIMARY KEY,record_type text,record_id text,revision_number int,action text,summary text,actor text);
      INSERT INTO firehouse.employees VALUES('member','Fixture Member','captain',1);
      INSERT INTO firehouse.pay_scales VALUES('captain','Captain');
      INSERT INTO firehouse.employee_profiles(employee_id,email,is_admin) VALUES('member','fixture@example.test',1);
      INSERT INTO firehouse.daily_logs(log_date) VALUES('2026-09-07');
    `);
    const context={exports:{},actingOfficerSaveGuards,historicalStaffingPayGuard,Error,Response,URL,crypto:webcrypto,console:{error(){}},ensureDatabase:async()=>db,
      hasPermission:async(_request,_db,permission)=>permission!=='permissions.manage',
      chicagoOperationalContext:()=>({operationalDate:'2026-09-07',lockBeforeDate:'2026-09-07'}),
      completedDispatchReportNumbers:()=>[],holidayForPayrollDate:()=>null,
      dailyLogPayrollTotals:()=>new Map([['member',6]]),
      dailyLogPayrollEntries:()=>[{employeeId:'member',category:'shift',hours:6}],
    };
    const loadRoute=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?\n/gm,'');
    vm.runInNewContext(ts.transpileModule(loadRoute('../app/api/logbook/route.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
    const request=(body,email='fixture@example.test')=>new Request('https://fixture.test/api/logbook',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-email':email},body:JSON.stringify(body)});
    const body={logDate:'2026-09-07',expectedVersion:0,shiftNotes:'first saved',staffing:[{id:'staff',employeeId:'member',shiftKey:'morning',timeIn:'06:00',timeOut:'12:00'}],calls:[]};
    const response=await context.exports.POST(request(body));
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    const version=(await response.json()).saveVersion;
    for (const invalid of [
      {...body,expectedVersion:version,staffing:undefined},
      {...body,expectedVersion:version,calls:null},
      {...body,expectedVersion:version,shiftNotes:undefined},
      {...body,expectedVersion:version,staffing:[{...body.staffing[0],shiftKey:'unknown'}]},
      {...body,expectedVersion:version,action:'typo'},
      {...body,expectedVersion:version,logDate:'2026-02-30'},
    ]) {
      assert.equal((await context.exports.POST(request(invalid))).status,400);
      assert.equal((await pg.query('SELECT shift_notes FROM firehouse.daily_logs')).rows[0].shift_notes,'first saved');
      assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),6);
    }
    assert.equal((await context.exports.POST(request({...body,shiftNotes:'stale attempt'}))).status,409);
    assert.equal((await context.exports.POST(request({action:'handoff',logDate:body.logDate,shiftKey:'morning',mode:'in',officerId:'member',reviewedNotes:true},'someone-else@example.test'))).status,403);
    await pg.exec("UPDATE firehouse.pay_periods SET status='finalized'");
    assert.equal((await context.exports.POST(request({...body,expectedVersion:version,shiftNotes:'closed attempt',staffing:[]}))).status,409);
    assert.equal((await pg.query('SELECT shift_notes FROM firehouse.daily_logs')).rows[0].shift_notes,'first saved');
    const payrollContext={exports:{},Error,Response,URL,crypto:webcrypto,ensureDatabase:async()=>db,permissionsForEmail:async()=>new Set(['payroll.manage'])};
    vm.runInNewContext(ts.transpileModule(loadRoute('../app/api/payroll/route.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,payrollContext);
    const payrollBody={action:'saveEntry',periodStart:'2026-08-26',employeeId:'member',workDate:'2026-09-07',category:'shift',hours:12};
    assert.equal((await payrollContext.exports.POST(request(payrollBody))).status,409);
    assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),6);
    await pg.exec("UPDATE firehouse.pay_periods SET status='draft'");
    assert.equal((await payrollContext.exports.POST(request({...payrollBody,workDate:'2026-09-11'}))).status,400);
    assert.equal((await payrollContext.exports.POST(request(payrollBody))).status,200);
    assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),12);
  } finally {await pg.close();}
});

test('administrator unlock returns the exact new version so corrections save and stale unlocks cannot advance a draft', async () => {
 const {pg,db}=await setup();try{
  await pg.exec(`
   ALTER TABLE firehouse.pay_periods ADD updated_by text, ADD updated_at text;
   ALTER TABLE firehouse.time_entries ADD employee_id text, ADD work_date text, ADD category text, ADD updated_at text;
   ALTER TABLE firehouse.time_entries ADD UNIQUE(employee_id,work_date,category);
   ALTER TABLE firehouse.daily_logs ADD locked int DEFAULT 0, ADD locked_by text, ADD locked_at text, ADD admin_unlocked int DEFAULT 0, ADD updated_by text, ADD updated_at text;
   ALTER TABLE firehouse.daily_log_staffing ADD shift_key text, ADD employee_id text, ADD time_in text, ADD time_out text, ADD acting_officer int, ADD sort_order int;
   ALTER TABLE firehouse.daily_log_calls ADD report_number text, ADD time_out text, ADD time_in text, ADD responding_units text, ADD address text, ADD call_type text, ADD sort_order int;
   CREATE TABLE firehouse.employee_profiles(employee_id text,is_dpw int DEFAULT 0);
   CREATE TABLE firehouse.dispatch_incidents(incident_id text,active int,cleared_at text);
   CREATE TABLE firehouse.record_revisions(id text PRIMARY KEY,record_type text,record_id text,revision_number int,action text,summary text,actor text);
   INSERT INTO firehouse.daily_logs(log_date,shift_notes,locked,locked_by,locked_at) VALUES('2026-09-06','original',1,'System','existing lock');
  `);
  let admin=true;
  const context={exports:{},actingOfficerSaveGuards,historicalStaffingPayGuard,Error,Response,URL,crypto:webcrypto,console:{error(){}},ensureDatabase:async()=>db,
   hasPermission:async(_request,_db,permission)=>permission!=='permissions.manage'||admin,
   chicagoOperationalContext:()=>({operationalDate:'2026-09-07',lockBeforeDate:'2026-09-07'}),
   completedDispatchReportNumbers,holidayForPayrollDate:()=>null,dailyLogPayrollEntries,dailyLogPayrollTotals};
  const route=fs.readFileSync(new URL('../app/api/logbook/route.ts',import.meta.url),'utf8').replace(/^import[\s\S]*?;\r?\n/gm,'');
  vm.runInNewContext(ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const request=body=>new Request('https://fixture.test/api/logbook',{method:'POST',headers:{'content-type':'application/json','oai-authenticated-user-email':'fixture@example.test'},body:JSON.stringify({logDate:'2026-09-06',...body})});
  const result=await context.exports.POST(request({action:'adminUnlock',expectedVersion:0}));
  assert.equal(result.status,200);
  const unlocked=await result.json();
  assert.equal(unlocked.saveVersion,1,'unlock must return its database-triggered version');
  const correction={expectedVersion:unlocked.saveVersion,shiftNotes:'corrected fixture note',staffing:[{id:'fixture-staff',employeeId:'fixture-member',shiftKey:'morning',timeIn:'06:15',timeOut:'12:00'}],calls:[{id:'fixture-call',reportNumber:'fixture-1',timeOut:'0900',timeIn:'0945',respondingUnits:'Fixture rig',address:'Fictional address',callType:'EMS'}]};
  const corrected=await context.exports.POST(request(correction));
  assert.equal(corrected.status,200,JSON.stringify(await corrected.clone().json()));
  assert.equal((await pg.query('SELECT shift_notes FROM firehouse.daily_logs')).rows[0].shift_notes,'corrected fixture note');
  assert.equal((await pg.query('SELECT time_in FROM firehouse.daily_log_staffing')).rows[0].time_in,'06:15');
  assert.equal((await pg.query('SELECT time_in FROM firehouse.daily_log_calls')).rows[0].time_in,'0945');
  assert.equal(Number((await pg.query('SELECT hours FROM firehouse.time_entries')).rows[0].hours),5.75);
  const snapshot=async()=>(await pg.query('SELECT row_to_json(d) AS record FROM firehouse.daily_logs d')).rows;
  const saved=await snapshot();
  for(const expectedVersion of [0,undefined,-1,'bad']){
   assert.equal((await context.exports.POST(request({action:'adminUnlock',expectedVersion}))).status,409);
   assert.deepEqual(await snapshot(),saved);
  }
  admin=false;
  assert.equal((await context.exports.POST(request({action:'adminUnlock',expectedVersion:(await corrected.clone().json()).saveVersion}))).status,403);
  admin=true;
  await pg.exec("UPDATE firehouse.daily_logs SET admin_unlocked=0; ALTER TABLE firehouse.record_revisions ADD CONSTRAINT fixture_revision_failure CHECK(action<>'Unlocked') NOT VALID;");
  const beforeFailure=await snapshot();
  const version=beforeFailure[0].record.save_version;
  assert.equal((await context.exports.POST(request({action:'adminUnlock',expectedVersion:version}))).status,500);
  assert.deepEqual(await snapshot(),beforeFailure,'failed audit insert rolls back unlock and version together');
 }finally{await pg.close();}
});

test('bulk Daily Log save preserves every row, hours, manual entries and atomic rollback with bounded statements', async () => {
  const { pg, db, batches } = await setup();
  try {
    await pg.exec(`
      ALTER TABLE firehouse.pay_periods ADD updated_by text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD employee_id text, ADD work_date text, ADD category text, ADD updated_at text;
      ALTER TABLE firehouse.time_entries ADD UNIQUE(employee_id,work_date,category);
      ALTER TABLE firehouse.daily_logs ADD locked int DEFAULT 0, ADD locked_by text, ADD locked_at text, ADD admin_unlocked int DEFAULT 0, ADD updated_by text, ADD updated_at text;
      ALTER TABLE firehouse.daily_log_staffing ADD shift_key text, ADD employee_id text, ADD time_in text, ADD time_out text, ADD acting_officer int, ADD sort_order int;
      ALTER TABLE firehouse.daily_log_calls ADD report_number text, ADD time_out text, ADD time_in text, ADD responding_units text, ADD address text, ADD call_type text, ADD sort_order int;
      CREATE TABLE firehouse.employee_profiles(employee_id text,is_dpw int DEFAULT 0);
      CREATE TABLE firehouse.dispatch_incidents(incident_id text,active int,cleared_at text);
      CREATE TABLE firehouse.record_revisions(id text PRIMARY KEY,record_type text,record_id text,revision_number int,action text,summary text,actor text);
      INSERT INTO firehouse.employee_profiles VALUES('dpw',1);
      INSERT INTO firehouse.daily_logs(log_date) VALUES('2026-09-07');
      INSERT INTO firehouse.daily_logs(log_date,locked,locked_by,locked_at,admin_unlocked) VALUES('2026-09-06',1,'Officer','existing timestamp',1);
      INSERT INTO firehouse.dispatch_incidents VALUES(' report-0 ',1,NULL),('report-1',1,NULL),('keep-active',1,NULL);
      INSERT INTO firehouse.pay_periods(start_date,end_date,status) VALUES('2026-08-26','2026-09-10','draft');
      INSERT INTO firehouse.time_entries(id,period_start,hours,employee_id,work_date,category) VALUES('manual','2026-08-26',2,'member','2026-09-07','callback');
    `);
    let allowed = true;
    const context = { exports: {}, actingOfficerSaveGuards, historicalStaffingPayGuard, Error, Response, URL, crypto: webcrypto, console: { error() {} }, ensureDatabase: async () => db,
      hasPermission: async () => allowed,
      chicagoOperationalContext: () => ({ operationalDate: '2026-09-07', lockBeforeDate: '2026-09-07' }),
      completedDispatchReportNumbers, holidayForPayrollDate: () => ({ name: 'Fixture holiday' }), dailyLogPayrollEntries, dailyLogPayrollTotals,
    };
    const route = fs.readFileSync(new URL('../app/api/logbook/route.ts', import.meta.url), 'utf8').replace(/^import[\s\S]*?;\r?\n/gm, '');
    vm.runInNewContext(ts.transpileModule(route, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
    const body = { logDate: '2026-09-07', expectedVersion: 0, shiftNotes: "Officer's fixture notes",
      staffing: [
        { id: 'staff-1', employeeId: 'member', shiftKey: 'morning', timeIn: '06:00', timeOut: '12:00', actingOfficer: true },
        { id: 'staff-2', employeeId: 'member', shiftKey: 'overnight', timeIn: '18:00', timeOut: '06:00' },
        { id: 'staff-3', employeeId: 'dpw', shiftKey: 'afternoon', timeIn: '12:00', timeOut: '18:00' },
      ],
      calls: Array.from({ length: 205 }, (_, i) => ({ id: `call-${i}`, reportNumber: `report-${i}`, timeOut: '09:00', timeIn: i < 2 ? '09:45' : '', respondingUnits: 'Fixture unit', address: `Fixture ${i} Officer's Lane`, callType: 'EMS' })),
    };
    const post = payload => context.exports.POST(new Request('https://fixture.test/api/logbook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }));
    const response = await post(body);
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
    const version = (await response.json()).saveVersion;
    assert.ok(version > 0);
    // 205 calls use three inserts, not 205 independently authorized statements.
    assert.equal(batches[0].filter(s => /INSERT INTO daily_log_calls/.test(s.sql)).length, 3);
    assert.equal(batches[0].length, 15);
    const calls = (await pg.query('SELECT * FROM firehouse.daily_log_calls ORDER BY sort_order')).rows;
    assert.equal(calls.length, 205);
    assert.equal(calls[204].address, "Fixture 204 Officer's Lane");
    const payroll = async () => (await pg.query('SELECT employee_id,category,hours::float8 AS hours FROM firehouse.time_entries ORDER BY employee_id,category')).rows;
    const expectedPayroll = [
      { employee_id: 'dpw', category: 'dailyLogDpw', hours: 6 },
      { employee_id: 'member', category: 'actingOfficer', hours: 6 },
      { employee_id: 'member', category: 'callback', hours: 2 },
      { employee_id: 'member', category: 'holiday', hours: 18 },
    ];
    assert.deepEqual(await payroll(), expectedPayroll);
    assert.deepEqual((await pg.query('SELECT active FROM firehouse.dispatch_incidents ORDER BY incident_id')).rows.map(r => r.active), [0, 1, 0]);
    const history = (await pg.query("SELECT save_version,admin_unlocked,locked_at FROM firehouse.daily_logs WHERE log_date='2026-09-06'")).rows[0];
    assert.equal(Number(history.save_version), 0, 'Already-locked historical rows are not rewritten');
    assert.equal(history.admin_unlocked, 1);
    assert.equal(history.locked_at, 'existing timestamp');
    // Fail after log/call writes. The transaction must restore all of them.
    await pg.exec('ALTER TABLE firehouse.time_entries ADD CONSTRAINT fixture_reject_large_hours CHECK(hours<=20)');
    const failed = await post({ ...body, expectedVersion: version, shiftNotes: 'Must roll back', staffing: [{ ...body.staffing[0], timeOut: '06:00' }] });
    assert.equal(failed.status, 500);
    assert.deepEqual(await payroll(), expectedPayroll);
    assert.equal((await pg.query("SELECT shift_notes FROM firehouse.daily_logs WHERE log_date='2026-09-07'")).rows[0].shift_notes, body.shiftNotes);
    assert.equal((await pg.query('SELECT count(*)::int n FROM firehouse.daily_log_calls')).rows[0].n, 205);
    assert.equal((await post({ ...body, expectedVersion: 0 })).status, 409);
    allowed = false; assert.equal((await post({ ...body, expectedVersion: version })).status, 403); allowed = true;
    await pg.exec("UPDATE firehouse.pay_periods SET status='finalized'");
    assert.equal((await post({ ...body, expectedVersion: version, staffing: [], calls: [] })).status, 409);
    assert.deepEqual(await payroll(), expectedPayroll);
  } finally { await pg.close(); }
});
