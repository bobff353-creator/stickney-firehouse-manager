'use client';
import './command-review-tools.css';
import {useUnsavedWork} from './use-unsaved-work';
import {useCallback,useEffect,useRef,useState} from 'react';
import {commandViewGroups} from './report-library-model';
import {useWorkspaceViewState} from './workspace-view-state';
import type {IncidentCommandState} from './incident-command-state';
export function SavedCommandEvidence({incidentId='',reportId='',revision,currentReportVersion,closed=false}:{incidentId?:string;reportId?:string;revision?:number;currentReportVersion?:number;closed?:boolean}){
 const [packet,setPacket]=useState<{records:{id:string;data:{incidentId:string;reportId:string;commandRevision:number;reportVersion:number;reviewedAt:string}}[];reports:{id:string;title:string;version:number;cadSourceId?:string}[];currentCommandRevision:number|null;generatedAt:string}|null>(null),[error,setError]=useState(''),[selected,setSelected]=useState(''),[note,setNote]=useState(''),[verified,setVerified]=useState(false),[busy,setBusy]=useState(false),[pendingId,setId]=useState(''),[reading,setReading]=useState(false),[readFailed,setReadFailed]=useState(false);const saving=useRef(false),activeRead=useRef<AbortController|null>(null);
 const read=useCallback(async()=>{if(saving.current)return;activeRead.current?.abort();const c=new AbortController();activeRead.current=c;setReading(true);setError('');try{const r=await fetch('/api/command-snapshots?'+new URLSearchParams(incidentId?{incident:incidentId}:{report:reportId}),{cache:'no-store',signal:c.signal}),j=await r.json();if(!r.ok)throw Error(j.error);if(!c.signal.aborted){setPacket(j);setReadFailed(false);}}catch(e){if(!c.signal.aborted){setReadFailed(true);setError(e instanceof Error?e.message:'Evidence unavailable');}}finally{if(!c.signal.aborted)setReading(false);}},[incidentId,reportId]);
 useEffect(()=>{void Promise.resolve().then(read);return()=>activeRead.current?.abort();},[read]);
 useUnsavedWork(Boolean(note||verified),busy);
 async function save(){if(saving.current||reading||readFailed)return;saving.current=true;setBusy(true);setError('');const id=pendingId||crypto.randomUUID();setId(id);try{const r=await fetch('/api/command-snapshots',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,incidentId,reportId:selected,expectedRevision:revision,note,verified})}),j=await r.json();if(!r.ok||!j.saved)throw Error(j.error||'Save not confirmed');setPacket(p=>p?{...p,records:[j.record,...p.records.filter(r=>r.id!==id)]}:p);setNote('');setVerified(false);setId('');}catch(e){setError(e instanceof Error?e.message:'Save not confirmed');}finally{saving.current=false;setBusy(false);}}
 function download(value:unknown,id:string){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='command-evidence-'+id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <details className="command-evidence"><summary>Private reviewed command evidence</summary><p>Owner-only local review snapshots. Source command and incident reports are kept separate; nothing is submitted or emailed.</p>{error&&<p role="alert">{error}</p>}<button disabled={busy||reading} onClick={()=>void read()}>{reading?'Reading saved sources…':'Refresh saved command evidence'}</button>{packet?.generatedAt&&<p>Last confirmed source read: {packet.generatedAt}{readFailed?' · Current sources unavailable; previous saved evidence retained':''}.</p>}{packet&&<>{packet.records.map(r=><article key={r.id}><p>Command {r.data.incidentId} revision {r.data.commandRevision} · Local report {r.data.reportId} version {r.data.reportVersion} · Reviewed {r.data.reviewedAt}</p><p>{readFailed?'Current source versions unavailable; compare the saved snapshot.':(reportId===r.data.reportId&&currentReportVersion!==undefined?currentReportVersion:packet.reports.find(p=>p.id===r.data.reportId)?.version)!==r.data.reportVersion?'Local report changed or is unavailable; compare saved evidence.':'Local report version matches this snapshot.'}{incidentId&&packet.currentCommandRevision!==r.data.commandRevision?' Command changed or is unavailable; compare saved evidence.':''}</p><button onClick={()=>download(r,r.id)}>Download saved evidence snapshot</button><a href={'/?page=neris-reporting&display=portal&nerisRecord='+encodeURIComponent(r.data.reportId)}>Open current local report</a></article>)}{!packet.records.length&&<p>No reviewed command snapshots recorded.</p>}{incidentId&&closed&&<fieldset disabled={busy||reading||readFailed}><p><a href="/?page=neris-reporting&display=portal" target="_blank" rel="noreferrer">Open private local reports in another tab</a>Review or create the report there, then refresh these choices. No report is created automatically.</p><label>Saved local incident report<select aria-label="Saved local incident report" value={selected} onChange={e=>{setSelected(e.target.value);setId('');}}><option value="">Choose reviewed link</option>{packet.reports.filter(r=>!incidentId||!r.cadSourceId||r.cadSourceId===incidentId).map(r=><option key={r.id} value={r.id}>{r.title} · version {r.version}</option>)}</select></label><label>Closeout review note<textarea value={note} onChange={e=>{setNote(e.target.value);setId('');}}/></label><label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>I verified this closed command board and local report connection.</label><button disabled={!selected||!note||!verified||!packet.reports.some(r=>r.id===selected&&(!r.cadSourceId||r.cadSourceId===incidentId))} onClick={()=>void save()}>Save reviewed closeout snapshot</button></fieldset>}</>}</details>;
}
export default function CommandReviewTools({ state, incidentId, onRefresh, refreshing, incidentSource }: {
  state: IncidentCommandState;
  incidentId: string;
  onRefresh: () => void;
  refreshing: boolean;
  incidentSource: string;
}) {
  const [by, setBy] = useWorkspaceViewState<'status' | 'assignment' | 'floor'>('command-view-group', 'assignment');
  const [columns, setColumns] = useWorkspaceViewState('command-view-columns', '');
  const activeUnits = Object.fromEntries(Object.entries(state.units).filter(([, unit]) => unit.status !== 'Released'));
  const groups = commandViewGroups(activeUnits, by, columns.split(',').map(value => value.trim()).filter(Boolean));

  return <details className="command-custom-view">
    <summary>Command tools</summary>
    <div className="command-tool-options">
      <button type="button" className="command-refresh" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Refreshing board…' : 'Refresh board'}</button>
      <p className="command-incident-source">{incidentSource}</p>
      <details>
        <summary>Custom command view · same saved units</summary>
        <p>Display choices only. Use the existing assignment controls to move a unit.</p>
        <label>Group saved units by<select aria-label="Group saved units by" value={by} onChange={event => setBy(event.target.value as typeof by)}>
          <option value="assignment">Assignment</option>
          <option value="status">Status</option>
          <option value="floor">Floor</option>
        </select></label>
        <label>Preferred saved group labels (comma separated)<input value={columns} onChange={event => setColumns(event.target.value.slice(0, 1000))} /></label>
        <p>Other groups remain visible. No units are copied, moved or hidden by a view choice.</p>
        <div className="command-view-groups">{groups.map(group => <article key={group.label}>
          <h3>{group.label}</h3>
          {group.ids.map(id => <p key={id}><strong>{id}</strong> · {state.units[id].status} · {state.units[id].assignment} · {state.units[id].floor || 'Floor not recorded'}</p>)}
        </article>)}</div>
      </details>
      {!state.closeout.endedAt && <SavedCommandEvidence incidentId={incidentId} revision={state.revision} />}
    </div>
  </details>;
}
