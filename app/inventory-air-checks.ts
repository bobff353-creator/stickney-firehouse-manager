/** Shared saved-check preview. Existing checklist positions remain until an admin edits them. */
export type AirRow = Record<string, string | number | boolean | string[] | null>;
export type AirCheckLine = { section: "pack" | "rit" | "spare"; label: string; slot: string; equipment_id: string | null; mounted_equipment_id?: string; mounted_asset_number?: string; asset_number: string | null; location: string | null };

export function airTemplateLines(template?: AirRow): AirCheckLine[] {
  if (!template || template.active === false) return [];
  const lines: AirCheckLine[] = [];
  const add = (section: AirCheckLine["section"], slotLabel: string, label = slotLabel) => lines.push({
    section, label, slot: `${section}:${slotLabel}`, equipment_id: null, asset_number: null, location: null,
  });
  if (Array.isArray(template.pack_positions)) template.pack_positions.forEach(label => add("pack", label));
  if (template.include_rit) add("rit", "R.I.T. Bag");
  const count = Number(template.spare_bottle_count || 0);
  const labels = Array.isArray(template.spare_bottle_labels) && template.spare_bottle_labels.length === count
    ? template.spare_bottle_labels : [];
  for (let index = 0; index < count; index++) add("spare", `Spare #${index + 1}`, labels[index]);
  return lines;
}

export function airCheckLines(template: AirRow | undefined, equipment: AirRow[], apparatusId: string, role?: "frontline" | "reserve" | null): AirCheckLine[] {
  const reserve = role === "reserve";
  const lines = airTemplateLines(template).filter(line => !reserve || line.section !== "rit");
  const assets = equipment.filter(item => item.apparatus_id === apparatusId && item.scba_asset_kind && !item.retired_at
    && (!reserve || (item.scba_check_slot !== "rit:pack" && item.scba_check_slot !== "rit:R.I.T. Bag")))
    .sort((a, b) => String(a.asset_number).localeCompare(String(b.asset_number)));
  const ritPack = assets.find(item => item.scba_asset_kind === "pack" && item.scba_check_slot === "rit:pack");
  if (ritPack) {
    const index = lines.findIndex(line => line.section === "rit");
    if (index >= 0) lines.splice(index, 1);
  }
  for (const asset of assets.filter(item => item.scba_asset_kind === "pack").concat(assets.filter(item => item.scba_asset_kind === "bottle"))) {
    const minutes = String(asset.name).match(/([0-9]+ min) bottle$/)?.[1];
    const duration = minutes ? " (" + minutes + ")" : "";
    const ritBottle = asset.scba_check_slot === "rit:R.I.T. Bag";
    const mounted = asset.scba_asset_kind === "bottle" && lines.find(line =>
      line.section === "pack" && line.equipment_id && !line.mounted_equipment_id &&
      (ritBottle ? line.equipment_id === ritPack?.id :
        line.equipment_id !== ritPack?.id && asset.scba_check_slot === "mounted:" + line.equipment_id));
    if (mounted) {
      mounted.mounted_equipment_id = String(asset.id);
      mounted.mounted_asset_number = String(asset.asset_number);
      const position = mounted.label.slice(0, -(" · ID " + mounted.asset_number).length);
      mounted.label = position + " · Pack " + mounted.asset_number + " · Bottle " + asset.asset_number + duration;
      continue;
    }
    const matched = lines.find(line => line.slot === asset.scba_check_slot && !line.equipment_id);
    const label = matched?.label || (asset === ritPack ? "RIT bag" : ritBottle ? "RIT bag · Bottle" : String(asset.name));
    const line: AirCheckLine = {
      section: matched?.section || (asset.scba_asset_kind === "pack" ? "pack" : ritBottle ? "rit" : "spare"),
      label: matched?.section === "spare" && Array.isArray(template?.spare_bottle_labels) && template.spare_bottle_labels.length === template.spare_bottle_count
        ? `${label} · Bottle ${asset.asset_number}${duration}` : `${label} · ID ${asset.asset_number}`,
      slot: matched?.slot || "", equipment_id: String(asset.id), asset_number: String(asset.asset_number),
      location: String(asset.compartment_label || ""),
    };
    if (matched) Object.assign(matched, line); else lines.push(line);
  }
  return lines;
}
