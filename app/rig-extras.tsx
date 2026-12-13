"use client"
import {useEffect,useRef,useState} from "react"
import {type RigData,type Row,field,plansFor,nextService} from "./rig-workspace-model"
import {equipmentServiceSchedules,serviceToday} from "./inventory-service-schedule"
type Numeric=Record<string,string>
type Vehicle=Record<string,{value:string;comments:string}>
type Snapshot={at:number;versions:Numeric;numeric:Numeric;vehicle:Vehicle}
function version(item:Row){return JSON.stringify([item.id,item.equipment_id,item.checked_at,item.result,item.numeric_reading,item.notes,item.response_type])}
export function ReadingRecovery({scope,items,numeric,vehicle,dirty,restore}:{
 scope:string;items:Row[];numeric:Numeric;vehicle:Vehicle;dirty:boolean;restore:(n:Numeric,v:Vehicle)=>void
}){
 const key="sf-readings-v1:"+scope
 const [saved,set]=useState<Snapshot|null>(null),[failed,fail]=useState(false)
 const seen=useRef(false),versions=useRef<Numeric>({})
 useEffect(()=>{
   if(seen.current)return
   seen.current=true
   try{
     const draft=JSON.parse(sessionStorage.getItem(key)||"null")
     if(draft&&Date.now()-draft.at<86400000&&draft.versions&&draft.numeric&&draft.vehicle)set(draft)
     else sessionStorage.removeItem(key)
   }catch{fail(true)}
 },[key])
 useEffect(()=>{
   if(!dirty)return
   const snap:Snapshot={at:Date.now(),versions:{},numeric:{},vehicle:{}}
   for(const item of items){
     const id=String(item.id)
     if(numeric[id]===undefined&&!vehicle[id])continue
     const v=versions.current[id]??=version(item)
     snap.versions[id]=v
     if(numeric[id]!==undefined)snap.numeric[id]=numeric[id]
     if(vehicle[id])snap.vehicle[id]=vehicle[id]
   }
   try{sessionStorage.setItem(key,JSON.stringify(snap))}catch{fail(true)}
 },[dirty,key,items,numeric,vehicle])
 const wasDirty=useRef(false)
 useEffect(()=>{
  if(wasDirty.current&&!dirty){try{sessionStorage.removeItem(key)}catch{fail(true)}versions.current={};set(null)}
  wasDirty.current=dirty
 },[dirty,key])
 function discard(){set(null);try{sessionStorage.removeItem(key)}catch{fail(true)}}
 if(failed&&dirty)return <p role="alert">Tab recovery unavailable. Keep this tab open until readings are saved.</p>
 if(dirty)return <small>Unsaved readings kept in this tab. Save each entry to share it with the crew.</small>
 if(!saved)return null
 const valid=items.filter(i=>saved.versions[String(i.id)]===version(i))
 return <div className="sf-card"><p>Unsent readings in this tab · {valid.length} unchanged items available. Changed entries are excluded.</p>
 <button type="button" disabled={!valid.length} onClick={()=>{
   const n:Numeric={},v:Vehicle={}
   for(const item of valid){
    const id=String(item.id)
    if(typeof saved.numeric[id]==="string")n[id]=saved.numeric[id]
    if(typeof saved.vehicle[id]?.value==="string"&&typeof saved.vehicle[id]?.comments==="string")v[id]=saved.vehicle[id]
   }
   discard();restore(n,v)
 }}>Recover for review</button> <button type="button" onClick={discard}>Discard draft</button></div>
}
export function Connectivity(){
 const [offline,set]=useState(false)
 useEffect(()=>{const sync=()=>set(!navigator.onLine);sync();window.addEventListener("offline",sync);window.addEventListener("online",sync);return()=>{window.removeEventListener("offline",sync);window.removeEventListener("online",sync)}},[])
 return offline?<p role="alert" className="ops-error">Offline · Showing the last received records. Keep this tab open. Reconnect and confirm each save before leaving.</p>:null
}
export function Reminders({data}:{data:RigData}){
 const [days,lead]=useState(30),[kind,choose]=useState("all")
 const today=serviceToday(),rig=(item:Row)=>field(data.apparatus.find(a=>a.id===item.apparatus_id),"name")
 const entries=[
 ...data.stock.filter(l=>l.lot_id&&Number(l.quantity_on_hand)>0).map(l=>["Stock",l.lot_id,l.expires_at,l.name+" · "+l.lot_number]),
 ...data.equipment.flatMap(e=>[["Expiration",e.id,e.expiration_date,rig(e)+" · "+e.name],["Hydro",e.id,e.hydro_due_date,rig(e)+" · "+e.name]]),
 ...equipmentServiceSchedules(data.equipment).map(({item,due})=>["Service",item.id,due,rig(item)+" · "+item.name]),
 ...data.apparatus.flatMap(a=>plansFor(a).filter(p=>p.active).map(p=>["Service",p.id,nextService(p).date,a.name+" · "+p.title])),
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