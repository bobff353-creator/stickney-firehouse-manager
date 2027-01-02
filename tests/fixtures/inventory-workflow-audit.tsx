/* eslint-disable @typescript-eslint/no-explicit-any */
// Browser-only fictional workflow harness. No credentials or production fetches.
// Mock transport proves UI behavior; database guarantees are tested separately in
// inventory-atomic-results.test.mjs against the actual SQL functions.
import React from 'react';
import {createRoot} from 'react-dom/client';
import Inventory from '../../app/inventory-live';
import { inventoryWorkspaceView } from '../../app/inventory-workspace-model';
import InventoryOperations from '../../app/inventory-operations';
import {drugErrors,drugIssues,drugSchema,drugSummary} from '../../app/inventory-drug-model';
import {airCheckLines} from '../../app/inventory-air-checks';

import '../../app/globals.css';
import '../../app/mobile-usability.css';
import '../../app/portal-usability.css';
import '../../app/admin-usability.css';
import '../../app/workflow-usability.css';
import '../../app/home-bento.css';
import '../../app/operations-bento.css';
import '../../app/respond-bento.css';
import '../../app/daily-log-bento.css';
import '../../app/scheduler-bento.css';
import '../../app/preplans/bento.css';
import '../../app/road-closures-bento.css';
import '../../app/remaining-bento.css';
import '../../app/portal-contrast.css';
import '../../app/payroll-administration.css';
import '../../app/portal-search.css';
import '../../app/connected-work.css';
import '../../app/daily-log-contrast.css';
import '../../app/operational-programs.css';
import '../../app/portal-layout.css';
import '../../app/inventory/./inventory.css';
import '../../app/inventory/./usability.css';
import '../../app/inventory/./air-systems.css';
import '../../app/inventory/./service-schedule.css';
import '../../app/inventory/../suite-theme.css';
import '../../app/inventory/./bento.css';
import '../../app/inventory/layout-fit.css';
import '../../app/readability.css';
import '../../app/inventory/readability.css';
import '../../app/inventory/rig-checks.css';
import '../../app/inventory/watchline-admin.css';
import '../../app/inventory/watchline-workspace.css';
import '../../app/inventory/apparatus-admin.css';

