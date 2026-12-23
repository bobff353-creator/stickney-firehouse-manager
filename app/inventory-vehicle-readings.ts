const tankLevels = ["Full", "3/4", "1/2", "1/4", "Empty"];
const fuelLevels = ["Full", "7/8", "3/4", "5/8", "1/2", "3/8", "1/4", "1/8"];

export type Reading = {
  label: string;
  options?: string[];
  issueOptions?: string[];
  commentLabel?: string;
  instruction?: string;
  target?: number;
  max?: number;
  unit?: string;
};

const fuel: Reading = { label: "Fuel level", options: fuelLevels, issueOptions: fuelLevels.slice(3), commentLabel: "Vehicle comments", instruction: "Minimum 3/4 tank." };
const refillFuel: Reading = { ...fuel, issueOptions: fuelLevels.slice(2), instruction: "Fill at or below 3/4." };
const fullWater: Reading = { label: "Water level", options: tankLevels, issueOptions: tankLevels.slice(1), instruction: "Full required.", commentLabel: "Pump and tank comments" };
const weekly1201Water: Reading = { label: "Water level", options: tankLevels, commentLabel: "Pump and tank comments" };
const eighthsWater: Reading = { ...fullWater, options: [...fuelLevels.slice(0, -1), "Empty"], issueOptions: [...fuelLevels.slice(1, -1), "Empty"] };
const ritPressure: Reading = { label: "R.I.T. cylinder pressure", target: 4500, max: 6000, unit: "PSI", commentLabel: "Cab comments" };
const coolant: Reading = { label: "Coolant / radiator level", options: ["Low", "In range", "High"], issueOptions: ["Low", "High"] };
const def: Reading = { label: "DEF level", options: ["Full", "7/8", "3/4", "5/8", "1/2", "3/8", "1/4", "Empty"], issueOptions: ["1/2", "3/8", "1/4", "Empty"], instruction: "Refill at 1/2. The checklist calls for one 2.5-gallon container." };
const engineHours: Reading = { label: "Engine hours", unit: "hours" };
const pumpHours: Reading = { label: "Pump hours", unit: "hours" };

