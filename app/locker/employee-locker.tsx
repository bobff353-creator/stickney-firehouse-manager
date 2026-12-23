"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useUnsavedWork } from "../use-unsaved-work";
import { type Locker, type Item, type RecordItem, type Command, type Policy,
  kinds, rules, gearTypes, itemSchema, states, dueDate, dueAlerts } from "./model";
import "./locker.css";

const fields = [
  ["Identification", [["tag","Asset tag"],["serial","Serial number"],["barcode","Barcode / RFID"],["brand","Manufacturer"],["model","Model / style"],["size","Size / fit"],["color","Color"],["lot","Lot / batch"],["spec","Standard / certification"],["location","Locker / location"],["condition","Condition"]]],
  ["Issue and service life", [["manufactured","Manufactured"],["purchased","Purchased"],["inService","In service"],["issued","Issued"],["expires","Expiration"],["warranty","Warranty ends"],["returned","Returned"],["retired","Retired"],["vendor","Supplier"],["po","Purchase order"],["cost","Unit cost ($)"]]],
  ["Inspection and washing", [["lastInspection","Last inspection"],["inspector","Inspected by"],["inspection","Inspection due override"],["lastWash","Last wash"],["cleaner","Washed by"],["washing","Wash due override"]]],
  ["Repairs and other service", [["lastRepair","Last repair"],["repair","Repair follow-up"],["serviceName","Other service name"],["service","Service due"]]],
] as const;
const dates=new Set(["manufactured","purchased","issued","inService","expires","warranty","returned","retired","lastInspection","inspection","lastWash","washing","lastRepair","repair","service"]);
const blanks={...itemSchema.parse({name:"Helmet",quantity:1,status:"Issued"}),name:""};
const stamp=(date:string)=>new Date(date).toLocaleString("en-US",{timeZone:"America/Chicago"})+" CT";
const label=(key:string)=>fields.flatMap(([,rows])=>[...rows] as readonly (readonly [string,string])[]).find(([id])=>id===key)?.[1] || key;
function snapshot(record:RecordItem) {
  const item=record.value;
  return <dl>{Object.entries(item).filter(([k,v])=>k!=="details" && !!v).map(([k,v])=>
    <div key={k}><dt>{label(k)}</dt><dd>{String(v)}</dd></div>)}
    {item.details.map((d,i)=><div key={i}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}
  </dl>;
}
type Editor = {item?:RecordItem,kind:"item"|"policy"|"history"};
export default function EmployeeLocker({employee}:{employee:string}) {
  const [data,set]=useState<Locker>(),[error,fail]=useState(""),[message,tell]=useState(""),
    [reload,refresh]=useState(0),[editor,open]=useState<Editor>(),[all,showAll]=useState(false);
  const url="/api/employee-locker?employee="+encodeURIComponent(employee);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(url,{cache:"no-store",signal:controller.signal}).then(async r=>{
      const body=await r.json();
      if(!r.ok) throw Error(body.error);
      if(!controller.signal.aborted) set(body);
    }).catch(()=>{if(!controller.signal.aborted) fail("Could not load saved gear. Retry to check the locker.");});
    return ()=>controller.abort();
  },[url,reload]);
  function retry(){set(undefined);fail("");refresh(v=>v+1);}
  const listed=data?.items.filter(r=>all || !["Returned","Retired"].includes(r.value.status)) || [];
  return <div className="gearLocker">
    {message && <p role="status">{message}</p>}
    {error ? <p role="alert">{error} <button type="button" className="quiet-button" onClick={retry}>Retry</button></p> :
      !data ? <p>Loading locker…</p> : <>
      <div className="gearRow">
        <strong>{listed.length} {all?"total":"current"} gear record{listed.length===1?"":"s"}</strong>
        <button type="button" className="primary-action" onClick={()=>open({kind:"item"})}>+ Add gear</button>
        {data.canConfigure && <button type="button" className="quiet-button" onClick={()=>open({kind:"policy"})}>Gear group reminders</button>}
      </div>
      {data.canConfigure && !data.staffed && <strong role="alert">No current Gear members. Assign members in Employees → Groups to receive reminders.</strong>}
      <small>Gear saves separately from the employee profile. Only administrators can change department reminders.</small>
      {data.items.length>0 && <label className="gearRow"><input type="checkbox" checked={all} onChange={e=>showAll(e.target.checked)}/> Include returned and retired gear</label>}
      {!listed.length && <p>No {all?"":"current "}gear on file. Use Add gear to record an item.</p>}
      {listed.map(r=>{
        const item=r.value,alerts=dueAlerts(r,"",data.policy,data.today);
        const missing=(["expires","inspection","washing"] as const).filter(k=>data.policy[k].on && !dueDate(item,k));
        return <article key={r.id}>
          <div className="gearRow"><strong>{item.name} · {item.status}</strong>
            <button type="button" className="quiet-button" onClick={()=>open({kind:"item",item:r})}>Edit / log service</button>
            <button type="button" className="quiet-button" onClick={()=>open({kind:"history",item:r})}>History ({r.version})</button>
          </div>
          <span>{["Qty "+item.quantity,item.size,item.tag,item.serial,item.brand,item.model,item.location].filter(Boolean).join(" · ")}</span>
          {!["Retired","Returned"].includes(item.status) && <>
            {item.result==="Fail" && <strong role="alert">Last inspection failed. Review the item status.</strong>}
            {alerts.map(a=><strong key={a.id}>{a.title} · {a.days<0?"Overdue since":a.days===0?"Due today":"Due"} {a.due}</strong>)}
            {missing.length>0 && <small>Dates needed for {missing.map(k=>rules[k].toLowerCase()).join(", ")}.</small>}
          </>}
          <details><summary>View gear record</summary>{snapshot(r)}</details>
        </article>;
      })}
      {editor && createPortal(<GearSheet editor={editor} data={data} url={url} employee={employee}
        close={(success)=>{open(undefined);if(success){tell(success);retry();}}}/>,document.body)}
    </>}
  </div>;
}
function GearSheet({editor,url,employee,data,close}:{editor:Editor,url:string,employee:string,data:Locker,close:(success?:string)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null),lock=useRef(false);
  const [item,change]=useState<Item>(editor.item?.value || blanks),[policy,configure]=useState<Policy>(data.policy),
    [entry,note]=useState(""),[busy,wait]=useState(false),[error,fail]=useState(""),[past,history]=useState<RecordItem[]>(),
    [retry,reload]=useState(0),[id]=useState(()=>editor.item?.id||crypto.randomUUID()),[nonce]=useState(()=>crypto.randomUUID());
  const settings=editor.kind==="policy",log=editor.kind==="history";
  const dirty=entry!=="" || JSON.stringify(item)!==JSON.stringify(editor.item?.value || blanks) || JSON.stringify(policy)!==JSON.stringify(data.policy);
  useUnsavedWork(dirty,busy);
  useEffect(()=>{const node=dialog.current;node?.showModal();return ()=>node?.close();},[]);
  useEffect(()=>{
    if(!log) return;
    const c=new AbortController();
    fetch(url+"&history="+id,{signal:c.signal,cache:"no-store"}).then(async r=>{
      if(!r.ok) throw Error();
      const result=await r.json();
      if(!c.signal.aborted) history(result.history);
    }).catch(()=>{if(!c.signal.aborted) fail("History unavailable. Try again.");});
    return ()=>c.abort();
  },[id,log,retry,url]);
  function cancel(){
    if(!lock.current && (!dirty || window.confirm("Discard unsaved Locker changes?"))) close();
  }
  async function save(){
    if(lock.current || log) return;
    const cmd:Command=settings?{action:"policy",employee,version:data.version,value:policy,nonce}:
      {action:"item",employee,version:editor.item?.version||0,id,nonce,value:item,entry};
    lock.current=true;wait(true);fail("");
    try {
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(cmd)});
      const result=await response.json();
      if(!response.ok || !result.saved) throw Error(result.error||"Save not confirmed.");
      close(settings?"Department reminders saved.":"Gear saved.");
    } catch(e) {
      fail(e instanceof Error ? e.message : "Save not confirmed. Retry.");
    } finally {wait(false);lock.current=false;}
  }
  const heading=log?"Gear history":settings?"Gear group reminders":editor.item?"Edit gear / log service":"Add gear";
  return <dialog ref={dialog} className="gearSheet" aria-label={heading} onCancel={e=>{e.preventDefault();cancel();}}>
    <form onSubmit={e=>{e.preventDefault();e.stopPropagation();void save();}}>
      <header><h2>{heading}</h2><button type="button" disabled={busy} onClick={cancel}>Close</button></header>
      <div className="gearBody">
      {log ? <>
        {!past && !error && <p>Loading history…</p>}
        {!!error && <button type="button" onClick={()=>{fail("");reload(n=>n+1);}}>Try again</button>}
        {past?.map((r,i)=><details key={r.version} open={i===0}><summary>{stamp(r.at)} · {r.value.name} · {r.value.status} · v{r.version}</summary>
          <p>{r.entry || "Gear record saved"}</p>{snapshot(r)}</details>)}
      </> : settings ? <>
        <p>These rules apply to every employee’s locker. Current members of active groups covering Gear see reminders in My account → Groups &amp; work. Personal notification choices do not change these rules.</p>
        <strong>{data.staffed} Gear member{data.staffed===1?"":"s"} · {data.devices} enabled push device{data.devices===1?"":"s"}</strong>
        {!data.staffed && <p role="alert">Assign members to the Gear group in Employees → Groups before relying on reminders.</p>}
        <label className="gearRow"><input type="checkbox" role="switch" checked={policy.push} onChange={e=>configure({...policy,push:e.target.checked})}/>Also send push to enabled devices</label>
        <small>Each reminder appears in the app from the selected number of days before its due date. Push runs during daytime hours for new reminders, due dates and overdue items. No texts or email.</small>
        {kinds.map(k=><div key={k} className="gearRule">
          <label><input type="checkbox" role="switch" checked={policy[k].on} onChange={e=>configure({...policy,[k]:{...policy[k],on:e.target.checked}})}/>{rules[k]}</label>
          <label>Days before<input aria-label={rules[k]+" days before"} disabled={!policy[k].on} type="number" required min="0" max="365" value={Number.isNaN(policy[k].days)?"":policy[k].days} onChange={e=>configure({...policy,[k]:{...policy[k],days:e.target.valueAsNumber}})}/></label>
        </div>)}
      </> : <>
        <div className="gearGrid">
          <label>Gear type or custom name<input required placeholder="Choose or type an item" list="gear-types" maxLength={100} value={item.name} onChange={e=>change({...item,name:e.target.value})}/></label>
          <datalist id="gear-types">{gearTypes.map(type=><option key={type} value={type}/>)}</datalist>
          <label>Status<select value={item.status} onChange={e=>change({...item,status:e.target.value as Item["status"]})}>{states.map(s=><option key={s}>{s}</option>)}</select></label>
          <label>Quantity<input type="number" min="1" max="999" required value={Number.isNaN(item.quantity)?"":item.quantity} onChange={e=>change({...item,quantity:e.target.valueAsNumber})}/></label>
        </div>
        {fields.map(([title,rows])=><section key={title}><h3>{title}</h3>
          {title==="Inspection and washing" && <p>Annual dates use the last service, then in-service or issue date. Entering a new service date clears its due override. Missing dates cannot trigger reminders.</p>}
          <div className="gearGrid">
          {rows.map(([k,name])=><label key={k}>{name}<input type={dates.has(k)?"date":"text"} maxLength={160}
            max={k.startsWith("last")?data.today:undefined} value={item[k]} onChange={e=>{
              const value=e.target.value;
              change({...item,[k]:value,...(k==="lastWash"?{washing:""}:k==="lastInspection"?{inspection:""}:{})});
            }}/></label>)}
          {title==="Inspection and washing" && <label>Inspection result<select value={item.result} onChange={e=>change({...item,result:e.target.value as Item["result"]})}><option value="">Not recorded</option><option>Pass</option><option>Fail</option><option>Needs review</option></select></label>}
          </div>
          {title==="Inspection and washing" && <p>Next inspection · {dueDate(item,"inspection")||"Date needed"}<br/>Next wash · {dueDate(item,"washing")||"Date needed"}</p>}
        </section>)}
        <section><h3>Additional details</h3>
          {item.details.map((d,i)=><div className="gearGrid" key={i}>
            {(["label","value"] as const).map(k=><label key={k}>{k==="label"?"Field name":"Value"}<input required maxLength={k==="label"?60:300} value={d[k]} onChange={e=>change({...item,details:item.details.map((x,j)=>i===j?{...x,[k]:e.target.value}:x)})}/></label>)}
            <button type="button" onClick={()=>change({...item,details:item.details.filter((_,j)=>j!==i)})}>Remove field</button>
          </div>)}
          <button type="button" disabled={item.details.length>=40} onClick={()=>change({...item,details:[...item.details,{label:"",value:""}]})}>+ Add custom field</button>
        </section>
        <label>Item notes<textarea rows={3} maxLength={3000} value={item.notes} onChange={e=>change({...item,notes:e.target.value})}/></label>
        <label>History entry for this save<textarea rows={2} maxLength={800} placeholder="Work performed, vendor, repair cost or reason for return" value={entry} onChange={e=>note(e.target.value)}/></label>
      </>}
      </div>
      <footer>{error && <p role="alert">{error}</p>}
        <button type="button" disabled={busy} onClick={cancel}>{log?"Back":"Cancel"}</button>
        {!log && <button type="submit" disabled={busy} className="gearSave">{busy?"Saving…":settings?"Save department reminders":"Save gear"}</button>}
      </footer>
    </form>
  </dialog>;
}