if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw Error('Local fixtures only');
const performanceAudit = new URLSearchParams(location.search).has('performance');
const containerAudit = new URLSearchParams(location.search).has('containers');
const compartmentAudit = new URLSearchParams(location.search).has('compartments');
const key=containerAudit ? 'fictional-container-audit-v1' : performanceAudit ? 'fictional-inventory-performance-v1' : 'fictional-inventory-workflow-v2';
const rig={id:'fixture-engine',name:'TEST ONLY Engine',asset_type:'engine',status:'in_service'};
const cabinet={id:'fixture-cabinet',apparatus_id:rig.id,label:'Driver side cabinet',side:'driver',sort_order:1};
const base={apparatus_id:rig.id,compartment_id:cabinet.id,compartment_label:cabinet.label,quantity_required:1,check_types:['daily','weekly','inventory'],equipment_category:'equipment',response_type:'pass_fail',service_status:'in_service',updated_at:'2026-09-17T12:00:00Z'};
const equipment=[
 {...base,id:'fixture-mileage',name:'TEST Odometer',response_type:'mileage',item_order:0},
 {...base,id:'fixture-radio',name:'TEST Portable radio',barcode:'TEST-RADIO',item_order:1},
 {...base,id:'fixture-light',name:'TEST Hand light',compartment_label:'Rear compartment',item_order:2},
 {...base,id:'fixture-pack',name:'TEST Air pack',asset_number:'TEST-PACK-001',equipment_category:'air_pack',scba_asset_kind:'pack',scba_check_slot:'pack:Officer seat',check_types:['air_pack']},
 {...base,id:'fixture-bottle',name:'TEST Spare cylinder',asset_number:'TEST-BOTTLE-001',equipment_category:'air_pack',scba_asset_kind:'bottle',scba_check_slot:'spare:Spare #1',check_types:['air_pack'],hydro_test_date:'2025-01-01',hydro_due_date:'2030-01-01'},
];
const template={id:'fixture-template',apparatus_id:rig.id,active:true,pack_positions:['Officer seat'],include_rit:true,spare_bottle_count:1};
const initial={configured:true,apparatus:[rig,{...rig,id:'fixture-ambulance',name:'TEST ONLY Ambulance',asset_type:'ambulance'}],compartments:[cabinet],equipment,retiredEquipment:[],checks:[],checkItems:[],exceptions:[],workOrders:[],workOrderDocuments:[],inspectionSchedules:[],stock:[{id:'fixture-stock',name:'TEST Gloves',unit:'boxes',par_level:5,reorder_point:2,lot_id:'fixture-lot',quantity_on_hand:2,lot_number:'TEST-LOT'}],restockRequests:[],locationChanges:[],scbaTemplates:[template],scbaEntries:[],photos:[],hotspots:[]};
const recheckQuery=new URLSearchParams(location.search);
const recheckKind=recheckQuery.get("recheck") as "daily"|"weekly"|"air_pack"|"drug"|null;
const drugAudit = new URLSearchParams(location.search).has('drug-check');
const data:any=JSON.parse(sessionStorage.getItem(key)||JSON.stringify(initial));
if (recheckKind==="daily" && !data.checks.length) data.equipment.push({...base,id:recheckQuery.get("target"),name:"Tank level",quantity_required:1,response_type:"equipment_readings",check_fields:["fill_level"],check_types:["daily"]});
if (recheckKind && recheckQuery.get("resume") && !data.checks.length){
  const id=recheckQuery.get("resume"),equipment_id=recheckQuery.get("target");
  data.checks.push({id,apparatus_id:rig.id,check_type:recheckKind,status:"in_progress",started_at:new Date().toISOString()});
  if (recheckKind==="air_pack") data.scbaEntries.push({id:"fixture-seat",equipment_id,check_id:id,section:"pack",label:"Officer seat",result:"pass",harness_number:"TEST-A",cylinder_number:"TEST-B",psi:4000});
  else {
    const drug=recheckKind==="drug";
    const name=drug?"Practice medication":"Work light";
    data.equipment.push({...base,id:equipment_id,name,check_types:[recheckKind]});
    data.checkItems.push({...base,id:"fixture-open",check_id:id,equipment_id,equipment_name:name,result:drug?"failed":"damaged",
      ...(drug?{drug_schema:JSON.stringify({version:1,title:name,location:"Cabinet",mode:"medication",expectedQuantity:2}),drug_response:JSON.stringify({count:"1",expirations:["2000-01-01"]})}:{})});
    data.checkItems.push({...base,id:"fixture-pending",check_id:id,equipment_id:"fixture-radio",equipment_name:"Unrelated equipment",result:"pending"});
  }
}
if (drugAudit && !data.checks.length) {
  const check={id:'fixture-drug',apparatus_id:rig.id,check_type:'drug',status:'in_progress',started_at:new Date().toISOString(),started_by:'Fixture'};
  data.checks.push(check);
  for (const [index,quantity] of [1,2,1].entries()) {
    const name='Demo medication '+(index+1)+' - verify quantity and expiration';
    const location='Training engine · Medication - Jump Bag';
    const entry={...base,id:'fixture-med-'+index,compartment_label:location,name,quantity_required:quantity,check_types:['drug'],response_type:'medication',item_order:index};
    data.equipment.push(entry);
    data.checkItems.push({...entry,id:'fixture-drug-'+index,check_id:check.id,equipment_id:entry.id,equipment_name:name,result:'pending',
      drug_schema:JSON.stringify({version:1,title:name,location,mode:'medication',expectedQuantity:quantity})});
  }
}
if (compartmentAudit && !data.compartments.some((row:any) => row.id === "fixture-empty")) {
 data.compartments.push({...cabinet, id:"fixture-empty", label:"Empty shelf"});
 data.compartments.push({...cabinet, id:"fixture-sibling", label:"Rear compartment"});
 data.equipment.find((item:any) => item.id==="fixture-light").compartment_id = "fixture-sibling";
 data.compartments.push({ ...cabinet, id: 'fixture-ambulance-cabinet', apparatus_id: 'fixture-ambulance', label: 'Ambulance supply cabinet' });
}
if(recheckQuery.has("popup")){
 for(let n=0;n<24;n++) data.equipment.push({...base,id:"sample-"+n,name:"Sample tool "+n,check_types:[]});
}
if(containerAudit && !data.equipment.some((item:any)=>item.id==='fixture-toolbox')){
 data.compartments.push({...cabinet,id:'fixture-rear',label:'Rear compartment'});
 data.equipment.push({...base,id:'fixture-toolbox',name:'TEST Tool box',item_type:'toolbox'},{...base,id:'fixture-ems-bag',name:'TEST EMS bag',item_type:'bag'});
 for(let n=0;n<35;n++)data.equipment.push({...base,id:`fixture-loose-${n}`,name:`TEST Loose tool ${String(n).padStart(2,'0')}`,item_type:'individual',barcode:`TOOL-${n}`,serial_number:`SER-${n}`,manufacturer:'Fictional tools',model:'Rescue'});
 for(let n=0;n<14;n++)data.equipment.push({...base,id:`fixture-contained-${n}`,name:`TEST Box tool ${String(n).padStart(2,'0')}`,item_type:'individual',parent_equipment_id:'fixture-toolbox'});
 data.equipment.push({...base,id:'fixture-scissors',name:'TEST Scissors',item_type:'individual',parent_equipment_id:'fixture-ems-bag'},{...base,id:'fixture-rear-hammer',name:'TEST Rear hammer',item_type:'individual',compartment_id:'fixture-rear',compartment_label:'Rear compartment'});
 data.checks.push({id:'fixture-saved-history',apparatus_id:rig.id,check_type:'inventory',status:'approved'});
 data.checkItems.push({id:'fixture-history-item',check_id:'fixture-saved-history',equipment_id:'fixture-loose-0',equipment_name:'Original saved name',result:'pass'});
}
if (!data.stock.some((row:any)=>row.lot_id==='fixture-lot-2')) data.stock.push({...data.stock[0],lot_id:'fixture-lot-2',lot_number:'TEST-LOT-2',quantity_on_hand:3,location_id:'TEST cabinet B',expires_at:'2020-01-01'});
const admin=new URLSearchParams(location.search).get('role')!=='member';
if (recheckQuery.has('daily-sections') && !data.equipment.some((item:any) => item.id === 'fixture-saw')) {
 Object.assign(data.equipment[0], { compartment_label: 'Vehicle' });
 data.equipment.push({...base,id:'fixture-pump',name:'TEST Primer',compartment_label:'Pump / Booster Tank'},
  {...base,id:'fixture-saw',name:'TEST Saw',check_types:['inventory']});
}
const phoneJourney = new URLSearchParams(location.search).has('phone-journey');
if (phoneJourney) {
 data.viewer = { scope: 'fixture:member' };
 data.inspectionSchedules = Array.from({length:7}, (_,day) => ({
  id:`fixture-phone-daily-${day}`, apparatus_id:rig.id, check_type:'daily',
  day_of_week:day, active:true, start_time:'06:00', end_time:'12:00',
 }));
 data.stock.forEach((lot:any) => { lot.expires_at='2099-01-01'; });
}
if (new URLSearchParams(location.search).has('due-overview')) {
 data.apparatus.find((item: any) => item.id === rig.id).station = 'Fictional Station';
 data.workOrders.push(
  {id:'fixture-open-rig-repair',apparatus_id:rig.id,summary:'Fictional open engine repair',status:'in_progress'},
  {id:'fixture-closed-rig-repair',apparatus_id:rig.id,summary:'Fictional closed engine repair',status:'closed'},
 );
 data.checks.push(
  {id:'fixture-partial-check',apparatus_id:rig.id,check_type:'daily',status:'in_progress',started_at:new Date().toISOString()},
  {id:'fixture-today-report',apparatus_id:rig.id,apparatus_name:rig.name,check_type:'inventory',status:'completed',review_status:'pending',completed_at:new Date().toISOString()},
 );
 data.checkItems.push(
  {id:'fixture-partial-saved',check_id:'fixture-partial-check',equipment_id:'fixture-radio',equipment_name:'TEST Portable radio',result:'pass'},
  {id:'fixture-partial-pending',check_id:'fixture-partial-check',equipment_id:'fixture-light',equipment_name:'TEST Hand light',result:'pending'},
  {id:'fixture-report-item',check_id:'fixture-today-report',equipment_id:'fixture-radio',equipment_name:'TEST Portable radio',result:'pass'},
 );
}
if (new URLSearchParams(location.search).has('compact-review')) {
 data.inspectionSchedules=Array.from({length:7},(_,day)=>({id:`fixture-daily-${day}`,apparatus_id:rig.id,check_type:'daily',day_of_week:day,active:true,start_time:'06:00',end_time:'12:00'}));
 data.checks=[{id:'fixture-current-daily',apparatus_id:rig.id,apparatus_name:rig.name,check_type:'daily',status:'in_progress',started_at:new Date().toISOString(),started_by:'Fictional crew'}];
 data.checkItems=data.equipment.filter((item:any)=>item.check_types.includes('daily')).map((item:any)=>({id:`fixture-result-${item.id}`,check_id:'fixture-current-daily',equipment_id:item.id,equipment_name:item.name,result:'pending'}));
 if(!new URLSearchParams(location.search).has('workspace-review'))data.stock.forEach((lot:any)=>{lot.expires_at='2099-01-01';});
}
if (new URLSearchParams(location.search).has('workspace-review')) {
 data.workOrders = [
  { id:'preview-open',apparatus_id:rig.id,apparatus_name:rig.name,status:'open',priority:'high',summary:'TEST broken scene light',details:'Fictional repair for filter verification',opened_at:'2026-09-29T12:00:00Z',assigned_employee_ids:['fixture-member'],assigned_employee_names:['Fictional crew'] },
  { id:'preview-parts',apparatus_id:'fixture-ambulance',apparatus_name:'TEST ONLY Ambulance',status:'waiting_parts',priority:'routine',summary:'TEST replacement tires',opened_at:'2026-09-29T12:00:00Z' },
  { id:'preview-completed',apparatus_id:rig.id,apparatus_name:rig.name,status:'closed',priority:'routine',summary:'TEST completed pump service',repair_date:'2026-09-28',repair_cost:125,resolution_notes:'Fictional completed maintenance',opened_at:'2026-09-28T12:00:00Z' },
 ];
 Object.assign(data.equipment.find((item:any)=>item.id==='fixture-radio'), {service_status:'out_of_service'});
 Object.assign(data.equipment.find((item:any)=>item.id==='fixture-light'), {last_serviced_date:'2020-01-01',service_interval_months:12,service_reminder_months:1});
 Object.assign(data.stock[0], {location_id:'TEST Engine',expires_at:'2099-01-01'});
 if (!data.stock.some((row:any)=>row.id==='fixture-tape')) data.stock.push({id:'fixture-tape',name:'TEST Tape',unit:'rolls',par_level:10,reorder_point:2,lot_id:'fixture-tape-lot',quantity_on_hand:1,lot_number:'TEST-TAPE',location_id:'TEST Engine'});
}
if(containerAudit&&new URLSearchParams(location.search).has('readings')){const row=data.equipment.find((row:any)=>row.id==='fixture-box-tool-0')||data.equipment.find((row:any)=>row.name==='TEST Box tool 00');if(row){row.quantity_required=2;row.response_type='equipment_readings';row.check_fields=['expiration_date','psi','fill_level'];}}
let writes=0;
let reads=0, confirmations=0, applications=0, revision=1, nextReadStatus=200;
const refreshFixture=()=>window.dispatchEvent(new Event('firehouse:inventory-refresh'));
const receiveRecords=(records:unknown)=>{
  if(records) applications++;
  const output=document.getElementById('audit-applications');
  if(output) output.textContent=`Applied packets: ${applications} · ${records?'available':'unavailable'}`;
};
const stamp=()=>new Date().toISOString();
const persist=()=>sessionStorage.setItem(key,JSON.stringify(data));
const bad=(error:string,status=400)=>Response.json({error},{status});
const ok=(value:object={ok:true})=>{persist();return Response.json(value);};
const alertDefaults:Record<string,{version:number;rule:unknown}>={};
window.fetch=async(input,init)=>{
 const url=String(input);
 if(!url.startsWith('/api/'))throw Error('External fetch blocked by local inventory audit');
 if(url==='/api/check-alerts'&&init?.method!=='POST')return ok({defaults:alertDefaults,groups:[
   {id:'10000000-0000-4000-8000-000000000001',name:'Fixture group',assigned:2,eligible:1,names:['Practice member']},
   {id:'10000000-0000-4000-8000-000000000002',name:'Practice fleet',assigned:5,eligible:0,names:null},
   {id:'10000000-0000-4000-8000-000000000003',name:'Practice empty',assigned:0,eligible:0,names:null}
 ]});
 if(init?.method==='POST'){
  if((document.getElementById('slow-save') as HTMLInputElement).checked) await new Promise(resolve=>setTimeout(resolve,2500));
  const fail=document.getElementById('fail-save') as HTMLInputElement;
  if(fail.checked){fail.checked=false;return bad('Simulated save failure. Your edits were not saved.',503);}
  if(init.body instanceof FormData) {
   if(url==='/api/operations/documents'&&admin){
    const order=data.workOrders.find((row:any)=>row.id===(init.body as FormData).get('workOrderId'));
    if(!order||!init.body.get('note')||!(init.body.get("file") instanceof File))return bad('Choose a work order, file and label.');
    const doc={id:init.body.get("uploadId"),work_order_id:order.id,document_type:init.body.get("documentType"),note:init.body.get("note"),original_filename:(init.body.get("file") as File).name};
    data.workOrderDocuments??=[];
    if(!data.workOrderDocuments.some((row:any)=>row.id===doc.id))data.workOrderDocuments.push(doc);
    return ok({document:doc});
   }
   if(!phoneJourney || url!=='/api/operations/evidence')return bad('Photo storage is not simulated by this workflow fixture.');
   const itemId=init.body.get('checkItemId');
   const item=data.checkItems.find((row:any)=>row.id===itemId);
   const photo=init.body.get('photo');
   if(!item || !(photo instanceof File) || !photo.size)return bad('Attach evidence to a saved check item');
   return ok({photo:{id:`fixture-photo-${item.id}`}});
  }
  const b=JSON.parse(String(init.body));
  document.getElementById('audit-writes')!.textContent=`Test writes: ${++writes} · ${b.action}`;
  if (b.action === 'create_apparatus' && compartmentAudit && url === '/api/digital-twin') {
   if (!admin || !b.id || !b.name || !b.assetType || b.departmentId) return bad("Invalid unit",403);
   const unit = {id:b.id,name:b.name,asset_type:b.assetType,status:'in_service'};
   data.apparatus.push(unit); persist(); return ok({apparatus:unit});
  }
  if (b.action === 'create_supply_location') {
   if (!admin || !b.name || b.departmentId) return bad("Invalid location",403);
   data.supplyLocations = [...new Set([...(data.supplyLocations || []), b.name])];
   persist(); return ok({location:{id:"fixture-location",name:b.name}});
  }
  if(url==='/api/check-alerts'){
   if(!admin||b.version!==(alertDefaults[b.scope]?.version||0))return bad('Stale or unauthorized',409);
   alertDefaults[b.scope]={version:b.version+1,rule:b.rule};
   return ok({version:b.version+1});
  }
  if(b.action==='report_problem' && url==='/api/operations'){
   const apparatus=data.apparatus.find((r:any)=>r.id===b.apparatusId);
   const subject=(b.equipmentId&&data.equipment.find((r:any)=>r.id===b.equipmentId&&r.apparatus_id===b.apparatusId))||
     (b.stockItemId&&data.stock.find((r:any)=>r.id===b.stockItemId))||apparatus;
   if(!apparatus||!subject||!b.operationId||!b.notes)return bad('Select a rig and enter a problem.');
   const workOrderId='fixture-report-'+b.operationId;
   if(!data.workOrders.some((r:any)=>r.id===workOrderId))data.workOrders.push({id:workOrderId,apparatus_id:b.apparatusId,apparatus_name:apparatus.name,summary:subject.name+' · Crew report',details:b.notes,priority:b.priority,status:'new'});
   return ok({requestId:b.operationId,workOrderId});
  }
  if(url.startsWith('/api/operations/drugs')){
   const item=data.checkItems.find((row:any)=>row.id===b.id),schema=drugSchema(item?.drug_schema);
   if(!item||!schema)return bad('No saved reading format');
   if(Number(item.drug_response_version||0)!==b.version)return bad('Another crew member saved',409);
   const today='2026-11-24',errors=drugErrors(schema,b.response,today,b.complete);
   if(errors.length)return bad(errors.join(' '));
   if(drugIssues(schema,b.response,today).length)return bad('Evidence is not simulated by this fixture');
   Object.assign(item,{drug_response:JSON.stringify(b.response),drug_response_version:b.version+1,result:b.complete?'pass':'pending',notes:drugSummary(schema,b.response),checked_at:b.complete?stamp():null,checked_by:b.complete?'Fictional crew':null});
   return ok({saved:true,checkItems:[item]});
  }
  if(b.action==='kit_pouch'&&containerAudit){
   const kit=data.equipment.find((row:any)=>row.id===b.containerId);
   if(!admin||!kit||kit.updated_at!==b.expectedUpdatedAt)return bad('Refresh the kit.',409);
   kit.kit_pouches=(kit.kit_pouches||[]).filter((p:any)=>p.id!==b.pouchId);
   if(b.operation!=='remove')kit.kit_pouches.push({id:b.pouchId,name:b.name});
   kit.updated_at=stamp();persist();return ok({equipment:kit});
  }
  if(b.action==='manage_container_item'){

   const item=data.equipment.find((row:any)=>row.id===b.equipmentId),parent=data.equipment.find((row:any)=>row.id===b.containerId);
   if(!admin||!item||!parent)return bad('No editable item',403);
   if(item.updated_at!==b.expectedUpdatedAt)return bad('This item changed. Refresh contents.',409);
   if(b.operation==='edit'){item.equipment_group=b.equipmentGroup;item.name=b.name;item.quantity_required=b.quantityRequired;if(b.responseType)item.response_type=b.responseType;if(b.requiredFields)item.check_fields=b.requiredFields;if(b.expirationDate!==undefined)item.expiration_date=b.expirationDate||null;}
   else {if(b.operation==='add'&&item.compartment_id!==parent.compartment_id)return bad('Different compartment');item.parent_equipment_id=b.operation==='add'?parent.id:null;}
   item.kit_pouch_id=b.operation==='remove'?null:b.pouchId;
   if(b.batches){item.supply_batches=b.batches;item.item_type='consumable';}
   item.updated_at=stamp();persist();return ok({equipment:item});
  }
  if(b.action==='create_equipment'&&(containerAudit||compartmentAudit)){
   const destination=data.compartments.find((row:any)=>row.id===b.compartmentId);
   if(compartmentAudit&&!destination)return bad("Missing location",400);
   if(!admin)return bad('Administrator only',403);
   const previous=data.equipment.find((item:any)=>item.id===b.createAttemptId);
   if(previous)return previous.name===b.name&&previous.quantity_required===b.quantityRequired?ok({equipment:previous,replayed:true}):bad('Create request details changed',409);
   const item={...base,...(compartmentAudit?{compartment_id:destination.id,compartment_label:destination.label,apparatus_id:destination.apparatus_id}:{}),equipment_group:b.equipmentGroup,kit_pouch_id:b.pouchId,supply_batches:b.batches,id:b.createAttemptId||crypto.randomUUID(),name:b.name,quantity_required:b.quantityRequired,expiration_date:b.expirationDate||null,item_type:b.itemType,parent_equipment_id:b.parentEquipmentId,check_types:b.checkTypes,response_type:b.responseType||'pass_fail',check_fields:b.requiredFields||[],updated_at:stamp()};data.equipment.push(item);persist();
   const lose=document.getElementById('lose-create') as HTMLInputElement|null;if(lose?.checked){lose.checked=false;return bad('Simulated lost confirmation after saving',503);}
   return ok({equipment:item});
  }
  if(b.action==='start_check'){
   let check=data.checks.find((c:any)=>c.apparatus_id===b.apparatusId&&c.check_type===b.checkType&&c.status==='in_progress');
   if(check)return ok({checkId:check.id,resumed:true});
   const items=data.equipment.filter((e:any)=>e.apparatus_id===b.apparatusId&&e.check_types.includes(b.checkType));
   if(!items.length)return bad('No configured items');
   check={id:crypto.randomUUID(),apparatus_id:b.apparatusId,apparatus_name:rig.name,check_type:b.checkType,status:'in_progress',started_at:stamp(),started_by:'Fictional crew'};
   data.checks.unshift(check);
   if(b.checkType==='air_pack') data.scbaEntries.push(...airCheckLines(template,data.equipment,b.apparatusId).map(line=>({...line,id:crypto.randomUUID(),check_id:check.id,result:'pending'})));
   else data.checkItems.push(...items.map((e:any)=>({...e,id:crypto.randomUUID(),equipment_id:e.id,equipment_name:e.name,check_id:check.id,result:'pending',drug_schema:e.response_type==='equipment_readings'?JSON.stringify({version:1,title:e.name,mode:e.response_type,expectedQuantity:e.quantity_required,location:e.compartment_label,requiredFields:e.check_fields}):null})));
   return ok({checkId:check.id,resumed:false});
  }
  if(b.action==='record_check_item'||b.action==='bulk_record_check_items'){
   const ids=b.checkItemIds||[b.checkItemId],items=data.checkItems.filter((i:any)=>ids.includes(i.id));
   if(!items.length||items.some((i:any)=>data.checks.find((c:any)=>c.id===i.check_id)?.status!=='in_progress'))return bad('No editable check items');
   if(items.some((i:any)=>['numeric','mileage','quantity'].includes(i.response_type))&&(b.numericReading==null||Number(b.numericReading)<0))return bad('Enter a nonnegative reading');
   if(b.result==='failed'){
    const item=items[0];
    if(!phoneJourney || b.evidencePhotoId!==`fixture-photo-${item.id}` || !b.notes)return bad('Issue needs notes and a confirmed evidence photo.');
    const repairId=`fixture-repair-${item.id}`;
    const noticeId=`fixture-notice-${item.id}`;
    if(!data.exceptions.some((notice:any)=>notice.id===noticeId))data.exceptions.push({id:noticeId,check_item_id:item.id});
    if(!data.workOrders.some((repair:any)=>repair.id===repairId))data.workOrders.push({id:repairId,apparatus_id:rig.id,equipment_id:item.equipment_id,summary:b.notes,status:'open',linked_exception_id:noticeId});
   }
   items.forEach((i:any)=>Object.assign(i,{result:b.result||'pass',numeric_reading:b.numericReading,notes:b.notes||null,checked_at:stamp(),checked_by:'Fictional crew'}));
   return ok({saved:true,checkItems:items});
  }
  if(b.action==='record_scba_entry'){
   const entry=data.scbaEntries.find((e:any)=>e.id===b.entryId);
   if(!entry||data.checks.find((c:any)=>c.id===entry.check_id)?.status!=='in_progress')return bad('No editable air check');
   if(b.issueKind!=='missing'&&b.result!=='not_applicable'&&(!b.cylinderNumber||(entry.section==='pack'&&!b.harnessNumber)||b.psi==null||Number(b.psi)<0||Number(b.psi)>6000))return bad('Record required IDs and PSI');
   if(b.result==='failed'&&!b.notes)return bad('Describe the failure');
   Object.assign(entry,{harness_number:b.result==='not_applicable'?null:b.harnessNumber||null,cylinder_number:b.result==='not_applicable'?null:b.cylinderNumber||null,psi:b.result==='not_applicable'||b.issueKind==='missing'?null:Number(b.psi),issue_kind:b.issueKind||null,result:b.result,notes:b.notes||null,checked_at:stamp(),checked_by:'Fictional crew'});
   return ok({scbaEntry:entry});
  }
  if(b.action==='complete_check'){
   const check=data.checks.find((c:any)=>c.id===b.checkId);
   const items=(check?.check_type==='air_pack'?data.scbaEntries:data.checkItems).filter((i:any)=>i.check_id===b.checkId);
   if(!check||!items.length||items.some((i:any)=>i.result==='pending'))return bad('Finish every item before submitting');
   Object.assign(check,{status:'completed',review_status:'pending',completed_at:stamp(),completed_by:'Fictional crew'});
   return ok({checkId:check.id,completed:true});
  }
  if(b.action==='review_check'){
   if(!admin)return bad('Administrator required',403);
   if(b.decision==='changes_requested'&&!b.reviewNotes)return bad('Enter a review note');
   const check=data.checks.find((c:any)=>c.id===b.checkId&&c.status==='completed');
   if(!check)return bad('No completed check');
   Object.assign(check,{review_status:b.decision,review_notes:b.reviewNotes,reviewed_at:stamp()});return ok();
  }
  if(b.action==='update_air_alert'){
   const item=data.equipment.find((e:any)=>e.id===b.equipmentId&&e.scba_asset_kind);
   if(!admin||!item||b.expectedUpdatedAt!==item.updated_at)return bad('Reload air equipment',409);
   Object.assign(item,{check_alert:b.checkAlert,updated_at:stamp()});return ok({equipment:item});
  }
  if(b.action==='update_equipment'){
   const item=data.equipment.find((e:any)=>e.id===b.equipmentId);
   if(!admin||!item)return bad('No editable equipment',403);
   Object.assign(item,{name:b.name,equipment_group:b.equipmentGroup,quantity_required:Number(b.quantityRequired),daily_setup:b.dailySetup,check_types:b.checkTypes,response_type:b.responseType,check_fields:b.requiredFields,check_alert:b.checkAlert,barcode:b.barcode,updated_at:stamp()});return ok({equipment:item});
  }
  if(b.action==='create_notice'||b.action==='create_work_order'){
   data.workOrders.push({id:crypto.randomUUID(),apparatus_id:b.apparatusId,apparatus_name:rig.name,equipment_id:b.equipmentId,status:'open',priority:b.priority,summary:b.summary||b.notes,details:b.details||b.notes,created_at:stamp(),opened_at:stamp(),opened_by:'Fictional crew',repair_cost:0,labor_hours:0,service_type:b.serviceType||'repair',assigned_employee_names:b.assignedEmployeeNames});return ok();
  }
  if(b.action==='update_work_order_status'||b.action==='close_work_order'){
   const item=data.workOrders.find((i:any)=>i.id===b.workOrderId);if(!item)return bad('Unknown repair');
   Object.assign(item,{status:b.status||'closed'});
   if(b.action==='close_work_order')Object.assign(item,{resolution_notes:b.resolutionNotes,closed_at:stamp(),repair_date:b.repairDate,repair_cost:Number(b.repairCost||0),labor_hours:Number(b.laborHours||0),performed_by:b.performedBy,service_type:b.serviceType,vendor:b.vendor,invoice_number:b.invoiceNumber,parts_used:b.partsUsed,odometer:b.odometer});return ok();
  }
  if(b.action==='adjust_stock'){
   const item=data.stock.find((i:any)=>i.lot_id===b.lotId);if(!item||item.quantity_on_hand+b.delta<0)return bad('Invalid stock quantity');item.quantity_on_hand+=b.delta;return ok();
  }
  if(b.action==='request_restock'){
   const stock=data.stock.find((row:any)=>row.id===b.stockItemId);if(!stock)return bad('Unknown supply');
   data.restockRequests.push({id:crypto.randomUUID(),stock_item_id:b.stockItemId,stock_item_name:stock.name,unit:stock.unit,quantity:b.quantity,reason:b.reason,transaction_type:'restock_requested',performed_at:stamp()});return ok();
  }
  if(b.action==='approve_restock'||b.action==='fulfill_restock'){
   const request=data.restockRequests.find((r:any)=>r.id===b.requestId);if(!admin||!request)return bad('No editable request');
   request.transaction_type=b.action==='approve_restock'?'restock_approved':'restock_fulfilled';return ok();
  }
  return bad(`Unimplemented fixture action: ${b.action}`,409);
 }
 if(url.startsWith('/api/operations')&&performanceAudit){
  reads++;
  const version=`fictional-${revision}-${writes}`;
  const status=nextReadStatus;nextReadStatus=200;
  const unchanged=status===200&&new Headers(init?.headers).get('x-content-revision')===version;
  if(unchanged) confirmations++;
  document.getElementById('audit-reads')!.textContent=`Reads: ${reads} · Unchanged confirmations: ${confirmations}`;
  if(status!==200)return bad('Simulated read failure',status);
  return unchanged?new Response(null,{status:204,headers:{'x-content-revision':version}}):Response.json(data,{headers:{'x-content-revision':version}});
 }
 if(url.startsWith('/api/operations/history?')){
  const checkId=new URL(url,location.origin).searchParams.get('check');
  const reports=data.checks.filter((c:any)=>c.status==='completed').map((check:any)=>{
   const items=data.checkItems.filter((item:any)=>item.check_id===check.id);
   return {...check,item_count:items.length,passed_count:items.filter((item:any)=>item.result==='pass').length,issue_count:items.filter((item:any)=>['failed','missing','damaged'].includes(item.result)).length};
  });
  if(!checkId)return Response.json({reports,nextCursor:null});
  const check=reports.find((c:any)=>c.id===checkId);
  return check?Response.json({check,items:data.checkItems.filter((i:any)=>i.check_id===checkId),scbaEntries:[],relatedNotices:[]}):bad('Report not found',404);
 }
 if(url.startsWith('/api/digital-twin')){
  const apparatusId = new URL(url, location.origin).searchParams.get('apparatusId');
  if (compartmentAudit && apparatusId) await new Promise(resolve => setTimeout(resolve, 450));
  if (recheckQuery.has("popup") && apparatusId===rig.id) return Response.json({
   photos:[{id:"mock",apparatus_id:rig.id,view_key:"rear",door_state:"closed",approval_status:"approved"}],
   hotspots:[{id:"marker",photo_view_id:"mock",compartment_id:"fixture-sibling",x_basis_points:5000,y_basis_points:5000,label:"Rear"}]
  });
  return Response.json({ configured: true, apparatus: data.apparatus, compartments: data.compartments.filter((item:any) => item.apparatus_id === apparatusId), photos: [], hotspots: [] });
 }
 if(url.startsWith('/api/operations'))return Response.json(data);
 if(url.startsWith('/api/suite-context'))return Response.json({configured:true,department:{id:'fixture',name:'FICTIONAL TEST DEPARTMENT'},apparatus:data.apparatus.map((r:any)=>({...r,unit_name:r.name,unit_type:r.asset_type,call_sign:r.name})),events:[]});
 if(url.startsWith('/api/dashboard'))return Response.json({viewer:{employeeId:'fixture-member'}});
 if(url.startsWith('/api/permissions'))return Response.json({viewerPermissions:['inventory.view','inventory.check',...(admin?['inventory.repairs.manage','inventory.setup.manage']:[])],identity:'fixture:member',confirmation:{required:false,version:null,exempt:false},employees:[{id:'fixture-member',name:'Fictional crew'}]});
 return bad('Unknown fixture endpoint',404);
};
const reportError=(message:string)=>{const target=document.getElementById('audit-errors');if(target)target.textContent+=message;};
window.addEventListener('error',e=>reportError(e.message));
window.addEventListener('unhandledrejection',e=>reportError(String(e.reason)));
createRoot(document.getElementById('root')!).render(<><aside style={{padding:8,background:'#fff4be',color:'#172b3b',font:'14px Arial'}}>FICTIONAL LOCAL TEST ONLY · no real inspections saved<br/><span id="audit-writes">Test writes: 0</span><label><input id="fail-save" type="checkbox"/>Fail next save</label><label><input id="slow-save" type="checkbox"/>Slow saves</label><button onClick={()=>{sessionStorage.removeItem(key);location.reload();}}>Reset fictional test records</button><span id="audit-errors" role="alert"/>
{containerAudit&&<label><input id="lose-create" type="checkbox"/>Lose create confirmation after saving</label>}
{performanceAudit&&<div><output id="audit-reads">Reads: 0</output><br/><output id="audit-applications">Applied packets: 0</output><br/>
<button onClick={refreshFixture}>Background refresh test</button>
<button onClick={()=>{revision++;data.equipment[1].name=`TEST Portable radio revision ${revision}`;refreshFixture();}}>Change saved fixture</button>
<button onClick={()=>{nextReadStatus=503;refreshFixture();}}>Fail next refresh test</button>
<button onClick={()=>{nextReadStatus=403;refreshFixture();}}>Deny next refresh test</button></div>}
</aside>{performanceAudit?<main className="inventory-app-shell inventory-portal-refresh"><section className="page"><InventoryOperations view="check" initialApparatusId={rig.id} initialCheckType="daily" onSetup={()=>{}} canCheck canSetup canManageRepairs onRecords={receiveRecords}/></section></main>:<Inventory initialApparatusId={drugAudit||recheckKind?rig.id:undefined} initialCheckType={drugAudit?"drug":recheckQuery.has("check")&&recheckKind?recheckKind:undefined} initialResumeId={drugAudit?"fixture-drug":recheckQuery.get("resume")||undefined} departmentId="fixture" departmentName="FICTIONAL TEST DEPARTMENT" initialView={inventoryWorkspaceView(new URLSearchParams(location.search).get("view"))} initialEquipmentId={new URLSearchParams(location.search).get('equipment')||''} permissions={admin?['inventory.check','inventory.repairs.manage','inventory.setup.manage']:['inventory.check']}/>}</>);
