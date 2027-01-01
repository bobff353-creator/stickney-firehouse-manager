import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { blankMayday, maydayAnswers, type MaydayDetails, type IncidentCommandState } from "./incident-command-state";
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

export default function MaydayEditor({mayday, levels, units, editable, blocked, saving, onSave, onClose}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = mayday.details ?? blankMayday;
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
      </fieldset>
      <p>Record what you know. Saving updates the board only. It sends no requests to dispatch.</p>
      {ended ? <p role="alert">This MAYDAY is no longer active. Your entries cannot be applied to another MAYDAY.</p>
        : changed && editable ? <section role="alert">
          <strong>Another officer updated the details.</strong>
          <p>Now saved · {saved.names || "Names unknown"} · {saved.crew || "Crew unknown"} · {saved.floor || "Floor unknown"} · Channel {saved.channel || "unknown"} · Alarm upgraded {saved.alarmUpgraded} · Extra ambulance {saved.extraAmbulance}</p>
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
