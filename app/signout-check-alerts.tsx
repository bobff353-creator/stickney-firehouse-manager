"use client";
import {CheckAlertActions} from "./check-alert-actions";
import styles from "./check-alerts.module.css";
import {useEffect,useState} from "react";
import type {FleetEquipmentIssue} from "./lib/fleet-projections";

export default function SignoutCheckAlerts({summaryOnly=false}:{summaryOnly?:boolean}={}){
  const [items,setItems]=useState<FleetEquipmentIssue[]>();
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    let pending=false;
    const refresh=async()=>{
      if(pending || !current)return;
      pending=true;
      try {
        const response=await fetch("/api/check-alerts?view=signout",{cache:"no-store",signal:AbortSignal.timeout(15000)});
        const alerts=await response.json();
        if(!response.ok||!Array.isArray(alerts))throw Error();
        if(current){setItems(alerts);setFailed(false);}
      } catch {if(current)setFailed(true);} finally {pending=false;}
    };
    void refresh();
    const saved=()=>setRetry(v=>v+1);
    window.addEventListener("firehouse:check-repair",saved);
    const timer=setInterval(()=>void refresh(),60000);
    window.addEventListener("focus",refresh);
    return ()=>{current=false;clearInterval(timer);window.removeEventListener("firehouse:check-repair",saved);window.removeEventListener("focus",refresh);};
  },[retry]);
  if(failed)return <p role="alert">Check alerts unavailable. <button type="button" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>;
  if(!items)return <p role="status">Checking for inventory alerts…</p>;
  if(!items.length)return <p role="status">No open check alerts for sign-out. Repairs are tracked separately.</p>;
  return <details open={!summaryOnly} className={styles.notice}><summary>Check alerts for handoff ({items.length}){summaryOnly?" · Review and fix":""}</summary>
    <p>Alerts carry across shifts until a passing recheck or a saved repair write-up. Updates every minute and when you return.</p>
    <button type="button" onClick={()=>{setItems(undefined);setRetry(v=>v+1);}}>Refresh alerts</button>
    {items.map(a=><div className={styles.entry} key={a.id}><strong>{a.item}</strong><p>{a.status} · {a.detail}</p><CheckAlertActions issue={a} compact quick/></div>)}
  </details>;
}
