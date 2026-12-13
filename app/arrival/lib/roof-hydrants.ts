import { inCookCounty, type Coordinate } from "./footprint.ts";
import type { SketchFrame, SketchPin } from "./site-sketch.ts";

import { hydrantMeasure, type HydrantOrigin } from "./hydrant-distance.ts";

export type RoofHydrant = {
  id: string;
  number: string;
  address: string;
  latitude: number;
  longitude: number;
  status: string;
};

export type LocatedHydrant = RoofHydrant & { feet: number | null };
export function hydrantStatus(row: RoofHydrant) {
  if (row.status === "out_of_service") return "Out of service";
  if (row.status === "in_service") return "In service";
  return "Status unknown";
}

export const nearbyFeet = 500;

// Use the same unrounded distance for the nearest record and 500-foot list.
// Proximity never links a hydrant to a building or changes its service status.
export function mapHydrants(
  rows: RoofHydrant[],
  frame: SketchFrame,
  pins: SketchPin[],
  origin: HydrantOrigin | null,
) {
  const measure = origin && hydrantMeasure(origin);
  let nearest: LocatedHydrant | null = null;
  const markers = new Map<string, {
    x: number; y: number; key: string; rows: LocatedHydrant[]; manual: boolean;
  }>();
  const seen = new Set<string>();
  let widerSpan = frame?.span ?? 0;
  const nearby: LocatedHydrant[] = [];
  let outside = 0;
  let visible = 0;
  for (const row of rows) {
    const { id, longitude: lng, latitude: lat } = row;
    if (!id || seen.has(id) || row.status === "archived" ||
        !Number.isFinite(lng) || !Number.isFinite(lat) || !inCookCounty(lng, lat))
      continue;
    seen.add(id);
    const point: Coordinate = [lng, lat];
    const feet = measure ? measure(point) : null;
    const located = { ...row, feet };
    if (feet !== null && feet < (nearest?.feet ?? Infinity)) nearest = located;
    const withinRadius = feet !== null && feet <= nearbyFeet;
    if (withinRadius) nearby.push(located);
    if (!frame) continue;
    const { x, y } = frame.position(point);
    const extent = Math.max(Math.abs(x - 50), Math.abs(y - 50)) / 50;
    if (extent > 1.00000001) {
      if (withinRadius) {
        outside++;
        widerSpan = Math.max(widerSpan, frame.span * extent * 1.22);
      }
      continue;
    }
    visible++;
    // Only co-locate exact coordinate matches. Keep every original ID,
    // manual note and photo intact, even for two records at the same spot.
    const key = lng + "," + lat;
    const group = markers.get(key);
    if (group) group.rows.push(located);
    else markers.set(key, {
      key, x, y, rows: [located],
      manual: pins.some(pin => pin.label === "Hydrant" &&
        pin.point?.[0] === lng && pin.point[1] === lat),
    });
  }
  const ordered = [...markers.values()].sort((a, b) =>
    (a.rows[0].feet ?? Infinity) - (b.rows[0].feet ?? Infinity));
  nearby.sort((a, b) => a.feet! - b.feet!);
  return { markers: ordered, visible, nearby, outside, widerSpan, nearest, origin };
}

export type MappedHydrants = ReturnType<typeof mapHydrants>;
