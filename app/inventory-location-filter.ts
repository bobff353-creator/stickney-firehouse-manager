type Row = Record<string, unknown>;
const text = (value: unknown) => value == null ? '' : String(value);
const containerTypes = new Set(['bag', 'kit', 'toolbox', 'container']);

/** Group before paging. A search hit can bring its parent along for context,
 * but never bring in siblings that did not match the filters. */
export function inventoryAdminGroups<T extends Row>(matches: T[], rigItems: T[]) {
  const byId = new Map(rigItems.filter(row => !row.retired_at).map(row => [text(row.id), row]));
  const totals = new Map<string, number>();
  const parentOf = (item: T) => {
    if (!item.parent_equipment_id) return undefined;
    const parent = byId.get(text(item.parent_equipment_id));
    if (!parent || parent.parent_equipment_id || parent.apparatus_id !== item.apparatus_id ||
        parent.compartment_id !== item.compartment_id) return undefined;
    return parent;
  };
  for (const row of byId.values()) {
    const parent = parentOf(row);
    if (parent) totals.set(text(parent.id), (totals.get(text(parent.id)) ?? 0) + 1);
  }
  const groups = new Map<string, { item: T; children: T[]; total: number }>();
  for (const row of matches) {
    const parent = parentOf(row);
    const item = parent ?? row;
    const id = text(item.id);
    const group = groups.get(id) ?? { item, children: [], total: totals.get(id) ?? 0 };
    if (parent) group.children.push(row);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** Scope choices by saved IDs, never by potentially duplicated display names. */
export function inventoryLocationFilter<T extends Row>(equipment:T[], compartments:Row[], rigId:string, selection:{rigId:string;locationId:string;containerId:string}) {
  const items=equipment.filter(item=>text(item.apparatus_id)===rigId&&!item.retired_at);
  const locations=compartments.filter(row=>text(row.apparatus_id)===rigId).map(row=>({id:text(row.id),label:text(row.label)||'Unnamed location'}));
  // Keep orphaned location IDs reachable rather than hiding saved equipment.
  for(const item of items)if(item.compartment_id&&!locations.some(row=>row.id===text(item.compartment_id)))locations.push({id:text(item.compartment_id),label:text(item.compartment_label)||'Saved location (not configured)'});
  locations.sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
  const requested=selection.rigId===rigId?selection.locationId:'';
  const locationId=requested==='unassigned'||locations.some(row=>row.id===requested)?requested:'';
  const inLocation=items.filter(item=>!locationId||(locationId==='unassigned'?!item.compartment_id:text(item.compartment_id)===locationId));
  const parentIds=new Set(inLocation.map(item=>text(item.parent_equipment_id)).filter(Boolean));
  const containers=locationId?inLocation.filter(item=>containerTypes.has(text(item.item_type))||parentIds.has(text(item.id))).sort((a,b)=>text(a.name).localeCompare(text(b.name),undefined,{numeric:true})):[];
  const containerId=locationId&&(selection.containerId==='loose'||containers.some(item=>text(item.id)===selection.containerId))?selection.containerId:'';
  return {locations,locationId,containers,containerId,hasUnassigned:items.some(item=>!item.compartment_id),items:inLocation.filter(item=>!containerId||(containerId==='loose'?!item.parent_equipment_id:text(item.id)===containerId||text(item.parent_equipment_id)===containerId))};
}

const checkLabels1201 = new Set(["vehicle", "front tires", "rear tires", "pump / booster & foam tank"]);

// Legacy inspection groups share the location table. Keep their IDs for checks and history.
export function isChecklistLocation(departmentId: string, rig: unknown, label: unknown) {
  return departmentId === "14a76771-4c24-481b-8def-e6cce005c17b" && text(rig).trim() === "1201"
    && checkLabels1201.has(text(label).trim().replace(/\s+/g, " ").toLowerCase());
}
