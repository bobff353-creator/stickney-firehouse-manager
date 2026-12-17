'use client';
import {useRef,useState} from 'react';
import {CodePicker} from './code-library';
import {EvidencePhotos} from './evidence';
import NfpaSourceLinks from './nfpa-source-links';
import {todayChicago,type InspectionCheck,type InspectionFile} from './model';
import type {CodeEntry} from './codes';
import type {QueuedInspectionPhoto} from './offline-evidence';
import {nextMatchingCheck,type WalkthroughPosition,checkpointGaps,walkthroughChecks,walkthroughProgress,type WalkthroughFilter} from './guided-navigation';
import './guided-checklist.css';
type Props={resume?:WalkthroughPosition;onPosition?:(position:WalkthroughPosition)=>void;onFinding?:(label:string)=>string;checks:InspectionCheck[];sections:string[];codes:CodeEntry[];files:InspectionFile[];recordId:string;actualDate:string;occupancyGroups?:string[];uploadError?:string;queuedPhotos?:QueuedInspectionPhoto[];onUpdate:(id:string,patch:Partial<InspectionCheck>)=>void;onRemove:(id:string)=>void;onAddPhoto:(file:File,checkId:string,caption:string)=>Promise<void>;onReview:()=>void;onPlan:()=>void};
const resultLabels=[['Acceptable','Acceptable','No concern observed'],['Needs attention','Needs attention','Record the finding below'],['Corrected on site','Corrected on site','Record what was corrected'],['Resolved','Resolved','Verify a prior finding'],['Not applicable','Not applicable','Does not apply here'],['Not inspected','Not inspected','Record access / scope limit']] as const;
export default function GuidedChecklist({resume,onPosition,onFinding,checks,sections,codes,files,recordId,actualDate,occupancyGroups,uploadError,queuedPhotos=[],onUpdate,onRemove,onAddPhoto,onReview,onPlan}:Props){
 const [view,setView]=useState<WalkthroughPosition>(()=>resume&&checks.some(c=>c.id===resume.id)?resume:{
  id:checks.find(c=>c.result==='Not checked')?.id??checks[0]?.id??'',filter:'All',section:'',query:'',list:false
 });
 const [photoError,setPhotoError]=useState(''),[newLabel,setNewLabel]=useState('');
 const {filter,section,query,list}=view;
 const heading=useRef<HTMLHeadingElement>(null),visible=walkthroughChecks(checks,view),emptySelection=!view.id,
  active=emptySelection?undefined:checks.find(c=>c.id===view.id)??visible[0],progress=walkthroughProgress(checks),
  gaps=active?checkpointGaps(active):[],position=active?checks.findIndex(c=>c.id===active.id)+1:0;
 function changeView(patch:Partial<WalkthroughPosition>){
  const next={...view,...patch};setView(next);onPosition?.(next);setPhotoError('');
 }
 function focusQuestion(id:string,patch:Partial<WalkthroughPosition>={}){
  changeView({...patch,id});
  if(id)requestAnimationFrame(()=>{heading.current?.focus();heading.current?.scrollIntoView({block:'start',behavior:'instant'});});
 }
 function changeFilter(next:WalkthroughFilter){
  const first=walkthroughChecks(checks,{filter:next})[0];
  focusQuestion(first?.id??'',{filter:next,section:'',query:''});
 }
 function selectTopic(next:string){
  const matches=walkthroughChecks(checks,{filter,section:next,query});
  focusQuestion((matches.find(c=>c.id===active?.id)??matches[0])?.id??'',{section:next});
 }
 function quickResult(id:string,result:'Acceptable'|'Not applicable'){
  const item=checks.find(c=>c.id===id);
  if(item?.result==='Not checked')onUpdate(id,{result});
 }
 function addFinding(){
  if(!onFinding||!newLabel.trim()||checks.length>=200)return;
  const id=onFinding(newLabel.trim());
  setNewLabel('');focusQuestion(id,{filter:'All',section:'',query:'',list:false});
 }
 const move=(direction:-1|1)=>{if(!active)return;const target=nextMatchingCheck(checks,visible,active.id,direction);if(target)focusQuestion(target);};
 const details=active&&['Needs attention','Corrected on site','Resolved','Not inspected'].includes(active.result),finding=active&&['Needs attention','Corrected on site','Resolved'].includes(active.result),activeFiles=active?files.filter(f=>f.recordId===recordId&&f.checkId===active.id):[],nextId=active?nextMatchingCheck(checks,visible,active.id,1):'',backId=active?nextMatchingCheck(checks,visible,active.id,-1):'';
 return <section className="fi-guided" aria-label="Inspection walkthrough"><div className="fi-guided-progress"><div><span className="fi-eyebrow">INSPECTION WALKTHROUGH</span><strong>{progress.answered} of {progress.total} answered</strong></div><div className="fi-guided-counts"><span>{progress.open} open finding{progress.open===1?'':'s'}</span><span>{progress.notInspected} not inspected</span></div><progress max={Math.max(1,progress.total)} value={progress.answered} aria-label="Answered checkpoints"/></div>
 <div className="fi-guided-filters" role="group" aria-label="Jump to checkpoints">{(['All','Unanswered','Findings','Not inspected'] as const).map(value=><button type="button" key={value} aria-pressed={filter===value} onClick={()=>changeFilter(value)}>{value}{value==='Unanswered'?` (${progress.unanswered})`:value==='Findings'?` (${progress.findings})`:''}</button>)}</div>
 <div className="fi-walk-tools">
  <button type="button" aria-pressed={list} onClick={()=>changeView({list:!list})}>{list?'One question at a time':'Show checklist by section'}</button>
  {onFinding&&<details><summary>Add finding</summary>
   <label className="fi-field">What did you find?<input value={newLabel} maxLength={250} placeholder="For example, blocked rear exit" onChange={e=>setNewLabel(e.target.value)}/></label>
   <button type="button" disabled={!newLabel.trim()||checks.length>=200} onClick={addFinding}>Add and document finding</button>
   {checks.length>=200&&<p role="alert">This visit has reached 200 checkpoints. Use a separate visit for additional scope.</p>}
  </details>}
 </div>
 <div className="fi-guided-selectors"><label className="fi-field">Topic<select value={section} onChange={e=>selectTopic(e.target.value)}><option value="">All selected topics</option>{[...new Set([...sections,...checks.map(c=>c.section)])].map(s=>{
  const counts=walkthroughProgress(checks.filter(c=>c.section===s));
  return <option value={s} key={s}>{s} · {counts.unanswered} left · {counts.open} open</option>;
 })}</select></label><label className="fi-field">Find a checkpoint<input value={query} onChange={e=>{const value=e.target.value;const matches=walkthroughChecks(checks,{filter,section,query:value}),first=matches.find(c=>c.id===active?.id)??matches[0];changeView({query:value,id:first?.id??''});}} placeholder="Exit door, extinguisher, FDC…"/></label><label className="fi-field fi-guided-jump">Checkpoint<select value={active?.id??''} onChange={e=>focusQuestion(e.target.value)} disabled={!checks.length||emptySelection}>{emptySelection&&<option value="">No matching checkpoints</option>}{active&&!visible.some(c=>c.id===active.id)&&<option value={active.id}>{position}. {active.label} · {active.result} (current)</option>}{visible.map(c=><option key={c.id} value={c.id}>{checks.findIndex(item=>item.id===c.id)+1}. {c.label} · {c.result}</option>)}</select></label></div>
 {list&&<div className="fi-topic-list" aria-label="Checklist by section">
  {[...new Set(checks.map(c=>c.section))].map(topic=>{
   const group=checks.filter(c=>c.section===topic), counts=walkthroughProgress(group), items=visible.filter(c=>c.section===topic);
   if(!items.length)return null;
   return <details open key={topic}><summary>{topic} · {counts.answered}/{counts.total} answered · {counts.open} open · {group.filter(c=>c.result==='Corrected on site'||c.result==='Resolved').length} corrected · {counts.notInspected} not inspected</summary>
    {items.map(item=><div className="fi-topic-item" key={item.id}>
     <button type="button" aria-current={active?.id===item.id?'step':undefined} onClick={()=>focusQuestion(item.id)}>{item.label}<small>{item.result} · View details</small></button>
     {item.result==='Not checked'&&<div role="group" aria-label={item.label}>
      <button type="button" onClick={()=>quickResult(item.id,'Acceptable')}>Acceptable</button>
      <button type="button" onClick={()=>{onUpdate(item.id,{result:'Needs attention'});focusQuestion(item.id);}}>Needs attention</button>
      <button type="button" onClick={()=>quickResult(item.id,'Not applicable')}>N/A</button>
     </div>}
    </div>)}
   </details>;
  })}
 </div>}
 {!visible.length&&checks.length>0&&<div className="fi-note"><strong>No checkpoints match these filters.</strong><p>{active?'Your current checkpoint remains available until you move to the next one.':'Clear the filters to return to your selected checklist.'}</p><button type="button" onClick={()=>changeFilter('All')}>Show all checkpoints</button></div>}
 {!active?<div className="fi-panel"><h3>{checks.length?'No matching checkpoints':'No checkpoints selected'}</h3><p>{checks.length?'Change your search or clear the filters to continue.':'Choose a checklist or add the topics that apply to this property in Plan.'}</p><button type="button" className="fi-primary" onClick={checks.length?()=>changeFilter('All'):onPlan}>{checks.length?'Show all checkpoints':'Choose checks in Plan'}</button></div>:<article className={'fi-guided-card '+(active.result==='Needs attention'?'fi-guided-attention':'')} key={active.id}><header><div><span className="fi-eyebrow">CHECKPOINT {position} OF {checks.length} · {active.section}</span><h3 ref={heading} tabIndex={-1}>{active.label}</h3></div><span className="fi-badge">{active.result}</span></header>
 <p className="fi-guided-instruction">Inspect this condition, then tap the result. Add a photo, location, and reference whenever they help document what you found.</p><div className="fi-guided-results" role="group" aria-label={`${active.label} result`}>{resultLabels.map(([value,label,hint])=><button type="button" key={value} className={'fi-guided-result-'+value.toLowerCase().replaceAll(' ','-')} aria-pressed={active.result===value} onClick={()=>onUpdate(active.id,{result:value,...(['Corrected on site','Resolved'].includes(value)&&!active.correctedDate?{correctedDate:actualDate||todayChicago()}:{} )})}><strong>{label}</strong><small>{hint}</small></button>)}</div>
 <div className="fi-guided-meta"><button type="button" className="fi-link" onClick={()=>onUpdate(active.id,{result:'Not checked'})}>Clear result</button>{['Custom','Code library','NFPA reference'].includes(active.section)&&<button type="button" className="fi-link" onClick={()=>{if(window.confirm('Remove this checkpoint and its answer from this visit? Existing uploaded files remain in the saved inspection.'))onRemove(active.id);}}>Remove checkpoint</button>}</div>
 {details&&<section className="fi-guided-details"><h4>{active.result==='Not inspected'?'Document why it was not inspected':'Document the finding'}</h4><div className="fi-grid"><label className="fi-field">Exact location<input value={active.location} onChange={e=>onUpdate(active.id,{location:e.target.value})} placeholder="Floor, room, side, door or system" maxLength={4000}/></label>{finding&&<label className="fi-field">Priority<select value={active.priority} onChange={e=>onUpdate(active.id,{priority:e.target.value})}>{['Routine','Urgent','Immediate action'].map(p=><option key={p}>{p}</option>)}</select></label>}</div><label className="fi-field">{active.result==='Not inspected'?'Reason / access limitation':'Observed condition'}<textarea value={active.observation} onChange={e=>onUpdate(active.id,{observation:e.target.value})} maxLength={4000} placeholder={active.result==='Not inspected'?'Where could you not inspect, why, and what follow-up is needed?':'Describe the actual condition so the owner knows what needs attention.'}/></label>{finding&&<><label className="fi-field">Correction / requested action<textarea value={active.correction} onChange={e=>onUpdate(active.id,{correction:e.target.value})} maxLength={4000}/></label><div className="fi-grid"><label className="fi-field">Verified code section and title<input value={active.code} onChange={e=>onUpdate(active.id,{code:e.target.value})} maxLength={4000}/></label><label className="fi-field">{active.result==='Needs attention'?'Correction due date':'Corrected date'}<input type="date" value={active.result==='Needs attention'?active.dueDate:active.correctedDate} onChange={e=>onUpdate(active.id,active.result==='Needs attention'?{dueDate:e.target.value}:{correctedDate:e.target.value})} onInput={e=>onUpdate(active.id,active.result==='Needs attention'?{dueDate:e.currentTarget.value}:{correctedDate:e.currentTarget.value})}/></label></div><CodePicker entries={codes} selected={active.citations||[]} onChange={citations=>onUpdate(active.id,{citations})} label="Find and cite a saved code section" {...(occupancyGroups?{occupancyGroups}:{})}/>{active.priority==='Immediate action'&&<p className="fi-note">Record the immediate action or notifications in the correction field under department procedure. Saving does not dispatch or notify anyone.</p>}</>}{gaps.length>0&&<p className="fi-guided-gaps"><strong>Before finishing:</strong> {gaps.join(' · ')}</p>}</section>}
 <details className="fi-guided-reference"><summary>Reference prompt / additional notes</summary><p className="fi-muted">{active.source}. Verify the adopted edition and applicable exceptions before citing.</p>{active.section==='NFPA reference'&&<NfpaSourceLinks source={active.source}/>}<div className="fi-grid">{!details&&<><label className="fi-field">Location<input value={active.location} onChange={e=>onUpdate(active.id,{location:e.target.value})} maxLength={4000}/></label><label className="fi-field">Observation / notes<textarea value={active.observation} onChange={e=>onUpdate(active.id,{observation:e.target.value})} maxLength={4000}/></label></>}{details&&<label className="fi-field">{active.result==='Needs attention'?'Corrected date (if later verified)':'Correction due date, if applicable'}<input type="date" value={active.result==='Needs attention'?active.correctedDate:active.dueDate} onChange={e=>onUpdate(active.id,active.result==='Needs attention'?{correctedDate:e.target.value}:{dueDate:e.target.value})} onInput={e=>onUpdate(active.id,active.result==='Needs attention'?{correctedDate:e.currentTarget.value}:{dueDate:e.currentTarget.value})}/></label>}</div></details>
 <details className="fi-guided-photos" open={Boolean(finding||activeFiles.length||queuedPhotos.some(photo=>photo.recordId===recordId&&photo.checkId===active.id))}><summary>Photos / evidence ({activeFiles.length+queuedPhotos.filter(photo=>photo.recordId===recordId&&photo.checkId===active.id&&!activeFiles.some(file=>file.id===photo.id)).length})</summary><EvidencePhotos key={active.id} files={activeFiles} queuedPhotos={queuedPhotos.filter(photo=>photo.recordId===recordId&&photo.checkId===active.id)} label={active.label} onAdd={async(file,caption)=>{setPhotoError('');try{await onAddPhoto(file,active.id,caption);}catch(e){setPhotoError(e instanceof Error?e.message:'The photo was not confirmed. Keep the original file and retry.');throw e;}}}/>{(photoError||uploadError)&&<p className="fi-error" role="alert">{photoError||uploadError}</p>}</details>
 <footer className="fi-guided-navigation"><button type="button" disabled={!backId} onClick={()=>move(-1)}>← Previous checkpoint</button><span>{position} / {checks.length}</span>{nextId?<button type="button" className="fi-primary" onClick={()=>move(1)}>Next checkpoint →</button>:visible.some(item=>item.id!==active.id)&&filter==='Unanswered'?<button type="button" className="fi-primary" onClick={()=>focusQuestion(visible.find(item=>item.id!==active.id)!.id)}>Earlier unanswered item ↑</button>:<button type="button" className="fi-primary" onClick={onReview}>Review findings →</button>}</footer></article>}
 <div className="fi-guided-bottom"><button type="button" onClick={onPlan}>Edit checklist / topics</button><button type="button" onClick={onReview}>Review all findings ({progress.findings}) →</button></div></section>;
}
