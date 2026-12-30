'use client';
import TvStudio, { StationSetupLink } from './tv-studio';
import type { Program } from './tv-model';
import Link from "next/link";
import { useEffect, useRef, useState } from 'react';
/* eslint-disable @next/next/no-img-element -- private profile photos use the verified browser session. */
import { departmentToday } from './employment-status';
import { defaultAnnouncementTiming, repeatMinutes, defaultRecognitionTiming, recognitionMinutes, recognitionSeconds, boardSlides, greetingName, greetingDates, displayGreetings, type GreetingEmployee, validateBoardConfiguration, type Recognition, type BoardConfiguration, type SavedBoardConfiguration } from './board-configuration';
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
  onClose: () => void; onPreview: (config: BoardConfiguration | null, startWithRecognition?: boolean, startWithAnnouncement?: boolean) => void; previewing: boolean;
  onPublished: (saved: SavedBoardConfiguration) => void; onContent: (kind: 'links' | 'classes' | 'notes') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saved, setSaved] = useState<SavedBoardConfiguration | null>(null);
  const [draft, setDraft] = useState<BoardConfiguration | null>(null);
  const [tab, setTab] = useState('layout');
  const [people,setPeople] = useState<GreetingEmployee[]|null>(null);
  const [rosterMessage,setRosterMessage] = useState('Loading employees…');
  const [refresh,refreshRoster] = useState(0);
  const today = departmentToday();
  useEffect(()=>{
    if (tab!=='recognition') return;
    const controller=new AbortController();
    void fetch('/api/board-configuration?employees=1',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])})
      .then(async response=>{
        const result=await response.json();
        if (!response.ok || !Array.isArray(result.employees)) throw Error(result.error||'Employee list unavailable.');
        if (!controller.signal.aborted) setPeople(result.employees);
      }).catch(error=>{if(!controller.signal.aborted){setPeople(null);setRosterMessage(error.message+' Refresh to retry.');}});
    return ()=>controller.abort();
  },[tab,refresh]);
  function forDisplay(value:BoardConfiguration) {
    if (!people) return value;
    return {...value,recognition:displayGreetings(value,people,today)};
  }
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
    try { const valid = validateBoardConfiguration(draft); setReviewed(true); onPreview(forDisplay(valid), tab === 'recognition' && !!valid.recognitionPerPage, tab === 'announcement' && !!valid.announcement.fullPage); }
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
      setSaved(result.saved); setDraft(result.saved.configuration); onPublished({...result.saved,configuration:forDisplay(result.saved.configuration)});
      window.dispatchEvent(new Event('firehouse:board-links-changed'));
      try { const channel = new BroadcastChannel('stickney-board-links'); channel.postMessage('changed'); channel.close(); } catch { /* Existing change feed and reconciliation remain available. */ }
      setMessage('Published. Connected boards receive the change; disconnected boards catch up when they reconnect.');
    } catch (error) { setMessage(error instanceof Error && !['TimeoutError', 'TypeError'].includes(error.name) ? error.message : 'Publishing could not be confirmed. Your draft is kept. Retry or reload saved settings.'); } finally { setBusy(false); }
  }
  const greetings = draft?.recognition ?? [];
  const timing = draft?.recognitionTiming;
  const fullPage = draft?.announcement.fullPage;
  function setFullPage(value?: typeof defaultAnnouncementTiming) {
    if (draft) change({...draft,announcement:{...draft.announcement,fullPage:value}});
  }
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
        {tab!=='screens'&&<p className={styles.protected}>Always protected: active calls, staffing, officer in charge, apparatus status, road closures and delayed-data warnings. Shared boards open Respond for {alertSeconds} seconds. Paired TVs use their own timing except for fixed Recognition and announcement intervals.</p>}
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
            {stationBoard && <div className={styles.greeting}>
              <div className={styles.greetingFields}>
                <label>Announcement display
                  <select value={fullPage?'full':'banner'} onChange={event=>setFullPage(event.target.value==='full'?defaultAnnouncementTiming:undefined)}>
                    <option value="banner">Banner and Notices</option>
                    <option value="full">Full page</option>
                  </select>
                </label>
                {fullPage && <>
                  <label>How often
                    <select value={fullPage.minutes} onChange={event=>setFullPage({...fullPage,minutes:Number(event.target.value)})}>
                      {repeatMinutes.map(n=><option key={n} value={n}>Every {n} {n===1?'minute':'minutes'}</option>)}
                    </select>
                  </label>
                  <label>Seconds per page
                    <input type="number" min={5} max={60} step={1} value={fullPage.seconds || ''}
                      onChange={event=>setFullPage({...fullPage,seconds:Number(event.target.value)})}/>
                  </label>
                </>}
              </div>
              {fullPage && <>
                <p>Each page shows for 5–60 seconds during the dates below. Calls and urgent alerts take priority. If the schedule is full, the announcement joins the regular rotation.</p>
                <button type="button" onClick={()=>setFullPage(defaultAnnouncementTiming)}>
                  Use defaults · {defaultAnnouncementTiming.seconds} seconds every {defaultAnnouncementTiming.minutes} minutes
                </button>
              </>}
            </div>}
            <label>Headline<input maxLength={80} value={draft.announcement.title} onChange={event => change({ ...draft, announcement: { ...draft.announcement, title: event.target.value } })}/></label>
            <label>Brief message<textarea maxLength={240} rows={3} value={draft.announcement.body} onChange={event => change({ ...draft, announcement: { ...draft.announcement, body: event.target.value } })}/><small>{draft.announcement.body.length}/240 characters</small></label>
            <div className={styles.dates}><label>Start (blank = now)<input type="datetime-local" value={localInput(draft.announcement.startsAt)} onChange={event => change({ ...draft, announcement: { ...draft.announcement, startsAt: isoInput(event.target.value) } })}/></label><label>End (required when enabled)<input type="datetime-local" value={localInput(draft.announcement.endsAt)} onChange={event => change({ ...draft, announcement: { ...draft.announcement, endsAt: isoInput(event.target.value) } })}/></label></div>
            <p>Times use this device’s time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. The notice disappears automatically at its end time.</p>
            <article className={styles.noticePreview}><small>MESSAGE PREVIEW · NOT PUBLISHED</small><h3>{draft.announcement.title || 'Your headline'}</h3><p>{draft.announcement.body || 'Keep the notice brief and readable from across the room.'}</p></article>
          </section>}
          {stationBoard && tab === 'recognition' && <section>
            <h2>Birthdays & service anniversaries</h2>
            <div className={styles.greeting}>
              <div className={styles.greetingFields}>
                <label>Greeting display
                  <select value={draft.recognitionPerPage ?? 'footer'} onChange={event => {
                    const mode = event.target.value;
                    change({...draft, recognitionPerPage: mode === '2' ? 2 : mode === '3' ? 3 : undefined,
                      recognitionTiming: mode === 'footer' ? undefined : draft.recognitionPerPage ? timing : defaultRecognitionTiming});
                  }}>
                    <option value="footer">Footer · one at a time</option>
                    <option value="2">Full page · 2 greetings</option>
                    <option value="3">Full page · 3 greetings</option>
                  </select>
                </label>
                {draft.recognitionPerPage && <>
                  <label>How often
                    <select value={timing?.minutes ?? 'rotation'} onChange={event => {
                      const choice = event.target.value;
                      change({...draft, recognitionTiming: choice === 'rotation' ? undefined :
                        {...(timing ?? defaultRecognitionTiming), minutes: Number(choice)}});
                    }}>
                      <option value="rotation">Once per rotation</option>
                      {recognitionMinutes.map(n=><option key={n} value={n}>Every {n} {n===1?'minute':'minutes'}</option>)}
                    </select>
                  </label>
                  {timing && <label>Time on screen
                    <select value={timing.seconds} onChange={event => change({...draft,
                      recognitionTiming:{...timing, seconds:Number(event.target.value)}})}>
                      {recognitionSeconds.map(n=><option key={n} value={n}>{n} seconds</option>)}
                    </select>
                  </label>}
                </>}
              </div>
              {draft.recognitionPerPage && <>
                <p>{timing
                  ? 'Each appearance shows one page. Additional groups take turns at the next interval. This timing applies to all boards with Recognition enabled.'
                  : 'Each page appears once per rotation. The shared board uses 12 seconds per page. Paired TVs use their own page time.'}</p>
                <button type="button" onClick={()=>change({...draft, recognitionTiming:defaultRecognitionTiming})}>
                  Use defaults · {defaultRecognitionTiming.seconds} seconds every {defaultRecognitionTiming.minutes} minutes
                </button>
              </>}
              <p>{draft.recognitionPerPage
                ? 'Automatic and individual greetings rotate together. Active calls and urgent alerts take priority.'
                : 'Automatic and individual greetings rotate in Notices.'} Dates use Chicago time. Birth years are never shown.</p>
              {draft.recognitionPerPage && people && !displayGreetings(draft,people,today).length &&
                <p role="status">No greetings are scheduled for today. Pages appear when a greeting is due.</p>}
            </div>
            <div className={styles.greeting}>
              <h3>Automatic greetings</h3>
              <p>Use current employee files. Show each greeting from 10 days before through 10 days after the date. Skip missing dates.</p>
              {people ? <p>{people.length} current employees · {people.filter(p=>p.birthday).length} birthdays · {people.filter(p=>p.startDate).length} service start dates</p> : <p role="status">{rosterMessage}</p>}
              <button type="button" onClick={()=>refreshRoster(n=>n+1)}>Refresh employee list</button>
              {(['birthday','service','photos','approved'] as const).map(key=>{
                if ((key==='photos'||key==='approved') && !draft.automatic) return null;
                const labels={birthday:'Employee birthdays',service:'Service anniversaries every year',photos:'Include current profile photos when available',approved:'Approved for station display, including new employees'};
                return <label key={key}><input type="checkbox" disabled={!people && !draft.automatic?.[key]} checked={draft.automatic?.[key]??false} onChange={e=>{
                  const next={birthday:false,service:false,photos:false,...draft.automatic,approved:false,[key]:e.target.checked};
                  change({...draft,automatic:next.birthday||next.service?next:undefined});
                }}/>{labels[key]}</label>;
              })}
              {draft.automatic && people && <p>{displayGreetings({...draft,automatic:{...draft.automatic,approved:true},recognition:[]},people,today).length} automatic greetings in the current window before individual overrides.</p>}
            </div>
            <h3>Individual greetings</h3>
            <p>Pick an employee to customize their dates or photo. This replaces their automatic greeting of the same type. You can also enter a name manually.</p>
            {greetings.map((row,i) => {
              const selected = people?.find(person=>person.id===row.employeeId);
              const [month='',day='']=row.day.split('-');
              const days = (m:string)=>m ? new Date(Date.UTC(2000,Number(m),0)).getUTCDate() : 31;
              const dates=greetingDates(row,today);
              return <article key={i} className={styles.greeting}>
                <div className={styles.greetingFields}>
                  <label>Greeting<select value={row.kind} onChange={e=>{
                    const kind=e.target.value as Recognition['kind'];
                    updateGreeting(i,{kind,day:(kind==='birthday'?selected?.birthday:selected?.startDate)||'',interval:1});
                  }}><option value="birthday">Birthday</option><option value="service">Service anniversary</option></select></label>
                  <label>Employee<select value={row.employeeId??''} onChange={e=>{
                    const person=people?.find(p=>p.id===e.target.value);
                    updateGreeting(i,person?{employeeId:person.id,photoVersion:undefined,name:greetingName(person.name),
                      day:(row.kind==='birthday'?person.birthday:person.startDate)||'',timing:'range',before:10,after:10}
                      :{employeeId:undefined,photoVersion:undefined});
                  }}>
                    <option value="">Enter name manually</option>
                    {row.employeeId&&!selected&&<option value={row.employeeId}>{row.name} · Verify employee</option>}
                    {people?.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
                  </select></label>
                  <label>Display name<input maxLength={40} value={row.name} onChange={e=>updateGreeting(i,{name:e.target.value})}/></label>
                  {row.kind==='birthday'?<>
                    <label>Month<select value={month} onChange={e=>{
                      const m=e.target.value;
                      updateGreeting(i,{day:m+'-'+(Number(day)<=days(m)?day:'')});
                    }}><option value="">Choose month</option>
                      {Array.from({length:12},(_,n)=><option value={String(n+1).padStart(2,'0')} key={n}>{new Date(2000,n,1).toLocaleString('en-US',{month:'long'})}</option>)}
                    </select></label>
                    <label>Day<select value={day} onChange={e=>updateGreeting(i,{day:month+'-'+e.target.value})}>
                      <option value="">Choose day</option>{Array.from({length:days(month)},(_,n)=><option key={n} value={String(n+1).padStart(2,'0')}>{n+1}</option>)}
                    </select></label>
                  </>:<>
                    <label>Service start<input type="date" value={row.day} onChange={e=>updateGreeting(i,{day:e.target.value})}/></label>
                    <label>Milestone<select value={row.interval} onChange={e=>updateGreeting(i,{interval:Number(e.target.value)})}>{[1,2,3,5,10,15,20,25].map(n=><option key={n} value={n}>{n===1?'Every year':'Every '+n+' years'}</option>)}</select></label>
                  </>}
                  <label>Show greeting<select value={row.timing??'date'} onChange={e=>updateGreeting(i,{timing:e.target.value as Recognition['timing'],before:row.before??10,after:row.after??10})}>
                    <option value="date">Date only</option><option value="month">Entire month</option><option value="range">Days before and after</option>
                  </select></label>
                  {row.timing==='range'&&(['before','after'] as const).map(key=><label key={key}>Days {key}<input type="number" min={0} max={364} value={row[key]??''} onChange={e=>updateGreeting(i,{[key]:e.target.value===''?undefined:Number(e.target.value)})}/></label>)}
                </div>
                {row.employeeId && (selected?.photoVersion || row.photoVersion ? <label><input type="checkbox" checked={Boolean(row.photoVersion)} onChange={e=>updateGreeting(i,{photoVersion:e.target.checked?selected?.photoVersion??undefined:undefined})}/>Use employee profile photo</label> : <p>No profile photo available.</p>)}
                <div className={styles.greetingPreview}>
                  {row.photoVersion&&selected?.photoVersion===row.photoVersion&&<img key={selected.id+row.photoVersion} src={'/api/employee-photo/'+encodeURIComponent(selected.id)+'?v='+encodeURIComponent(row.photoVersion)} alt="Employee profile" onError={e=>{e.currentTarget.hidden=true;}}/>}
                  <div><strong>{row.kind==='service'?'Service anniversary · '+(row.name||'…'):'Happy birthday, '+(row.name||'…')+'!'}</strong>
                  <div>{dates||'Choose a valid date to see when this greeting runs.'}</div></div>
                </div>
                <label><input type="checkbox" checked={row.approved} onChange={e=>updateGreeting(i,{approved:e.target.checked})}/> Approved for station display</label>
                <button onClick={()=>change({...draft,recognition:greetings.filter((_,j)=>i!==j)})}>Remove greeting</button>
              </article>;
            })}
            <button disabled={greetings.length>=48} onClick={()=>change({...draft,recognition:[...greetings,{kind:'birthday',name:'',day:'',interval:1,approved:false,timing:'range',before:10,after:10}]})}>+ Add greeting</button>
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
