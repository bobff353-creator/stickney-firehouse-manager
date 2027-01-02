"use client"
import {useEffect,useMemo,useState,useSyncExternalStore} from "react"
import {readingRecovery,readingVersion,type Numeric,type Vehicle} from "./inventory-reading-recovery"
import {type RigData,type Row,field,plansFor,nextService} from "./rig-workspace-model"
import {equipmentServiceSchedules,serviceToday} from "./inventory-service-schedule"
export function ReadingRecovery({scope,items,numeric,vehicle,dirty,restore}:{
 scope:string;items:Row[];numeric:Numeric;vehicle:Vehicle;dirty:boolean;restore:(n:Numeric,v:Vehicle)=>void
}){
 const recovery=useMemo(()=>readingRecovery(scope),[scope])
 const {saved,failed}=useSyncExternalStore(recovery.subscribe,recovery.snapshot,recovery.snapshot)
 useEffect(()=>recovery.sync(items,numeric,vehicle,dirty),[recovery,items,numeric,vehicle,dirty])
 if(failed&&dirty)return <p role="alert">Tab recovery unavailable. Keep this tab open until readings are saved.</p>
 if(dirty)return <small>Unsaved readings kept in this tab. Save each entry to share it with the crew.</small>
 if(!saved)return null
 const valid=items.filter(i=>saved.versions[String(i.id)]===readingVersion(i))
 return <div className="sf-card"><p>Unsent readings in this tab · {valid.length} unchanged items available. Changed entries are excluded.</p>
 <button type="button" disabled={!valid.length} onClick={()=>{
   const n:Numeric={},v:Vehicle={}
   for(const item of valid){
    const id=String(item.id)
    if(typeof saved.numeric[id]==="string")n[id]=saved.numeric[id]
    if(typeof saved.vehicle[id]?.value==="string"&&typeof saved.vehicle[id]?.comments==="string")v[id]=saved.vehicle[id]
   }
   recovery.discard();restore(n,v)
 }}>Recover for review</button> <button type="button" onClick={recovery.discard}>Discard draft</button></div>
}
function subscribeConnectivity(notify:()=>void){
 window.addEventListener("offline",notify)
 window.addEventListener("online",notify)
 return ()=>{window.removeEventListener("offline",notify);window.removeEventListener("online",notify)}
}
export function Connectivity(){
 const offline=useSyncExternalStore(subscribeConnectivity,()=>!navigator.onLine,()=>false)
 return offline?<p role="alert" className="ops-error">Offline · Showing the last received records. Keep this tab open. Reconnect and confirm each save before leaving.</p>:null
}
export function Reminders({data}:{data:RigData}){
 const [days,lead]=useState(30),[kind,choose]=useState("all")
 const today=serviceToday()
 const names=new Map(data.apparatus.map(a=>[a.id,field(a,"name")]))
 const rig=(item:Row)=>names.get(item.apparatus_id)??""
 const entries=[
 ...data.stock.filter(l=>l.lot_id&&Number(l.quantity_on_hand)>0).map(l=>["Stock",l.lot_id,l.expires_at,l.name+" · "+l.lot_number]),
 ...data.equipment.flatMap(e=>[["Expiration",e.id,e.expiration_date,rig(e)+" · "+e.name],["Hydro",e.id,e.hydro_due_date,rig(e)+" · "+e.name]]),
 ...equipmentServiceSchedules(data.equipment,today).map(({item,due})=>["Service",item.id,due,rig(item)+" · "+item.name]),
 ...data.apparatus.flatMap(a=>plansFor(a).filter(p=>p.active).map(p=>["Service",p.id,nextService(p,today).date,a.name+" · "+p.title])),
 ...data.workOrders.map(o=>["Service",o.id,o.next_service_due_date,rig(o)+" · "+o.summary])
 ].filter(([k,,d])=>(kind==="all"||k===kind)&&typeof d==="string"&&/^\d{4}-\d\d-\d\d$/.test(d)&&d>=today)
 function download(){
   const stamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z")
   const events=entries.flatMap(([k,id,d,label])=>["BEGIN:VEVENT","UID:"+k+"-"+id+"@stickney","DTSTAMP:"+stamp,"DTSTART;VALUE=DATE:"+String(d).replaceAll("-",""),"SUMMARY:"+k+" · "+String(label).replace(/[\r\n]/g," ").replace(/([,;\\])/g,"\\$1"),"BEGIN:VALARM","ACTION:DISPLAY","DESCRIPTION:Apparatus reminder","TRIGGER:-P"+days+"D","END:VALARM","END:VEVENT"])
   const blob=new Blob([["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Stickney//Inventory//EN",...events,"END:VCALENDAR",""].join("\r\n")],{type:"text/calendar"})
   const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="Stickney-reminders.ics";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 return <details className="sf-card"><summary>Optional calendar reminders</summary>
 <p>Import a one-time file into an approved calendar. It includes names and lot numbers. Alerts depend on calendar settings. Re-export after changes.</p>
 <div className="sf-row"><label>Reminder<select value={kind} onChange={e=>choose(e.target.value)}><option value="all">All dates</option>{["Stock","Expiration","Hydro","Service"].map(k=><option key={k}>{k}</option>)}</select></label>
 <label>Days before<select value={days} onChange={e=>lead(Number(e.target.value))}>{[1,7,14,30,60,90].map(d=><option key={d}>{d}</option>)}</select></label>
 <button type="button" onClick={download} disabled={!entries.length}>Download {entries.length} upcoming dates</button></div></details>
}