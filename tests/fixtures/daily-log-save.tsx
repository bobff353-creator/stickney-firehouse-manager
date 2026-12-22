import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import DailyLog from '../../app/daily-log';
import { chicagoOperationalContext } from '../../app/operational-day';
import '../../app/globals.css';
import '../../app/mobile-usability.css';
import '../../app/portal-usability.css';
import '../../app/workflow-usability.css';
import '../../app/daily-log-bento.css';
import '../../app/daily-log-contrast.css';

type Mode = 'success' | 'slow' | 'timeout' | 'failure';
let mode: Mode = 'success';
let posts = 0, version = 0;
let saved: { staffing: unknown[]; calls: unknown[]; shiftNotes: string } | null = null;
const params = new URLSearchParams(location.search);
const startsLocked = params.get('locked') === '1';
if(params.has('fold')){saved=JSON.parse(sessionStorage.getItem('synthetic-fold-saved')||'null');version=Number(sessionStorage.getItem('synthetic-fold-version')||0);}
let unlocked = false;
const approvals:Record<string,string>[]=[];
const boardDays=new Map<string,{saved:typeof saved;approvals:Record<string,string>[];version:number}>();
let activeDay="";
const events:Record<string,string>[]=[];
const recovery = params.get('recovery');
if (recovery) {
  version = 3;
  saved = { staffing: [{ id: 'fixture-staff', employeeId: 'fixture-member', shiftKey: 'morning', timeIn: '06:00', timeOut: '12:00', actingOfficer: false }], calls: [{ id: 'fixture-call', reportNumber: 'FICTIONAL-1', timeOut: '0900', timeIn: '0930', respondingUnits: 'TEST', address: 'Fictional saved address', callType: 'EMS' }], shiftNotes: 'Fictional saved notes' };
  const date = chicagoOperationalContext().operationalDate;
  const draft = recovery === 'matching' ? saved : { ...saved, staffing: [{ ...saved.staffing[0] as object, timeIn: '06:15' }], shiftNotes: 'Fictional unsaved note to keep' };
  localStorage.setItem(`sfd-daily-log-draft:${date}`, JSON.stringify({ ...draft, logDate: date, expectedVersion: 1, savedAt: '2026-01-01T00:00:00Z' }));
}
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if(url.origin===location.origin&&url.pathname==='/api/chief-board'&&init?.body instanceof FormData){
   const row=Object.fromEntries(init.body) as Record<string,string>;
   if(row.channel!=='daily-log')throw Error("Only silent posts allowed");
   events.push({...row,id:row.requestId});
   return Response.json({ok:true,id:row.requestId})
  }
  if(url.pathname==='/api/report-library')return Response.json({error:'Report preview offline in fixture'},{status:503});
  if(url.searchParams.has('shiftPlan'))return Response.json({date:url.searchParams.get('date'),scheduled:[{id:'sample',employeeId:'fixture-member',employeeName:'Example, Member',shiftKey:'morning',timeIn:'06:00',timeOut:'12:00'}],duties:[{shiftKey:'morning',duty:'Synthetic morning duty'},{shiftKey:'night',duty:'Synthetic night duty'}],canViewEvents:true,events,canPost:true});
  if (url.origin !== location.origin || url.pathname !== '/api/logbook') throw new Error('Unexpected API blocked in isolated fixture');
  if(params.has('board')&&(init?.method||'GET')==='GET'){
    const day=url.searchParams.get('date')||'';
    if(day!==activeDay){
      if(activeDay)boardDays.set(activeDay,{saved,approvals:[...approvals],version});
      const data=boardDays.get(day);
      saved=data?.saved??null;version=data?.version??0;approvals.splice(0,approvals.length,...(data?.approvals??[]));activeDay=day;
    }
  }
  if ((init?.method || 'GET') === 'GET') return Response.json({
    log: { logDate: url.searchParams.get('date'), saveVersion: version, locked: startsLocked ? 1 : 0, adminUnlocked: unlocked ? 1 : 0, updatedAt: saved ? new Date().toISOString() : null, shiftNotes: saved?.shiftNotes || '', revisions: [] },
    staffing: saved?.staffing || (params.has('board')?[]:[{ id: 'fixture-staff', employeeId: 'fixture-member', shiftKey: 'morning', timeIn: '06:00', timeOut: '12:00', actingOfficer: false }]),
    calls: saved?.calls || [], schedulePrefilled: !params.has('board')&&!saved && !startsLocked, approvals, recentNotes: [], addresses: [], apparatusChecks: [], apparatusChecksAvailable: true,
    fleetVerificationAvailable: true, incompleteFleetChecks: [], canUnlock: startsLocked,
  });
  const body = JSON.parse(String(init?.body));
  if (body.action === 'adminUnlock' && startsLocked) {
    if (body.expectedVersion !== version) return Response.json({ error: 'Fixture version changed. Reload and review.' }, { status: 409 });
    unlocked = true; version++;
    return Response.json({ ok: true, adminUnlocked: true, autosaveEnabled: true, saveVersion: version });
  }
  if (params.has('board')&&body.action==='handoff'&&body.expectedVersion===version){
    if (body.mode==='in' && body.crewToAdd?.length) {
      if (!body.crewConfirmed || body.crewToAdd.some((row:{shiftKey:string})=>row.shiftKey!==body.shiftKey)) return Response.json({error:'Check crew'},{status:400});
      saved = { staffing: [...(saved?.staffing ?? []), ...body.crewToAdd], calls: saved?.calls ?? [], shiftNotes: saved?.shiftNotes ?? '' };
    }
    let item=approvals.find(a=>a.shiftKey===body.shiftKey);
    if(!item){item={shiftKey:body.shiftKey};approvals.push(item)}
    const key=body.mode==='in'?'signIn':'signOut';
    item[key+'OfficerId']=body.officerId;item[key+'Note']=body.note;item[key+'At']=new Date().toISOString();version++;
    return Response.json({ok:true})
  }
  if (body.action && body.action !== 'save') throw new Error('Operational approvals blocked in fixture');
  posts++; window.dispatchEvent(new Event('fixture-request'));
  if (mode === 'timeout') return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  if (mode === 'slow') await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, 12_000);
    init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
  if (mode === 'failure') return Response.json({ error: 'Simulated server failure. Draft retained; retry when ready.' }, { status: 500 });
  if (body.expectedVersion !== version) return Response.json({ error: 'Fixture version changed. Reload and review.' }, { status: 409 });
  saved = body; version++;
  if(params.has('fold')){sessionStorage.setItem('synthetic-fold-saved',JSON.stringify(saved));sessionStorage.setItem('synthetic-fold-version',String(version));}
  return Response.json({ ok: true, saveVersion: version });
};

