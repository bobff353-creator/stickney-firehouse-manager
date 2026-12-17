import React from 'react';
import {createRoot} from 'react-dom/client';
import Workspace from '../../app/fire-inspections/workspace';
import {normalizeCode,type CodeEntry} from '../../app/fire-inspections/codes';
import {normalizeInspection,validateInspection,followUpRecord,emptyInspection,freshCheck,type InspectionRecord} from '../../app/fire-inspections/model';
import '../../app/globals.css';
import '../../app/remaining-bento.css';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('Local fixture only.');
let disconnected=false;
let records:InspectionRecord[]=JSON.parse(sessionStorage.getItem('inspection-fixture')||'[]'),fail=false;
let codes:CodeEntry[]=JSON.parse(sessionStorage.getItem('inspection-code-fixture')||'[]');
const properties=[{id:'fictional-property',name:'Fictional practice property',address:'100 Test Way',updatedAt:'baseline',latitude:41.8,longitude:-87.8,knoxBox:'Original fixture Knox',fdc:'Original fixture FDC',accessInfo:'Original fixture access',alarmSystem:'',sprinklerSystem:''}];
window.fetch=async(input,options)=>{
 if(disconnected)throw Error('Local fixture connection lost');
 if(String(input)==='/api/field-hydrants')return Response.json({hydrants:[{id:'fixture-hydrant',hydrantNumber:'FIXTURE-1',address:'Test street',latitude:41.8001,longitude:-87.8,serviceStatus:'in_service'}]});
 if(String(input)==='/api/fire-inspections/team')return Response.json({identities:[]});
 if(String(input)==='/api/fire-inspections/cases')return Response.json({targets:[],reports:[],actions:[],cases:[],files:[]});
 if(String(input)==='/api/fire-inspections/preplan'){const b=JSON.parse(String(options?.body));if(b.expectedUpdatedAt!==properties[0].updatedAt)return Response.json({error:'Fixture preplan changed'},{status:409});const r=records.find(r=>r.id===b.recordId);const receipt={recordId:b.recordId,version:b.version,propertyId:properties[0].id};if(b.mode==='review'){
  if(!r||b.fields||!Array.isArray(b.reviewFields))return Response.json({error:'Invalid review request'},{status:400});
  const notes=b.reviewFields.map((field:keyof typeof r.data.preplanObservations)=>({id:'test-'+field,planId:r.data.propertyId,address:r.data.address,text:r.data.preplanObservations[field],state:'unreviewed',priority:'note',revision:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),reviewNote:'',hasPhoto:false}));
  localStorage.setItem('fixture-notes',JSON.stringify(notes));
  return Response.json({saved:true,receipt:{...receipt,queuedAt:new Date().toISOString()}});
 }for(const key of b.fields)Object.assign(properties[0],{[key]:r?.data.preplanObservations[key as keyof typeof r.data.preplanObservations]});properties[0].updatedAt=new Date().toISOString();return Response.json({saved:true,receipt:{...receipt,appliedAt:properties[0].updatedAt}});}
 if(!String(input).startsWith('/api/fire-inspections'))return Response.json({error:'Unexpected fixture request'},{status:400});
 if(String(input).includes('/email'))return Response.json(String(input).includes('setup')?{configured:true,sender:'Fictional sender (local fixture)',domainStatus:'Local simulation only'}:{deliveries:[]});
 if(String(input).includes('/codes')&&options?.method==='POST'){const b=JSON.parse(String(options.body));try{const entry={...b,data:normalizeCode(b.data),version:b.version+1,updatedAt:new Date().toISOString(),updatedBy:'fictional@example.invalid'};codes=[entry,...codes.filter(c=>c.id!==entry.id)];sessionStorage.setItem('inspection-code-fixture',JSON.stringify(codes));return Response.json({entry,saved:true});}catch(e){return Response.json({error:String(e)},{status:400});}}
 if(options?.method==='POST'){
  if(fail){fail=false;return Response.json({error:'Simulated connection failure. Your draft is kept.'},{status:503});}
  const b=JSON.parse(String(options.body)),current=records.find(r=>r.id===b.id);
  if((current?.version??0)!==b.version)return Response.json({error:'Stale version'},{status:409});
  try{const data=normalizeInspection(b.data);validateInspection(b.kind,data);const record={...b,data,version:b.version+1,updatedAt:new Date().toISOString(),updatedBy:'fictional@example.invalid',createdAt:current?.createdAt||new Date().toISOString()};const followUps:InspectionRecord[]=[];if(data.status==='Completed')for(const[mode,date]of [['routine',data.repeatMonths?data.nextDueDate:''],['reinspection',data.followUpDate]]as const){if(date||(mode==='reinspection'&&data.reinspectionDecision==='Needs scheduling')){const child=followUpRecord(record,mode,date);if(!records.some(r=>r.id===child.id))followUps.push({...child,version:1,createdAt:record.createdAt,updatedAt:record.updatedAt,updatedBy:record.updatedBy});}}records=[record,...followUps,...records.filter(r=>r.id!==b.id)];sessionStorage.setItem('inspection-fixture',JSON.stringify(records));return Response.json({saved:true,record,followUps});}catch(e){return Response.json({error:String(e)},{status:400});}
 }
 if(String(input).includes('?history='))return Response.json({history:[]});
 return Response.json({departmentId:"fixture-department",viewerEmail:"fictional@example.invalid",records,properties,attachments:[],codes});
};
createRoot(document.getElementById('root')!).render(<><aside style={{padding:10,background:'#fff0cc',fontFamily:'system-ui'}}>Fictional local inspection test · no department writes <button onClick={()=>{disconnected=true;}}>Simulate lost connection</button><button onClick={()=>{disconnected=false;}}>Restore fixture connection</button><button onClick={()=>{const r=records[0];if(r){records=[{...r,version:r.version+1,data:{...r.data,notes:'A newer fictional server note'}},...records.slice(1)];sessionStorage.setItem('inspection-fixture',JSON.stringify(records));}}}>Simulate newer server version</button><button onClick={()=>{fail=true;}}>Fail next save</button><button onClick={()=>{const d=emptyInspection();d.title='test/inspection - report workflow';d.test=true;d.inspector='Fictional inspector';d.actualDate='2026-09-25';d.status='In progress';d.sections=['Custom'];d.checks=[{...freshCheck({id:'fictional-door',label:'Fictional doorway',section:'Custom',source:'Local software fixture'}),result:'Needs attention',location:'Fictional test entrance',observation:'Fictional obstruction for report testing.'}];const r={id:'fictional-ui-inspection',kind:'inspection',data:d,version:1,archived:false,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),updatedBy:'fictional@example.invalid'};sessionStorage.setItem('inspection-fixture',JSON.stringify([r]));location.reload();}}>Load report test case</button></aside><main className="app-shell sidebar-collapsed"><div id="portal-workspace" className={new URLSearchParams(location.search).get("theme")==="light"?"workspace":"workspace bento-rest"}><Workspace/></div></main></>);
