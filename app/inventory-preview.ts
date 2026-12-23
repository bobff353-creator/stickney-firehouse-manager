import { dailyPressure } from "./inventory-daily.ts";

type InventoryRow = Record<string, string | number | boolean | string[] | null>;

/** Saved template only. Preview IDs are never persisted or used to start checks. */
export function inventoryPreviewItems(equipment: InventoryRow[], compartments: InventoryRow[], apparatusId: string, checkType: string): InventoryRow[] {
  const locations = new Map(compartments.map(row => [String(row.id), row]));
  return equipment.filter(row => row.apparatus_id === apparatusId && !row.retired_at && Array.isArray(row.check_types) && row.check_types.includes(checkType))
    .sort((a,b) => Number(locations.get(String(a.compartment_id))?.sort_order ?? Number.MAX_SAFE_INTEGER) - Number(locations.get(String(b.compartment_id))?.sort_order ?? Number.MAX_SAFE_INTEGER)
      || String(locations.get(String(a.compartment_id))?.label ?? '').localeCompare(String(locations.get(String(b.compartment_id))?.label ?? ''), undefined, {numeric:true})
      || Number(a.item_order ?? 0) - Number(b.item_order ?? 0))
    .map(row => {
      const pressure = checkType === 'daily' && dailyPressure(row);
      const mode = pressure && row.response_type === 'pass_fail'
        ? (Number(row.quantity_required) > 1 ? 'equipment_readings' : 'psi') : row.response_type;
      const fields = Array.isArray(row.check_fields) ? row.check_fields : [];
      return {...row, id:`preview-${row.id}`, equipment_id:row.id, equipment_name:row.name, compartment_label:locations.get(String(row.compartment_id))?.label ?? 'Location not assigned', result:'pending', numeric_reading:null, checked_by:null, checked_at:null,
      drug_schema:pressure||checkType==='drug'||row.response_type==='medication'||['psi','fill_level','equipment_readings'].includes(String(row.response_type))?JSON.stringify({version:1,title:row.name,requiredFields:pressure && mode==='equipment_readings' && !fields.includes('psi') ? [...fields,'psi'] : fields,mode:mode||'pass_fail',...(pressure ? {minimumPsi:4100} : {}),expectedQuantity:Number(row.quantity_required||1),location:[row.apparatus_name,locations.get(String(row.compartment_id))?.label].filter(Boolean).join(' · ')}):null,
      };
    });
}