function Preview() {
  const [selectedMode, setMode] = useState<Mode>('success');
  const [requestCount, setCount] = useState(0);
  React.useEffect(() => { const update = () => setCount(posts); window.addEventListener('fixture-request', update); return () => window.removeEventListener('fixture-request', update); }, []);
  return <main id="portal-workspace" className="workspace" style={{ padding: 16, maxWidth: 1100, margin: 'auto' }}>
    <aside style={{ padding: 12, background: '#fff4c2', color: '#172c40', marginBottom: 16 }}>
      <strong>Fictional local preview — no real log or payroll writes</strong>
      <label style={{ display: 'block' }}>Simulated save behavior <select value={selectedMode} onChange={event => { mode = event.target.value as Mode; setMode(mode); }}>
        <option value="success">Success</option><option value="slow">Slow (12 seconds)</option><option value="timeout">No response (30 seconds)</option><option value="failure">Server failure</option>
      </select></label>
      <output>Save requests: {requestCount}</output>
      {recovery && <><button type="button" onClick={() => { if (saved) { saved = { ...saved, shiftNotes: 'Fictional newer change during review' }; version++; } }}>Simulate another saved update</button><p>Server notes: {saved?.shiftNotes} · Version: {version}</p></>}
    </aside>
    <DailyLog employees={[{ id: 'fixture-member', name: 'Example, Member', rank: 'Firefighter' }]} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
