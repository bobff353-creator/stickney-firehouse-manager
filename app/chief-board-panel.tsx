"use client";
/* eslint-disable @next/next/no-img-element -- Chief Board photos are served from the portal's authenticated R2 route. */

import { useCallback, useEffect, useRef, useState } from "react";
import { WelcomePhoto } from "./welcome-photo";
import type { NewMember } from "./staffing-rotation";
import styles from "./chief-board-panel.module.css";
import type { BoardOfficer } from "./board-officers";
import type { BoardLinksSignal } from './board-links';
import { defaultAnnouncementTiming, repeatMinutes, type BoardConfigurationSignal } from './board-configuration';
import { synchronizedSlide } from './board-sync-clock';
import { useOperationalUpdates } from './use-operational-updates';
import { nextOperationalDeadline } from './operational-deadlines';

type Attachment = { id: string; filename: string; contentType: string; sizeBytes: number; url: string };
export type ChiefItem = {
  id: string;
  itemType: "note" | "event";
  placement?: "footer" | "full";
  seconds?: number;
  repeatMinutes?: number;
  title: string;
  body: string;
  eventDate: string;
  startsAt: string;
  endsAt: string;
  expiresAt: string;
  inviteStatus: string;
  createdBy: string;
  createdAt: string;
  attachments: Attachment[];
  officerId?: string | null;
  officerName?: string;
};
export type RiverGauge = {
  gaugeId: string; name: string; level: number; unit: string; category: string; validTime: string;
  actionStage: number | null; minorStage: number | null; moderateStage: number | null; majorStage: number | null;
  inService: boolean; serviceMessage: string; sourceUrl: string; hydrographUrl: string; retrievedAt: string;
};
const emptyDraft = { id: "", placement: "footer" as "footer" | "full", seconds: "10", repeatMinutes: "", itemType: "note" as "note" | "event", officerId: "", officerName: "", title: "", body: "", startsAt: "", endsAt: "", expiresAt: "" };

