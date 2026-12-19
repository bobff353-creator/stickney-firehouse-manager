import { useRef } from "react";
import { InventoryWorkIcon } from "./inventory-work-icon";

export type ApparatusSetupArea = "checks" | "apparatus" | "equipment" | "air" | "stock" | "repairs" | "maintenance" | "settings" | "import";

const primary = [
  { id: "apparatus", label: "Apparatus & locations", icon: "rig" },
  { id: "equipment", label: "Equipment & kits", icon: "equipment" },
  { id: "checks", label: "Checklists & schedules", icon: "check" },
  { id: "air", label: "Air packs & bottles", icon: "air" },
] as const;

const other = [
  { id: "stock", label: "Medication & stock" },
  { id: "repairs", label: "Work orders" },
  { id: "maintenance", label: "Preventive maintenance" },
  { id: "import", label: "Import records" },
  { id: "settings", label: "Fleet settings" },
] as const;

export function ApparatusSetupNavigation({ current, canManageRepairs, onSelect }: {
  current: ApparatusSetupArea;
  canManageRepairs: boolean;
  onSelect: (id: ApparatusSetupArea) => void;
}) {
  const extra = other.filter(({ id }) => canManageRepairs || (id !== "maintenance" && id !== "repairs"));
  const selected = extra.find(entry => entry.id === current);
  const menu = useRef<HTMLDetailsElement>(null);
  function choose(id: ApparatusSetupArea) {
    if (menu.current?.open) {
      if (menu.current.contains(document.activeElement)) menu.current.querySelector("summary")?.focus();
      menu.current.open = false;
    }
    onSelect(id);
  }

  return <nav className="apparatus-admin-menu" aria-label="Administrator configuration workspaces">
    <label className="apparatus-admin-picker">Setup section
      <select aria-label="Setup section" value={current} onChange={event => choose(event.target.value as ApparatusSetupArea)}>
        {[...primary, ...extra].map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
      </select>
    </label>
    {primary.map(entry => <button type="button" key={entry.id} aria-current={current === entry.id ? "page" : undefined}
      onClick={() => choose(entry.id)}><InventoryWorkIcon name={entry.icon}/>{entry.label}</button>)}
    <details ref={menu} className="setup-more" onKeyDown={event => {
      if (event.key === "Escape") {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}>
      <summary className={selected ? "selected" : undefined}>{selected?.label || "More"} <InventoryWorkIcon name="next"/></summary>
      <div>{extra.map(entry => <button type="button" key={entry.id} aria-current={current === entry.id ? "page" : undefined}
        onClick={() => choose(entry.id)}>{entry.label}</button>)}</div>
    </details>
  </nav>;
}
