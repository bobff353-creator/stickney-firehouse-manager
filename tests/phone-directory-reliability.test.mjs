import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {payrollDatabaseFixture} from './helpers/payroll-submission-db.mjs';
import {trainingModules} from './helpers/training-modules.mjs';

async function fixture(){
 const f=await payrollDatabaseFixture();
 await f.pg.exec('CREATE TABLE firehouse.important_phone_numbers(id text PRIMARY KEY,category text,name text,emergency_number text,non_emergency_number text,notes text,sort_order int,updated_at text)');
 const access={allowed:true,department:'fixture'};
 const api=trainingModules({[resolve('db/bootstrap.ts')]:{ensureDatabase:async()=>f.db},[resolve('app/server-permissions.ts')]:{hasPermission:async()=>access.allowed},[resolve('app/department-portal.ts')]:{getPortalDepartment:async()=>({id:access.department})}})('app/api/phone-numbers/route.ts');
 const headers={origin:'https://fixture.test','content-type':'application/json','oai-authenticated-user-email':'admin@example.test','x-department-id':'fixture'};
 const post=async(body,h={})=>{const r=await api.POST(new Request('https://fixture.test/api/phone-numbers',{method:'POST',headers:{...headers,...h},body:JSON.stringify(body)}));return{status:r.status,body:await r.json()};};
 const get=async()=>{const r=await api.GET(new Request('https://fixture.test/api/phone-numbers',{headers}));return{status:r.status,body:await r.json()};};
 const row={id:'synthetic-contact',category:'misc',name:'Fictional test contact',emergencyNumber:'',nonEmergencyNumber:'555-0100',notes:'Isolated fixture only',sortOrder:1};
 return{...f,access,post,get,row};
}
test('lost create/update responses are retried without duplicate contacts or revisions',async()=>{
 const f=await fixture();try{
  f.state.loseResponse=true;assert.equal((await f.post(f.row)).status,503);assert.equal((await f.post(f.row)).status,200);
  const saved=(await f.get()).body.numbers[0];assert.match(saved.revision,/^[a-f0-9]{32}$/);
  f.state.loseResponse=true;const edit={...saved,name:'Fictional revised contact'};
  assert.equal((await f.post(edit)).status,503);assert.equal((await f.post(edit)).status,200);
  assert.equal((await f.get()).body.numbers.length,1);
  assert.equal((await f.pg.query('SELECT count(*)::int n FROM firehouse.record_revisions')).rows[0].n,2);
 }finally{await f.pg.close();}
});
test('stale edits and removals cannot overwrite newer contacts; removed contacts are not resurrected',async()=>{
 const f=await fixture();try{
  await f.post(f.row);const old=(await f.get()).body.numbers[0];await f.post({...old,notes:'Newer saved notes'});
  assert.equal((await f.post({...old,name:'Stale editor'})).status,409);
  assert.equal((await f.post({action:'delete',id:old.id,revision:old.revision})).status,409);
  const current=(await f.get()).body.numbers[0];const removal={action:'delete',id:current.id,revision:current.revision};
  assert.equal((await f.post(removal)).status,200);assert.equal((await f.post(removal)).status,200);
  assert.equal((await f.post({...current,name:'Resurrected'})).status,409);
  assert.equal((await f.get()).body.numbers.length,0);
  const audit=(await f.pg.query("SELECT id FROM firehouse.record_revisions WHERE action='Removed'")).rows[0];const backup=(await f.pg.query('SELECT value FROM firehouse.system_meta WHERE key=$1',['record-backup:phone-contact:'+audit.id])).rows[0];assert.equal(JSON.parse(backup.value).before.notes,'Newer saved notes');
 }finally{await f.pg.close();}
});
test('a racing change between validation and write conflicts; audit failures roll back contact changes',async()=>{
 const f=await fixture();try{
  await f.post(f.row);const old=(await f.get()).body.numbers[0];
  f.state.beforeBatch=pg=>pg.exec("UPDATE firehouse.important_phone_numbers SET notes='Concurrent saved notes'");
  assert.equal((await f.post({...old,name:'Racing edit'})).status,409);
  const current=(await f.get()).body.numbers[0];assert.equal(current.notes,'Concurrent saved notes');
  f.state.failAudit=true;assert.equal((await f.post({...current,name:'Must roll back'})).status,503);
  assert.equal((await f.get()).body.numbers[0].name,f.row.name);
  assert.equal((await f.post({action:'delete',id:current.id,revision:current.revision})).status,503);assert.equal((await f.get()).body.numbers.length,1);
 }finally{await f.pg.close();}
});
test('directory writes enforce department, permission, origin, explicit actions and valid order',async()=>{
 const f=await fixture();try{
  for(const edit of [{sortOrder:-1},{sortOrder:1.5},{sortOrder:Infinity},{name:''},{action:'guess'},{id:''}])assert.equal((await f.post({...f.row,...edit})).status,400);
  assert.equal((await f.post(f.row,{origin:'https://other.invalid'})).status,403);
  f.access.allowed=false;assert.equal((await f.post(f.row)).status,403);f.access.allowed=true;
  f.access.department='other';assert.equal((await f.get()).status,401);assert.equal((await f.post(f.row)).status,401);
  assert.equal((await f.pg.query('SELECT count(*)::int n FROM firehouse.important_phone_numbers')).rows[0].n,0);
 }finally{await f.pg.close();}
});
