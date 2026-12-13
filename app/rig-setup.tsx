"use client"
import {useState} from "react"
import {useUnsavedWork,confirmLeavingWork} from "./use-unsaved-work"
import {references,field,mapMoves,onTruck,type RigData,type Row,type Plan,nextService,plansFor} from "./rig-workspace-model"
import {serviceToday} from "./inventory-service-schedule"
import {useRigAction,PrintLabel} from "./rig-workspace"
export function AirYear({item,edit}:{item:Row;edit:boolean}){
 const {send,busy,message}=useRigAction()
 const [draft,set]=useState<{year:string;version:string}|null>(null)
 useUnsavedWork(!!draft,busy)
 if(!edit)return <p>Model year · {item.model_year||"Not recorded"}</p>
 return <div className="sf-board"><div className="sf-row"><label>Model year<input type="number" min={1900} max={2100} value={draft?.year??field(item,"model_year")} onChange={e=>set({year:e.target.value,version:draft?.version||field(item,"updated_at")})}/></label>
 <button type="button" disabled={!draft||busy} onClick={async()=>{if(draft&&await send({op:"year",equipment:item.id,rig:item.apparatus_id,version:draft.version,year:draft.year?Number(draft.year):null}))set(null)}}>Save year</button></div>{message&&<p role="status">{message}</p>}</div>
}
export function VehiclePlans({rig,orders}:{rig:Row;orders:Row[]}){
 const {send,busy,message}=useRigAction()
 const plans=plansFor(rig)
 const [draft,set]=useState<{plan:Plan;base:Plan[]}|null>(null)
 useUnsavedWork(!!draft,busy)
 const p=draft?.plan
 const change=(patch:Partial<Plan>)=>{if(draft)set({...draft,plan:{...draft.plan,...patch}})}
 const completed=orders.filter(o=>o.apparatus_id===rig.id&&!o.equipment_id&&["completed","closed"].includes(String(o.status))&&o.repair_date)
 const today=serviceToday()
 return <details className="sf-card sf-board"><summary>Recurring vehicle service · {rig.name} · {plans.filter(p=>p.active).length} active</summary>
 {plans.map(x=>{const n=nextService(x);return <div key={x.id} className="sf-job">
 <div><strong>{x.title} · {!x.active?"Paused":n.due?"Due":"Scheduled"}</strong>
 <small>Next {n.date}{n.miles?" or "+n.miles+" miles · Last reading "+(x.current??"unknown"):""} · Every {x.months} months</small>
 {x.order&&<a href={"/inventory?workOrder="+x.order} target="_blank" rel="noreferrer">Last work order</a>}</div>
 <button type="button" disabled={!!p} onClick={()=>set({plan:x,base:plans})}>Update service</button></div>})}
 {!p&&<button type="button" onClick={()=>set({base:plans,plan:{id:crypto.randomUUID(),title:"",months:6,date:"",miles:null,baseline:null,current:null,active:true,order:null}})}>Add recurring service</button>}
 {p&&draft&&<form onSubmit={async e=>{e.preventDefault();if(await send({op:"plans",rig:rig.id,base:draft.base,plans:[...draft.base.filter(x=>x.id!==p.id),p]}))set(null)}}>
 <p>Use the last completed service. The first date or mileage limit reached flags the rig for attention. Update mileage manually or select a completed order after service.</p>
 <label>Service name<input maxLength={100} required value={p.title} onChange={e=>change({title:e.target.value})}/></label>
 <label>Completed vehicle order<select value={p.order||""} onChange={e=>{const o=completed.find(x=>x.id===e.target.value);change(o?{order:String(o.id),date:String(o.repair_date),baseline:o.odometer==null?null:Number(o.odometer),current:o.odometer==null?null:Number(o.odometer)}:{order:null})}}><option value="">Enter manually</option>{completed.map(o=><option key={String(o.id)} value={String(o.id)}>{o.repair_date} · {o.summary}</option>)}</select></label>
 <div className="sf-grid"><label>Last serviced<input type="date" max={today} required value={p.date} onChange={e=>change({date:e.target.value,order:null})}/></label>
 <label>Repeat every (months)<input type="number" min={1} max={600} required value={p.months||""} onChange={e=>change({months:Number(e.target.value)})}/></label>
 {([["miles","Repeat every (miles, optional)"],["baseline","Odometer at service"],["current","Current odometer"]] as const).map(([key,label])=><label key={key}>{label}<input type="number" min={key==="miles"?1:key==="current"?p.baseline||0:0} required={key==="baseline"&&!!p.miles} value={p[key]??""} onChange={e=>change({[key]:e.target.value?Number(e.target.value):null})}/></label>)}</div>
 <label>Tracking<select value={p.active?"active":"paused"} onChange={e=>change({active:e.target.value==="active"})}><option value="active">Active</option><option value="paused">Paused</option></select></label>
 <div className="sf-row"><button disabled={busy}>Save schedule</button><button type="button" disabled={busy} onClick={()=>set(null)}>Cancel</button></div>
 </form>}{message&&<p role="status">{message}</p>}</details>
}

