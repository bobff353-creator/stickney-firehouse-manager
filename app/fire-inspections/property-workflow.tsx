'use client';
import PublishedButton from "../arrival/ui/published-button";
import { useState } from 'react';
import ConnectedPropertyHistory from '../connected-property-history';
import { nearbyHydrants, observationFields, openFindings, propertyVisits, type FieldObservations } from './field-workflow';
import { currentCaseStatus } from './case-status';
import type { CaseSnapshot } from './case-workflow';
import { findings, type InspectionFile, type InspectionRecord, type Property } from './model';

export function ObservationEditor({value,onChange}:{value:FieldObservations;onChange:(value:FieldObservations)=>void}) {
  return <details className="fi-panel"><summary>Preplan observations for review</summary><p>Record what you find here. Save the inspection, then review the current preplan before applying selected fields. Photos remain attached to this inspection.</p>
    {Object.entries(observationFields).map(([key,label])=><label className="fi-field" key={key}>{label}<textarea value={value[key as keyof FieldObservations]||''} maxLength={2000} onChange={e=>onChange({...value,[key]:e.target.value})}/></label>)}
  </details>;
}
export function PropertyHistory({property,records,cases,files,includeTests,onOpen,onStart}:{property:Property;records:InspectionRecord[];cases:CaseSnapshot|null;files:InspectionFile[];includeTests:boolean;onOpen:(id:string,checkId?:string)=>void;onStart:()=>void}) {
  const visits=propertyVisits(records,property.id,includeTests);
  const [search,setSearch]=useState('');
  const history=visits.flatMap(visit=>findings(visit.data).map(check=>({visit,check})));
  const matches=history.filter(({check})=>[check.label,check.code,check.location,check.observation,...(check.citations??[]).map(c=>c.section)].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const [hydrants,setHydrants]=useState<{id:string;hydrantNumber:string;address:string;serviceStatus:string;latitude:number;longitude:number;distanceFeet:number}[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function loadHydrants(){setBusy(true);setError('');try{const response=await fetch('/api/field-hydrants',{cache:'no-store'}),j=await response.json();if(!response.ok)throw Error(j.error||'Hydrants are unavailable.');setHydrants(nearbyHydrants(property,j.hydrants||[]));}catch(e){setError(e instanceof Error?e.message:'Hydrants are unavailable.');}finally{setBusy(false);}}
  return <section className="fi-panel" aria-label={`Property history: ${property.name}`}><h3>{property.name}</h3><p>{property.address}</p>
    <div className="fi-actions"><PublishedButton key={property.id} id={property.id}/><a target="_blank" rel="noopener noreferrer" className="fi-button" href={`?page=field-preplans&display=portal&preplan=${encodeURIComponent(property.id)}`}>Open visual preplan ↗</a><button onClick={onStart}>Schedule a visit →</button><button disabled={busy} onClick={loadHydrants}>{busy?'Checking hydrants…':'Nearby hydrant references'}</button></div>
    {hydrants&&<div><p>Straight-line distance from saved coordinates. Confirm access, location, service status and flow on site.</p>{hydrants.map(h=><p key={h.id}><a target="_blank" rel="noopener noreferrer" href={`?page=field-preplans&display=portal&hydrant=${encodeURIComponent(h.id)}`}>Hydrant {h.hydrantNumber||'Number not recorded'}</a> · about {h.distanceFeet} ft · {h.serviceStatus||'Status unknown'} · {h.address}</p>)}{!hydrants.length&&<p>No saved coordinates or accessible hydrant references are available for this property.</p>}</div>}{error&&<p role="alert" className="fi-error">{error}</p>}
    <details className="fi-panel"><summary>Finding history ({history.length})</summary>
      <label className="fi-field">Find a past finding<input type="search" placeholder="Location, observation or code" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      {!cases&&<p role="status">Current correction status unavailable. Original results are shown.</p>}
      {!matches.length&&<p>{history.length?'No matching findings.':'No findings in the linked inspection records shown here.'}</p>}
      {matches.map(({visit,check})=>{
        const status=currentCaseStatus(cases,visit,check.id);
        const photos=files.filter(f=>f.recordId===visit.id&&f.checkId===check.id&&f.contentType.startsWith('image/'));
        return <article className="fi-past-finding" key={JSON.stringify([visit.id,check.id])}>
          <strong>{visit.data.test?'TEST · ':''}{visit.archived?'Archived · ':''}{visit.data.actualDate||'Date unavailable'} · {check.label}</strong>
          <p>{check.location||'Location not recorded'} · {check.observation||'Observation not recorded'}</p>
          <p>Recorded result · {check.result}{check.correctedDate?' · Corrected '+check.correctedDate:check.dueDate?' · Due '+check.dueDate:''}</p>
          <p>{status.voided?'Report version voided':status.verified?'Correction verified':check.result==='Needs attention'?'Correction not verified here':''}</p>
          <button type="button" onClick={()=>onOpen(visit.id,check.id)}>Open finding · {photos.length} linked photos</button>
        </article>;
      })}
    </details>
    <h4>Inspection history</h4>{visits.map(r=><article className="fi-row" key={r.id}><button className="fi-row-title" onClick={()=>onOpen(r.id)}><strong>{r.data.test?'TEST · ':''}{r.data.type}</strong><span>{r.data.actualDate||r.data.scheduledDate||'Visit date not set'} · {r.archived?'Archived · ':''}{r.data.status} · version {r.version}</span></button><span>{openFindings(r).length} original open findings in this report</span></article>)}{!visits.length&&<p>No linked inspection history recorded. Legacy unlinked visits remain in the work queue.</p>}
    <ConnectedPropertyHistory key={property.id} propertyId={property.id}/>
  </section>;
}
export function PreplanReview({record,property,onRefresh}:{record:InspectionRecord;property?:Property;onRefresh:()=>Promise<void>}) {
  const [checked,setChecked]=useState<string[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[saved,setSaved]=useState(false);
  const observations=Object.entries(record.data.preplanObservations||{}).filter(([,value])=>value.trim());
  if(!observations.length)return null;
  const disabled=busy||!checked.length||!property?.updatedAt||record.archived||record.data.test;
  async function submit(mode:'review'|'apply'){
    if(disabled||!property)return;
    if(mode==='apply'&&!window.confirm('Replace the selected building summary fields immediately? To leave the summary unchanged, cancel and send for review.'))return;
    setBusy(true);setSaved(false);setMessage('');
    try{
      const response=await fetch('/api/fire-inspections/preplan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        mode,recordId:record.id,version:record.version,...(mode==='review'?{reviewFields:checked}:{fields:checked}),expectedUpdatedAt:property.updatedAt,
        expectedValues:Object.fromEntries(checked.map(key=>[key,property[key as keyof FieldObservations]||'']))
      })});
      const result=await response.json(),receipt=result.receipt;
      if(!response.ok||!result.saved||receipt?.propertyId!==property.id||receipt.recordId!==record.id||receipt.version!==record.version||
        (mode==='review'?!receipt.queuedAt:!receipt.appliedAt))throw Error(result.error||'Preplan action was not confirmed. Retry the same selection.');
      setChecked([]);setSaved(true);
      if(mode==='review'){
        setMessage((result.replayed?'Already sent':'Sent')+' to preplan review. Open Field observations in the preplan window and choose Refresh notes. No building fields or published brief changed.');
        return;
      }
      setMessage((result.replayed?'Previously applied · no duplicate update · ':'Building summary update confirmed · ')+receipt.appliedAt);
      try{await onRefresh();}catch{setMessage('Building summary updated, but current values could not reload. Refresh before another update.');}
    }catch(e){setMessage(e instanceof Error?e.message:'The preplan action was not confirmed. Retry the same selection.');}
    finally{setBusy(false);}
  }
  return <section className="fi-panel" aria-label="Preplan field review"><h3>Review preplan observations</h3><p>Select notes for the building’s preplan reviewers. Anyone with access to this preplan can see the selected notes as unreviewed field observations. Check for sensitive details before sending. Updating the building summary directly is a separate action and may be visible immediately.</p>
    {observations.map(([key,value])=><div className="fi-panel" key={key}><label className="fi-check"><input type="checkbox" checked={checked.includes(key)} disabled={busy} onChange={e=>setChecked(keys=>e.target.checked?[...keys,key]:keys.filter(k=>k!==key))}/>{observationFields[key as keyof FieldObservations]}</label><p>Building summary · <span className="fi-prewrap">{property?.[key as keyof FieldObservations]||'Not recorded'}</span></p><p>Inspection observation: <span className="fi-prewrap">{value}</span></p></div>)}
    <div className="fi-actions"><button disabled={busy} onClick={()=>{setBusy(true);setChecked([]);void onRefresh().then(()=>{setMessage('Current preplan refreshed. Compare the values before applying.');setSaved(false);}).catch(()=>{setMessage('Refresh failed. Keep these observations and retry.');setSaved(false);}).finally(()=>setBusy(false));}}>Refresh current property</button><button className="fi-primary" disabled={disabled} onClick={()=>void submit('review')}>{busy?'Working…':'Send to preplan review'}</button><button disabled={disabled} onClick={()=>void submit('apply')}>Update building summary directly</button></div>{record.data.test&&<p>Test inspections cannot change operational preplans.</p>}{!property&&<p>Link an available department property before applying.</p>}{message&&<p className={saved?'fi-success':'fi-note'} role="status">{message}</p>}
  </section>;
}
