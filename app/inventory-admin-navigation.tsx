export type ApparatusSetupArea = "checks" | "apparatus" | "equipment" | "air" | "stock" | "repairs" | "maintenance" | "settings";

const groups: { name: string; entries: { id: ApparatusSetupArea; label: string; purpose: string }[] }[] = [
  {
    name: "Checks",
    entries: [
      { id: "checks", label: "Checklists & schedules", purpose: "Choose a rig and checklist, then edit its items, due times, or crew preview." },
      { id: "air", label: "Air packs & bottles", purpose: "Find the individual packs and cylinders assigned to your fleet." },
    ],
  },
  {
    name: "Apparatus & equipment",
    entries: [
      { id: "apparatus", label: "Apparatus & locations", purpose: "Manage apparatus records, compartments, photos, and hotspots." },
      { id: "equipment", label: "Equipment & kits", purpose: "Find equipment by rig and compartment, or open a bag, kit, or tool box." },
      { id: "stock", label: "Medication & stock", purpose: "Review quantities and expirations, add supplies, and act on restock requests." },
    ],
  },
  {
    name: "Repairs & service",
    entries: [
      { id: "repairs", label: "Work orders", purpose: "Review crew reports, update open work, and plan repairs." },
      { id: "maintenance", label: "Preventive maintenance", purpose: "Review service history, open work, and equipment reminders." },
    ],
  },
  { name: "Configuration", entries: [{ id: "settings", label: "Fleet settings", purpose: "Review and change which engine is first out." }] },
];

export function ApparatusSetupNavigation({ current, canManageRepairs, onSelect }: {
  current: ApparatusSetupArea;
  canManageRepairs: boolean;
  onSelect: (id: ApparatusSetupArea) => void;
}) {
  const available = groups.filter(group => canManageRepairs || group.name !== "Repairs & service");
  return <nav className="apparatus-admin-menu" aria-label="Administrator configuration workspaces">
    <label className="apparatus-admin-picker">Setup section
      <select aria-label="Setup section" value={current} onChange={event => onSelect(event.target.value as ApparatusSetupArea)}>
        {available.map(group => <optgroup key={group.name} label={group.name}>
          {group.entries.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </optgroup>)}
      </select>
    </label>
    {available.map(group => <div key={group.name} className="apparatus-admin-group">
      <span className="apparatus-admin-group-label">{group.name}</span>
      {group.entries.map(entry => <button type="button" key={entry.id} aria-current={current === entry.id ? "page" : undefined}
        onClick={() => onSelect(entry.id)}>{entry.label}</button>)}
    </div>)}
  </nav>;
}

export function ApparatusSetupHeading({ area }: { area: ApparatusSetupArea }) {
  const group = groups.find(group => group.entries.some(entry => entry.id === area));
  const entry = group?.entries.find(entry => entry.id === area);
  return entry ? <header className="apparatus-admin-heading">
    <p className="apparatus-admin-group-label">{group?.name}</p>
    <h2>{entry.label}</h2>
    <p>{entry.purpose}</p>
  </header> : null;
}
