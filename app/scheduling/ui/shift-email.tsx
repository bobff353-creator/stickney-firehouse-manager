import { useState } from "react";
import type { Board, Cmd } from "../lib/board";
import { emailMode, emailModes, receivesEmail } from "../lib/shift-email";

export function ShiftEmailSettings({ b, busy, configured, stage }: {
  b: Board; busy: boolean; configured?: boolean; stage: (command: Cmd) => void;
}) {
  const [id, choose] = useState("");
  const people = b.people.filter(p => p.active).sort((a,b) => a.name.localeCompare(b.name));
  const selected = people.find(p => p.id === id);
  const missing = people.filter(p => b.profileEmailReady?.[p.id] === false);
  const overrides = people.filter(p => b.shiftEmail?.overrides[p.id]);
  const rule = (member: string) => (
    <label className="field">
      {member ? "Employee email rule" : "Department default"}
      <select disabled={busy} value={member ? b.shiftEmail?.overrides[member] || "Department default" : b.shiftEmail?.mode || "Off"}
        onChange={e => stage({action:"shiftEmail", member, mode:e.target.value as typeof emailModes[number] | "Department default"})}>
        {member && <option>Department default</option>}
        {emailModes.map(mode => <option key={mode}>{mode}</option>)}
      </select>
    </label>
  );
  return <section className="panel pad stack" aria-label="Shift email">
    <div className="row between">
      <h2>Shift email</h2>
      <span className="tag">{overrides.length} individual {overrides.length === 1 ? "rule" : "rules"}</span>
    </div>
    <p>Send a private email for each enabled shift alert to the address in Employees. Phone permission is separate.</p>
    {!b.immediate?.enabled && <p className="alert">Immediate shift alerts are off. Email is paused.</p>}
    {configured === false && <p className="alert">Email delivery is unavailable. Check the sender configuration.</p>}
    {rule("")}
    <small><strong>Required</strong> locks email on. <strong>Off</strong> locks it off. <strong>Member choice</strong> lets firefighters decide in My schedule → Reminders.</small>
    <section className="limitRow">
      <h3>Individual exceptions</h3>
      <label className="field">Choose a member
        <select value={selected?.id || ""} disabled={busy} onChange={e => choose(e.target.value)}>
          <option value="">Select an employee</option>
          {people.map(p => <option key={p.id} value={p.id}>{p.name}{b.shiftEmail?.overrides[p.id] ? " · " + emailMode(b,p.id) : ""}</option>)}
        </select>
      </label>
      {selected && <>
        {rule(selected.id)}
        <small>{selected.name} · {emailMode(b,selected.id)} · {b.profileEmailReady?.[selected.id] === false
          ? "Update the email in Employees" : receivesEmail(b,selected) ? "Email enabled by rule" : "Email off"}</small>
      </>}
      <small>An individual rule overrides the department setting. Select Department default to remove the exception.</small>
    </section>
    {!!missing.length && <details><summary>Check profile email in Employees ({missing.length})</summary>
      <p>These members need a valid email address before they can receive alerts.</p>
      {missing.map(p => <div key={p.id}>{p.name}</div>)}
    </details>}
  </section>;
}
