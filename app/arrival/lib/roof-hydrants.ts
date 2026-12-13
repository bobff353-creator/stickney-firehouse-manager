import { distanceMeters, inCookCounty, type Coordinate } from "./footprint.ts";
import type { SketchFrame, SketchPin } from "./site-sketch.ts";

export type RoofHydrant = {
  id: string;
  number: string;
  address: string;
  latitude: number;
  longitude: number;
  status: string;
};

export function hydrantStatus(row: RoofHydrant) {
  if (row.status === "out_of_service") return "Out of service";
  if (row.status === "in_service") return "In service";
  return "Status unknown";
}

export const nearbyFeet = 500;

// Project the department coordinates exactly as recorded. Proximity is only
// used to frame the wider view, never to link a hydrant to a building.
export function mapHydrants(
  rows: RoofHydrant[],
  frame: NonNullable<SketchFrame>,
  pins: SketchPin[],
) {
  const center: Coordinate = [frame.center.lng, frame.center.lat];
  const markers = new Map<string, {
    x: number; y: number; key: string; rows: RoofHydrant[]; manual: boolean;
  }>();
  const seen = new Set<string>();
  let widerSpan = frame.span;
  const nearby: RoofHydrant[] = [];
  let outside = 0;
  let visible = 0;
  for (const row of rows) {
    const { id, longitude: lng, latitude: lat } = row;
    if (!id || seen.has(id) || row.status === "archived" ||
        !Number.isFinite(lng) || !Number.isFinite(lat) || !inCookCounty(lng, lat))
      continue;
    seen.add(id);
    const point: Coordinate = [lng, lat];
    const withinRadius = distanceMeters(center, point) <= nearbyFeet * 0.3048;
    if (withinRadius) nearby.push(row);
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
    if (group) group.rows.push(row);
    else markers.set(key, {
      key, x, y, rows: [row],
      manual: pins.some(pin => pin.label === "Hydrant" &&
        pin.point?.[0] === lng && pin.point[1] === lat),
    });
  }
  return { markers: [...markers.values()], visible, nearby, outside, widerSpan };
}

export type MappedHydrants = ReturnType<typeof mapHydrants>;
