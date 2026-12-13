import { unknowns, type PlanData, type PlanRecord } from "./preplan.ts";
import { exteriorWalls, roofSides } from "./roof-sides.ts";
import { sketchFrame, visiblePosition, type SketchPin } from "./site-sketch.ts";
import { planPosition } from "./overview.ts";
import { distanceMeters } from "./footprint.ts";
import { normalizeResponseAddress } from "../../respond-match.ts";

export function fieldGeometry(p: PlanData) {
  const frame = sketchFrame(p.footprint);
  if (!frame || !p.footprint) return null;
  const sides = roofSides(exteriorWalls(p.footprint.rings[0], frame), p);
  const markers = p.pins.flatMap((pin) => {
    const pos = visiblePosition(frame, pin);
    return pos ? [{ ...pos, id: pin.id, label: pin.label }] : [];
  });
  return {
    path: frame.path,
    labels: sides.labels,
    stale: sides.stale,
    markers,
  };
}
export function missingItems(p: PlanData) {
  const g = fieldGeometry(p);
  return [
    ...(!g || !p.footprint?.checked ? ["Roof outline"] : []),
    ...(!g?.labels.length ? ["Side A"] : []),
    ...(!p.entrance.trim() ? ["Main entrance"] : []),
    ...unknowns(p),
  ];
}
export function pinSummary(p: PlanData, pin: SketchPin) {
  const key = (
    {
      FDC: "fdc",
      "Key box": "keybox",
      Gas: "gas",
      Electrical: "electric",
    } as const
  )[pin.label as "FDC" | "Key box" | "Gas" | "Electrical"];
  const s = key ? p.systems[key] : null;
  const general = s
    ? [
        s.answer || "Unknown",
        s.location || "Location unknown",
        s.status || "Not checked",
      ]
    : pin.label === "Hydrant"
      ? [p.hydrant, p.hydrantStatus]
      : pin.label === "Hazard"
        ? [p.hazardStatus, ...p.hazards, p.hazardNotes]
        : [];
  return (
    [pin.note, ...general].filter(Boolean).join(" · ") || "No details recorded"
  );
}
export function nearby(plans: PlanRecord[], lng: number, lat: number) {
  return plans
    .flatMap((record) => {
      const pos = planPosition(record.published || record.working);
      if (!pos || (!pos[0] && !pos[1])) return [];
      const distance = distanceMeters([lng, lat], [pos[1], pos[0]]);
      return distance <= 1609.344
        ? [{ record, feet: Math.round(distance / 0.3048) }]
        : [];
    })
    .sort((a, b) => a.feet - b.feet);
}
export function addressMatches(
  records: PlanRecord[],
  address: string,
  city: string,
) {
  const street = (raw: string) =>
    normalizeResponseAddress(
      raw
        .replace(
          /,?\s*(?:\b(?:apt|apartment|suite|unit|ste)\b\.?|#)\s*([\w-]+)/gi,
          " subunit $1",
        )
        .split(",")[0],
    );
  const target = street(address);
  if (!/^\d+[a-z]?\s+\S+/.test(target)) return [];
  const tidy = (v: string) =>
    v
      .toLowerCase()
      .split(",")[0]
      .trim()
      .replace(/\s+(il|illinois)(\s+\d+)?$/, "");
  const town = (streetAddress: string, locality: string) =>
    tidy(
      locality ||
        streetAddress
          .split(",")
          .slice(1)
          .find((x) => !/^\s*(?:apt|apartment|suite|unit|ste|#)/i.test(x)) ||
        "",
    );
  const callTown = town(address, city);
  return records.filter((r) => {
    const p = r.published;
    if (!p) return false;
    const planTown = town(p.address, p.city);
    return (!callTown || planTown === callTown) && street(p.address) === target;
  });
}
export function recentPlans(ids: string[], records: PlanRecord[]) {
  return ids.slice(0, 10).flatMap((id) => records.filter((r) => r.id === id));
}
export function recentKey(id: string) {
  return "stickney-preplan-recent-" + id;
}
export function readRecent(id: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(id)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function remember(id: string, record: string) {
  try {
    localStorage.setItem(
      recentKey(id),
      JSON.stringify(
        [record, ...readRecent(id).filter((x) => x !== record)].slice(0, 10),
      ),
    );
  } catch {}
}