function dateTime(value: string) {
  return value ? new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

function localDateTimeInput(value: string) {
  if (!value) return "";
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function floodLabel(category: string) {
  return category.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export type StationBulletins = { items: ChiefItem[]; river: RiverGauge | null; riverError: string; confirmed: boolean };
export default function ChiefBoardPanel({ welcomeMembers, onStation, onBoardLinks, onBoardConfiguration, tvMode = false, manageRequest = 0 }: { welcomeMembers?:NewMember[]; onStation?: (snapshot: StationBulletins) => void; onBoardLinks?: (signal: BoardLinksSignal) => void; onBoardConfiguration?: (signal: BoardConfigurationSignal) => void; tvMode?: boolean; manageRequest?: number }) {
  const [items, setItems] = useState<ChiefItem[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [river, setRiver] = useState<RiverGauge | null>(null);
  const [riverError, setRiverError] = useState("");
  const [canEdit, setCanEdit] = useState(false);
  const [officers, setOfficers] = useState<BoardOfficer[]>([]);
  const [current, setCurrent] = useState(0);
  const [draft, setDraft] = useState<typeof emptyDraft | null>(null);
  const [welcome,setWelcome]=useState(false);
  const [photoLoading,setPhotoLoading]=useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [message, setMessage] = useState("");
  const [readFailed, setReadFailed] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => { onStation?.({items, river, riverError, confirmed}); }, [items, river, riverError, confirmed, onStation]);
  const fileInput = useRef<HTMLInputElement>(null);
  const readRequest = useRef<AbortController | null>(null);
  const reloadRequested = useRef(false);
  const reloadTimer = useRef<number | null>(null);
  const linksRevision = useRef<string | null>(null);
  const configurationRevision = useRef<string | null>(null);
  const openedManageRequest = useRef(0);
  const load = useCallback(async function loadSnapshot(): Promise<void> {
    if (readRequest.current) { reloadRequested.current = true; return; }
    const controller = new AbortController();
    readRequest.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    try {
      const linksQuery = (linksRevision.current === null ? '' : `&links-revision=${encodeURIComponent(linksRevision.current)}`) + (configurationRevision.current === null ? '' : `&configuration-revision=${encodeURIComponent(configurationRevision.current)}`);
      const boardResponse = await fetch(onBoardLinks ? `/api/chief-board?include-links=1${linksQuery}` : "/api/chief-board", { cache: 'no-store', signal });
      const result = await boardResponse.json() as { items?: ChiefItem[]; canEdit?: boolean; officers?: BoardOfficer[]; error?: string; boardLinks?: BoardLinksSignal; boardConfiguration?: BoardConfigurationSignal };
      if (controller.signal.aborted) return;
      setReadFailed(!boardResponse.ok);
      setConfirmed(boardResponse.ok);
      if ([401, 403, 423].includes(boardResponse.status)) { setItems([]); setOfficers([]); setCanEdit(false); }
      if (result.boardLinks?.settings) linksRevision.current = result.boardLinks.settings.revision;
      if (result.boardConfiguration?.saved) configurationRevision.current = result.boardConfiguration.saved.revision;
      if ([401, 403].includes(boardResponse.status)) configurationRevision.current = null;
      onBoardConfiguration?.(result.boardConfiguration ?? { canEdit: false, confirmed: false, denied: [401, 403].includes(boardResponse.status) });
      if (boardResponse.status === 401 || boardResponse.status === 403) linksRevision.current = null;
      onBoardLinks?.(result.boardLinks ?? { canEdit: false, confirmed: false, denied: boardResponse.status === 401 || boardResponse.status === 403, checkedAt: new Date().toISOString() });
      if (boardResponse.ok) {
        setItems(result.items ?? []);
        setCanEdit(Boolean(result.canEdit));
        setOfficers(result.officers ?? []);
      } else setMessage(result.error || "Unable to load Chief Notes and Events.");
    } catch {
      if (!controller.signal.aborted) {
        setConfirmed(false);
        setReadFailed(true);
        onBoardLinks?.({ canEdit: false, confirmed: false, checkedAt: new Date().toISOString() });
        onBoardConfiguration?.({ canEdit: false, confirmed: false });
        setMessage('Chief Notes could not refresh. Displayed notes may be out of date.');
      }
    } finally {
      if (readRequest.current === controller) readRequest.current = null;
      if (reloadRequested.current && !controller.signal.aborted) { reloadRequested.current = false; reloadTimer.current = window.setTimeout(() => void loadSnapshot(), 0); }
    }
  }, [onBoardLinks, onBoardConfiguration]);
  useEffect(() => { if (manageRequest && manageRequest !== openedManageRequest.current && canEdit) { openedManageRequest.current = manageRequest; setWelcome(false); setDraft({ ...emptyDraft }); setSelectedFiles([]); setMessage(''); } }, [manageRequest, canEdit]);
  useEffect(() => {
    const controller = new AbortController();
    const read = async () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
      try {
        const response = await fetch("/api/river-gauge", { signal });
        const result = await response.json() as RiverGauge;
        if (!response.ok) throw Error();
        if (!controller.signal.aborted) { setRiver(result); setRiverError(""); }
      } catch {
        if (!controller.signal.aborted) setRiverError('Live river level could not refresh. Displayed information is not verified.');
      }
    };
    void read();
    const timer = window.setInterval(read, 900_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  useOperationalUpdates({ scope: 'board', sections: ['chief'], refresh: load, fallbackMs: 30_000, nextChangeAt: nextOperationalDeadline(items), readFailed });
  useEffect(() => {
    if (!onBoardLinks) return;
    const changed = () => { readRequest.current?.abort(); readRequest.current = null; void load(); };
    const offline = () => onBoardLinks({ canEdit: false, confirmed: false, checkedAt: new Date().toISOString() });
    let channel: BroadcastChannel | null = null;
    try { channel = new BroadcastChannel('stickney-board-links'); channel.onmessage = changed; } catch { /* Server revisions cover other browsers. */ }
    window.addEventListener('firehouse:board-links-changed', changed);
    window.addEventListener('offline', offline);
    return () => { channel?.close(); window.removeEventListener('firehouse:board-links-changed', changed); window.removeEventListener('offline', offline); };
  }, [load, onBoardLinks]);
  useEffect(() => {
    return () => { reloadRequested.current = false; if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current); readRequest.current?.abort(); readRequest.current = null; };
  }, [load]);
  const slideCount = items.length + 1;
  useEffect(() => {
    if (slideCount < 2) return;
    const timer = window.setInterval(() => setCurrent((value) => tvMode ? synchronizedSlide(Date.now(), 12000, slideCount) : (value + 1) % slideCount), tvMode ? 1000 : 12000);
    return () => window.clearInterval(timer);
  }, [slideCount, tvMode]);
  useEffect(() => { setCurrent((value) => value % slideCount); }, [slideCount]);
  const riverActive = current === items.length;
  const item = riverActive ? undefined : items[current];
  const memos = items.filter((candidate) => candidate.itemType === "note");
  const riverScale = river?.majorStage || river?.moderateStage || river?.minorStage || river?.actionStage || 25;
  const riverPercent = river ? Math.max(0, Math.min(100, river.level / riverScale * 100)) : 0;

  function closeEditor() {
    if (saving) return;
    setDraft(null);
    setSelectedFiles([]);
  }

  function editMemo(memo: ChiefItem) {
    setWelcome(false);
    setDraft({ id: memo.id, placement:memo.placement??'footer', seconds:String(memo.seconds??10), repeatMinutes:String(memo.repeatMinutes??''), itemType: "note", officerId: memo.officerId ?? "", officerName: memo.officerName ?? "", title: memo.title, body: memo.body, startsAt: "", endsAt: "", expiresAt: localDateTimeInput(memo.expiresAt) });
    setSelectedFiles([]);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving || photoLoading) return;
    setSaving(true);
    setMessage("");
    if (draft.id) {
      try {
        const response = await fetch("/api/chief-board", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: draft.id, placement:draft.placement, seconds:Number(draft.seconds), repeatMinutes:draft.repeatMinutes ? Number(draft.repeatMinutes) : undefined, officerId: draft.officerId, title: draft.title, body: draft.body, expiresAt: draft.expiresAt ? new Date(draft.expiresAt).toISOString() : "" }),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) return setMessage(result.error || "Unable to update the Chief memo.");
        setDraft(null);
        setMessage("Officer note updated on the Live Operations Board.");
        await load();
      } catch {
        setMessage("Unable to update the Chief memo. Check the connection and try again.");
      } finally {
        setSaving(false);
      }
      return;
    }
    const form = new FormData();
    form.set("itemType", draft.itemType);
    if (draft.itemType === "note") {
      form.set("officerId", draft.officerId);
      form.set("placement", draft.placement);
      form.set("seconds", draft.seconds);
      if(draft.repeatMinutes)form.set("repeatMinutes",draft.repeatMinutes);
    }
    form.set("title", draft.title);
    form.set("body", draft.body);
    if (draft.itemType === "event") {
      form.set("startsAt", new Date(draft.startsAt).toISOString());
      form.set("endsAt", new Date(draft.endsAt).toISOString());
    } else if (draft.expiresAt) {
      form.set("expiresAt", new Date(draft.expiresAt).toISOString());
    }
    selectedFiles.forEach((file) => form.append("attachments", file));
    try {
      const response = await fetch("/api/chief-board", { method: "POST", body: form });
      const result = await response.json() as { error?: string; invite?: { status: string; sent: number; failed: number } };
      if (!response.ok) return setMessage(result.error || "Unable to add information.");
      setDraft(null);
      setSelectedFiles([]);
      if (draft.itemType === "event") {
        const invite = result.invite;
        setMessage(invite?.status === "sent"
          ? `Event added and ${invite.sent} calendar invitation${invite.sent === 1 ? "" : "s"} sent.`
          : `Event added. Calendar invitations: ${invite?.sent ?? 0} sent, ${invite?.failed ?? 0} not sent.`);
      } else {
        setMessage("Officer Note added to the Live Operations Board.");
      }
      await load();
    } catch {
      setMessage("Unable to add the Chief Note or Event. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="board-panel chief-board-panel" aria-live="polite">
    <header>
      <div><h2>{riverActive ? "Des Plaines River · Lyons" : "Officer Notes & Events"}</h2><span>{current + 1} of {slideCount}</span></div>
      {canEdit && !tvMode && <div className={styles.headerActions}>{memos.length > 0 && <button type="button" className={styles.editButton} onClick={() => editMemo(item?.itemType === "note" ? item : memos[0])}>Edit memo</button>}<button type="button" className="chief-add-button" aria-label="Add Officer Note or Event" onClick={() => { setWelcome(false); setDraft({ ...emptyDraft }); setMessage(""); setSelectedFiles([]); }}>+</button></div>}
    </header>
    <div className="chief-board-content">
      {riverActive ? river ? <article className={`river-gauge-slide ${river.category}`}>
        <div className="river-gauge-heading"><span>LIVE NOAA GAUGE · {river.gaugeId}</span><strong className={river.category}>{floodLabel(river.category)}</strong></div>
        <div className="river-gauge-reading"><strong>{river.level.toFixed(2)}</strong><span>{river.unit}</span><div><b>Current river stage</b><small>Observed {dateTime(river.validTime)}</small></div></div>
        <div className="river-stage-meter"><div className="river-stage-fill" style={{ width: `${riverPercent}%` }}/></div>
        <div className="river-thresholds">
          <span><small>Action</small><b>{river.actionStage?.toFixed(1) ?? "—"} ft</b></span>
          <span><small>Minor flood</small><b>{river.minorStage?.toFixed(1) ?? "—"} ft</b></span>
          <span><small>Moderate</small><b>{river.moderateStage?.toFixed(1) ?? "—"} ft</b></span>
          <span><small>Major</small><b>{river.majorStage?.toFixed(1) ?? "—"} ft</b></span>
        </div>
        <a className="river-source-link" href={river.sourceUrl} target="_blank" rel="noreferrer">Open live NOAA gauge and hydrograph ↗</a>
      </article> : <div className="board-empty"><strong>River gauge unavailable</strong><p>{riverError || "Waiting for the next NOAA update."}</p><a href="https://water.noaa.gov/gauges/lyni2" target="_blank" rel="noreferrer">Open NOAA gauge ↗</a></div> : item ? <article className={item.itemType}>
        <div>
          <span>{item.itemType === "event" ? "UPCOMING EVENT" : item.officerName ? `OFFICER NOTE · ${item.officerName}` : "CHIEF NOTE"}</span>
          {item.itemType === "event" && item.startsAt && <time>{dateTime(item.startsAt)} – {dateTime(item.endsAt)}</time>}
          {item.itemType === "note" && item.expiresAt && <time>Until {dateTime(item.expiresAt)}</time>}
        </div>
        <h3>{item.title}</h3>
        <p>{item.body}</p>
        {canEdit && !tvMode && item.itemType === "note" && <button type="button" className={styles.itemEditButton} onClick={() => editMemo(item)}>Edit this memo</button>}
        {!!item.attachments?.length && <div className="chief-attachments">
          {item.attachments.map((attachment) => attachment.contentType.startsWith("image/")
            ? <a key={attachment.id} href={attachment.url} target="_blank" rel="noreferrer" className="chief-photo"><img src={attachment.url} alt={attachment.filename}/></a>
            : <a key={attachment.id} href={attachment.url} target="_blank" rel="noreferrer" className="chief-file"><span aria-hidden="true">↗</span><strong>{attachment.filename}</strong><small>{fileSize(attachment.sizeBytes)}</small></a>)}
        </div>}
      </article> : <div className="board-empty"><strong>No Chief Notes or Events</strong><p>Administrators can use the + button to post information here.</p></div>}
    </div>
    {message && <div className="chief-board-message" role="status">{message}</div>}
    {draft && <div className="chief-editor-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) closeEditor(); }}>
      <form className="chief-editor" onSubmit={(event) => void save(event)}>
        <header><div><p>Administrator</p><h2>{draft.id ? "Edit Officer Note" : "Add Board Information"}</h2></div><button type="button" aria-label="Close" disabled={saving} onClick={closeEditor}>×</button></header>
        {draft.id ? <label><span>Memo to edit</span><select value={draft.id} onChange={(event) => { const memo = memos.find((candidate) => candidate.id === event.target.value); if (memo) editMemo(memo); }}>{memos.map((memo) => <option value={memo.id} key={memo.id}>{memo.title}</option>)}</select></label> : <label><span>Information type</span><select disabled={saving||photoLoading} value={welcome?'welcome':draft.itemType} onChange={event=>{
          const type=event.target.value;
          if((welcome||type==='welcome')&&selectedFiles.length&&!window.confirm('Remove the selected attachments and change post type?'))return;
          if(welcome||type==='welcome')setSelectedFiles([]);
          setWelcome(type==='welcome');
          setDraft({...draft,itemType:type==='event'?'event':'note',startsAt:'',endsAt:'',expiresAt:''});
        }}><option value="note">Officer Note</option>{welcomeMembers&&<option value="welcome">New member</option>}<option value="event">Event</option></select></label>}
        {draft.itemType === "note" && <label><span>Officer</span><select required={!draft.id || Boolean(memos.find((memo) => memo.id === draft.id)?.officerId)} value={draft.officerId} onChange={(event) => setDraft({ ...draft, officerId: event.target.value })}><option value="">{draft.id ? "Legacy note — no officer selected" : "Select an officer"}</option>{draft.officerId && !officers.some((officer) => officer.id === draft.officerId) && <option value={draft.officerId}>{draft.officerName || "Previously selected officer"} (retained)</option>}{officers.map((officer) => <option key={officer.id} value={officer.id}>{officer.name} — {officer.rank}</option>)}</select><small>The note displays this officer. The administrator who saves it remains recorded separately.</small></label>}
        {welcome&&!draft.id&&<WelcomePhoto members={welcomeMembers||[]} file={selectedFiles[0]} disabled={saving||photoLoading} loading={setPhotoLoading}
          choose={file=>setSelectedFiles(file?[file]:[])}
          assign={name=>setDraft({...draft,title:name?('Welcome, '+name+'!').slice(0,80):'',body:draft.body||'Please introduce yourself and welcome our new teammate.'})}/>}
        {message && <p role="alert">{message}</p>}
        {draft.itemType === "event" ? <div className="chief-date-grid">
          <label><span>Event starts</span><input required type="datetime-local" value={draft.startsAt} onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })}/></label>
          <label><span>Event ends</span><input required type="datetime-local" min={draft.startsAt} value={draft.endsAt} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })}/></label>
        </div> : <label><span>Show note until (optional)</span><input type="datetime-local" value={draft.expiresAt} onChange={(event) => setDraft({ ...draft, expiresAt: event.target.value })}/><small>Leave blank to keep the note on the board.</small></label>}
        {draft.itemType==="note" && <>
          <div className="chief-date-grid">
            <label><span>Live Ops display</span><select value={draft.placement} onChange={e=>{
              const full=e.target.value==='full';
              setDraft({...draft,placement:full?'full':'footer',repeatMinutes:full?String(defaultAnnouncementTiming.minutes):'',
                seconds:full&&!draft.id&&draft.seconds==='10'?String(defaultAnnouncementTiming.seconds):draft.seconds});
            }}>
              <option value="footer">Footer banner</option><option value="full">Full screen</option>
            </select></label>
            {draft.placement==='full' && <label><span>How often</span>
              <select value={draft.repeatMinutes} onChange={e=>setDraft({...draft,repeatMinutes:e.target.value})}>
                <option value="">Once per rotation</option>
                {repeatMinutes.map(n=><option key={n} value={n}>Every {n} {n===1?'minute':'minutes'}</option>)}
              </select>
            </label>}
            <label><span>Seconds per page</span><input required type="number" min="5" max="60" step="1" value={draft.seconds} onChange={e=>setDraft({...draft,seconds:e.target.value})}/></label>
          </div>
          {draft.placement==='full' && <button type="button" className={styles.editButton}
            onClick={()=>setDraft({...draft,repeatMinutes:String(defaultAnnouncementTiming.minutes),seconds:String(defaultAnnouncementTiming.seconds)})}>
            Use defaults · {defaultAnnouncementTiming.seconds} seconds every {defaultAnnouncementTiming.minutes} minutes
          </button>}
          <small>Each page shows for 5–60 seconds. Calls and urgent alerts take priority.{draft.repeatMinutes && ' If the schedule is full, this notice joins the regular rotation.'}</small>
        </>}
        <label><span>Title</span><input required maxLength={80} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder={draft.itemType === "event" ? "Example: Department training" : "Example: Message from the officer"}/></label>
        <label><span>Message</span><textarea required rows={6} maxLength={700} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })}/></label>
        {welcome ? null : !draft.id ? <label><span>Attachments and photos (up to 5)</span><input ref={fileInput} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,.pdf,.txt,.doc,.docx,.xls,.xlsx" onChange={(event) => setSelectedFiles(Array.from(event.target.files ?? []).slice(0, 5))}/><small>Each file can be up to 10 MB.</small></label> : <p className={styles.attachmentNotice}>Existing memo attachments stay connected when you save these changes.</p>}
        {!welcome && !!selectedFiles.length && <div className="chief-selected-files">{selectedFiles.map((file, index) => <div key={`${file.name}-${index}`}><span>{file.name}</span><small>{fileSize(file.size)}</small><button type="button" aria-label={`Remove ${file.name}`} onClick={() => { const next = selectedFiles.filter((_, fileIndex) => fileIndex !== index); setSelectedFiles(next); if (!next.length && fileInput.current) fileInput.current.value = ""; }}>×</button></div>)}</div>}
        <footer><button type="button" disabled={saving} onClick={closeEditor}>Cancel</button><button type="submit" disabled={saving||photoLoading}>{photoLoading?'Checking photo…':saving ? "Saving…" : draft.id ? "Save Memo Changes" : draft.itemType === "event" ? "Add & Send Invites" : "Add to Board"}</button></footer>
      </form>
    </div>}
  </section>;
}
