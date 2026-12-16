import test from 'node:test';
import assert from 'node:assert/strict';
import { boardLinksHarness } from './helpers/board-links-harness.mjs';
import {tvHarness} from './helpers/tv-harness.mjs';
import {preset,rooms,validateMemo,validateProfile,night,briefingTime,featured,tvConfig,pulseStatus} from '../app/tv-model.ts';
import {defaultBoardConfiguration} from '../app/board-configuration.ts';
import {boundDisplay,tvRoute} from '../app/tv-gate.ts';
import {tvStore} from '../app/tv-store.ts';

const dept='14a76771-4c24-481b-8def-e6cce005c17b';
const memo={id:crypto.randomUUID(),title:'Sample',body:'Test',type:'urgent',targets:[],start:10000,end:10000000,format:'logo',media:'',link:''};
test('presets, night boundaries, timed shift briefing and takeover priority',()=>{
  const room=preset(rooms[0]),bay=preset(rooms[1]);
  assert.ok(room.features.includes('ifsi')&&!bay.features.includes('ifsi'));
  assert.equal(tvConfig(defaultBoardConfiguration(),bay).slides.find(s=>s.id==='ifsi').enabled,false);
  assert.equal(night(18,bay),true);assert.equal(night(6,bay),false);
  for(const h of [6,12,18])assert.equal(briefingTime(h,9),true);
  assert.equal(briefingTime(0,0),false);assert.equal(briefingTime(18,10),false);
  assert.equal(featured([memo],29999),memo);assert.equal(featured([memo],30000),undefined);
  assert.equal(featured([memo],130000),memo);
  const important={...memo,type:'important'},override={...memo,type:'override'};
  assert.equal(featured([important],25000),undefined);assert.equal(featured([important],310000),important);
  assert.equal(featured([memo,important,override],12000),override);assert.equal(featured([memo],memo.end),undefined);
  assert.throws(()=>validateProfile({...bay,unit:'*'}));assert.throws(()=>validateProfile({...bay,respondSeconds:0}));
  assert.throws(()=>validateMemo({...memo,link:'javascript:void(0)'},[],1000));
  assert.throws(()=>validateMemo({...memo,targets:['unknown']},[],1000));
  assert.equal(pulseStatus({when:1},96000,'build',{}),'Check-in overdue');
});
test('paired route limits and display-only scope',()=>{
  const route=(path,method)=>tvRoute(new URL('https://fixture.invalid/api/'+path),method);
  assert.equal(route('live-operations','GET'),'display');
  assert.equal(route('chief-board','POST'),'blocked');
  assert.equal(route('board-configuration','PUT'),'blocked');
  assert.equal(route('payroll','GET'),'blocked');
  assert.equal(route('respond','GET'),'display');
  assert.equal(route('station-tv','POST'),'session');
});
test('real PostgreSQL pairing, role checks, heartbeat, targeting, stale saves, reload and revoke',async t=>{
  const h=await boardLinksHarness();t.after(()=>h.close());
  const send=tvHarness(h.db);
  const perform=async(args,status=200)=>{
    const {response,cookie}=await send(args);const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data));return {...data,cookie};
  };
  const role='tv',body={action:'start'};
  await perform({role:'none',body},403);await perform({role,body,origin:'https://other.invalid'},403);
  await perform({role,body,department:'wrong'},403);await perform({role},403);
  const a=await perform({role,body}),b=await perform({role,body});
  assert.match(a.code,/^\d{6}$/);
  const pair={action:'profile',profile:preset(rooms[0]),code:a.code,revision:''};
  await perform({role,body:pair},403);
  const first=await perform({body:pair});
  await perform({body:pair},409);
  await perform({body:{...pair,profile:preset(rooms[1]),revision:first.revision}},409);
  const second=await perform({body:{...pair,profile:preset(rooms[1]),code:b.code,revision:first.revision}});
  const check=(cookie,extra={})=>perform({role,cookie,body:{action:'check',...extra}});
  const {screen,revision}=await check(a.cookie);
  assert.equal(screen.name,rooms[0]);assert.equal((await check(b.cookie)).screen.name,rooms[1]);
  assert.equal((await check('malformed')).screen,null);
  const store=tvStore(h.db,dept);
  assert.ok(boundDisplay((await store.load()).raw,a.cookie,'user-tv',dept));
  assert.ok(!boundDisplay((await store.load()).raw,a.cookie,'someone-else',dept));
  await check(a.cookie,{applied:screen.revised,version:'111111111111',delayed:false});
  const same={applied:screen.revised,heartbeat:false,revision,reload:''};
  assert.deepEqual(await check(a.cookie,same),{unchanged:true,operational:{verified:true},cookie:a.cookie});
  const list=await perform({});
  assert.equal(pulseStatus(list.health[screen.id],Date.now(),list.version,screen),'Connected');
  assert.equal(JSON.stringify(list).includes(a.cookie),false);
  const post={action:'memo',revision:second.revision,memo:{...memo,targets:[screen.id],start:Date.now()-500,end:Date.now()+60000}};
  h.stats.failNext=true;await perform({body:post},503);
  assert.equal((await check(a.cookie)).memos.length,0);
  const saved=await perform({body:post});
  assert.equal((await check(a.cookie,same)).memos.length,1);assert.equal((await check(b.cookie)).memos.length,0);
  assert.equal((await perform({role,query:'?view=shared'})).memos.length,0);
  const changed=await perform({body:{action:'reload',id:screen.id,revision:saved.revision}});
  assert.ok((await check(a.cookie)).screen.reload);
  await perform({body:{action:'revoke',id:screen.id,revision:changed.revision}});
  assert.equal((await check(a.cookie)).screen,null);assert.equal((await check(b.cookie)).memos.length,0);
  assert.ok(!boundDisplay((await store.load()).raw,a.cookie,'user-tv',dept));
  const old=await store.requestCode('old','fixture',Date.now()-700000);
  await assert.rejects(store.pair((await store.load()).state,old.code,'id',Date.now()));
});

test('private memo uploads require real headers, reject mismatches and expire when ended',async t=>{
  const h=await boardLinksHarness();t.after(()=>h.close());const send=tvHarness(h.db);
  let revision='';
  const upload=async (bytes,type)=>{
    const f=new FormData();
    f.set('data',JSON.stringify({action:'memo',memo:{...memo,start:Date.now()-100,end:Date.now()+60000},revision}));
    f.set('file',new File([bytes],'fixture',{type}));
    const r=new Response(f);
    return (await send({body:Buffer.from(await r.arrayBuffer()),mime:r.headers.get('content-type')})).response;
  };
  assert.equal((await upload('wrong','image/png')).status,400);
  for(const [bytes,type] of [['%PDF-1.4\n%%EOF','application/pdf'],[Buffer.from('89504e470d0a1a0a','hex'),'image/png']]){
    const result=await upload(bytes,type);assert.equal(result.status,200);
    revision=(await result.json()).revision;
    const {memos}=await (await send()).response.json();
    const file={role:'tv',query:'?file='+memos[0].media};
    assert.equal((await send({...file,role:'none'})).response.status,403);
    const attachment=(await send(file)).response;
    assert.equal(attachment.headers.get('content-type'),type);
    assert.match(attachment.headers.get('content-security-policy'),/sandbox/);
    assert.equal((await attachment.arrayBuffer()).byteLength,bytes.length);
    revision=(await (await send({body:{action:'remove',id:memos[0].id,revision}})).response.json()).revision;
    assert.equal((await send(file)).response.status,403);
  }
});
