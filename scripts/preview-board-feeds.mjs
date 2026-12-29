// Isolated browser -> HTTP -> real PostgreSQL cache -> actual board components.
// No production secrets, data, mutations, or external feed requests.
import '../tests/helpers/feed-test-loader.mjs';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { boardLinksHarness, compile, store as linkStore } from '../tests/helpers/board-links-harness.mjs';
import { tvHarness } from '../tests/helpers/tv-harness.mjs';
const links = await boardLinksHarness();
const tvApi=tvHarness(links.db);
await links.pg.exec("CREATE TABLE employees(id text PRIMARY KEY,name text,active int); CREATE TABLE employee_profiles(employee_id text PRIMARY KEY,date_of_birth text,start_date text,end_date text,photo_updated_at text); INSERT INTO employees VALUES ('test0','Member, Fixture',1),('test1','Other, Example',1); INSERT INTO employee_profiles VALUES ('test0','2000-11-19','2020-01-02',NULL,'fixture'),('test1',NULL,'2021-01-10',NULL,NULL)");
const configModel = compile('app/board-configuration.ts', {});
const configStore = compile('app/board-configuration-store.ts', { './board-configuration': configModel, './employment-status': compile('app/employment-status.ts',{}) });
const configApi = compile('app/api/board-configuration/route.ts', {
 '../../../db/bootstrap': { ensureDatabase: async () => links.db },
 '../../server-permissions': { hasPermission: async request => request.headers.get('x-fixture-role') === 'admin' },
 '../../board-configuration': configModel, '../../board-configuration-store': configStore,
});
const { createFeedReader } = await import('../app/lib/board-feed-reader.ts');
const { feedGroups, nextFeedSlot } = await import('../app/lib/feed-schedule.ts');
const pg = new PGlite();
await pg.exec('CREATE SCHEMA firehouse; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
await pg.exec(await readFile(new URL('../supabase/migrations/20260912104034_shared_board_feed_cache.sql',import.meta.url),'utf8'));
const now = Date.now(), today = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'}).format(now), tomorrow = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'}).format(now+86400000);
const courseDay = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'}).format(now+7*86400000);
const payloads = {
 weather: { location:'Berwyn, IL',days:[today,tomorrow].map(date=>({date,condition:'Fixture clear weather',high:72,low:60,precipitationChance:10,windGust:8})),hours:Array.from({length:4},(_,i)=>({time:new Date(now+(i+1)*3600000).toISOString(),condition:'Fixture clear',temperature:72,precipitationChance:10,windSpeed:8})),detailUrl:'https://weather.com/us/illinois/city/berwyn/today' },
 close_calls:{items:Array.from({length:6},(_,index)=>({
   title:index===0?'Fictional report for layout verification':'FICTIONAL LAYOUT TEST '+(index+1)+' — long Close Calls headline to verify wrapping and readable descriptions',
   url:'https://www.firefighterclosecalls.com/'+(index?'#fixture-'+index:''),
   publishedAt:new Date(now-index*86400000).toISOString(),
   excerpt:'Local test data only. This is not an incident report. This longer preview description verifies that the TV display shows a readable brief summary below each headline without overlapping the next report or pushing important information outside the panel.',
 }))},
 usfa:{year:new Date().getFullYear(),total:0,items:[],source:'Fixture USFA payload'},
 ...Object.fromEntries(['romeoville','ifsi','nipsta'].map(id=>['training_'+id,{id,checkedAt:new Date(now-120000).toISOString(),available:true,resources:[],upcoming:[{title:'Fictional training class — local test',url:'https://example.invalid/',startDate:courseDay,endDate:courseDay,location:'Preview only',detail:'Not an actual class'}]}])),
};
for(const [source,payload] of Object.entries(payloads)) await pg.query('INSERT INTO firehouse.board_feed_cache(source,payload,last_success_at,last_attempt_at,attempted_slot,next_scheduled_at,status) VALUES($1,$2,$3,$3,$4,$5,$6)',[source,JSON.stringify(payload),new Date(now-120000).toISOString(),new Date(Math.floor(now/900000)*900000).toISOString(),new Date(nextFeedSlot(source,now)).toISOString(),'ok']);
let databaseReads=0;
const read=createFeedReader(async sources=>{databaseReads++;return (await pg.query('SELECT * FROM firehouse.board_feed_cache WHERE source=ANY($1)',[sources])).rows;});
const server=await createServer({configFile:false,root:process.cwd(),plugins:[react(),{name:'isolated-board-cache',configureServer(server){server.middlewares.use(async(req,res,next)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/api/station-tv'){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const cookie=req.headers.cookie?.match(/(?:^|; )fixtureScreen=([a-f0-9]+)/)?.[1]||'';
  const {response,cookie:nextCookie}=await tvApi({role:cookie||req.headers.referer?.includes('paired')?'tv':'admin',cookie,query:url.search,mime:req.headers['content-type'],body:chunks.length?Buffer.concat(chunks):undefined});
  if(nextCookie&&nextCookie!==cookie)res.setHeader('Set-Cookie','fixtureScreen='+nextCookie+'; Path=/; HttpOnly; SameSite=Lax');
  res.statusCode=response.status;response.headers.forEach((v,k)=>res.setHeader(k,v));return res.end(Buffer.from(await response.arrayBuffer()));
 }
 if(url.pathname==='/api/board-configuration') {
  let raw='';for await(const chunk of req) raw+=chunk;
  const handler=configApi[req.method]; if(!handler){res.statusCode=405;return res.end();}
  const response=await handler(new Request('http://localhost/api/board-configuration'+url.search,{method:req.method,headers:{'x-fixture-role':String(req.headers['x-fixture-role']||'admin'),'oai-authenticated-user-email':'fixture@example.invalid'},...(raw?{body:raw}:{})}));
  res.statusCode=response.status;response.headers.forEach((value,key)=>res.setHeader(key,value));return res.end(await response.text());
 }
 if(url.pathname==='/__configuration-state') {res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({saved:await configStore.readBoardConfiguration(links.db),confirmed:true,canEdit:true}));}
 if(url.pathname==='/api/board-links'){
  let raw=''; for await(const chunk of req) raw+=chunk;
  const role=String(req.headers['x-fixture-role']||'admin');
  const request=new Request('http://localhost/api/board-links',{method:req.method,headers:{'x-fixture-role':role,'oai-authenticated-user-email':role+'@example.invalid'},...(raw?{body:raw}:{})});
  const handler=links.api[req.method];if(!handler){res.statusCode=405;return res.end();}
  const response=await handler(request);res.statusCode=response.status;response.headers.forEach((value,key)=>res.setHeader(key,value));return res.end(await response.text());
 }
 if(url.pathname==='/__links-state') {res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({settings:await linkStore.readBoardLinks(links.db),canEdit:true,confirmed:true,checkedAt:new Date().toISOString()}));}
 if(url.pathname==='/__links-fail-next') {links.stats.failNext=true;return res.end('armed');}
 if(url.pathname==='/__links-stats') {res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(links.stats));}
 if(url.pathname==='/api/board-feeds'){
  const group=url.searchParams.get('group');if(!feedGroups[group]){res.statusCode=400;return res.end();}
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');return res.end(JSON.stringify(await read(feedGroups[group])));
 }
 if(url.pathname==='/__feed-audit'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({databaseReads,externalRequests:0}));}
 if(url.pathname.startsWith('/api/')){res.statusCode=404;return res.end('Fixture route missing');}next();
});}}],server:{host:'127.0.0.1',port:4192,strictPort:true,watch:{ignored:['**/.next/**','**/outputs/**']}}});
await server.listen();console.log('Isolated board verification: http://127.0.0.1:4192/tests/fixtures/board-feeds-audit.html');
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await server.close();await pg.close();await links.close();process.exit(0);});
