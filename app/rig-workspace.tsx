"use client";
import {useEffect,useRef,useState,useMemo,type ReactNode} from "react"
import {Truck,Search,ListChecks,MapPin,ChevronRight,History,QrCode} from "lucide-react"
import {QRCodeSVG} from "qrcode.react"
import {board,field,nextService,rigMatches,repeats,type Row,type RigData} from "./rig-workspace-model"
import {stockGroups,stockAttention} from "./inventory-workspace-filters"
import {rigCheckLabels,type CheckType} from "./inventory-rig-queue"
import {useUnsavedWork} from "./use-unsaved-work"
import "./inventory/crew-board.css"
import {Reminders} from "./rig-extras"

export function useRigAction(){
 const [busy,setBusy]=useState(false),[message,set]=useState("")
 const last=useRef({payload:"",reference:""}),lock=useRef(false)
 async function send(input:Record<string,unknown>){
   if(lock.current)return false
   lock.current=true;setBusy(true);set("")
   const payload=JSON.stringify(input)
   if(last.current.payload!==payload)last.current={payload,reference:crypto.randomUUID()}
   const reference=last.current.reference
   try{
    const response=await fetch("/api/operations/rig",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reference,input})})
    const result=await response.json()
    if(!response.ok||!result.saved||reference!==result.reference)throw Error(result.error||"Save not confirmed.")
    last.current={payload:"",reference:""};set("Saved. Refreshing records…")
    window.dispatchEvent(new Event("firehouse:inventory-refresh"));return true
   }catch(e){set(e instanceof Error?e.message:"Save failed. Review and retry.");return false}
   finally{lock.current=false;setBusy(false)}
 }
 return {send,busy,message}
}
export function PrintLabel({path,label}:{path:string;label:string}){
 const [url,set]=useState("")
 return <div className="sf-label"><button type="button" onClick={()=>set(url?"":location.origin+"/inventory?"+path)}><QrCode size={17}/> {url?"Hide QR":"QR label"}</button>
 {url&&<div><div className="sf-print"><QRCodeSVG value={url} size={176} marginSize={4}/><strong>{label}</strong></div><button type="button" onClick={()=>{document.querySelectorAll(".sf-print").forEach(n=>n.removeAttribute("data-print"));document.getElementById("sf-"+encodeURIComponent(path))?.parentElement?.querySelector(".sf-print")?.setAttribute("data-print","");window.print()}} id={"sf-"+encodeURIComponent(path)}>Print label</button></div>}</div>
}
export function RepairFollowup({o,orders,canCheck}:{o:Row;orders:Row[];canCheck:boolean}){
 const [note,set]=useState(""),{send,busy,message}=useRigAction()
 useUnsavedWork(!!note,busy)
 const pending=o.verification==="pending",count=repeats(orders,o)
 const act=async(op:string)=>{if(await send({op,note,order:o.id,rig:o.apparatus_id}))set("")}
 return <div className="sf-order"><div><strong>{field(o,"summary")||"Repair order"}</strong><small>{field(o,"apparatus_name")} · {pending?"Awaiting crew verification":field(o,"status").replaceAll("_"," ")} · {o.priority}</small>
 {count>0&&<small>{count} related {count===1?"report":"reports"} on file</small>}</div>
 <details><summary>{pending?"Verify completed work":"Details & observations"}</summary>
 <p>{o.details}</p>{o.resolution_notes&&<p>Work performed · {o.resolution_notes}</p>}
 {((o.crew_log||[]) as unknown as Row[]).map((x,i)=><p key={i}>{new Date(String(x.at)).toLocaleDateString()} · {x.by} · {x.action} · {x.note}</p>)}
 {canCheck&&<><label>{pending?"Verification note":"Add an observation"}<textarea maxLength={1000} value={note} onChange={e=>set(e.target.value)}/></label>
 <div className="sf-row">{pending?<><button type="button" disabled={busy} onClick={()=>act("verify")}>Confirmed working</button><button type="button" disabled={busy||!note.trim()} onClick={()=>act("return")}>Still an issue · Open follow-up</button></>:<button type="button" disabled={busy||!note.trim()} onClick={()=>act("observe")}>Save observation</button>}</div></>}
 <a target="_blank" rel="noreferrer" href={"/inventory?workOrder="+o.id}>View repair order</a></details>{message&&<p role="status">{message}</p>}</div>
}
function CompartmentEquipment({rig,location,items,onDismiss,jump}:{
 rig:string;location:Row;items:Row[];onDismiss:()=>void;jump?:(bay:string)=>boolean
}){
 const dialog=useRef<HTMLDialogElement>(null)
 const [noMatch,setNoMatch]=useState(false)
 const name=field(location,"label"),bay=field(location,"id")
 useEffect(()=>{
   const panel=dialog.current!
   panel.showModal()
   return ()=>panel.close()
 },[])
 function goToCheck(){
   if(!jump?.(bay)){setNoMatch(true);return}
   dialog.current?.close()
 }
 return <dialog ref={dialog} className="sf-contents" aria-label={name+" equipment"}
   onClose={event=>{if(!event.currentTarget.open)onDismiss()}}>
   <div className="sf-contents-head">
     <div><small>{rig} · {items.length} {items.length===1?"item":"items"}</small><h3>{name}</h3></div>
     <button type="button" onClick={()=>dialog.current?.close()}>Close</button>
   </div>
   <div className="sf-contents-list">
     {!items.length&&<p>No equipment is assigned to this compartment.</p>}
     {items.map(item=>{
       const parent=item.parent_equipment_id&&items.find(other=>other.id===item.parent_equipment_id)
       return <a key={String(item.id)} target="_blank" rel="noreferrer" href={"/inventory?equipment="+encodeURIComponent(field(item,"id"))}>
         <span>{item.name}
           {item.parent_equipment_id&&<small>In {parent?parent.name:"container"}</small>}
           {item.service_status==="out_of_service"&&<strong>Out of service</strong>}
         </span>
         <span>Qty {item.quantity_required??"—"}</span><ChevronRight size={17} aria-hidden="true"/>
       </a>
     })}
   </div>
   {jump&&<div className="sf-contents-action">
     {noMatch?<p role="status">No matching item in this check.</p>:
       <button type="button" onClick={goToCheck}>Go to check section</button>}
   </div>}
 </dialog>
}

