import * as gate from '../app/tv-gate.ts';
import {stickneyBoard} from '../app/respond-device.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { definitiveAuthFailure } from '../app/auth-failure-policy.ts';

function compile(file,deps){const fixtureModule={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(new URL('../'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(name=>{if(name==='./operational-signals')return{operationalQuery:()=>'',publishOperationalSignal:()=>{}};if(name === './app/auth-failure-policy') return {definitiveAuthFailure};if(!(name in deps))throw Error('Missing dependency '+name);return deps[name];},fixtureModule,fixtureModule.exports);return fixtureModule.exports;}
function proxyFixture({signedIn=true,member=true,configured=true,unlocked=true,confirmationRequired=false,confirmationError=false,authError=null}={}){
 let forwarded;
 function cookieJar(){const map=new Map();return{getAll:()=>[...map.values()],set(name,value,options){if(typeof name==='object')map.set(name.name,name);else map.set(name,{name,value,...options});},get(name){return map.get(name);},toString:()=>[...map.values()].map(c=>c.name+'='+c.value).join('; ')};}
 const next={next(options){forwarded=options;return{headers:new Headers(),cookies:cookieJar()};},json:(body,init)=>Response.json(body,init)};
 const client=(_url,_key,options)=>({auth:{async getUser(){options.cookies.setAll([{name:'auth-refresh',value:'fixture-renewed',options:{httpOnly:true,path:'/'}}]);return{data:{user:signedIn?{id:'fixture',email:'member@example.invalid'}:null},error:authError};}},from(){const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:member?{role:'user'}:null,error:null})};return chain;},async rpc(name){return{data:name==='is_platform_owner'?false:name==='portal_pin_status'?[{configured,unlocked}]:name==='portal_confirmation_status'?{required:confirmationRequired,version:null,exempt:false}:null,error:name==='portal_confirmation_status'&&confirmationError?{message:'fixture unavailable'}:null};}});
 const proxy=compile('proxy.ts',{'./app/tv-gate':gate,'./app/respond-device':{stickneyBoard},'./app/portal-server-headers':{portalServerHeaders:()=>({})},'@supabase/ssr':{createServerClient:client},'next/server':{NextResponse:next},'./app/department-portal':{resolvePortalDepartment:async()=>({id:'fixture',isolated:false})},'./app/supabase-config':{getPublicSupabaseConfig:()=>({url:'https://example.invalid',key:'publishable-fixture'})},'./app/required-confirmation-policy':compile('app/required-confirmation-policy.ts',{})}).proxy;
 const request=(method='GET',origin='https://portal.test')=>({method,nextUrl:new URL('https://portal.test/api/payroll'),headers:new Headers({'origin':origin,'oai-authenticated-user-email':'spoofed@example.invalid'}),cookies:cookieJar()});
 return{proxy,request,get forwarded(){return forwarded;}};
}
test('paired station rejects portal data and writes before any privileged handler',async()=>{
 const f=proxyFixture();
 for(const [method,path] of [['GET','payroll'],['POST','chief-board'],['PUT','board-configuration']]){
  const req=f.request(method);req.cookies.set(gate.tvCookie,'fixture');req.nextUrl.pathname='/api/'+path;
  assert.equal((await f.proxy(req)).status,403);
 }
});
test('session refresh preserves auth cookies and replaces spoofed identity',async()=>{
 const before=process.env.PAYROLL_DEPARTMENT_ID;process.env.PAYROLL_DEPARTMENT_ID='fixture';
 try{const f=proxyFixture();const response=await f.proxy(f.request());assert.equal(response.cookies.get('auth-refresh').value,'fixture-renewed');assert.equal(f.forwarded.request.headers.get('oai-authenticated-user-email'),'member@example.invalid');assert.match(f.forwarded.request.headers.get('cookie'),/auth-refresh=fixture-renewed/);assert.match(response.headers.get('Cache-Control'),/no-store/);}finally{if(before===undefined)delete process.env.PAYROLL_DEPARTMENT_ID;else process.env.PAYROLL_DEPARTMENT_ID=before;}
});
test('confirmation is server-enforced, strips spoofed status, and never blocks live-call checks',async()=>{
 const before=process.env.PAYROLL_DEPARTMENT_ID;process.env.PAYROLL_DEPARTMENT_ID='fixture';
 try {
  for(const [options,denied] of [[{confirmationRequired:true},428],[{confirmationError:true},503]]) {
   const f=proxyFixture(options),request=f.request();request.headers.set('x-portal-confirmation','{"required":false}');
   assert.equal((await f.proxy(request)).status,denied);
   for(const path of ['/api/respond','/api/dashboard?scope=live-operations','/api/required-confirmation']) {
    const live=f.request();live.nextUrl=new URL(path,'https://portal.test');await f.proxy(live);
    assert.equal(f.forwarded.request.headers.has('x-portal-confirmation'),false);
    assert.equal(f.forwarded.request.headers.get('x-authenticated-user-id'),'fixture');
   }
   const viewer=f.request();viewer.nextUrl=new URL('https://portal.test/api/permissions?scope=viewer');await f.proxy(viewer);
   const status=JSON.parse(f.forwarded.request.headers.get('x-portal-confirmation'));
   if(options.confirmationError)assert.equal(status,null);else assert.equal(status.required,true);
  }
 }finally{if(before===undefined)delete process.env.PAYROLL_DEPARTMENT_ID;else process.env.PAYROLL_DEPARTMENT_ID=before;}
});
test('expired, unapproved, PIN-locked and cross-origin sessions are denied',async()=>{
 const before=process.env.PAYROLL_DEPARTMENT_ID;process.env.PAYROLL_DEPARTMENT_ID='fixture';
 try{for(const[options,status]of [[{signedIn:false},401],[{member:false},403],[{configured:false},423],[{unlocked:false},423]]){const f=proxyFixture(options);assert.equal((await f.proxy(f.request())).status,status);}const f=proxyFixture();assert.equal((await f.proxy(f.request('POST','https://wrong.invalid'))).status,403);}finally{if(before===undefined)delete process.env.PAYROLL_DEPARTMENT_ID;else process.env.PAYROLL_DEPARTMENT_ID=before;}
});

