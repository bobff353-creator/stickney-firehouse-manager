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
export function inventoryLocationFilter<T extends Row>(equipment:T[], compartments:Row[], rigId:string, selection:{rigId:string;locationId:string;containerId:string}, allLocations:Row[] = compartments) {
  // Keep inspection sections in checklist setup. A genuinely orphaned item remains reachable.
  const hidden = new Set(allLocations === compartments ? [] : allLocations.filter(row => row.apparatus_id === rigId).map(row => row.id));
  if (hidden.size) for (const row of compartments) hidden.delete(row.id);
  const items=equipment.filter(item=>text(item.apparatus_id)===rigId&&!item.retired_at&&!hidden.has(item.compartment_id));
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

// The original Stickney checklists stored inspection headings in the location table.
// An empty, mixed-use or unrecognized location stays available for storage.
const stickneyDepartment = "14a76771-4c24-481b-8def-e6cce005c17b";
const inspectionHeadings = new Set([
  "vehicle", "front tires", "rear tires", "pump / booster & foam tank", "pump / booster tank",
  "tools & equipment", "disinfection / cleaning", "engine compartment", "lights & electrical",
  "oxygen", "cot", "miscellaneous", "mechanical",
]);

export function isChecklistLocation(departmentId: string, label: unknown, entries: readonly Row[] = []) {
  if (departmentId !== stickneyDepartment
    || !inspectionHeadings.has(text(label).trim().replace(/\s+/g, " ").toLowerCase())) return false;
  return Array.isArray(entries) && entries.length > 0 && entries.every(item =>
    item.item_type === "individual" && !item.serial_number && !item.barcode && !item.parent_equipment_id && !item.scba_asset_kind
    && /daily check|weekly check|weekly pump checklist|aladtec form 393/i.test(text(item.source_form))
    && Array.isArray(item.check_types) && item.check_types.every((type: unknown) => type === "daily" || type === "weekly"));
}

// Only the nine original 1203 placeholders. A new, renamed or populated location stays visible.
export function isEmpty1203Placeholder(departmentId: string, rig: unknown, location: Row, entries: readonly Row[]) {
  return departmentId === stickneyDepartment && text(rig).trim() === "1203"
    && text(location.created_at).startsWith("2026-07-31T")
    && /^(?:[1-8]|pump)$/.test(text(location.label))
    && Array.isArray(entries) && entries.length === 0;
}
