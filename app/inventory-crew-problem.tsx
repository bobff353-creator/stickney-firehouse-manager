"use client";

import { useState, type FormEvent } from "react";
import { useUnsavedWork } from "./use-unsaved-work";

type Rig = { id: string; name: string };
type Equipment = Rig & { apparatus_id?: string; compartment_label?: string; asset_number?: string };

export default function InventoryCrewProblem({ rigs, equipment, stock, rigId, busy, onSave }: {
  rigs: Rig[];
  equipment: Equipment[];
  stock: Rig[];
  rigId?: string;
  busy: boolean;
  onSave: (problem: Record<string, unknown>) => Promise<boolean>;
}) {
  const [rig, setRig] = useState(() => rigs.some(item => item.id === rigId) ? rigId! : "");
  const [subject, setSubject] = useState("rig");
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState("medium");
  const [notes, setNotes] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [saved, setSaved] = useState(false);
  useUnsavedWork(Boolean(notes.trim()), busy);
  const candidates: Equipment[] = subject === "stock" ? stock : equipment.filter(item => item.apparatus_id === rig);
  const search = query.trim().toLowerCase();
  const options = candidates.filter(item => item.id === target ||
    [item.name, item.compartment_label, item.asset_number].join(" ").toLowerCase().includes(search));
  const validTarget = subject === "rig" || candidates.some(item => item.id === target);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !rig || !validTarget || !notes.trim()) return;
    setAttempted(true);
    const confirmed = await onSave({
      action: "report_problem", apparatusId: rig, priority, notes: notes.trim(),
      equipmentId: subject === "item" ? target : "", stockItemId: subject === "stock" ? target : "",
    });
    if (!confirmed) return;
    setSaved(true);
    setNotes("");
    setAttempted(false);
  }

  return <section className="ops-card crew-writeup-form">
    <header><div><h2>Report a problem</h2><p>For an immediate safety problem, contact the officer directly.</p></div></header>
    {saved ? <div role="status"><p><strong>Work order saved.</strong> The repair team can review it under Work orders.</p>
      <button type="button" onClick={() => { setSaved(false); setTarget(""); setQuery(""); setSubject("rig"); setPriority("medium"); }}>Report another problem</button>
    </div> : !rigs.length ? <p>No saved rigs are available. Refresh before reporting.</p> : <form className="ops-form ops-form-wide" onSubmit={submit}>
      <label>Rig<select aria-label="Rig" value={rig} disabled={busy} required onChange={event => { setRig(event.target.value); setTarget(""); setQuery(""); }}>
        <option value="">Choose a rig</option>{rigs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>What has a problem?<select aria-label="What has a problem?" value={subject} disabled={busy} onChange={event => { setSubject(event.target.value); setTarget(""); setQuery(""); }}>
        <option value="rig">The rig itself</option><option value="item">Equipment, air pack, or onboard medication</option><option value="stock">Medication or supply stock</option>
      </select></label>
      {subject !== "rig" && <><label>Find the item<input type="search" value={query} disabled={busy} onChange={event => setQuery(event.target.value)} placeholder="Name, compartment, or asset number" /></label>
        <label>Item<select aria-label="Item" value={target} disabled={busy || !rig} required onChange={event => setTarget(event.target.value)}>
          <option value="">Choose an item</option>{options.map(item => <option key={item.id} value={item.id}>{[item.name, item.compartment_label, item.asset_number].filter(Boolean).join(" · ")}</option>)}
        </select></label>{rig && !options.length && <p className="ops-span-2" role="status">No matching items. Try a different search.</p>}</>}
      <label>Priority<select aria-label="Priority" value={priority} disabled={busy} onChange={event => setPriority(event.target.value)}>
        <option value="medium">Medium</option><option value="routine">Routine</option><option value="high">High</option><option value="critical">Critical</option>
      </select></label>
      <label className="ops-span-2">What happened?<textarea required maxLength={1000} rows={4} value={notes} disabled={busy} onChange={event => setNotes(event.target.value)} /></label>
      {attempted && !busy && <p className="ops-span-2" role="status">Save wasn’t confirmed. Your details are still here. Retry to check the save.</p>}
      <button type="submit" className="ops-primary" disabled={busy || !rig || !validTarget || !notes.trim()}>{busy ? "Saving…" : attempted ? "Retry work order" : "Submit work order"}</button>
    </form>}
  </section>;
}
