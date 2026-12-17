"use client";
import {createContext,useEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import type {Recheck} from "./lib/fleet-projections";
import {useUnsavedWork} from "./use-unsaved-work";
import styles from "./check-alerts.module.css";

type Source={item:string;status:string;detail:string;recheck:Recheck};
export const CheckRepairContext=createContext<((source:Source)=>void)|null>(null);

// Keep the active write-up independent of the alert list. A live refresh may
// replace or remove the card while a crew member is still typing.
export function CheckRepairProvider({enabled,children}:{enabled:boolean;children:ReactNode}){
  const [source,setSource]=useState<Source|null>(null);
  return <CheckRepairContext.Provider value={enabled?setSource:null}>
    {children}
    {enabled&&source&&createPortal(<WriteUp source={source} close={()=>setSource(null)}/>,document.body)}
  </CheckRepairContext.Provider>;
}

function WriteUp({source,close}:{source:Source;close:()=>void}){
  const {row,at,check,repair}=source.recheck;
  const ref=useRef<HTMLDialogElement>(null);
  const writing=useRef(false);
  const [note,setNote]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState<{workOrderId:string;reused:boolean}|null>(null);
  useUnsavedWork(!saved&&!!note.trim(),busy);
  useEffect(()=>{
    const modal=ref.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  function cancel(){
    if(!writing.current&&(saved||!note.trim()||confirm("Discard the unsaved repair note?")))close();
  }
  async function submit(){
    if(writing.current||saved)return;
    if(!note.trim()){setError("Describe what still needs attention.");return;}
    writing.current=true;
    setBusy(true);
    setError("");
    try {
      const response=await fetch("/api/check-alerts/repair",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({row,check,at,note:note.trim()}),signal:AbortSignal.timeout(20000),
      });
      const data=await response.json();
      if(!response.ok||!data?.workOrderId){
        setError(data?.error||"Work order not confirmed. Retry with the same note.");
        return;
      }
      setSaved(data);
      window.dispatchEvent(new Event("firehouse:check-repair"));
    }catch{
      setError("Work order not confirmed. Check your connection and retry with the same note.");
    }finally{
      writing.current=false;
      setBusy(false);
    }
  }
  return <dialog className={styles.writeup} ref={ref} aria-labelledby="check-write-up" onCancel={e=>{e.preventDefault();cancel();}}>
    <h2 id="check-write-up">{saved?"Sent to Repairs":"Write up equipment issue"}</h2>
    <strong>{source.item}</strong>
    <p>{source.status} · {source.detail}</p>
    {saved?<div role="status">
      <p>{saved.reused?"Your note was added to the existing work order.":"Work order saved."} The check alert clears from officer sign-out and Live Ops on refresh. The original result stays on file.</p>
      <div className={styles.links}>
        <a href={"/inventory?workOrder="+encodeURIComponent(saved.workOrderId)} target="_blank" rel="noopener">Open repair →</a>
        <button type="button" onClick={close}>Done</button>
      </div>
    </div>:<>
      <label>What still needs attention?
        <textarea rows={4} maxLength={1000} placeholder="Describe the issue and what you tried." value={note}
          onChange={e=>{setNote(e.target.value);setError("");}} disabled={busy}/>
      </label>
      <p>{repair?"Your note will go on the linked work order.":"This will open a repair or update an existing order for this issue."} Saving clears this alert from officer sign-out and Live Ops. The item stays unresolved in Repairs.</p>
      <p>Equipment and rig service status stay unchanged. Report urgent problems to the officer.</p>
      {error&&<p role="alert">{error}</p>}
      <div className={styles.links}>
        <button type="button" className={styles.send} onClick={()=>void submit()} disabled={busy}>{busy?"Saving…":repair?"Save to work order":"Save work order"}</button>
        <button type="button" onClick={cancel} disabled={busy}>Cancel</button>
      </div>
    </>}
  </dialog>;
}
