'use client';
import {useState,useEffect,useCallback,useRef} from 'react';
import { Copy, Monitor, Plus, ChevronLeft, Megaphone, RotateCw, Settings2 } from 'lucide-react';
import {preset, rooms, topics, tones, pulseStatus, validateProfile, validateMemo, type Listing, type Memo, type Profile, type Screen, type Program, type Topic} from './tv-model';
import './tv-studio.css';

const local=(ms:number)=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16);
const stamp=(ms:number)=>new Date(ms).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const hour=(n:number)=>String(n).padStart(2,'0')+'00';
const choice=['routine','important','urgent','override'] as const;
const descriptions={routine:'Bulletin rotation',important:'15 sec every 5 min',urgent:'20 sec every 2 min',override:'All screens until expiry'};
const path='/api/station-tv';
const stationUrl='https://stickney-firehouse-manager.vercel.app/station';

export function StationSetupLink(){
  const [result,setResult]=useState('');
  async function copyLink(){
    try{
      await navigator.clipboard.writeText(stationUrl);
      setResult('TV link copied.');
    }catch{
      setResult('Select the full address and copy it manually.');
    }
  }
  return <div className="tv-setup-link">
    <strong>TV setup address</strong>
    <div>
      <a href={stationUrl} target="_blank" rel="noopener noreferrer">{stationUrl}</a>
      <button type="button" onClick={()=>void copyLink()}><Copy size={17} aria-hidden="true"/>Copy link</button>
    </div>
    <span aria-live="polite">{result}</span>
    <p>Open this address on the TV. Sign in with a dedicated station account with Live Operations and Respond access. Select <strong>Show pairing code</strong> on the TV, then enter it in <strong>Screens → Pair TV</strong> here.</p>
  </div>;
}

