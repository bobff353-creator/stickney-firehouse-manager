"use client";

import { useState } from "react";

export type ChecklistLibraryRow = {
  id: string;
  name: string;
  items: number;
  activeWindows: number;
  savedWindows: number;
};

export default function InventoryChecklistLibrary({ rig, rows, onEdit, onSchedule }: {
  rig: string;
  rows: ChecklistLibraryRow[];
  onEdit: (type: string) => void;
  onSchedule: (type: string) => void;
}) {
  const [filter, setFilter] = useState<"all" | "setup" | "scheduled">("all");
  const shown = rows.filter(row => filter === "all" || (filter === "setup" ? row.items === 0 : row.activeWindows > 0));
  return <section className="ops-card setup-checklist-library" aria-label="Checklist library">
    <header><div><h3>Checklist library</h3><p>{rig || "Choose a rig"} · {rows.length} checklist types</p></div></header>
    <nav className="inventory-task-nav" aria-label="Checklist library filters">
      {([["all", "All"], ["setup", "Needs items"], ["scheduled", "Scheduled"]] as const).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
    </nav>
    <div className="setup-library-rows">{shown.map(row => <article key={row.id} className="setup-library-row">
      <div><h4>{row.name}</h4>
        <p>{row.items ? `${row.items} ${row.items === 1 ? "item" : "items"} configured` : "No active items configured"}
          {row.activeWindows ? ` · ${row.activeWindows} active ${row.activeWindows === 1 ? "schedule" : "schedules"}` : row.savedWindows ? " · Saved schedules are paused" : " · No fixed schedule saved"}</p>
      </div>
      <div className="setup-library-actions">
        <button type="button" className="ops-primary" aria-label={`Edit ${row.name}`} onClick={() => onEdit(row.id)}>Edit checklist</button>
        <button type="button" aria-label={`Schedule ${row.name}`} onClick={() => onSchedule(row.id)}>Schedule</button>
      </div>
    </article>)}</div>
    {shown.length === 0 && <p role="status">No checklists match this view.</p>}
  </section>;
}
