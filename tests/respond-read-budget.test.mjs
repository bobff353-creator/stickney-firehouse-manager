import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import { privatePacketResponse } from '../app/lib/private-packet-response.ts';
import { readIllustrations } from '../app/preplans/photo-illustrations.ts';
import { nextOperationalDeadline } from '../app/operational-deadlines.ts';

test('unchanged Respond polls skip catalogs while rechecking access and live calls', async () => {
  let now = 60_000, allowed = true, checks = 0;
  let calls = [];
  const sql = [];
  const db = { prepare(query) {
    sql.push(query);
    const statement = {bind(){return statement;}, async run(){return {};}, async first(){return null;}, async all(){return {results: query.startsWith('SELECT incident_id reportNumber,call_type') ? calls : query.includes("WHERE trim(time_in)<>''") ? Array.from({length:25}, (_,i)=>({reportNumber:`TEST-${25-i}`,address:'',timeIn:'1200'})) : []};}};
    return statement;
  }};
  const compiledModule = {exports:{}};
  const source = readFileSync(new URL('../app/api/respond/route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const mocks = {
    '../../lib/private-packet-response': {privatePacketResponse},
    '../../operational-deadlines': {nextOperationalDeadline},
    '../../../db/bootstrap': {ensureDatabase: async()=>db},
    'node:crypto': {createHash},
    '../../server-permissions': {hasPermission:async()=>{checks++;return allowed;}},
    '../../operational-day': {chicagoOperationalContext:()=>({operationalDate:'2026-09-09'})},
    '../../respond-device': {normalizeApparatusUnit:value=>value||'',respondingUnitsIncludeUnit:()=>true},
    '../../respond-match': {normalizeResponseAddress:value=>value,rankPreplanMatch:()=>null,distanceFeet:()=>0,suggestedStickneyBoxCard:()=>null},
    '../../preplans/domain': {}, '../../preplans/profiles': {},
    '../../preplans/photo-illustrations': {readIllustrations},
  };
  class Clock extends Date { static now(){return now;} }
  vm.runInNewContext(compiled, {exports:compiledModule.exports,module:compiledModule,require:name=>{assert.ok(name in mocks,name);return mocks[name];},Response,URL,Date:Clock,console,Error});
  const request = (revision,department='department-a')=>new Request('https://example.test/api/respond',{headers:{'x-department-id':department,...(revision?{'x-respond-revision':revision}:{})}});
  const first = await compiledModule.exports.GET(request());
  assert.equal(first.status,200);
  assert.equal((await first.clone().json()).recentCalls.length,25);
  const revision = first.headers.get('x-respond-revision');
  assert.ok(revision);
  const fullQueries=sql.length;
  assert.ok(sql.some(query=>query.includes('FROM field_preplans')));
  sql.length=0;
  now+=10_000;
  const unchanged=await compiledModule.exports.GET(request(revision));
  assert.equal(unchanged.status,204);
  assert.equal(await unchanged.text(),'');
  assert.ok(sql.length<fullQueries);
  assert.equal(sql.some(query=>query.includes('FROM field_preplans')||query.includes('FROM field_hydrants')),false);
  assert.equal(sql.some(query=>query.includes("WHERE trim(time_in)<>''")),false,'unchanged heartbeat does not reload 25-call history');
  assert.equal(checks,2);
  assert.match(unchanged.headers.get('cache-control'),/private, no-store/);
  now=90_000;
  assert.equal((await compiledModule.exports.GET(request(revision))).status,200,'refresh reference data at 30-second boundary');
  assert.equal((await compiledModule.exports.GET(request(revision,'department-b'))).status,200,'never reuse another department packet');
  allowed=false;
  assert.equal((await compiledModule.exports.GET(request(revision))).status,403,'permission revocation overrides revision');
  allowed=true;
  now=70_000;
  calls=[{reportNumber:'new-call',address:'',callType:'FIRE ALARM'}];
  const changed=await compiledModule.exports.GET(request(revision));
  assert.equal(changed.status,200,'new calls must take the full response path immediately');
  const activeRevision=changed.headers.get('x-respond-revision');
  assert.equal((await compiledModule.exports.GET(request(activeRevision))).status,204,'unchanged active calls also skip reference queries');
  sql.length=0;
  calls=[{reportNumber:'test',address:'1 Test Lane',city:'Test City',narrative:'test narrative',respondingUnits:'test units'}];
  const lookup=await compiledModule.exports.GET(new Request('https://example.test/api/respond?fieldLookup=1'));
  assert.deepEqual(await lookup.json(),{activeCalls:[{address:'1 Test Lane',city:'Test City'}]});
  assert.ok(sql.every(query=>query.startsWith('SELECT ')));
  assert.match(lookup.headers.get('cache-control'),/no-store/);
  calls=[];
  const cleared=await compiledModule.exports.GET(request(activeRevision));
  assert.equal(cleared.status,200,'cleared call immediately replaces the active packet');
  assert.equal((await cleared.json()).activeCall,null);
  console.log(`Isolated idle poll: ${fullQueries} database statements before; 3 on unchanged heartbeat (permission check excluded).`);
});

test('client retains packet on heartbeat and forces a full retry after failure',()=>{
  const source=readFileSync(new URL('../app/respond.tsx',import.meta.url),'utf8');
  assert.match(source,/response.status === 204/);
  assert.match(source,/lastPacketRevision.current = \{ apparatus: "", reportNumber: "", revision: "" \}/);
  assert.match(source,/lastPacketRevision.current.reportNumber === selectedReportNumber/);
  assert.match(source,/lastPacketRevision.current.apparatus === apparatus/);
  assert.match(source,/useOperationalUpdates\(\{ scope: 'respond',[^\n]*fallbackMs: 10_000/);
});