export function VisualRig({id,data,jump,initial="",storageLocations=data.compartments}:{id:string;data:RigData;storageLocations?:Row[];jump?:(bay:string)=>boolean;initial?:string}){
 const [show,toggle]=useState(!!initial),[bay,select]=useState(initial),[photos,pics]=useState<Row[]>([]),[pins,mark]=useState<Row[]>([]),[status,set]=useState("Loading approved photos…")
 const bays=storageLocations.filter(x=>x.apparatus_id===id)
 const checkPhotos=data.compartments.filter(x=>x.apparatus_id===id&&!bays.includes(x)
   && (x.id===initial||photos.some(photo=>photo.compartment_id===x.id&&!photo.equipment_id)))
 const locations=[...bays,...checkPhotos]
 useEffect(()=>{
   if(!show)return
   const c=new AbortController()
   fetch("/api/digital-twin?apparatusId="+encodeURIComponent(id),{signal:c.signal,cache:"no-store"}).then(async r=>{
    if(!r.ok)throw Error()
    const d=await r.json()
    if(c.signal.aborted)return
    if(!Array.isArray(d.photos))throw Error()
    pics(d.photos.filter((p:Row)=>p.apparatus_id===id&&p.approval_status==="approved"));mark(d.hotspots||[]);set("")
   }).catch(()=>{if(!c.signal.aborted)set("Photos unavailable. Use the compartment list.")})
   return ()=>c.abort()
 },[id,show])
 const [viewing,setViewing]=useState(!!initial)
 const selected=locations.find(b=>b.id===bay)
 const rig=field(data.apparatus.find(a=>a.id===id),"name")
 const items=data.equipment.filter(x=>x.apparatus_id===id&&x.compartment_id===bay&&!x.retired_at)
 function choose(k:string){select(k);setViewing(true)}
 function compartmentButtons(rows:Row[]){
   return <div className="sf-bays">{rows.map(b=>
     <button key={String(b.id)} type="button" aria-haspopup="dialog" onClick={()=>choose(String(b.id))}>
       <span>{b.label}{b.side&&String(b.side).toLowerCase()!==String(b.label).toLowerCase()&&<small>{b.side}</small>}</span>
       <ChevronRight size={17} aria-hidden="true"/>
     </button>
   )}</div>
 }
 return <><details open={show} onToggle={e=>{
   if (!e.currentTarget.open) {pics([]);mark([]);set("Loading approved photos…")}
   toggle(e.currentTarget.open)
 }} className="sf-map"><summary><MapPin size={17}/>Compartments & photos · {bays.length}</summary>
 {show&&<>
 {bays.length>0&&compartmentButtons(bays)}
 {checkPhotos.length>0&&<><h4>Checklist sections</h4>{compartmentButtons(checkPhotos)}</>}
 {selected&&<div className="sf-bay-label"><strong>{selected.label}</strong>
   <PrintLabel key={bay} path={"apparatus="+id+"&bay="+bay} label={field(selected,"label")}/></div>}
 {status&&<p role="status">{status}</p>}
 {!status&&!locations.length&&!photos.length&&<p>No compartments or approved photos saved.</p>}
 {photos.filter(p=>!p.equipment_id&&(!p.compartment_id||p.compartment_id===bay)).map(p=><div className="sf-photo" key={String(p.id)}>
 {/* eslint-disable-next-line @next/next/no-img-element -- protected rig photos require a direct authenticated request. */}
 <img loading="lazy" src={"/api/digital-twin/media/"+p.id} alt={[p.view_key,p.door_state].join(" ")}/>
 {pins.filter(x=>x.photo_view_id===p.id&&bays.some(b=>b.id===x.compartment_id)).map(x=><button type="button" aria-haspopup="dialog" key={String(x.id)} style={{left:Number(x.x_basis_points)/100+"%",top:Number(x.y_basis_points)/100+"%"}} onClick={()=>choose(field(x,"compartment_id"))}>{x.label||bays.find(b=>b.id===x.compartment_id)?.label}</button>)}
 </div>)}
 </>}</details>
 {show&&viewing&&selected&&<CompartmentEquipment rig={rig} location={selected} items={items}
   jump={jump&&((key)=>{if(!jump(key))return false;setViewing(false);toggle(false);return true})}
   onDismiss={()=>setViewing(false)}/>}
 </>
}
export function Handoff({row,orders,canCheck,expanded=false}:{row:ReturnType<typeof board>;orders:Row[];canCheck:boolean;expanded?:boolean}){
 const [hours,change]=useState(24)
 const [now,setNow]=useState(Date.now)
 const events=[...row.moves.map(x=>({time:field(x,"reviewed_at"),label:[x.equipment_name,x.from_apparatus_name,x.from_compartment_label,"to",x.proposed_apparatus_name,x.proposed_compartment_label].join(" ")})),...row.orders.flatMap(o=>[{time:field(o,"opened_at"),label:"Reported · "+o.summary},{time:field(o,"closed_at"),label:"Repair completed · "+o.summary},...((o.crew_log||[]) as unknown as Row[]).map(x=>({time:field(x,"at"),label:o.summary+" · "+x.action+" "+x.note}))]),...row.recentChecks.map(r=>({time:field(r,"completed_at"),label:field(r,"check_type").replaceAll("_"," ")+" submitted"}))]
 .filter(x=>Date.parse(x.time)>=now-hours*3600000).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time))
 const work=row.service.length+row.open.length+row.verify.length+row.defects.length+row.alerts.length
 return <div className="sf-handoff">
 {!!work&&<details open={expanded||row.verify.length>0}><summary className="sf-warning">{[row.service.length&&row.service.length+' due for service',row.open.length&&row.open.length+" open repairs",row.verify.length&&row.verify.length+" to verify",row.defects.length&&row.defects.length+" findings",row.alerts.length&&row.alerts.length+(row.alerts.length===1?" equipment alert":" equipment alerts")].filter(Boolean).join(" · ")}</summary>
 {row.service.map(p=><p key={p.id}>{p.title} · Due {nextService(p).date} {nextService(p).miles&&'or '+nextService(p).miles+' miles'}</p>)}
 {[...row.verify,...row.open].map(o=><RepairFollowup o={o} orders={orders} key={String(o.id)} canCheck={canCheck}/>)}
 {row.defects.map(x=><p key={String(x.id)}>{x.equipment_name} · {x.result} · {x.notes}</p>)}
 {row.alerts.map(({item,reasons})=><a key={String(item.id)} href={"/inventory?equipment="+item.id}>{item.name} · {item.compartment_label} · {reasons.map(r=>r.label).join(", ")}</a>)}
 </details>}
 <details onToggle={event=>{if(event.currentTarget.open)setNow(Date.now())}}><summary><History size={17}/>Shift changes · {events.length}</summary>
 <select value={hours} aria-label="Handoff period" onChange={e=>{setNow(Date.now());change(Number(e.target.value))}}>{[8,12,24,48].map(n=><option key={n} value={n}>Past {n} hours</option>)}</select>
 {events.map((e,i)=><p key={i}>{new Date(e.time).toLocaleString("en-US",{timeZone:"America/Chicago",weekday:"short",hour:"numeric",minute:"2-digit"})} · {e.label}</p>)}
 {!events.length&&<p>No recent moves, repair changes or reports in the current list.</p>}</details></div>
}
export function CrewBoard({data,query,search,pick,find,report,open,history,canCheck,stale,all=false,last="",active=false,outstanding,toggle}:{
 data:RigData;query:string;search:(s:string)=>void;pick:(id:string)=>void;find:()=>void;report:ReactNode;open?:(id:string,t:CheckType,resume?:string)=>void;history?:(id:string)=>void;canCheck:boolean;stale:boolean;all?:boolean;last?:string;selected?:string;active?:boolean;outstanding:boolean;toggle:(v:boolean)=>void
}){
 const [filter,set]=useState("all"),[station,choose]=useState("")
 const rows=useMemo(()=>data.apparatus.map(r=>board(data,r)),[data])
 const stock=stockGroups(data.stock).map(group=>({...group,...stockAttention(group)})).filter(x=>x.low||x.expired.length||x.expiring.length||x.unknown.length)
 const total=rows.reduce((n,r)=>n+r.total,0)+stock.length
 const stations=Array.from(new Set(rows.map(row=>field(row.rig,"station")).filter(Boolean)))
 const hasFilters=Boolean(query || station || filter !== "all")
 function clearFilters(){set("all");choose("");search("");document.getElementById("rig-picker-heading")?.focus()}
 const filtered=rows.filter(x=>(!station||field(x.rig,"station")===station)&&rigMatches(x.rig,query)&&(!outstanding||x.total>0)&&(filter==="all"||[...x.jobs,...x.reports,...(all?x.extra:[])].some(j=>j.type===filter)))
 function switchMode(next:boolean){set("all");choose("");search("");toggle(next);if(!next&&active)pick("");requestAnimationFrame(()=>document.getElementById("rig-picker-heading")?.focus())}
 return <div className="sf-board">
 {!all&&<nav aria-label="Crew actions" className="sf-actions">
 <button type="button" aria-pressed={outstanding} onClick={()=>switchMode(!outstanding)}>
   <ListChecks/>{outstanding ? "Back to rigs" : "Outstanding work"}{!outstanding && <b>{stale?"–":total}</b>}
 </button>
 <button type="button" className="sf-find-equipment" onClick={find}><Search/>Find equipment</button>{report}
 </nav>}
 {(!active||outstanding)&&<>
 <div className="sf-title"><h2 id="rig-picker-heading" tabIndex={-1}>{outstanding?"What’s outstanding":"Choose a rig"}</h2>
 {last&&<button type="button" onClick={()=>{toggle(false);pick(last)}}>Last rig · {rows.find(x=>x.id===last)?.rig.name}</button>}</div>
 <div className="sf-row"><label className="sf-grow">Find a rig<input type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Unit or ID"/></label>
 {(stations.length>1 || station || (stations.length===1 && rows.some(row=>!field(row.rig,"station")))) && <label>Station<select value={station} onChange={e=>choose(e.target.value)}><option value="">All stations</option>{stations.map(x=><option key={x}>{x}</option>)}</select></label>}
 {hasFilters && <button type="button" onClick={clearFilters}>Clear filters</button>}</div>
 {!outstanding&&<div className="sf-tabs" role="group" aria-label="Filter by check type">{[["all","All"],["daily","Daily"],["weekly","Weekly"],["inventory","Inventory"],["air_pack","Air packs"],["drug","Drug check"]].map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>set(key)}>{label}</button>)}</div>}
 {outstanding&&!stale&&<Reminders data={data}/>}
 {outstanding&&stock.length>0&&<section className="sf-card"><h3>Station supplies · Replenishment</h3>{stock.map(x=><p key={String(x.row.id)}>{x.row.name} · {x.usable} usable · {x.low?"Restock "+Math.max(0,Number(x.row.par_level)-x.usable):"Check dates"} · {x.lots.map(l=>[l.location_type,l.location_id,l.lot_number,l.expires_at||"Date missing"].filter(Boolean).join(" · ")).join(", ")}</p>)}</section>}
 {stale&&<p role="alert">Showing the last received records. Refresh before relying on these totals.</p>}
 <div className="sf-grid">{filtered.map(row=>{
 const {id,rig,jobs,extra,reports}=row
 const visible=[...jobs,...(all?extra:[])].filter(j=>filter==="all"||j.type===filter)
 return <article className="sf-card" key={id}><button type="button" className="sf-rig" onClick={()=>{toggle(false);pick(id)}}>
 <Truck/><span><strong>{rig.name}</strong><small>{[rig.station,rig.asset_type].filter(Boolean).join(" · ")}</small></span><em data-status={rig.status}>{field(rig,"status").replaceAll("_"," ")||"Status unknown"}</em><ChevronRight/></button>
 <Handoff row={row} canCheck={canCheck&&!stale} orders={data.workOrders} expanded={outstanding}/>
 {visible.map(j=><div className="sf-job" key={j.activeId||j.type}><div><strong>{rigCheckLabels[j.type]}</strong>
 <small>{j.activeId?j.total?(j.total-j.pending)+" of "+j.total+" saved":"Review active check":jobs.includes(j)?"Due today"+(j.dueTime?" · "+j.dueTime:""):"Available"}{j.signOutRequired?" · Officer sign-out":""}</small>
 {j.activeId&&j.total>0&&<progress max={j.total} value={j.total-j.pending}/>}</div>
 <button type="button" disabled={!canCheck||stale||(!j.activeId&&!j.configured)} aria-label={(j.activeId?"Resume ":"Start ")+rig.name+" "+rigCheckLabels[j.type]} onClick={()=>open?.(id,j.type,j.activeId)}>{j.activeId?"Resume":j.configured?"Start":"Needs setup"}</button></div>)}
 {!outstanding&&reports.filter(j=>filter==="all"||j.type===filter).map(j=><div className="sf-job" key={j.id}><div>{rigCheckLabels[j.type]}<small>Submitted · {j.reviewStatus.replaceAll("_"," ")||"Saved"}</small></div><button type="button" onClick={()=>history?.(j.id)}>Report</button></div>)}
 {!visible.length&&!reports.length&&<small>{row.exempt.length?"Routine checks exempt while out of service":"No matching checks due"}</small>}
 </article>})}</div>
 {!filtered.length&&<p role="status">{hasFilters ? "No rigs match these filters. Clear filters to see all results." : stale ? "Rig list unavailable. Refresh to try again." : outstanding ? "No outstanding rig tasks in the received records." : "No rigs are listed for this department."}</p>}
 </>}</div>
}
