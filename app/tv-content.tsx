'use client';
/* eslint-disable @next/next/no-img-element -- radar and private photos are session-bound. */
import {useEffect,useState,useMemo} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import type {AlertInfo,Memo,Program} from './tv-model';

export function useStationUpdates(program:Program|undefined,radar:boolean,now:number,notes?:readonly unknown[]){
  const [shared,setShared]=useState<Memo[]>([]);
  const [late,setLate]=useState(false);
  const [forecast,setForecast]=useState<{at:number;items:AlertInfo[]}>();
  const [image,setImage]=useState<{src:string;at:number}>();
  const paired=Boolean(program);
  useEffect(()=>{
    if(paired)return;
    let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    async function read(){
      try{
        const r=await fetch('/api/station-tv?view=shared',{cache:'no-store',signal:AbortSignal.timeout(9000)});
        if(!r.ok){if(!stopped&&[401,403,423].includes(r.status))setShared([]);throw Error();}
        const data=await r.json();
        if(!Array.isArray(data.memos))throw Error();
        if(!stopped){
          setShared(data.memos);setLate(false);
          if(data.nextStart)timer=setTimeout(read,Math.min(2_147_000_000,Math.max(5000,data.nextStart-Date.now()+500)));
        }
      }catch{if(!stopped){setLate(true);timer=setTimeout(read,120000);}}
    }
    void read();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[paired,notes]);
  useEffect(()=>{
    let stopped=false;
    async function read(){
      try{
        const r=await fetch('/api/station-weather',{cache:'no-store',signal:AbortSignal.timeout(10000)});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(!stopped&&Array.isArray(data.items))setForecast(data);
      }catch{/* The timestamp expires independently. */}
    }
    void read();const timer=setInterval(read,120000);
    return ()=>{stopped=true;clearInterval(timer);};
  },[]);
  const severe=forecast?.items.some(item=>item.ends>now)??false;
  useEffect(()=>{
    if(!radar)return;
    let stopped=false,src='';
    async function read(){
      try{
        const r=await fetch('/api/station-weather?radar=1',{cache:'no-store',signal:AbortSignal.timeout(15000)});
        if(!r.ok||!r.headers.get('content-type')?.startsWith('image/gif'))throw Error();
        const blob=await r.blob();
        if(stopped)return;
        if(src)URL.revokeObjectURL(src);
        src=URL.createObjectURL(blob);
        setImage({src,at:Date.parse(r.headers.get('last-modified')||'')});
      }catch{/* Expired radar is never displayed. */}
    }
    void read();const timer=setInterval(read,severe?300000:600000);
    return ()=>{stopped=true;clearInterval(timer);if(src)URL.revokeObjectURL(src);};
  },[radar,severe]);
  const [received,setReceived]=useState<Record<string,number>>({});
  const items=program?.memos??shared;
  // Give a newly delivered priority memo its first full display window, even on a slow TV.
  useEffect(()=>{
    const timer=window.setTimeout(()=>{
      const at=Date.now();
      setReceived(previous=>Object.fromEntries(items.map(m=>[m.id,previous[m.id]??Math.max(at,m.start)])));
    },0);
    return ()=>window.clearTimeout(timer);
  },[items]);
  const timed=useMemo(()=>items.map(m=>({...m,start:received[m.id]??m.start})),[items,received]);
  const alerts=forecast?.items.filter(item=>item.ends>now)||[];
  return {memos:timed.filter(m=>m.start<=now&&m.end>now),late:!paired&&late,
    unconfirmed:!forecast||now-forecast.at>240000,alert:alerts[Math.floor(now/10000)%Math.max(alerts.length,1)],
    radar:image&&now-image.at<1200000?image:null};
}

export function Scan({href,label}:{href:string;label:string}){
  if(!/^https:\/\//i.test(href)||href.length>350)return null;
  return <div className="st-qr"><QRCodeSVG value={href} marginSize={3} title={label} size={144}/><small>{label}</small></div>;
}
export function TvMessage({item,full=false}:{item:Memo;full?:boolean}){
  const file='/api/station-tv?file='+item.media;
  const pdf=item.format==='pdf';
  return <div className={'st-message '+item.type+(full?' st-full':'')}>
    <img className={item.format==='photo'?'':'st-seal'} key={item.media} src={item.format==='photo'?file:'/stickney-fd-patch.png'} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>
    <div><small>{item.type==='override'?'Station-wide message':item.type==='routine'?'Station message':item.type+' message'}</small>
    <strong>{item.title}</strong><p>{item.body}</p></div>
    <Scan href={pdf?window.location.origin+file:item.link} label={pdf?'PDF · Sign in':'Scan to open'}/>
  </div>;
}
