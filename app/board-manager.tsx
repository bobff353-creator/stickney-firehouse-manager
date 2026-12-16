'use client';
import TvStudio, { StationSetupLink } from './tv-studio';
import type { Program } from './tv-model';
import Link from "next/link";
import { useEffect, useRef, useState } from 'react';
import { boardSlides, validateBoardConfiguration, type Recognition, type BoardConfiguration, type SavedBoardConfiguration } from './board-configuration';
import styles from './board-manager.module.css';

function localInput(value: string) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function isoInput(value: string) { return value ? new Date(value).toISOString() : ''; }
export default function BoardManager({ onTvPreview, units, sources, alertSeconds, stationBoard, onClose, onPreview, previewing, onPublished, onContent, canManageRespondDevices = false }: {
  onTvPreview:(p:Program|null)=>void; units:string[]; sources:string[];
  alertSeconds: number; stationBoard: boolean;
  canManageRespondDevices?: boolean;
  onClose: () => void; onPreview: (config: BoardConfiguration | null) => void; previewing: boolean;
  onPublished: (saved: SavedBoardConfiguration) => void; onContent: (kind: 'links' | 'classes' | 'notes') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<SavedBoardConfiguration | null>(null);
  const [draft, setDraft] = useState<BoardConfiguration | null>(null);
  const [tab, setTab] = useState('layout');
  const [message, setMessage] = useState('Loading saved settings…');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [editing,setEditing]=useState(false);
  const dirty = Boolean(saved && draft && JSON.stringify(saved.configuration) !== JSON.stringify(draft));
  useEffect(() => { if (previewing) dialog.current?.close(); else dialog.current?.showModal(); }, [previewing]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/board-configuration', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Unable to load settings.');
      setSaved(result.saved); setDraft(result.saved.configuration); setMessage('Saved settings loaded. Nothing changes until you publish.');
    }).catch(error => { if (!controller.signal.aborted) setMessage(error.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!dirty&&!editing) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty,editing]);
  function change(value: BoardConfiguration) { setDraft(value); setReviewed(false); setMessage('Unsaved changes — preview, then publish to all Live Ops boards.'); }
  function close() { if (busy || ((dirty||editing) && !window.confirm('Discard these unpublished board changes?'))) return; onTvPreview(null); onPreview(null); onClose(); }
  async function reload() {
    if (dirty && !window.confirm('Replace your unpublished draft with the saved settings?')) return;
    setBusy(true);
    try {
      const response = await fetch('/api/board-configuration', { cache: 'no-store', signal: AbortSignal.timeout(15000) }); const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setSaved(result.saved); setDraft(result.saved.configuration); setConflict(false); setReviewed(false); setMessage('Saved settings reloaded.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Reload failed. Your draft is kept.'); } finally { setBusy(false); }
  }
  function preview() {
    try { const valid = validateBoardConfiguration(draft); setReviewed(true); onPreview(valid); }
    catch (error) { setMessage((error as Error).message); }
  }
  async function publish() {
    if (!saved || !draft || busy || conflict || !reviewed) return;
    setBusy(true); setMessage('Publishing…');
    try {
      const configuration = validateBoardConfiguration(draft);
      const response = await fetch('/api/board-configuration', { method: 'PUT', signal: AbortSignal.timeout(15000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ revision: saved.revision, configuration }) });
      const result = await response.json();
      if (!response.ok) { setConflict(response.status === 409 || response.status === 403); throw Error(result.error); }
      setSaved(result.saved); setDraft(result.saved.configuration); onPublished(result.saved);
      window.dispatchEvent(new Event('firehouse:board-links-changed'));
      try { const channel = new BroadcastChannel('stickney-board-links'); channel.postMessage('changed'); channel.close(); } catch { /* Existing change feed and reconciliation remain available. */ }
      setMessage('Published. Connected boards receive the change; disconnected boards catch up when they reconnect.');
    } catch (error) { setMessage(error instanceof Error && !['TimeoutError', 'TypeError'].includes(error.name) ? error.message : 'Publishing could not be confirmed. Your draft is kept. Retry or reload saved settings.'); } finally { setBusy(false); }
  }
  const greetings = draft?.recognition ?? [];
  function updateGreeting(index: number, changes: Partial<Recognition>) {
    if (draft) change({...draft, recognition: greetings.map((row,i) => i === index ? {...row,approved:false,...changes} : row)});
  }
  function move(index: number, direction: number) {
    if (!draft) return;
    const slides = [...draft.slides]; [slides[index], slides[index + direction]] = [slides[index + direction], slides[index]]; change({ ...draft, slides });
  }
  return <>
    {previewing && <aside className={styles.previewBar}><strong>Unpublished preview · this screen only</strong><span>Scheduled announcements appear only during their display window.</span><button onClick={() => {onTvPreview(null);onPreview(null);}}>Back to board setup</button></aside>}
    <dialog ref={dialog} className={styles.manager} aria-labelledby="board-manager-title" onCancel={event => { event.preventDefault(); close(); }}>
      <header><div><small>ADMINISTRATOR · LIVE OPERATIONS</small><h1 id="board-manager-title">Manage Live Ops Board</h1><p>{stationBoard?'Pair a TV in Screens. Layout & rotation sets the shared board defaults.':'One shared setup for your station TVs.'}</p></div><button aria-label="Close board setup" disabled={busy} onClick={close}>×</button></header>
      <nav aria-label="Board setup">{stationBoard&&<button aria-pressed={tab==='screens'} disabled={dirty||busy} onClick={()=>setTab('screens')}>Screens</button>}<button disabled={editing} aria-pressed={tab === 'layout'} onClick={() => setTab('layout')}>1. Layout & rotation</button><button disabled={editing} aria-pressed={tab === 'announcement'} onClick={() => setTab('announcement')}>2. Announcement</button>{stationBoard && <button disabled={editing} aria-pressed={tab === 'recognition'} onClick={() => setTab('recognition')}>Recognition</button>}<button disabled={editing} aria-pressed={tab === 'content'} onClick={() => setTab('content')}>Content & device setup</button></nav>
      <div className={styles.body}>
        {tab==='screens'&&<TvStudio preview={p=>{onTvPreview(p);onPreview(saved?.configuration??draft);}} editing={setEditing} units={units} sources={sources}/>}
        {tab!=='screens'&&<p className={styles.protected}>Always protected: active calls, staffing, officer in charge, apparatus status, road closures and delayed-data warnings. Shared boards open Respond for {alertSeconds} seconds. Paired TVs use their own timing.</p>}
        {draft && <fieldset disabled={busy}>
          {tab === 'layout' && <section><label>Station display template<select value={draft.template || 'standard'} onChange={event => change({ ...draft, template: event.target.value as 'standard' | 'readiness' })}><option value='standard'>Station briefing</option><option value='readiness'>Operations readiness</option></select></label><p>Operations readiness replaces the equipment rotation with saved asset, work-order and stock attention counts. Active call alerts and required checks stay visible.</p>{stationBoard && <p>The station strip shows up to six upcoming classes per school, two per page. Crew, duties, notices and scheduled events stay on the board. Access requires the individual View Live Operations Board permission. Respond access is separate.</p>}<h2>What plays on the information panel?</h2><p><strong>Show for</strong> sets how long each page stays on screen. Changing slides uses saved data. Update times below are Chicago time.</p>
            <ol className={styles.slides}>{draft.slides.map((slide, index) => { const label = boardSlides.find(item => item.id === slide.id)!.label; return <li key={slide.id}>
              <label><input type="checkbox" checked={slide.enabled} onChange={event => change({ ...draft, slides: draft.slides.map(item => item.id === slide.id ? { ...item, enabled: event.target.checked } : item) })}/><span><strong>{label}</strong><small className={styles.cadence}>{slide.id==='equipment'?'Updates with saved equipment and fleet changes':slide.id==='duty'?'Updates on check submission, status or duty changes':slide.id==='news'?'Daily at 6 AM, 11:45 AM and 5:45 PM':slide.id==='fatalities'?'Daily at 6 AM, noon and 6 PM':'Daily at 8 AM'}</small></span></label>
              <label className={styles.duration}>Show for<input aria-label={`${label} seconds`} type="number" min={8} max={60} value={slide.seconds} onChange={event => change({ ...draft, slides: draft.slides.map(item => item.id === slide.id ? { ...item, seconds: Number(event.target.value) } : item) })}/> sec</label>
              <div><button aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button><button aria-label={`Move ${label} down`} disabled={index === draft.slides.length - 1} onClick={() => move(index, 1)}>↓</button></div>
            </li>; })}</ol>
            <label>Close Calls per slide<select value={draft.closeCalls} onChange={event => change({ ...draft, closeCalls: event.target.value as BoardConfiguration['closeCalls'] })}><option value="auto">3, or 4 when the screen has room</option><option value="3">3 — more room for descriptions</option></select></label>
            <button disabled={!saved?.previous} onClick={() => { if (saved?.previous) change(saved.previous); }}>Load previous published setup as draft</button><p>Restoring still requires preview and publish. It does not remove notes, classes or operational records.</p>
          </section>}
          {tab === 'announcement' && <section><h2>A short notice for every Live Ops board</h2><p>For routine department information, not dispatch. This does not send push notifications, invitations, or mark anything acknowledged.</p>
            <label><input type="checkbox" checked={draft.announcement.enabled} onChange={event => change({ ...draft, announcement: { ...draft.announcement, enabled: event.target.checked } })}/> Show this announcement</label>
            <label>Headline<input maxLength={80} value={draft.announcement.title} onChange={event => change({ ...draft, announcement: { ...draft.announcement, title: event.target.value } })}/></label>
            <label>Brief message<textarea maxLength={240} rows={3} value={draft.announcement.body} onChange={event => change({ ...draft, announcement: { ...draft.announcement, body: event.target.value } })}/><small>{draft.announcement.body.length}/240 characters</small></label>
            <div className={styles.dates}><label>Start (blank = now)<input type="datetime-local" value={localInput(draft.announcement.startsAt)} onChange={event => change({ ...draft, announcement: { ...draft.announcement, startsAt: isoInput(event.target.value) } })}/></label><label>End (required when enabled)<input type="datetime-local" value={localInput(draft.announcement.endsAt)} onChange={event => change({ ...draft, announcement: { ...draft.announcement, endsAt: isoInput(event.target.value) } })}/></label></div>
            <p>Times use this device’s time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. The notice disappears automatically at its end time.</p>
            <article className={styles.noticePreview}><small>MESSAGE PREVIEW · NOT PUBLISHED</small><h3>{draft.announcement.title || 'Your headline'}</h3><p>{draft.announcement.body || 'Keep the notice brief and readable from across the room.'}</p></article>
          </section>}
          {stationBoard && tab === 'recognition' && <section>
            <h2>Birthdays & service anniversaries</h2>
            <p>Greetings rotate in Notices on the matching Chicago calendar day each year. Only use details approved for all station screens. No birth year is needed.</p>
            {greetings.map((row,i) => <article key={i} className={styles.greeting}>
              <div className={styles.tools}>
                <label>Greeting<select value={row.kind} onChange={e => updateGreeting(i,{kind:e.target.value as Recognition['kind'], day:'', interval:1})}><option value="birthday">Birthday</option><option value="service">Service anniversary</option></select></label>
                <label>Display name<input maxLength={40} value={row.name} onChange={e => updateGreeting(i,{name:e.target.value})}/></label>
              </div>
              {row.kind === 'birthday' ? <label>Month and day<input value={row.day} maxLength={5} placeholder="MM-DD" onChange={e => updateGreeting(i,{day:e.target.value})}/></label> :
                <div className={styles.tools}>
                  <label>Service start<input type="date" value={row.day} onChange={e => updateGreeting(i,{day:e.target.value})}/></label>
                  <label>Show<select value={row.interval} onChange={e => updateGreeting(i,{interval:Number(e.target.value)})}>{[1,2,3,5,10,15,20,25].map(n=><option key={n} value={n}>{n===1?'Every year':'Every '+n+' years'}</option>)}</select></label>
                </div>}
              <p>{row.kind === 'service' ? 'The post includes the exact years of service.' : 'Happy birthday, '+(row.name || '…')+'!'}</p>
              <label><input type="checkbox" checked={row.approved} onChange={e => updateGreeting(i,{approved:e.target.checked})}/> Approved for station display</label>
              <button onClick={()=>change({...draft,recognition:greetings.filter((_,j)=>i!==j)})}>Remove greeting</button>
            </article>)}
            <button disabled={greetings.length>=48} onClick={()=>change({...draft,recognition:[...greetings,{kind:'birthday',name:'',day:'',interval:1,approved:false}]})}>+ Add greeting</button>
          </section>}
          {tab === 'content' && <section><h2>Posts, classes & feeds</h2><p>{stationBoard && 'For a welcome photo, open Officer notes & events and choose New member. Romeoville, NIPSTA and IFSI refresh at 8 AM. Close Calls updates at 6 AM, 11:45 AM and 5:45 PM. USFA checks run at 6 AM, noon and 6 PM. All times are Chicago time. '}These open the existing editors. Each has its own save action; they are separate from the layout draft.</p><div className={styles.tools}>{(['notes','classes','links'] as const).map(kind => <button key={kind} onClick={() => { if (!dirty || window.confirm('Leave setup and discard unpublished layout changes?')) { onPreview(null); onContent(kind); } }}>{kind === 'notes' ? 'Officer notes & events' : kind === 'classes' ? 'Manage training classes' : 'News & training links'}</button>)}</div>
            <h2>Set up each TV or apparatus browser</h2>{stationBoard&&<StationSetupLink/>}{canManageRespondDevices ? <><p>Open <strong>Respond Device Modes</strong> on that device. Choose its name and apparatus filter there. Then open Live Operations and select TV full screen. Call sound must be enabled on each TV.</p><Link href="/?page=respond-device-modes&display=portal" onClick={event => { if (dirty && !window.confirm('Leave setup and discard unpublished layout changes?')) event.preventDefault(); }}>Set up this browser →</Link></> : <p>Ask an administrator with device settings access to configure this browser.</p>}<p>{stationBoard?'For a dedicated TV, use Screens to pair, view check-ins, request a reload or revoke access.':'Remote health is unavailable.'}</p>
          </section>}
        </fieldset>}
      </div>
      {tab!=='screens'&&<footer><div role="status" aria-live="polite">{message}</div><div><button disabled={busy} onClick={() => void reload()}>Reload saved settings</button><button disabled={!draft || busy} onClick={preview}>Preview on this screen</button><button className={styles.primary} disabled={!dirty || !reviewed || busy || conflict} onClick={() => void publish()}>{busy ? 'Please wait…' : 'Publish to all boards'}</button></div></footer>}
    </dialog>
  </>;
}
