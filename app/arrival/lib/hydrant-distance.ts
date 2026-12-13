import { inCookCounty, type Coordinate } from "./footprint.ts";
import type { PlanData } from "./preplan.ts";

export type HydrantOrigin = {
  label: "Side A" | "Side A point" | "saved coordinates" | "address point";
  start: Coordinate;
  end?: Coordinate;
};

export function validPoint([lng, lat]: Coordinate) {
  return Number.isFinite(lng) && Number.isFinite(lat) && inCookCounty(lng, lat);
}

// The caller supplies only the wall matched to the current exterior ring.
// A compass label or a stale edge cannot stand in for the selected wall.
export function recordedOrigin(
  plan: Pick<PlanData, "frontWall" | "frontFacing" | "aSidePoint" | "latitude" | "longitude">,
  wall?: [Coordinate, Coordinate],
): HydrantOrigin | null {
  if (wall && wall.every(validPoint))
    return { label: "Side A", start: wall[0], end: wall[1] };
  if (!plan.frontWall && !plan.frontFacing && plan.aSidePoint && validPoint(plan.aSidePoint))
    return { label: "Side A point", start: plan.aSidePoint };
  const point: Coordinate = [Number(plan.longitude), Number(plan.latitude)];
  return validPoint(point) ? { label: "saved coordinates", start: point } : null;
}

// WGS84 Earth-centered coordinates in metres, with elevation omitted. Working
// in physical units makes the result independent of map zoom and projection.
function xyz([lng, lat]: Coordinate) {
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const phi = lat * Math.PI / 180, lambda = lng * Math.PI / 180;
  const n = 6378137 / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return [
    n * Math.cos(phi) * Math.cos(lambda),
    n * Math.cos(phi) * Math.sin(lambda),
    n * (1 - e2) * Math.sin(phi),
  ];
}

export function hydrantMeasure(origin: HydrantOrigin) {
  const a = xyz(origin.start);
  const delta = (point: Coordinate) => xyz(point).map((v, i) => v - a[i]);
  const wall = origin.end ? delta(origin.end) : [0, 0, 0];
  const square = wall.reduce((sum, d) => sum + d * d, 0);
  return (point: Coordinate) => {
    const v = delta(point);
    // Clamp to the actual ends of Side A, never its extension down the street.
    const along = v.reduce((sum, d, i) => sum + d * wall[i], 0);
    const t = square ? Math.max(0, Math.min(1, along / square)) : 0;
    return Math.hypot(...v.map((d, i) => d - t * wall[i])) / 0.3048;
  };
}