export function RigIdentifiers({id,base}:{id:string;base:Record<string,string>}){
 const [draft,set]=useState<{base:Record<string,string>;refs:Record<string,string>}|null>(null)
 const {send,busy,message}=useRigAction()
 useUnsavedWork(!!draft,busy)
 return <details className="sf-board sf-card"><summary>Vehicle identifiers · {Object.keys(base).length} saved</summary>
 <p>Optional cross-references for search and reporting. Dispatch connections and the permanent apparatus key are unchanged.</p>
 <div className="sf-grid">{Object.entries(references).map(([k,label])=><label key={k}>{label}<input maxLength={160} value={(draft?.refs||base)[k]||""} onChange={e=>set({base:draft?.base||base,refs:{...(draft?.refs||base),[k]:e.target.value}})}/></label>)}</div>
 <div className="sf-row"><button type="button" disabled={busy||!draft} onClick={async()=>{if(draft&&await send({op:"references",rig:id,base:draft.base,refs:Object.fromEntries(Object.entries(draft.refs).filter(([,val])=>val.trim()))}))set(null)}}>Save identifiers</button>
 {draft&&<button type="button" disabled={busy} onClick={()=>set(null)}>Discard changes</button>}
 <PrintLabel path={"apparatus="+id} label={(draft?.refs||base).unit||id}/></div>
 <p role="status">{message}</p></details>
}
function label(x:Row){return [x.name,x.asset_number,x.serial_number,x.compartment_label].filter(Boolean).join(" · ")}
export function RigTools({rig,data}:{rig:string;data:RigData}){
 const [op,mode]=useState("move"),[to,target]=useState(rig),[first,pick]=useState(""),[second,other]=useState("")
 const [bays,map]=useState<Record<string,string>>({}),[q,search]=useState("")
 const {send,busy,message}=useRigAction()
 const gear=data.equipment.filter(e=>!e.retired_at)
 const source=gear.filter(e=>e.apparatus_id===rig&&(op==="copy"||e.equipment_category!=="vehicle")),selected=source.find(x=>x.id===first)
 const dest=data.compartments.filter(b=>b.apparatus_id===to)
 const list=source.filter(e=>!e.parent_equipment_id&&label(e).toLowerCase().includes(q.toLowerCase())&&(op!=="swap"||e.item_type==="individual"&&e.quantity_required===1))
 const matches=gear.filter(e=>e.equipment_category!=="vehicle"&&e.apparatus_id===to&&first!==e.id&&!e.parent_equipment_id&&e.item_type==="individual"&&e.quantity_required===1&&e.equipment_category===selected?.equipment_category&&e.scba_asset_kind===selected?.scba_asset_kind&&e.response_type===selected?.response_type)
 const partner=matches.find(e=>e.id===second)
 const rows=op==="move"?onTruck(source,first):op==="swap"?[...(selected?[selected]:[]),...(partner?[partner]:[])]:source
 const groups=data.compartments.filter(b=>b.apparatus_id===rig&&rows.some(e=>e.compartment_id===b.id))
 const moves=mapMoves(rows,bays)
 if(op==="swap"&&selected&&partner){moves[first].bay=field(partner,"compartment_id");moves[second].bay=field(selected,"compartment_id")}
 const ready=to&&(op==="copy"||rows.length>0&&(op==="swap"?selected&&partner&&selected.compartment_id!==partner.compartment_id:Object.values(moves).every(m=>m.bay&&m.bay!==m.from)))
 const name=(id:string)=>field(data.apparatus.find(x=>x.id===id),"name")
 const clear=()=>{pick("");other("");map({});search("")}
 const title=op==="copy"?"Copy setup":op==="swap"?"Swap items":op==="move"?"Move equipment":"Transfer inventory"
 useUnsavedWork(!!first||!!Object.keys(bays).length,busy)
 return <details className="sf-board sf-card"><summary>Move, swap, transfer or copy setup</summary>
 <div className="sf-tabs">{[["move","Move equipment"],["swap","Swap two items"],["transfer","Transfer to reserve"],["copy","Copy setup"]].map(([key,text])=><button type="button" key={key} aria-pressed={op===key} disabled={busy} onClick={()=>{if(key!==op&&confirmLeavingWork()){mode(key);clear();target(key==="transfer"||key==="copy"?"":rig)}}}>{text}</button>)}</div>
 <fieldset disabled={busy}><label>From {name(rig)} to<select value={to} onChange={e=>{target(e.target.value);other("");map({})}}><option value="">Choose destination</option>{data.apparatus.filter(a=>a.id!==rig||op==="move"||op==="swap").map(a=><option key={String(a.id)} value={String(a.id)}>{a.name}</option>)}</select></label>
 {(op==="move"||op==="swap")&&<><label>Find equipment<input type="search" value={q} onChange={e=>{search(e.target.value);pick("");map({});other("")}}/></label>
 <label>Item on {name(rig)}<select value={first} onChange={e=>{pick(e.target.value);map({});other("")}}><option value="">Choose item</option>{list.map(x=><option key={String(x.id)} value={String(x.id)}>{label(x)}</option>)}</select></label></>}
 {op==="swap"&&selected&&<label>Compatible item on {name(to)}<select value={second} onChange={e=>other(e.target.value)}><option value="">Choose item</option>{matches.map(x=><option key={String(x.id)} value={String(x.id)}>{label(x)}</option>)}</select></label>}
 {op==="copy"?<p>Choose a new, empty apparatus. Copies compartment layout, item names, checklist settings and inactive check schedules. Review the out-of-service equipment and assign actual assets before use. No serials, photos, service history, stock or due dates carry over.</p>:<>
 {op==="transfer"&&<p>Move all active equipment except vehicle check lines, including bags and their contents. Choose the destination for each compartment. Existing equipment stays on the reserve. Neither rig changes service status.</p>}
 {op==="move"&&selected&&<div className="sf-card" draggable onDragStart={e=>e.dataTransfer.setData("text/plain",first)}>Drag or select below · {label(selected)} {rows.length>1&&"with "+(rows.length-1)+" contents"}</div>}
 {op!=="swap"&&to&&groups.map(b=><label key={String(b.id)}>{b.label} · {rows.filter(e=>e.compartment_id===b.id).length} records<select value={bays[String(b.id)]||""} onChange={e=>map({...bays,[String(b.id)]:e.target.value})}><option value="">Choose destination compartment</option>{dest.filter(d=>d.id!==b.id).map(d=><option key={String(d.id)} value={String(d.id)}>{d.label}</option>)}</select></label>)}
 {op==="move"&&selected&&<div className="sf-tabs">{dest.filter(d=>d.id!==selected.compartment_id).map(d=>{
 const choose=()=>map({[String(selected.compartment_id)]:String(d.id)})
 return <button key={String(d.id)} type="button" aria-pressed={bays[String(selected.compartment_id)]===d.id} onClick={choose} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData("text/plain")===first)choose()}}>{d.label}</button>
 })}</div>}
 </>}
 <details><summary>Review {rows.length} equipment records</summary>{rows.map(x=><p key={String(x.id)}>{label(x)} → {op==="copy"?"New record":data.compartments.find(b=>b.id===moves[String(x.id)].bay)?.label||"Unassigned"}</p>)}</details>
 <button type="button" disabled={!ready} onClick={async()=>{if(ready&&window.confirm(title+" · "+rows.length+" equipment records · "+name(rig)+" → "+name(to)+"? Confirm the locations and check assignments.")&&await send({op,rig,to,moves,...(op==="swap"?{first,second}:{})}))clear()}}>{title}</button></fieldset>
 <p role="status">{message}</p></details>
}
