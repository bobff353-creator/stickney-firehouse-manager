// Groups organize equipment without changing its issue category or checklist routing.
export const equipmentGroups = [
  ["nozzles", "Nozzles & appliances"],
  ["hose", "Hose & fittings"],
  ["hand_tools", "Hand tools"],
  ["power_tools", "Power tools"],
  ["rescue", "Rescue & extrication"],
  ["ladders", "Ladders"],
  ["lighting", "Lighting & electrical"],
  ["radios", "Radios & communications"],
  ["medical", "EMS & medical supplies"],
  ["air", "SCBA & breathing air"],
  ["ppe", "Protective gear"],
  ["hazmat", "Hazmat & detection"],
  ["other", "Other"],
] as const;

export function equipmentGroupLabel(id: unknown) {
  return equipmentGroups.find(([key]) => key === id)?.[1] ?? "";
}

export function validEquipmentGroup(id: unknown) {
  return id === undefined || id === null || id === "" || Boolean(equipmentGroupLabel(id));
}