type Props={preview:(p:Program)=>void;editing:(v:boolean)=>void;units:string[];sources:string[]};
export default function TvStudio({preview,editing,units,sources}:Props){
  const [list,setList]=useState<Listing & {canDispatch:boolean}>();
  const [now,setNow]=useState(()=>Date.now());
  const [error,setError]=useState('');
  const [info,setInfo]=useState('');
  const [busy,setBusy]=useState(false);
  const [profile,setProfile]=useState<Profile>();
  const [id,setId]=useState('');
  const [code,setCode]=useState('');
  const [memo,setMemo]=useState<Memo>();
  const [file,setFile]=useState<File>();
  const [url,setUrl]=useState('');
  const [pending,setPending]=useState(false);
  const req=useRef(0);
  const edit=Boolean(profile||memo);
  const read=useCallback(async(quiet=false)=>{
    const n=++req.current;
    try{
      const res=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
      const result=await res.json();
      if(!res.ok)throw Error(result.error);
      if(n===req.current){setList(result);setNow(Date.now());if(!quiet)setError('');}
    }catch{if(n===req.current){setError('Screen list unavailable. Reload to check access and saved changes.');setList(current=>current?{...current,health:{}}:undefined);}}
  },[]);
  useEffect(()=>{
    const start=window.setTimeout(()=>void read(),0);
    return ()=>window.clearTimeout(start);
  },[read]);
  useEffect(()=>{
    if(edit||busy)return;
    const t=window.setInterval(()=>void read(true),30000);
    return ()=>window.clearInterval(t);
  },[read,edit,busy]);
  useEffect(()=>{
    if(!file)return;
    const src=URL.createObjectURL(file);
    const timer=window.setTimeout(()=>setUrl(src),0);
    return ()=>{window.clearTimeout(timer);URL.revokeObjectURL(src);};
  },[file]);
  const back=()=>{setProfile(undefined);setMemo(undefined);setFile(undefined);setUrl('');editing(false);setError('');setCode('');setId('');setPending(false);};
  const begin=(s?:Screen)=>{
    req.current++;setInfo('');setError('');setId(s?.id||'');setProfile(s||preset(rooms[0]));editing(true);
  };
  const compose=()=>{
    req.current++;setInfo('');setError('');editing(true);
    const start=Math.floor(Date.now()/60000)*60000;
    setMemo({id:crypto.randomUUID(),title:'',body:'',start,end:start+86400000,targets:[],link:'',type:'routine',media:'',format:'logo'});
  };
  const change=(patch:Partial<Profile>)=>{if(profile)setProfile({...profile,...patch});};
  const update=(patch:Partial<Memo>)=>{if(memo)setMemo({...memo,...patch});};
  const toggle=(key:Topic)=>{
    if(!profile)return;
    const features=profile.features.includes(key)?profile.features.filter(k=>k!==key):[...profile.features,key];
    change({features,priority:!features.includes('events')&&profile.priority==='calendar'?'crew':profile.priority});
  };
  const submit=async(action:string,target=id)=>{
    if(!list||busy)return;
    setError('');setInfo('');
    try{
      if(action==='profile'&&profile){
        validateProfile(profile);
        if(!id&&!/^\d{6}$/.test(code))throw Error('Enter the six digits shown on the TV.');
      }
      if(action==='memo'&&memo){
        validateMemo(memo,list.screens,now);
        if(file&&file.size>3145728)throw Error('Choose a file up to 3 MB.');
        if(memo.type==='override'&&!confirm('Take over every station screen until '+stamp(memo.end)+'? Dispatch keeps priority.'))return;
      }
      if(action==='revoke'&&!confirm('Revoke this TV and end messages sent only to it? A new code will be required.'))return;
      if(action==='remove'&&!confirm('End this message on all its screens?'))return;
      req.current++;
      setBusy(true);editing(true);
      const form=new FormData();
      form.set('data',JSON.stringify({action,id:target,revision:list.revision,profile,code,memo}));
      if(file)form.set('file',file);
      const response=await fetch(path,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});
      const result=await response.json();
      if(!response.ok){if(response.status===409)setPending(true);throw Error(result.error||'Save failed.');}
      if(!result.revision)throw Error('Save unconfirmed. Reload to verify.');
      back();setInfo(action==='reload'?'Reload requested. Check status for confirmation.':'Saved. TVs apply changes on their next check-in.');
      await read();
    }catch(e){setError(e instanceof Error?e.message:'Save unconfirmed. Check the list before retrying.');}
    finally{setBusy(false);if(!edit)editing(false);}
  };
  function screenPreview(){
    if(!profile)return;
    try{
      const screen={...validateProfile(profile),id,revised:'',reload:''};
      preview({screen,memos:list?.memos.filter(m=>!m.targets.length||m.targets.includes(id))||[]});
    }catch(e){setError((e as Error).message);}
  }
  const options=(key:'nightStart'|'nightEnd')=><select value={profile?.[key]} onChange={e=>change({[key]:Number(e.target.value)})}>{Array.from({length:24},(_,i)=><option key={i} value={i}>{hour(i)}</option>)}</select>;
  return <section className="tv-admin">
    <div className="tv-row">{edit?<button disabled={busy} onClick={()=>{if(confirm('Discard this screen draft?'))back();}}><ChevronLeft/>Back</button>:<h2>Station screens</h2>}
    {!edit&&<><button disabled={!list||busy} onClick={compose}><Megaphone/>New message</button><button className="tv-primary" disabled={!list||busy} onClick={()=>begin()}><Plus/>Pair TV</button></>}</div>
    {info&&<p role="status">{info}</p>}
    {!list&&!error&&<p>Loading screens…</p>}
    {!edit&&<StationSetupLink/>}
    {list&&!edit&&<>
      {list.screens.map(s=>{
        const h=list.health[s.id];
        return <article className="tv-box" key={s.id}>
          <div className="tv-row"><h3>{s.name}</h3><strong>{pulseStatus(h,now,list.version,s)}</strong></div>
          <p>{s.room} · {s.respondSeconds}s Respond · {s.unit||'All units'} · {s.tone==='silent'?'Silent':h?.sound?'Sound enabled':'Sound needs a tap on TV'}{h?' · Last seen '+stamp(h.when):''}</p>
          <div className="tv-row"><button onClick={()=>begin(s)}><Settings2/>Edit</button>
          <button onClick={()=>preview({screen:s,memos:list.memos.filter(m=>!m.targets.length||m.targets.includes(s.id))})}>Preview</button>
          <button disabled={busy} onClick={()=>void submit('reload',s.id)}><RotateCw/>Reload TV</button>
          <button disabled={busy} onClick={()=>void submit('revoke',s.id)}>Revoke</button></div>
        </article>;
      })}
      <p>Check-ins report the browser’s last connection. They cannot confirm TV power or speaker volume.</p>
      <h2>Messages</h2>
      {!list.memos.length&&<p>No active or scheduled screen messages.</p>}
      {list.memos.map(m=><article key={m.id} className="tv-box">
        <div className="tv-row"><h3>{m.title}</h3><button disabled={busy} onClick={()=>void submit('remove',m.id)}>End message</button></div>
        <p>{m.body}</p><small>{descriptions[m.type]} · {m.targets.length?list.screens.filter(s=>m.targets.includes(s.id)).map(s=>s.name).join(', '):'All screens'} · {stamp(m.start)} – {stamp(m.end)}</small>
      </article>)}
      <details className="tv-box"><summary>Connected sources</summary>{sources.map(s=><p key={s}>{s}</p>)}</details>
    </>}
    {list&&profile&&<fieldset disabled={busy}>
      <h2>{id?'Edit screen':'Pair a TV'}</h2>
      {!id&&<StationSetupLink/>}
      {!id&&<label>TV code<input autoComplete="off" inputMode="numeric" placeholder="6 digits" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>}
      <div className="tv-presets">{rooms.map(room=><button key={room} aria-pressed={profile.room===room} onClick={()=>{if(!id||confirm('Replace this draft with the room defaults?'))setProfile({...preset(room),name:rooms.some(r=>r===profile.name)?room:profile.name,unit:profile.unit,tone:profile.tone,respondSeconds:profile.respondSeconds});}}><Monitor/>{room}</button>)}</div>
      <div className="tv-row"><label>Screen name<input maxLength={40} value={profile.name} onChange={e=>change({name:e.target.value})}/></label>
      <label>Lead panel<select value={profile.priority} onChange={e=>change({priority:e.target.value as Profile['priority']})}><option value="crew">Crew</option><option value="checks">Duties & checks</option>{profile.features.includes('events')&&<option value="calendar">Calendar</option>}</select></label></div>
      <h3>What shows here?</h3><p>Calls, crew, checks, fleet status, closures and operational warnings always stay on the main board.</p>
      <div className="tv-grid">{(Object.keys(topics) as Topic[]).map(key=><label key={key}><input type="checkbox" checked={profile.features.includes(key)} onChange={()=>toggle(key)}/>{topics[key]}</label>)}</div>
      <details className="tv-box"><summary>Rotation & night mode</summary>
      <label>Display time per page<select value={profile.seconds} onChange={e=>change({seconds:Number(e.target.value)})}>{[8,12,15,20,30,45,60].map(n=><option key={n} value={n}>{n} seconds</option>)}</select></label>
      {profile.order.map((k,i)=><div className="tv-row" key={k}><strong>{topics[k]}</strong>{[-1,1].map(d=><button key={d} disabled={!profile.order[i+d]} aria-label={'Move '+topics[k]+(d<0?' up':' down')} onClick={()=>{const order=[...profile.order];[order[i],order[i+d]]=[order[i+d],order[i]];change({order});}}>{d<0?'↑':'↓'}</button>)}</div>)}
      <div className="tv-row"><label>Dark from{options('nightStart')}</label><label>Until{options('nightEnd')}</label><label>Display brightness<select value={profile.brightness} onChange={e=>change({brightness:Number(e.target.value)})}>{[65,75,85,100].map(n=><option key={n} value={n}>{n}%</option>)}</select></label></div>
      <p>Chicago time. Matching hours disable night mode. Dimming changes the board image only.</p></details>
      <details className="tv-box"><summary>Dispatch · {profile.respondSeconds}s · {profile.unit||'All units'} · {tones[profile.tone]}</summary>
      {!list.canDispatch&&<p>Respond Device Modes permission is required to change these settings.</p>}
      <fieldset disabled={!list.canDispatch} className="tv-row">
        <label>Respond for<select value={profile.respondSeconds} onChange={e=>change({respondSeconds:Number(e.target.value)})}>{[30,45,60,90].map(n=><option key={n} value={n}>{n} seconds</option>)}</select></label>
        <label>New calls<select value={profile.unit} onChange={e=>change({unit:e.target.value})}><option value="">All units</option>{Array.from(new Set([...units,profile.unit])).filter(Boolean).map(u=><option key={u}>{u}</option>)}</select></label>
        <label>Call tone<select value={profile.tone} onChange={e=>change({tone:e.target.value as Profile['tone']})}>{Object.entries(tones).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      </fieldset><p>Choosing a unit limits Respond and sound to matches. Tap Enable sound on the TV if prompted.</p></details>
      <div className="tv-row"><button onClick={screenPreview}>Preview TV</button><button className="tv-primary" disabled={pending} onClick={()=>void submit('profile')}>{id?'Save screen':'Approve & pair'}</button></div>
    </fieldset>}
    {list&&memo&&<fieldset disabled={busy}>
      <h2>New screen message</h2>
      <div className="tv-presets">{choice.map(type=><button key={type} aria-pressed={memo.type===type} onClick={()=>update(type==='override'?{type,targets:[],end:memo.start+1800000}:{type})}><b>{type}</b><small>{descriptions[type]}</small></button>)}</div>
      <label>Headline<input maxLength={74} value={memo.title} onChange={e=>update({title:e.target.value})}/></label>
      <label>Message<textarea rows={3} maxLength={210} value={memo.body} onChange={e=>update({body:e.target.value})}/></label>
      <h3>Show on</h3><label><input type="checkbox" disabled={memo.type==='override'||!list.screens.length} checked={!memo.targets.length} onChange={()=>update({targets:memo.targets.length?[]:list.screens.map(s=>s.id)})}/>All screens, including the shared board</label>
      {memo.type!=='override'&&<div className="tv-grid">{list.screens.map(s=><label key={s.id}><input type="checkbox" checked={memo.targets.includes(s.id)} disabled={memo.targets.length===1&&memo.targets.includes(s.id)} onChange={()=>update({targets:memo.targets.includes(s.id)?memo.targets.filter(t=>t!==s.id):[...memo.targets,s.id]})}/>{s.name}</label>)}</div>}
      <div className="tv-row">{(['start','end'] as const).map(k=><label key={k}>{k==='start'?'Starts':'Expires'}<input type="datetime-local" value={memo[k]?local(memo[k]):''} onChange={e=>update({[k]:Date.parse(e.target.value)||0})}/></label>)}</div>
      <small>Device time · {Intl.DateTimeFormat().resolvedOptions().timeZone} · No email or text delivery</small>
      <label>Photo or PDF<input type="file" accept="image/png,image/jpeg,application/pdf" onChange={e=>{setFile(e.target.files?.[0]);setUrl('');}}/></label>
      {file?.type!=='application/pdf'?<label>Optional QR link<input type="url" placeholder="https://" value={memo.link} onChange={e=>update({link:e.target.value})}/></label>:<p>Viewers scan a QR code and need board access to open the PDF. Targets control display placement.</p>}
      <p>Use a JPG, PNG or PDF up to 3 MB. Without a photo, the station patch appears.</p>
      <article className="tv-sample">{file?.type.startsWith('image/')&&url&&<span style={{backgroundImage:'url('+url+')'}}/>}<div><small>{descriptions[memo.type]} · {memo.targets.length?memo.targets.length+' selected':'ALL SCREENS'}</small><h2>{memo.title||'Headline'}</h2>{memo.body||'Message preview'}</div></article>
      <button className="tv-primary" disabled={pending} onClick={()=>void submit('memo')}>Publish message</button>
    </fieldset>}
    {error&&<p role="alert">{error}</p>}
    {!edit&&<button disabled={busy} onClick={()=>void read()}>Reload screen list</button>}
    {pending&&edit&&<button onClick={()=>{if(confirm('Discard this draft and load the latest saved list?')){back();void read();}}}>Discard & reload</button>}
  </section>;
}
