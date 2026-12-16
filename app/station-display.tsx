'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import { operationalQuery, publishOperationalSignal, type OperationalSignal } from './operational-signals';
import OperationsBoard from './operations-board';
import Respond from './respond';
import type {Program} from './tv-model';
import {respondingUnitsIncludeUnit} from './respond-device';
import './tv-studio.css';

const build=process.env.APP_BUILD_SHA?.slice(0,12)||'local';
type Props={signOut:()=>Promise<void>};
type Packet=Program & {revision?:string;unchanged?:boolean;operational?:OperationalSignal;code?:string;expires?:number;error?:string};

export default function StationDisplay({signOut}:Props){
  const [program,setProgram]=useState<Program|null>(null);
  const [code,setCode]=useState('');
  const [expires,setExpires]=useState(0);
  const [message,setMessage]=useState('Checking station access…');
  const [now,setNow]=useState(()=>Date.now());
  const [call,setCall]=useState<{id:string;until:number}|null>(null);
  const [busy,setBusy]=useState(false);
  const last=useRef(0), pending=useRef(false), active=useRef(false);
  const paired=useRef(false);
  const revision=useRef(''),pulse=useRef({at:0,state:''});
  const health=useRef({delayed:true,sound:false,applied:'',reload:''});
  const check=useCallback(async(start=false)=>{
    if(pending.current)return;
    pending.current=true;setBusy(true);
    try{
      const sentAt=Date.now(),state=JSON.stringify(health.current);
      const heartbeat=sentAt-pulse.current.at>=58000||state!==pulse.current.state;
      const response=await fetch('/api/station-tv?live='+encodeURIComponent(operationalQuery()||'board'),{method:'POST',cache:'no-store',headers:{'content-type':'application/json'},
        body:JSON.stringify({action:start?'start':'check',version:build,heartbeat,revision:last.current?revision.current:'',...health.current}),signal:AbortSignal.timeout(10000)});
      const data=await response.json() as Packet;
      if(!response.ok){
        if([401,403,423,428].includes(response.status)){setProgram(null);setCall(null);setCode('');last.current=0;}
        throw Error(data.error||'Unable to verify access.');
      }
      publishOperationalSignal(data.operational??null);
      if(heartbeat&&health.current.applied)pulse.current={at:sentAt,state};
      if(data.unchanged){
        if(last.current){last.current=Date.now();setMessage('');}
        return;
      }
      if(data.screen){
        revision.current=data.revision||'';
        const s=data.screen;
        last.current=Date.now();
        const reloadKey='station-reload-'+s.id;
        if(s.reload&&sessionStorage.getItem(reloadKey)!==s.reload&&!active.current){
          sessionStorage.setItem(reloadKey,s.reload);window.location.reload();return;
        }
        health.current.reload=sessionStorage.getItem(reloadKey)||'';
        paired.current=true;
        setProgram({screen:s,memos:data.memos});setCode('');setMessage('');
      }else{
        setProgram(null);setCall(null);last.current=0;
        if(data.code){setCode(data.code);setExpires(data.expires||0);paired.current=false;}
        setMessage(paired.current?'This TV is no longer paired.':'');
      }
    }catch(e){setMessage(e instanceof Error?e.message:'TV access could not be confirmed.');}
    finally{pending.current=false;setBusy(false);}
  },[]);
  useEffect(()=>{
    const tick=window.setInterval(()=>{
      const t=Date.now();setNow(t);setCall(c=>c&&c.until<=t?null:c);
      if(last.current&&t-last.current>90000){setProgram(null);setCall(null);last.current=0;setMessage('TV access check overdue. Reconnecting…');}
    },1000);
    const initial=window.setTimeout(()=>void check(),0);
    const poll=window.setInterval(()=>void check(),code?5000:20000);
    const online=()=>void check();
    window.addEventListener('online',online);
    return ()=>{window.clearInterval(tick);window.clearInterval(poll);window.clearTimeout(initial);window.removeEventListener('online',online);};
  },[check,code]);
  useEffect(()=>{active.current=Boolean(call);},[call]);
  const screen=program?.screen;
  const waiting=code&&now<expires;
  if(!screen)return <main className="tv-setup"><section>
    <small>STICKNEY FIRE DEPARTMENT · LIVE OPERATIONS</small>
    <h1>{waiting?'Pair this TV':'Station display'}</h1>
    {waiting?<><p>On another device, open Board Studio → Screens → Pair TV.</p>
      <strong className="tv-code">{code.slice(0,3)} {code.slice(3)}</strong>
      <p>Enter this code within {Math.ceil((expires-now)/60000)} minutes. This screen opens automatically after approval.</p></>:
      <><p>Use an authorized station account in a dedicated browser. Pairing locks this browser to display mode until sign-out.</p>
        <button disabled={busy} onClick={()=>{if(!document.fullscreenElement)void document.documentElement.requestFullscreen?.().catch(()=>{});void check(true);}}>{code?'Get a new code':'Show pairing code'}</button></>}
    {message&&<p role="status">{message}</p>}
    <button onClick={()=>void signOut()}>Sign out</button>
  </section></main>;
  return <main className="tv-shell tv-paired">
    <OperationsBoard stationBoard tvMode device={program} onTvModeChange={()=>{if(confirm('Sign out of this station display? You will need a new pairing code.'))void signOut();}} deviceWarning={message}
      onScreenHealth={(delayed,sound)=>{health.current={...health.current,delayed,sound,applied:screen.revised};}}
      onNewActiveCall={item=>{
        if(!item.reportNumber.trim()||!respondingUnitsIncludeUnit(item.respondingUnits,screen.unit))return;
        active.current=true;
        setCall({id:item.reportNumber,until:Date.now()+screen.respondSeconds*1000});
      }}/>
    {call&&<dialog ref={el=>{if(el&&!el.open)el.showModal();}} className="respond-auto-alert station-takeover" aria-label="New active call Respond view" onCancel={e=>{e.preventDefault();setCall(null);}}>
      <header><div><strong>NEW ACTIVE CALL · RESPOND</strong><span>Returning to {screen.name} in {Math.max(0,Math.ceil((call.until-now)/1000))} seconds</span></div><button onClick={()=>setCall(null)}>Return now</button></header>
      <Respond key={call.id} boardTakeover initialReportNumber={call.id} apparatus={screen.unit}/>
    </dialog>}
  </main>;
}
