import React from 'react';
import {blankPlan} from "../../app/arrival/lib/preplan";
import {createRoot} from 'react-dom/client';
import CommandBoard from '../../app/incident-command-board';
import {emptyIncidentCommandState, reduceIncidentCommandState, tacticalLevels} from '../../app/incident-command-state';
import '../../app/globals.css';
import '../../app/mobile-usability.css';
import '../../app/portal-usability.css';
import '../../app/remaining-bento.css';
import '../../app/portal-contrast.css';
import '../../app/portal-layout.css';
import '../../app/readability.css';

const params = new URLSearchParams(location.search);
const now = new Date().toISOString();
const state = emptyIncidentCommandState();
state.building = {...state.building, floorCount:params.has('stickney') ? 2 : params.has('tower') ? 20 : params.has('unknown') ? null : 3, basement:params.has('tower') ? 'present' : 'unknown'};
if(params.has('retained')) {
  state.building = {...state.building, floorCount:1, basement:'present'};
  state.searches['Floor 2'] = {primary:'confirmed', secondary:'confirmed'};
}
if (params.has("staging")) {
  state.units["Engine A"] = {assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  state.units["Truck B"] = {assignment:"Staging",status:"Staged",floor:"",side:"",crewStrength:null};
  state.units["Engine D"] = {assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  state.units["Medic C"] = {assignment:"Ventilation",status:"On scene",floor:"Floor 1",side:"",crewStrength:null};
}
if (params.has("timers") && state.units["Medic C"]) state.units["Medic C"].assignmentStartedAt=new Date(Date.now()-905000).toISOString();
if (params.has("chiefs")) {
  state.manualUnits=["AID BC 1","EN ROUTE"];
  state.units["AID BC 1"]={assignment:"Staging",status:"On scene",floor:"",side:"",crewStrength:null};
  state.units["EN ROUTE"]={assignment:"Staging",status:"Responding",floor:"",side:"",crewStrength:null};
}
const data = {
  departmentId:'fixture', draftScope:'fixture-layout', selectedIncident:'fixture-incident',
  incident:{incidentId:'fixture-incident',reportNumber:'FICTIONAL',callType:'Fictional training call',address:'100 Example Street',city:'Test City',dispatchedAt:now,source:'Local fixture',receivedAt:now},
  preplan:params.has('plan') ? {id:"fixture-plan",match:params.has("building") ? {method:"building",distanceFeet:0} : params.has("near") ? {method:"gps",distanceFeet:130} : {method:"address",distanceFeet:0}} : null, personnel:params.has('roles') ? [{id:'employee-1',name:'Example, Sam',rank:'Officer'}] : [], cadUnits:params.has('stickney') ? ['STIF'] : params.has('touch') ? ['Engine A','Truck B','Medic C','Engine D'] : ['Fixture Engine'],
  state, events:[] as Record<string,unknown>[], canManage:!params.has('reader'),
  connection:{status:'stale',label:'Older stored incident · Upstream CAD connection not independently verified',stale:true,lastUpdatedAt:now}, generatedAt:now
};
if(params.has("largeCall")){
  data.cadUnits=Array.from({length:32},(_,index)=>"Unit "+(index+1));
  for(const id of ["Unit 25","Unit 26","Unit 27","Unit 28"]){
    state.units[id]={assignment:"Staging",status:"Staged",floor:"",side:"",crewStrength:4};
  }
  state.rit.unitId="Unit 25";
  state.rehab.providerUnitId="Unit 26";
}
const other=structuredClone(data);
other.incident={...data.incident,incidentId:'other & call',reportNumber:'SECOND',callType:'Second response'};
other.preplan=null;
other.state.radioChannel='Second channel';
other.state.par.remainingSeconds=600;
other.state.par.intervalMinutes=10;
other.cadUnits=['Other truck'];
const calls=[data,other];
let fail = params.has('retry');
let requests = 0;
const root = document.getElementById('root')!;
window.fetch=async(input,options)=>{
  if (String(input)==="/api/arrival/brief/fixture-plan") {
    if (params.has("planRetry") && !root.dataset.failedPlan) {
      root.dataset.failedPlan="yes";
      return Response.json({error:"Preplan unavailable"},{status:503});
    }
    return Response.json({plan:{...blankPlan(),name:"Training building",address:data.incident.address,...params.has("building") ? {streetViewReference:{side:"C",location:data.incident.address}} : {}},revision:2,publishedAt:now});
  }
  if (String(input).startsWith("/api/arrival/observations?")) return Response.json({observations:[],limited:false});
  if (String(input).startsWith('/api/incident-command')) {
    if(!options?.method || options.method==='GET') {
      data.generatedAt=other.generatedAt=new Date().toISOString();
      if (!params.has('multiple')) return Response.json(data);
      const id=new URL(String(input),location.origin).searchParams.get('incident');
      const available=calls.filter(call=>call.incident.incidentId!==root.dataset.cleared);
      if(root.dataset.failSwitch===id){
        delete root.dataset.failSwitch;
        return Response.json({error:"Failed switch"},{status:503});
      }
      const selected=id ? available.find(call=>call.incident.incidentId===id) : available[0];
      const activeCalls=available.map(call=>call.incident);
      return Response.json({...selected || {...data,incident:null,state:null},selectedIncident:id,activeCalls});
    }
    if(params.has('touch') && options.method==='POST' && data.canManage) {
      const entry = JSON.parse(String(options.body));
      root.dataset.requests = String(++requests);
      if(fail) {
        fail=false;
        return Response.json({error:'Simulated failure'}, {status:503});
      }
      if(entry.expectedRevision !== data.state.revision || entry.incidentId !== data.incident.incidentId) return Response.json({error:'Stale update'},{status:409});
      const result = reduceIncidentCommandState(data.state,entry.mutation,{
        actor:'Test officer',now:new Date().toISOString(),validUnits:new Set([...data.cadUnits,...data.state.manualUnits]),
        validLevels:new Set(tacticalLevels(data.state)),validPersonnel:new Set(data.personnel.map(person=>person.id))
      });
      data.state=result.state;
      if (entry.mutation.action === "add-note") {
        data.events.unshift({id:String(result.state.revision),revision:result.state.revision,eventType:result.eventType,
          actor:"Test officer",createdAt:now,summary:result.summary,incidentNote:entry.mutation.note});
      }
      if (result.eventType === "mayday-details" || result.eventType === "mayday-resolved") {
        const {details,resolution}=result.state.mayday;
        data.events.unshift({id:String(result.state.revision),revision:result.state.revision,eventType:result.eventType,
          actor:"Test officer",createdAt:now,summary:result.summary,firefighterNames:details?.names,
          maydayNotes:resolution?.notes ?? details?.notes,transported:resolution?.transported});
      }
      root.dataset.saved=JSON.stringify(result.state);
      return Response.json({ok:true,incidentId:entry.incidentId,requestId:entry.requestId,savedRevision:data.state.revision,state:data.state});
    }
  }
  if (String(input).startsWith('/api/command-snapshots') && (!options?.method || options.method==='GET')) return Response.json({records:[],reports:[],currentCommandRevision:0,generatedAt:now});
  throw Error('Fixture blocks external requests');
};
if(params.has('touch')) window.addEventListener('fixture-update',()=>{data.state.revision++;if(params.has('roles'))data.state.positions.Safety='manual:Second officer';if(params.has('radioConflict'))data.state.radioChannel='Blue';});
createRoot(root).render(params.has('touch') ? <section id="portal-workspace"><CommandBoard embedded/></section> : <CommandBoard/>);
