"use client";
import {useEffect,useState} from "react";
import type {FleetEquipmentIssue} from "./lib/fleet-projections";

export default function SignoutCheckAlerts(){
  const [items,setItems]=useState<FleetEquipmentIssue[]>();
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    const refresh=async()=>{
      try {
        const response=await fetch("/api/check-alerts?view=signout",{cache:"no-store",signal:AbortSignal.timeout(15000)});
        const alerts=await response.json();
        if(!response.ok||!Array.isArray(alerts))throw Error();
        if(current){setItems(alerts);setFailed(false);}
      } catch {if(current)setFailed(true);}
    };
    void refresh();
    const timer=setInterval(()=>void refresh(),60000);
    return ()=>{current=false;clearInterval(timer);};
  },[retry]);
  if(failed)return <p role="alert">Check alerts unavailable. <button type="button" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>;
  if(!items)return <p role="status">Checking for inventory alerts…</p>;
  if(!items.length)return null;
  return <details open className="review-notes"><summary>Check alerts for handoff ({items.length})</summary>
    {items.map(a=><p key={a.id}><strong>{a.item}</strong> · {a.status} · {a.detail}</p>)}
  </details>;
}
