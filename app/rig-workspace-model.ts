import {addServiceMonths,serviceToday} from "./inventory-service-schedule.ts"
import {rigQueue,rigReportsSavedToday,otherRigChecks,type CheckType} from "./inventory-rig-queue.ts"
import {assetAttention} from "./inventory-asset-attention.ts"
import {openRepair} from "./inventory-workspace-filters.ts"
export type Row=Record<string,string|number|boolean|string[]|null>
export type RigData=Parameters<typeof rigQueue>[0]&{compartments:Row[];workOrders:Row[];exceptions:Row[];locationChanges:Row[];stock:Row[]}
export const field=(x:Row|undefined,k:string)=>String(x?.[k]??"")
export const references={fleet:"Fleet number",unit:"Unit number",department:"Department vehicle ID",api:"API apparatus ID",neris:"NERIS apparatus ID",nerisType:"NERIS apparatus type",cad:"CAD designation",dispatch:"Dispatch unit",nfirs:"NFIRS apparatus ID",nfirsType:"NFIRS apparatus type",nfirsUse:"NFIRS primary use",samsara:"Samsara ID",associated:"Associated unit user"}
export function rigMatches(r:Row,query:string){
 return [r.name,r.station,r.asset_type,r.status,r.manufacturer,r.model,r.year,r.cad_unit_id,r.call_sign,...Object.values(r.rig_references||{})].join(" ").toLowerCase().includes(query.trim().toLowerCase())
}
export type Plan={id:string;title:string;date:string;months:number;miles:number|null;baseline:number|null;current:number|null;active:boolean;order:string|null}
export function plansFor(rig:Row){return Array.isArray(rig.service_plans)?rig.service_plans as unknown as Plan[]:[]}
export function nextService(p:Plan,today=serviceToday()){
 const date=addServiceMonths(p.date,p.months)
 const miles=p.miles&&p.baseline!==null?p.baseline+p.miles:null
 const due=p.active&&(today>=date||!!(miles&&p.current!==null&&p.current>=miles))
 return {date,miles,due}
}
export function board(data:RigData,rig:Row,now=new Date()){
 const id=field(rig,"id"),q=rigQueue(data,id,now),reports=rigReportsSavedToday(data.checks,id,now)
 const jobs=[...q.due,...q.unfinished]
 const extra=otherRigChecks(data,id,now).filter(j=>!jobs.some(x=>x.type===j.type)&&!reports.some(r=>r.type===j.type))
 const orders=data.workOrders.filter(r=>r.apparatus_id===id),open=orders.filter(openRepair),verify=orders.filter(x=>x.verification==="pending")
 const defects=data.exceptions.filter(e=>e.apparatus_id===id&&!open.some(o=>o.linked_exception_id===e.id))
 const gear=data.equipment.filter(e=>e.apparatus_id===id&&!e.retired_at)
 const alerts=gear.flatMap(item=>{const reasons=assetAttention(item,now.getTime(),false);return reasons.length?[{item,reasons}]:[]})
 const moves=data.locationChanges.filter(m=>m.status==="approved"&&(m.proposed_apparatus_id===id||m.from_apparatus_id===id))
 const recentChecks=data.checks.filter(x=>x.apparatus_id===id&&x.status==='completed')
 const service=plansFor(rig).filter(p=>nextService(p,serviceToday(now)).due)
 return {service,recentChecks,id,rig,jobs,extra,reports,orders,open,verify,defects,alerts,gear,moves,exempt:q.exempt,total:service.length+jobs.length+open.length+verify.length+defects.length+alerts.length}
}
export function onTruck(rows:Row[],root:string){
 if(!root)return []
 const selected=new Set([root])
 let more=true
 while(more){more=false;for(const item of rows)if(selected.has(field(item,"parent_equipment_id"))&&!selected.has(field(item,"id"))){selected.add(field(item,"id"));more=true}}
 return rows.filter(x=>selected.has(field(x,"id")))
}
export function mapMoves(rows:Row[],bays:Record<string,string>):Record<string,{version:Row[string];from:Row[string];bay:string|null}>{
 return Object.fromEntries(rows.map(x=>[String(x.id),{version:x.updated_at,from:x.compartment_id,bay:bays[field(x,"compartment_id")]||null}]))
}
export function repeats(orders:Row[],order:Row){
 const label=field(order,"summary").toLowerCase().trim()
 return orders.filter(x=>x.id!==order.id&&x.status!=="cancelled"&&((order.equipment_id&&x.equipment_id===order.equipment_id)||(!order.equipment_id&&label&&x.apparatus_id===order.apparatus_id&&field(x,"summary").toLowerCase().trim()===label))).length
}