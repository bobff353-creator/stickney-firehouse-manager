import { useEffect, useRef, useState } from "react";
import { formatEmployeeName } from "./employee-names";
import {
  customPosition, matchingPosition, positionAssignee, chiefPositions, sideChiefs, divisionChiefs, positionLabel,
  type CommandPosition, type PositionChoice, type IncidentCommandState,
} from "./incident-command-state";
import { useUnsavedWork } from "./use-unsaved-work";
import styles from "./incident-command-board.module.css";

type Props = {
  initial: CommandPosition | null;
  state: IncidentCommandState;
  units: string[];
  ritChiefs: string[];
  personnel: {id:string; name:string; rank:string}[];
  ritDirty: boolean;
  disabled: boolean;
  online: boolean;
  label: (id:string)=>string;
  onClose: ()=>void;
  onSave: (key:PositionChoice, value:string)=>void;
};

export default function PositionEditor({initial,state,units,ritChiefs,personnel,ritDirty,disabled,online,label,onClose,onSave}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [original] = useState(state);
  const [choice,setChoice] = useState<PositionChoice | "other" | "">(initial ?? "");
  const [title,setTitle] = useState("");
  const saved = initial ? positionAssignee(original,initial) : "";
  const [selection,setSelection] = useState(saved.startsWith("manual:") ? "manual" : saved);
  const [name,setName] = useState(saved.startsWith("manual:") ? saved.slice(7) : "");
  const key = choice === "other" ? customPosition(title) : choice || null;
  const value = selection === "manual" ? (name.trim() ? "manual:"+name.trim() : "") : selection;
  const rit = key === "RIT Chief";
  const splitRole = state.positions.Scribe ? "Scribe" : state.positions["Plans Chief"] ? "Plans Chief" : null;
  const current = key === "Scribe / Plans" ? splitRole : key && matchingPosition(state,key);
  const latest = current ? positionAssignee(state,current) : "";
  const conflict = latest !== saved;
  const unitOptions = rit ? ritChiefs : units;
  const unavailable = selection && selection !== "manual" && (rit || !personnel.some(person=>person.id===selection))
    && (!selection.startsWith("unit:") || !unitOptions.includes(selection.slice(5)));
  const blocked = disabled || conflict || (rit && ritDirty);
  const dirty = value !== saved || Boolean(title.trim());
  useUnsavedWork(dirty,false);
  useEffect(()=>{
    const element = dialog.current!;
    element.showModal();
    return ()=>element.close();
  },[]);
  function cancel() {
    if (!dirty || window.confirm("Discard this unsaved command position?")) onClose();
  }
  const roleOption = (role:CommandPosition) => {
    const assigned = Boolean(positionAssignee(state,role));
    return <option key={role} value={role} disabled={assigned}>{positionLabel(role)}{assigned ? " · Assigned" : ""}</option>;
  };
  const canSave = key && !blocked && !unavailable && value && value !== saved;
  return <dialog ref={dialog} className={styles.maydayDialog} aria-labelledby="position-title"
    onCancel={event=>{event.preventDefault();cancel();}}>
    <form onSubmit={event=>{event.preventDefault();if (canSave && key) onSave(key,value);}}>
      <header className={styles.noteHeader}><div><small>{state.mayday.active ? "MAYDAY ACTIVE · " : ""}COMMAND POSITIONS</small>
        <h2 id="position-title">{initial ? positionLabel(initial) : "Add position"}</h2></div></header>
      <fieldset className={styles.maydayFields}>
        {!initial && <label className={styles.noteField}>Position
          <select value={choice} onChange={event=>{
            const next = event.target.value as typeof choice;
            setChoice(next);
            if (next === "RIT Chief" || choice === "RIT Chief") setSelection("");
          }}>
            <option value="">Choose a position</option>
            <optgroup label="Command">{chiefPositions.map(roleOption)}
              <option value="Scribe / Plans" disabled={!!splitRole}>Scribe / Plans (both)</option>
            </optgroup>
            <optgroup label="Building sides">{sideChiefs.map(roleOption)}</optgroup>
            <option value="other">Other position…</option>
            <optgroup label="Division / Floor">{roleOption("Basement Chief")}{divisionChiefs.map(roleOption)}</optgroup>
          </select>
        </label>}
        {choice === "other" && <label className={styles.noteField}>Position name
          <input maxLength={48} placeholder="e.g. Water Supply Chief" value={title} onChange={e=>setTitle(e.target.value)}/>
        </label>}
        <label className={styles.noteField}>Assign to
          <select id="icb-command-assignees" disabled={!choice} value={selection} onChange={event=>setSelection(event.target.value)}>
            <option value="">{rit ? (ritChiefs.length ? "Choose an unassigned unit" : "No free units") : "Choose a name or unit"}</option>
            {unavailable && <option value={selection} disabled>{label(selection)} · {rit && saved === selection && !selection.startsWith("unit:") ? "Saved" : "Unavailable"}</option>}
            {!rit && <option value="manual">Enter name or unit…</option>}
            {unitOptions.length > 0 && <optgroup label="Units on scene">{unitOptions.map(id=><option key={id} value={"unit:"+id}>{id}</option>)}</optgroup>}
            {!rit && <optgroup label="Employees">{personnel.map(person=><option key={person.id} value={person.id}>{formatEmployeeName(person.name)}{person.rank ? " · "+person.rank : ""}</option>)}</optgroup>}
          </select>
        </label>
        {selection === "manual" && <label className={styles.noteField}>Name or unit
          <input maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>
        </label>}
      </fieldset>
      {choice === "other" && title && !key && <p role="alert">Enter a different position name or choose a listed position.</p>}
      {key === "Scribe / Plans" && <p>Assign one person to both roles. You can change each separately later.</p>}
      {rit && <p>{ritDirty ? "Save or review your pending RIT Team changes first." : "This also updates the chief in RIT Team."}</p>}
      {conflict && <p role="alert">This position has changed. Current assignment: {latest ? label(latest) : "Unassigned"}. Close and reopen to review it.</p>}
      {unavailable && saved !== selection && <p role="alert">Choose an available unit.</p>}
      {!online && <p>Updates interrupted. Review and send your draft after reconnecting.</p>}
      <footer>
        {initial && saved && <button type="button" disabled={blocked} onClick={()=>{
          if (window.confirm("Clear "+label(saved)+" from "+positionLabel(initial)+"?")) onSave(initial,"");
        }}>Clear assignment</button>}
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="submit" disabled={!canSave}>{online ? "Save position" : "Keep draft"}</button>
      </footer>
    </form>
  </dialog>;
}