// These saved equipment IDs identify the readings on the submitted Stickney forms.
// Matching an ID keeps similarly named rows on other rigs and checklists independent.
const readings: Record<string, { check: "daily" | "weekly" | "both"; reading: Reading }> = {
  "6debfe83-f135-4798-a77a-61879a4a5b14": { check: "weekly", reading: weekly1201Water },
  "cb442364-b056-43cd-b35e-7f47c95f948d": { check: "daily", reading: ritPressure },
  "61e2cbe9-266c-44bf-9744-2f40a368c513": { check: "weekly", reading: fullWater },
  "241e2aa7-00a3-48ef-a443-3876c11ed9fb": { check: "daily", reading: fullWater },
  "98bb0fd3-c7d6-4987-8bd6-1fc5912683f6": { check: "weekly", reading: coolant },
  "ed0d02bf-5b36-4ae2-b919-748493e391be": { check: "daily", reading: fuel },
  "e77c7670-25f5-46bb-8b24-5119ec59d84b": { check: "weekly", reading: fuel },
  "8c7adc6e-616f-4e40-b9d2-abd1b615100a": { check: "daily", reading: ritPressure },
  "4bfe8bb4-3da5-4dde-a927-465f185ee98a": { check: "daily", reading: pumpHours },
  "8f275891-4cf6-4e61-b52c-3fcc94381bb4": { check: "daily", reading: eighthsWater },
  "eacdc410-fe8b-4022-be5f-657470bdf5bb": { check: "daily", reading: def },
  "57b6bf29-94cb-4b39-acf5-a08b4265c0a1": { check: "daily", reading: fuel },
  "f9bdfa45-1645-49ef-8582-e6733bf83aea": { check: "daily", reading: engineHours },
  "35e82fda-62b1-445b-a5c2-d74dd2740bc6": { check: "daily", reading: refillFuel },
  "128900cd-63c6-4ce7-b5de-55202bc422ce": { check: "daily", reading: coolant },
  "e64af62f-ea3c-4cc1-a3e6-9be38ab71d93": { check: "weekly", reading: coolant },
  "5857e8d1-3a53-4aae-bb96-bc33e96a62ce": { check: "weekly", reading: refillFuel },
  "7c876af3-9658-4d9d-bed3-0e9e6a51dda7": { check: "daily", reading: refillFuel },
  "08a131d4-bb4c-45a3-a518-9224142b0413": { check: "daily", reading: coolant },
  "91a1504a-605d-458c-9384-711449e38376": { check: "weekly", reading: coolant },
  "3fcb4993-dca1-4125-b029-7c89e6a0e760": { check: "weekly", reading: refillFuel },
  "0361330e-6cf9-454c-8356-f5d9f968da35": { check: "daily", reading: refillFuel },
  "9d4b2119-c01d-4b56-9202-31b007401964": { check: "daily", reading: coolant },
  "25eb9bde-7d58-490c-a5a9-d6c2754a4715": { check: "weekly", reading: coolant },
  "9b98d8fc-d33c-43de-8aac-597917d9496b": { check: "weekly", reading: refillFuel },
  "6e5c8802-db7b-4379-95a2-8a7108f0a2bc": { check: "daily", reading: refillFuel },
  "9173c344-799c-4e60-99a2-d8638be2dfe8": { check: "daily", reading: coolant },
  "ae08ac89-e07b-45a4-9f55-6f5c04b275cc": { check: "weekly", reading: coolant },
  "1cfe38be-f2a7-4f79-8362-50a4c26b9400": { check: "weekly", reading: refillFuel },
  "e2e598e3-8426-4bc5-a037-ec67f524e8ee": { check: "weekly", reading: coolant },
  "ef4fea0b-e678-4376-9cde-3a49222ca303": { check: "weekly", reading: refillFuel },
  "efa62428-9d3c-4497-acc6-1ad9775f788b": { check: "both", reading: coolant },
  "c57a4e30-f1f6-4072-8729-d64d9f59ae87": { check: "both", reading: refillFuel },
  "3ed8dce1-7cff-499b-be03-e7c936ea3b31": { check: "daily", reading: fuel },
  "e3d77e9a-23c2-4f5f-a54c-2e458f92920f": { check: "weekly", reading: fuel },
  "8b82bb9a-f9ba-4703-a4ce-477ad58183a2": { check: "weekly", reading: fuel },
  "576787fc-cff4-4f55-bcb0-160f716b2c61": { check: "daily", reading: fullWater },
  "d2aabe6d-3467-45d8-9cf3-c254e2588a8f": { check: "daily", reading: { label: "Foam level", options: [...tankLevels, "Not checked"] } },
  "df3d5955-0e6d-4699-9467-818856a765a0": { check: "daily", reading: ritPressure },
  "1b50ddee-1981-4ee5-927b-3f2e9120541b": { check: "weekly", reading: { label: "Antifreeze / radiator level", options: ["Low", "In range", "High"], issueOptions: ["Low", "High"] } },
  "8baa5891-dcf0-41a9-94a5-0809d064600d": { check: "weekly", reading: engineHours },
  "89f1d86f-1e43-4d56-99af-339287508823": { check: "weekly", reading: def },
  "991ecd9f-7338-4ab1-aa35-2f2538866114": { check: "weekly", reading: eighthsWater },
  "0ce6d666-1886-4ef3-b310-e8812da80928": { check: "weekly", reading: pumpHours },
  "ee2ca3b9-899f-4c6a-97c3-43c4f6429822": { check: "weekly", reading: { label: "PUC PTO fluid level", options: ["Full", "Above 1/2", "Under 1/2", "Empty"], issueOptions: ["Under 1/2", "Empty"], instruction: "Grey Pierce housing behind the motor." } },
  "e9162866-5bc0-48f5-a3b1-c310557419ac": { check: "weekly", reading: { label: "Pump bearing oil level", options: ["Over High", "Between H and L", "Below Low"], issueOptions: ["Over High", "Below Low"], instruction: "Black housing attached to the driveshaft." } },
};

export function vehicleReading(equipmentId: string, checkType: string) {
  const item = readings[equipmentId];
  return item && (item.check === checkType || (item.check === "both" && (checkType === "daily" || checkType === "weekly"))) ? item.reading : undefined;
}

export function vehicleReadingResult(spec: Reading, value: string) {
  if (spec.options) {
    if (!spec.options.includes(value)) return null;
    if (value === "Not checked") return "not_applicable";
    return spec.issueOptions?.includes(value) ? "failed" : "pass";
  }
  const number = Number(value);
  if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(number) || (spec.max !== undefined && number > spec.max)) return null;
  return spec.target !== undefined && number !== spec.target ? "failed" : "pass";
}

export function vehicleReadingNotes(spec: Reading, value: string, comments: string) {
  return [`${spec.label}: ${value}${spec.unit ? ` ${spec.unit}` : ""}`, comments.trim()].filter(Boolean).join("\n");
}

export function savedVehicleReading(spec: Reading, notes: string) {
  const [line, ...comments] = notes.split("\n");
  const prefix = `${spec.label}: `;
  if (!line.startsWith(prefix)) return { value: "", comments: "" };
  const reading = line.slice(prefix.length);
  return { value: spec.unit ? reading.replace(new RegExp(` ${spec.unit}$`), "") : reading, comments: comments.join("\n") };
}