test('proxy distinguishes auth outages from invalid sessions and forwards neither',async()=>{
 const before=process.env.PAYROLL_DEPARTMENT_ID;process.env.PAYROLL_DEPARTMENT_ID='fixture';
 try{for(const [authError,status] of [[{status:503},503],[{status:429},503],[new TypeError('offline'),503],[{status:401},401],[{code:'session_expired'},401]]){
  const f=proxyFixture({signedIn:false,authError}),response=await f.proxy(f.request());assert.equal(response.status,status);assert.ok((await response.json()).error);assert.match(response.headers.get('Cache-Control'),/no-store/);
 }}finally{if(before===undefined)delete process.env.PAYROLL_DEPARTMENT_ID;else process.env.PAYROLL_DEPARTMENT_ID=before;}
});
test('permission subscriptions discard an old in-flight result after unmount/remount',async()=>{
 const originalFetch=globalThis.fetch;let subscribed;const effects=[];const replies=[];
 const hook=compile('app/use-permissions.ts',{react:{useEffect:fn=>effects.push(fn),useSyncExternalStore(subscribe,snapshot){subscribed=subscribe;return snapshot();}}});
 globalThis.fetch=()=>new Promise(resolve=>replies.push(resolve));
 try{hook.usePermissions();const off=subscribed(()=>{});const first=hook.refreshPermissions();assert.equal(hook.refreshPermissions(),first);off();const off2=subscribed(()=>{});const second=hook.refreshPermissions();assert.notEqual(first,second);replies[0](Response.json({viewerPermissions:['payroll.manage'],identity:'old'}));await first;replies[1](Response.json({viewerPermissions:['payroll.view_own'],identity:'new'}));await second;const current=hook.usePermissions();assert.equal(current.identity,'new');assert.deepEqual(current.permissions,['payroll.view_own']);off2();}finally{globalThis.fetch=originalFetch;}
});
test('failed permission verification clears previously confirmed grants',async()=>{
 const originalFetch=globalThis.fetch;let subscribe;
 const hook=compile('app/use-permissions.ts',{react:{useEffect(){},useSyncExternalStore(sub,snapshot){subscribe=sub;return snapshot();}}});
 try{hook.usePermissions();const off=subscribe(()=>{});globalThis.fetch=async()=>Response.json({viewerPermissions:['payroll.manage']});await hook.refreshPermissions();assert.equal(hook.usePermissions().verified,true);globalThis.fetch=async()=>Response.json({error:'Fixture unavailable'},{status:503});await hook.refreshPermissions();const result=hook.usePermissions();assert.equal(result.verified,false);assert.deepEqual(result.permissions,[]);off();}finally{globalThis.fetch=originalFetch;}
});

test('a transient timeout clears grants while retrying and recovers without parallel requests',async()=>{
 const originalFetch=globalThis.fetch;let subscribe;let resolveRetry;let calls=0;
 const hook=compile('app/use-permissions.ts',{react:{useEffect(){},useSyncExternalStore(sub,snapshot){subscribe=sub;return snapshot();}}});
 try{
  hook.usePermissions();const off=subscribe(()=>{});
  globalThis.fetch=async()=>Response.json({viewerPermissions:['inventory.view','inventory.check']});
  await hook.refreshPermissions();
  globalThis.fetch=()=>{calls++;if(calls===1)return Promise.reject(new DOMException('signal timed out','TimeoutError'));return new Promise(resolve=>resolveRetry=resolve);};
  const pending=hook.refreshPermissions();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(hook.refreshPermissions(),pending);assert.equal(calls,2);
  const during=hook.usePermissions();assert.equal(during.verified,false);assert.equal(during.checking,true);assert.deepEqual(during.permissions,[]);assert.match(during.error,/access check took too long/i);assert.doesNotMatch(during.error,/signal timed out/);
  resolveRetry(Response.json({viewerPermissions:['inventory.view'],identity:'current'}));await pending;
  assert.equal(hook.usePermissions().checking,false);assert.deepEqual(hook.usePermissions().permissions,['inventory.view']);off();
 }finally{globalThis.fetch=originalFetch;}
});

test('denied, locked and expired sessions are not retried; repeated timeouts are bounded',async()=>{
 const originalFetch=globalThis.fetch;
 try{for(const status of [401,403,423,503,'timeout']){
  let subscribe;let calls=0;
  const hook=compile('app/use-permissions.ts',{react:{useEffect(){},useSyncExternalStore(sub,snapshot){subscribe=sub;return snapshot();}}});
  hook.usePermissions();const off=subscribe(()=>{});
  globalThis.fetch=async()=>{calls++;if(status==='timeout')throw new DOMException('signal timed out','TimeoutError');return Response.json({error:'Access unavailable'},{status});};
  await hook.refreshPermissions();assert.equal(calls,status===503||status==='timeout'?2:1);
  assert.equal(hook.usePermissions().verified,false);assert.equal(hook.usePermissions().checking,false);off();
 }}finally{globalThis.fetch=originalFetch;}
});
