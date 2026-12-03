import test from 'node:test';
import assert from 'node:assert/strict';
import {payrollDatabaseFixture} from './helpers/payroll-submission-db.mjs';
import {trainingModules} from './helpers/training-modules.mjs';
const {saveBoxCard,boxCardRevision}=trainingModules()('app/box-card-save.ts');
async function fixture(){
 const f=await payrollDatabaseFixture();
 await f.pg.exec('CREATE TABLE firehouse.box_cards(id text PRIMARY KEY,title text,address text,box_number text,access_notes text,details text,department text,document_url text,document_page int,effective_date text,review_date text,layout_data text,created_by text,updated_by text,updated_at text)');
 const read=()=>f.db.prepare(`SELECT id,title,address,box_number AS boxNumber,access_notes AS accessNotes,details,department,document_url AS documentUrl,document_page AS documentPage,effective_date AS effectiveDate,review_date AS reviewDate,layout_data AS layoutData,${boxCardRevision} AS revision FROM box_cards`).first();
 const card={id:'fictional-response-card',title:'Isolated fixture only',address:'Not a real location',boxNumber:'TEST',accessNotes:'Original instructions',details:'',department:'Fictional',documentUrl:'',documentPage:0,effectiveDate:'',reviewDate:'',layoutData:''};
 return{...f,read,card,save:body=>saveBoxCard(f.db,body,'fixture@example.test')};
}
test('Box Card response-loss retries retain one ID and one revision per actual change',async()=>{
 const f=await fixture();try{
  f.state.loseResponse=true;await assert.rejects(f.save(f.card));assert.equal(await f.save(f.card),f.card.id);
  const current=await f.read();const edit={...current,accessNotes:'Reviewed fixture instruction'};
  f.state.loseResponse=true;await assert.rejects(f.save(edit));assert.equal(await f.save(edit),f.card.id);
  assert.equal((await f.pg.query('SELECT count(*)::int n FROM firehouse.box_cards')).rows[0].n,1);
  assert.equal((await f.pg.query('SELECT count(*)::int n FROM firehouse.record_revisions')).rows[0].n,2);
 }finally{await f.pg.close();}
});
test('Box Card stale and racing saves preserve newer instructions',async()=>{
 const f=await fixture();try{
  await f.save(f.card);const old=await f.read();await f.save({...old,accessNotes:'Newer instructions'});
  await assert.rejects(f.save({...old,details:'Stale details'}),/changed/);
  const current=await f.read();f.state.beforeBatch=pg=>pg.exec("UPDATE firehouse.box_cards SET access_notes='Racing saved instructions'");
  await assert.rejects(f.save({...current,details:'Racing details'}),/changed while saving/);
  assert.equal((await f.read()).accessNotes,'Racing saved instructions');
  assert.equal((await f.read()).details,'');
 }finally{await f.pg.close();}
});
test('Box Card history and content roll back together; removal cannot be undone by a stale save',async()=>{
 const f=await fixture();try{
  await f.save(f.card);const old=await f.read();f.state.failAudit=true;
  await assert.rejects(f.save({...old,accessNotes:'Must roll back'}));assert.equal((await f.read()).accessNotes,f.card.accessNotes);
  f.state.failAudit=false;await f.pg.exec('DELETE FROM firehouse.box_cards');await assert.rejects(f.save({...old,title:'Stale resurrection'}),/removed/);
  assert.equal(await f.read(),null);
 }finally{await f.pg.close();}
});
