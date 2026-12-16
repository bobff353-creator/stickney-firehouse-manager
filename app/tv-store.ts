import type { ensureDatabase } from '../db/bootstrap';
import type { Memo, Screen, Pulse } from './tv-model';
import { randomInt } from 'node:crypto';

type DB=Awaited<ReturnType<typeof ensureDatabase>>;
type Binding={hash:string; user:string; code:string; expires:number};
export type RecordSet={revision:string; screens:Screen[]; bindings:Record<string,Binding>; memos:Memo[]; spent:Binding[]};
export class TvConflict extends Error {}
const encode=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64');
function decode<T>(v:string):T{return JSON.parse(Buffer.from(v,'base64').toString('utf8'));}
export function tvStore(db:DB,dept:string){
  const key='station-tv:v1:'+dept;
  const read=async(suffix:string)=>(await db.prepare('SELECT value FROM system_meta WHERE key=? LIMIT 1').bind(key+suffix).first<{value:string}>())?.value??null;
  async function cas(suffix:string,value:unknown,previous:string|null){
    const data=encode(value);
    if(data.length>93000)throw new TvConflict('The station settings are full. End older messages before adding more.');
    const result=previous===null?
      await db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO NOTHING').bind(key+suffix,data).run():
      await db.prepare('UPDATE system_meta SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key=? AND value=?').bind(data,key+suffix,previous).run();
    if(result.meta.changes!==1)throw new TvConflict('Another change was saved. Your draft is kept. Reload the TV list to review it.');
  }
  async function load(){
    const raw=await read('');
    const state:RecordSet=raw?decode(raw):{revision:'',screens:[],bindings:{},memos:[],spent:[]};
    return {state,raw};
  }
  async function save(state:RecordSet,raw:string|null,actor:string,action:string){
    const revision=crypto.randomUUID();
    const previous=raw?decode<RecordSet>(raw):null;
    const audit=previous?{screens:previous.screens,memos:previous.memos,revision:previous.revision}:null;
    await cas('',{...state,revision,actor,action,at:Date.now(),previous:audit},raw);
    return revision;
  }
  async function requestCode(hash:string,user:string,now:number){
    const raw=await read(':pending');
    const list=(raw?decode<Binding[]>(raw):[]).filter(b=>b.expires>now);
    const pending=list.find(b=>b.hash===hash);
    if(pending)return pending;
    if(list.length>=40||list.filter(b=>b.user===user).length>=6)throw new TvConflict('Too many pairing requests. Wait ten minutes and try again.');
    let code='';
    do {code=String(randomInt(100000,1000000));}while(list.some(b=>b.code===code));
    const binding={hash,user,expires:now+600000,code};
    await cas(':pending',[...list,binding],raw);
    return binding;
  }
  async function pair(state:RecordSet,code:string,id:string,now:number){
    const raw=await read(':pending');
    const entry=(raw?decode<Binding[]>(raw):[]).find(b=>b.code===code&&b.expires>now);
    if(!entry||state.spent.some(b=>b.hash===entry.hash)||Object.values(state.bindings).some(b=>b.hash===entry.hash))
      throw new TvConflict('This code is expired or already used. Check the code on the TV.');
    state.bindings[id]=entry;
  }
  async function heartbeat(id:string,pulse:Pulse){
    const suffix=':pulse:'+id;
    const previous=await read(suffix);
    const last=previous?decode<Pulse>(previous):null;
    if(!last||pulse.when-last.when>=27000||last.reload!==pulse.reload||last.applied!==pulse.applied){
      try{await cas(suffix,pulse,previous);}catch(e){if(!(e instanceof TvConflict))throw e;}
    }
  }
  async function health(screens:Screen[]){
    if(!screens.length)return {};
    const prefix=key+':pulse:';
    const rows=await db.prepare('SELECT key,value FROM system_meta WHERE key IN ('+screens.map(()=>'?').join(',')+')').bind(...screens.map(s=>prefix+s.id)).all<{key:string;value:string}>();
    return Object.fromEntries(rows.results.map(r=>[r.key.slice(prefix.length),decode<Pulse>(r.value)]));
  }
  return {load,save,requestCode,pair,heartbeat,health};
}
