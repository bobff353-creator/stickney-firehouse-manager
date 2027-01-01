import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { blankMayday, maydayAnswers, commandNoteLimit, type MaydayResolution, type MaydayDetails, type IncidentCommandState } from "./incident-command-state";
import { useUnsavedWork } from "./use-unsaved-work";
import styles from "./incident-command-board.module.css";

type Props = {
  mayday: IncidentCommandState["mayday"];
  levels: string[];
  units: string[];
  editable: boolean;
  blocked: boolean;
  saving: boolean;
  onSave: (details: MaydayDetails) => Promise<boolean | undefined>;
  onClose: () => void;
};

function NoteField({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void}) {
  return <label className={styles.noteField}>
    <span>{label} (optional)<small aria-hidden="true">{value.length} / {commandNoteLimit}</small></span>
    <textarea rows={3} value={value} maxLength={commandNoteLimit} onChange={event=>onChange(event.target.value)}/>
  </label>;
}

export function IncidentNote({address,saving,online,onClose,onSubmit}:{
  address:string; saving:boolean; online:boolean; onClose:()=>void; onSubmit:(note:string)=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note,setNote] = useState("");
  useUnsavedWork(Boolean(note.trim()),saving);
  useEffect(()=>{
    const element = dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  function close() {
    if (!note.trim() || window.confirm("Discard this unsaved incident note?")) onClose();
  }
  return <dialog ref={dialog} className={styles.maydayDialog} aria-labelledby="note-title"
    onCancel={event=>{event.preventDefault();close();}}>
    <form onSubmit={event=>{event.preventDefault();if(note.trim() && !saving) onSubmit(note.trim());}}>
      <header className={styles.noteHeader}><div><small>COMMAND BOARD</small><h2 id="note-title">Add note</h2>
        <span>{address}</span></div></header>
      <fieldset className={styles.maydayFields}>
        <label className={styles.noteField}>
          <span>Incident note<small aria-hidden="true">{note.length} / {commandNoteLimit}</small></span>
          <textarea required rows={5} maxLength={commandNoteLimit} value={note} onChange={e=>setNote(e.target.value)}/>
        </label>
      </fieldset>
      <p>{online ? "History will show this note with your name and the time saved." : "Updates interrupted. Review and send this draft once reconnected."}</p>
      <footer><button type="button" onClick={close}>Cancel</button>
        <button type="submit" disabled={saving || !note.trim()}>{online ? "Save note" : "Keep draft"}</button></footer>
    </form>
  </dialog>;
}

type ResolveProps = Pick<Props,"mayday"|"saving"|"blocked"|"onClose"> & {
  revision: number;
  onResolve: (resolution:MaydayResolution)=>Promise<boolean | undefined>;
};

export function ResolveMayday({mayday,revision,blocked,saving,onClose,onResolve}:ResolveProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [activation] = useState(mayday.activatedAt);
  const [reviewed,setReviewed] = useState(revision);
  const [confirmed,setConfirmed] = useState(false);
  const [transported,setTransported] = useState<MaydayResolution["transported"]>("Unknown");
  const [notes,setNotes] = useState("");
  const [failed,setFailed] = useState(false);
  const names = mayday.details?.names || "";
  const ended = !mayday.active || activation !== mayday.activatedAt;
  const changed = reviewed !== revision;
  const disabled = ended || changed || blocked || saving || Boolean(names && !confirmed);
  const dirty = notes !== "" || transported !== "Unknown";
  useUnsavedWork(dirty,saving);
  useEffect(()=>{
    const element = dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  function close() {
    if (!saving && (!dirty || window.confirm("Discard your unsaved resolution details?"))) onClose();
  }
  return <dialog ref={dialog} role="alertdialog" aria-labelledby="resolve-title" aria-describedby="resolve-hint"
    className={styles.maydayDialog} onCancel={event=>{event.preventDefault();close();}}>
    <form onSubmit={async event=>{
      event.preventDefault();
      if (disabled) return;
      if (await onResolve({confirmedNames:names,transported,notes})) onClose();
      else setFailed(true);
    }}>
      <header><ShieldAlert size={28} aria-hidden/><div><small>INCIDENT COMMAND</small><h2 id="resolve-title">Resolve active MAYDAY?</h2></div></header>
      <fieldset className={styles.maydayFields} disabled={ended || saving}>
        {names && <label className={styles.confirmNames}>
          <input type="checkbox" checked={confirmed && !changed} disabled={changed} onChange={event=>setConfirmed(event.target.checked)}/>
          <span>Confirm firefighter name(s)<strong>{names}</strong></span>
        </label>}
        <fieldset className={styles.transport}>
          <legend>Firefighter transported? (optional)</legend>
          <div>{maydayAnswers.map(answer=><button type="button" key={answer} aria-pressed={transported===answer}
            onClick={()=>setTransported(answer)}>{answer}</button>)}</div>
        </fieldset>
        <NoteField label="Resolution notes" value={notes} onChange={setNotes}/>
      </fieldset>
      <p id="resolve-hint">Confirm only after command announces the resolution. This updates the board only.</p>
      {ended ? <p role="alert">This MAYDAY is no longer active. Check History before continuing.</p>
        : changed ? <section role="alert">The board changed. Check the current details before resolving.
          <p>{names || "Names unknown"} · {mayday.details?.crew || "Crew unknown"} · {mayday.details?.floor || "Floor unknown"}</p>
          <p className={styles.noteText}>{mayday.details?.notes}</p>
          <button type="button" onClick={()=>{setConfirmed(false);setReviewed(revision);}}>Review complete</button></section>
        : blocked && !saving ? <p role="alert">Saving is unavailable. Check your connection and pending board changes.</p>
        : failed && <p role="alert">Resolution unconfirmed. Check the board before retrying.</p>}
      <footer><button type="button" disabled={saving} onClick={close}>Cancel</button>
        <button type="submit" disabled={disabled}>{saving ? "Saving…" : "Resolve MAYDAY"}</button></footer>
    </form>
  </dialog>;
}

export default function MaydayEditor({mayday, levels, units, editable, blocked, saving, onSave, onClose}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = { ...blankMayday, ...mayday.details };
  const [base, setBase] = useState(saved);
  const [entry, setEntry] = useState(saved);
  const [activation] = useState(mayday.activatedAt);
  const [failed, setFailed] = useState(false);
  const changed = JSON.stringify(base) !== JSON.stringify(saved);
  const dirty = JSON.stringify(entry) !== JSON.stringify(base);
  const ended = !mayday.active || activation !== mayday.activatedAt;
  const fields = editable ? entry : saved;
  useUnsavedWork(dirty, saving);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  function close() {
    if (!saving && (!dirty || window.confirm("Discard your unsaved MAYDAY details?"))) onClose();
  }
  return <dialog ref={dialog} className={styles.maydayDialog} aria-labelledby="mayday-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (!editable || blocked || changed || saving || ended || !dirty) return;
      if (await onSave(entry)) onClose();
      else setFailed(true);
    }}>
      <header><ShieldAlert size={28} aria-hidden/><div><small>INCIDENT COMMAND</small><h2 id="mayday-title">MAYDAY details</h2></div></header>
      <fieldset className={styles.maydayFields} disabled={!editable || ended || saving}>
        <label>Firefighter name(s)
          <input maxLength={240} placeholder="Separate names with commas" value={fields.names} onChange={e=>setEntry({...entry,names:e.target.value})}/>
        </label>
        <label>Crew / unit
          <input list="mayday-units" maxLength={80} value={fields.crew} placeholder="Choose or type a crew" onChange={e=>setEntry({...entry,crew:e.target.value})}/>
          <datalist id="mayday-units">{units.map(unit=><option key={unit} value={unit}/>)}</datalist>
        </label>
        <label>Floor
          <select value={fields.floor} onChange={e=>setEntry({...entry,floor:e.target.value})}>
            <option value="">Unknown</option>
            {fields.floor && fields.floor !== "Roof" && !levels.includes(fields.floor) && <option disabled value={fields.floor}>{fields.floor} (review)</option>}
            {levels.filter(level=>level!=="Level unknown").map(level=><option key={level}>{level}</option>)}
            <option>Roof</option>
          </select>
        </label>
        <label>MAYDAY channel
          <input maxLength={80} value={fields.channel} placeholder="Operating channel" onChange={e=>setEntry({...entry,channel:e.target.value})}/>
        </label>
        {(["alarmUpgraded","extraAmbulance"] as const).map(key=><fieldset key={key}>
          <legend>{key==="alarmUpgraded" ? "Alarm upgraded?" : "Extra ambulance obtained?"}</legend>
          <div>{maydayAnswers.map(answer=><button key={answer} type="button" aria-pressed={fields[key]===answer}
            onClick={()=>setEntry({...entry,[key]:answer})}>{answer}</button>)}</div>
        </fieldset>)}
        <NoteField label="Notes" value={fields.notes ?? ""} onChange={notes=>setEntry({...entry,notes})}/>
      </fieldset>
      <p>Record what you know. Saving updates the board only. It sends no requests to dispatch.</p>
      {ended ? <p role="alert">This MAYDAY is no longer active. Your entries cannot be applied to another MAYDAY.</p>
        : changed && editable ? <section role="alert">
          <strong>Another officer updated the details.</strong>
          <p>Now saved · {saved.names || "Names unknown"} · {saved.crew || "Crew unknown"} · {saved.floor || "Floor unknown"} · Channel {saved.channel || "unknown"} · Alarm upgraded {saved.alarmUpgraded} · Extra ambulance {saved.extraAmbulance}</p>
          <p className={styles.noteText}>Saved notes · {saved.notes || "None"}</p>
          <button type="button" onClick={()=>{setBase(saved);setEntry(saved);setFailed(false);}}>Use saved details</button>
          <button type="button" onClick={()=>{setBase(saved);setFailed(false);}}>Keep my entries for review</button>
        </section>
        : blocked && editable && !saving ? <p role="alert">Saving is unavailable. Check your connection and pending board changes.</p>
        : failed && <p role="alert">Save unconfirmed. Your entries are still here. Check the current board before retrying.</p>}
      <footer><button type="button" disabled={saving} onClick={close}>{dirty ? "Cancel" : "Close"}</button>
        {editable && !ended && <button type="submit" disabled={blocked || changed || saving || !dirty}>{saving ? "Saving…" : "Save MAYDAY details"}</button>}
      </footer>
    </form>
  </dialog>;
}
