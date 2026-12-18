import React from 'react';
import {createRoot} from 'react-dom/client';
import Inventory from '../../app/inventory-live';
import {inventoryWorkspaceView} from '../../app/inventory-workspace-model';
import '../../app/globals.css';
import '../../app/mobile-usability.css';
import '../../app/portal-usability.css';
import '../../app/admin-usability.css';
import '../../app/inventory/inventory.css';
import '../../app/inventory/usability.css';
import '../../app/inventory/air-systems.css';
import '../../app/inventory/service-schedule.css';
import '../../app/suite-theme.css';
import '../../app/workflow-usability.css';
import '../../app/inventory/bento.css';
import '../../app/inventory/layout-fit.css';
import '../../app/readability.css';
import '../../app/inventory/readability.css';
import '../../app/inventory/rig-checks.css';
import '../../app/inventory/watchline-admin.css';
import '../../app/inventory/watchline-workspace.css';
import '../../app/inventory/apparatus-admin.css';
import { chicagoCalendarDate } from '../../app/lib/fleet-projections';

const rig={id:'fixture-engine',name:'Preview Engine',asset_type:'engine',status:'in_service'};
const location={id:'fixture-cabinet',apparatus_id:rig.id,label:'Driver side · rear equipment cabinet',side:'driver',sort_order:1};
const item={id:'fixture-radio',apparatus_id:rig.id,compartment_id:location.id,compartment_label:location.label,name:'Portable radio with spare battery and charging cable',quantity_required:2,check_types:['daily','inventory'],equipment_category:'equipment',response_type:'pass_fail',service_status:'in_service',barcode:'PREVIEW-ONLY',manufacturer:'Test',model:'Fixture',item_order:1};
Object.assign(item,{item_type:'individual',parent_equipment_id:null,updated_at:'2026-11-23T00:00:00Z'});
const equipment=[item,{...item,id:'fixture-mileage',name:'Current mileage / odometer',response_type:'mileage',quantity_required:1,item_order:0}];
Object.assign(equipment[0],{last_serviced_date:chicagoCalendarDate(Date.now()-40*86400000),service_interval_months:1,service_reminder_months:0});
const checkParam=new URL(window.location.href).searchParams.get('check')||'';
const checkKind=(['weekly','inventory','air_pack'].includes(checkParam)?checkParam:'daily') as 'daily'|'weekly'|'inventory'|'air_pack';
const checks=[{id:'fixture-check',apparatus_id:rig.id,apparatus_name:rig.name,check_type:checkKind,status:'in_progress',started_at:new Date().toISOString(),started_by:'Preview crew'}];
const data={configured:true,apparatus:[rig,{...rig,id:'fixture-ambulance',name:'Preview Ambulance',asset_type:'ambulance'}],compartments:[location],equipment,retiredEquipment:[],checks,checkItems:equipment.map(e=>({...e,id:`result-${e.id}`,equipment_id:e.id,equipment_name:e.name,check_id:checks[0].id,result:'pending'})),exceptions:[],workOrders:[],workOrderDocuments:[],inspectionSchedules:[{id:'fixture-schedule',apparatus_id:rig.id,apparatus_name:rig.name,check_type:'daily',day_of_week:new Date(`${chicagoCalendarDate(Date.now())}T12:00:00Z`).getUTCDay(),start_time:'06:00',end_time:'12:00',active:true,require_officer_signoff:true}],stock:[],restockRequests:[],locationChanges:[],scbaTemplates:[{id:'fixture-scba',apparatus_id:rig.id,active:true,pack_positions:['Officer seat','Rear seat'],include_rit:true,spare_bottle_count:1}],scbaEntries:[] as Array<Record<string,string|number|boolean|null>>};
if(new URL(window.location.href).searchParams.has('scale')){
 for(let i=0;i<12;i++){
  const place={...location,id:'fixture-location-'+i,label:'Fixture compartment '+(i+1),sort_order:i+2};data.compartments.push(place);
  for(let n=0;n<14;n++){
   const e={...item,id:`fixture-item-${i}-${n}`,name:`Fixture item ${i+1}-${n+1}`,compartment_id:place.id,compartment_label:place.label,item_order:n,check_types:['daily','weekly','inventory']};data.equipment.push(e);
   data.checkItems.push({...e,id:'result-'+e.id,equipment_id:e.id,equipment_name:e.name,check_id:checks[0].id,result:'pending'});
  }
 }
}
if(checkKind==='air_pack')data.scbaEntries.push(...['pack','rit','spare'].map((section,i)=>({id:'fixture-air-'+i,check_id:checks[0].id,section,label:['Officer seat','RIT bag','Spare bottle'][i],result:'pending',sort_order:i})));
if(new URL(window.location.href).searchParams.has('container')){
 const box={...item,id:'fixture-box',name:'Fictional Tool Box',quantity_required:1};Object.assign(box,{item_type:'toolbox',parent_equipment_id:null,updated_at:'2026-11-23T00:00:00Z'});data.equipment.push(box);
 Object.assign(data.equipment[0],{parent_equipment_id:box.id});
 data.checkItems.push({...box,id:'result-box',equipment_id:box.id,equipment_name:box.name,check_id:checks[0].id,result:'pending'});
 Object.assign(data.equipment[1],{parent_equipment_id:box.id});
}
let writes=0;
if(new URL(window.location.href).searchParams.has('drugpreview')){const schema={version:1,title:'Fictional medication preview',mode:'medication',expectedQuantity:2,location:'Fictional medication bag'};Object.assign(data.equipment[0],{check_types:['drug'],response_type:'medication',drug_schema:schema});Object.assign(data.checkItems[0],{drug_schema:JSON.stringify(schema)});}
if(new URL(window.location.href).searchParams.has('filters')){
 const rear={...location,id:'fixture-rear',label:'Rear compartment'};data.compartments.push(rear);
 const bag={...item,id:'fixture-bag',name:'Fictional Rear Kit',compartment_id:rear.id,compartment_label:rear.label,item_type:'kit',parent_equipment_id:null,check_types:['weekly','inventory']};
 const tool={...item,id:'fixture-rear-tool',name:'Fictional rear tool',compartment_id:rear.id,compartment_label:rear.label,parent_equipment_id:bag.id,check_types:['weekly','inventory']};
 data.equipment.push(bag,tool);
 data.inspectionSchedules.push({...data.inspectionSchedules[0],id:'fixture-weekly-schedule',check_type:'weekly'});
}
const pendingReads:Array<()=>void>=[];
const audit={data,permissionMode:'ok',permissionRequests:0,emptySave:false,requests:[] as string[],requestTimes:[] as {url:string;at:number}[],holdReads:false,activeReads:0,maxReads:0,releaseReads(){pendingReads.splice(0).forEach(resolve=>resolve());},errors:[] as string[],permissions:null as string[]|null};
Object.assign(window,{inventoryAudit:audit});
window.fetch=async(input,init)=>{
 const url=String(input); if(!url.startsWith('/api/'))throw Error('Fixture blocks external fetch');
 audit.requests.push(url);
 audit.requestTimes.push({url,at:performance.now()});
 if(init?.method==='POST'){
  const body=JSON.parse(String(init.body)); writes++;document.getElementById('audit-writes')!.textContent=`Test writes: ${writes} · ${body.action}`;
  if((document.getElementById('fail-save') as HTMLInputElement).checked){(document.getElementById('fail-save') as HTMLInputElement).checked=false;return Response.json({error:'Simulated save failure. Your edits were not saved.'},{status:503});}
  if(body.action==='update_vehicle_service_profile'){
    const target=data.apparatus.find(r=>r.id===body.apparatusId);
    if(!target)return Response.json({error:'Fixture apparatus not found'},{status:404});
    const fields=['oilSpecification','oilCapacity','transmissionFluidSpecification','coolantSpecification','frontTireSize','rearTireSize','tirePressureNotes','fuelCapacity','batterySpecification','filterPartNumbers','maintenanceSchedule','ownerManualUrl','serviceManualUrl','partsCatalogUrl','preferredVendor','orderingNotes'];
    Object.assign(target,Object.fromEntries(fields.map(key=>[key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase()),String(body[key]??'')])));
    Object.assign(target,{updated_at:new Date().toISOString(),service_profile_verified_at:body.verifyServiceProfile===true?new Date().toISOString():null});
    Object.assign(audit,{lastServiceSave:body});
    return Response.json({apparatus:target});
  }
  if(body.action==='manage_container_item'){
   const target=data.equipment.find(e=>e.id===body.equipmentId)!;Object.assign(target,body.operation==='edit'?{name:body.name,quantity_required:body.quantityRequired}:{parent_equipment_id:body.operation==='add'?body.containerId:null});Object.assign(target,{updated_at:new Date().toISOString()});return Response.json({equipment:target});
  }
  if(body.action==='create_equipment'){
   const target={...item,id:'fixture-created-'+writes,name:body.name,quantity_required:body.quantityRequired||1};Object.assign(target,{parent_equipment_id:body.parentEquipmentId||null,item_type:body.itemType||'individual',updated_at:new Date().toISOString()});data.equipment.push(target);return Response.json({equipment:target});
  }
  if(body.action==='delete_equipment'){
   const target=data.equipment.find(e=>e.id===body.equipmentId)!;Object.assign(target,{retired_at:new Date().toISOString(),service_status:'retired'});return Response.json({deleted:target.id});
  }
  if(body.action==='record_scba_entry'){const target=data.scbaEntries.find(e=>e.id===body.entryId)!;Object.assign(target,{harness_number:body.harnessNumber,cylinder_number:body.cylinderNumber,psi:body.psi,result:body.result,notes:body.notes,checked_at:new Date().toISOString(),checked_by:'Preview crew'});return Response.json({scbaEntry:target});}
  if(body.action==='update_equipment'){const target=data.equipment.find(e=>e.id===body.equipmentId)!;Object.assign(target,{name:body.name,quantity_required:Number(body.quantityRequired),check_types:body.checkTypes,response_type:body.responseType,barcode:body.barcode});return Response.json({ok:true});}
  if(body.action==='record_check_item'){if(audit.emptySave){audit.emptySave=false;return Response.json({checkItems:[]});}const target=data.checkItems.find(e=>e.id===body.checkItemId)!;Object.assign(target,{result:body.result,numeric_reading:body.numericReading,checked_at:new Date().toISOString(),checked_by:'Preview member'});return Response.json({checkItems:[target]});}
  if(body.action==='complete_check'){Object.assign(data.checks[0],{status:'completed',review_status:'pending',completed_at:new Date().toISOString()});return Response.json({ok:true});}
  if(body.action==='create_work_order'){
    if(!body.apparatusId||!body.summary)return Response.json({error:'Rig and summary required'},{status:400});
    (data.workOrders as object[]).push({id:'fixture-work-'+writes,apparatus_id:body.apparatusId,apparatus_name:data.apparatus.find(r=>r.id===body.apparatusId)?.name,status:'new',priority:body.priority,summary:body.summary,details:body.details,opened_at:new Date().toISOString(),service_type:body.serviceType});
    return Response.json({ok:true,workOrder:{id:'fixture-work-'+writes}});
  }
  if(body.action==='close_work_order'){
    const order=(data.workOrders as Array<{id:string}>).find(r=>r.id===body.workOrderId);
    if(!order||!body.repairDate||!body.resolutionNotes)return Response.json({error:'Work and completion details required'},{status:400});
    Object.assign(order,{status:'closed',repair_date:body.repairDate,resolution_notes:body.resolutionNotes,next_service_due_date:body.nextServiceDueDate,repair_cost:body.repairCost});
    return Response.json({ok:true});
  }
  if(body.action==='create_notice'){
    if(!body.notes||!body.apparatusId)return Response.json({error:'Fixture details required'},{status:400});
    (data.workOrders as object[]).push({id:'fixture-repair-'+writes,apparatus_id:body.apparatusId,apparatus_name:rig.name,status:'open',priority:body.priority,summary:body.notes,notes:body.notes,created_at:new Date().toISOString(),assigned_employee_names:body.assignedEmployeeNames});
    return Response.json({ok:true});
  }
  return Response.json({error:'This fixture does not save that action.'},{status:409});
 }
 if(url.startsWith('/api/operations/history')) {
  const checkId=new URL(url,window.location.origin).searchParams.get('check');
  if(checkId){const check=data.checks.find(row=>row.id===checkId);return check?Response.json({check,items:data.checkItems.filter(row=>row.check_id===checkId)}):Response.json({error:'Fictional report not found'},{status:404});}
  return Response.json({reports:data.checks.filter(row=>row.status==='completed'),nextCursor:null});
 }
 if(url.startsWith('/api/operations')){
  const readCounter=document.getElementById('audit-reads');if(readCounter)readCounter.textContent=String(Number(readCounter.textContent||0)+1);
  audit.activeReads++;audit.maxReads=Math.max(audit.maxReads,audit.activeReads);
  try{if(audit.holdReads)await new Promise<void>((resolve,reject)=>{pendingReads.push(resolve);init?.signal?.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true});});return Response.json(data);}
  finally{audit.activeReads--;}
 }
 if(url.startsWith('/api/digital-twin'))return Response.json({...data,photos:[],hotspots:[]});
 if(url.startsWith('/api/suite-context'))return Response.json({configured:true,department:{id:'fixture',name:'Preview department'},apparatus:data.apparatus.map(r=>({...r,unit_name:r.name,unit_type:r.asset_type,call_sign:r.name})),events:[]});
 if(url.startsWith('/api/dashboard'))return Response.json({viewer:{employeeId:'fixture-member'}});
 if(url.startsWith('/api/permissions')){
  audit.permissionRequests++;
  if(audit.permissionMode==='timeout')throw new DOMException('signal timed out','TimeoutError');
  if(audit.permissionMode==='denied')return Response.json({error:'Inventory access was removed.'},{status:403});
  return Response.json({viewerPermissions:audit.permissions??['dashboard.view','documents.view','field_preplans.view','scheduling.view','payroll.view_own','inventory.view','inventory.check',...(admin?['operations_board.view','employees.manage','settings.manage','inventory.repairs.manage','inventory.setup.manage']:[])],identity:'fixture:member',confirmation:{required:false,version:null,exempt:false},employees:[{id:'fixture-member',name:'Preview member'}]});
 }
 return Response.json({error:'Unknown fixture request'},{status:404});
};
window.addEventListener('error',e=>{audit.errors.push(e.message);const target=document.getElementById('audit-errors');if(target)target.textContent+=e.message;});
window.addEventListener('unhandledrejection',e=>{audit.errors.push(String(e.reason));const target=document.getElementById('audit-errors');if(target)target.textContent+=String(e.reason);});
const admin=new URLSearchParams(window.location.search).get('role')!=='member';
const startInCheck=new URLSearchParams(window.location.search).has('check');
createRoot(document.getElementById('root')!).render(<><aside style={{padding:8,background:'#fff4be',font:'12px Arial'}}>Fictional audit only · <span id="audit-writes">Test writes: 0</span> · Inventory reads: <span id="audit-reads">0</span><label><input id="fail-save" type="checkbox"/>Fail next save</label><span id="audit-errors"/></aside><Inventory initialView={inventoryWorkspaceView(new URLSearchParams(window.location.search).get("view"))} initialEquipmentId={new URL(window.location.href).searchParams.get("equipment")||""} departmentId="fixture" departmentName="Preview department" initialApparatusId={startInCheck?rig.id:''} initialCheckType={startInCheck?checkKind:''} permissions={admin?['inventory.check','inventory.repairs.manage','inventory.setup.manage']:['inventory.check']}/></>);
