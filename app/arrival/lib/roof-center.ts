import {
  type Coordinate,
  pointInRing,
  project,
  unproject,
} from "./footprint.ts";

// Translate first to avoid cancellation at Web Mercator coordinate magnitudes.
// Ring winding is independent of whether a boundary is a courtyard.
export function roofCenter(rings: Coordinate[][]) {
  if (!rings.length || rings.some((r) => r.length < 3)) return null;
  const [ox, oy] = project(rings[0][0]);
  const local = rings.map((r) =>
    r.map((c): Coordinate => {
      const [x, y] = project(c);
      return [x - ox, y - oy];
    }),
  );
  let weight = 0,
    x = 0,
    y = 0;
  for (const [index, ring] of local.entries()) {
    let area = 0,
      mx = 0,
      my = 0;
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length];
      const cross = a[0] * b[1] - b[0] * a[1];
      area += cross;
      mx += (a[0] + b[0]) * cross;
      my += (a[1] + b[1]) * cross;
    }
    if (!area || !Number.isFinite(area)) return null;
    const sign = Math.sign(area) * (index ? -1 : 1);
    weight += area * sign;
    x += mx * sign;
    y += my * sign;
  }
  if (weight <= 0) return null;
  x /= 3 * weight;
  y /= 3 * weight;
  const centroid: Coordinate = [x, y];
  const fallback =
    !pointInRing(centroid, local[0]) ||
    local.slice(1).some((r) => pointInRing(centroid, r));
  if (fallback) {
    // On U-shaped roofs or courtyards the centroid can fall in open space.
    // Pick the midpoint of the widest roof segment through the same latitude.
    const cuts: number[] = [];
    for (const ring of local) {
      for (const [i, a] of ring.entries()) {
        const b = ring[(i + 1) % ring.length];
        if (a[1] > y !== b[1] > y)
          cuts.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    }
    cuts.sort((a, b) => a - b);
    let widest = 0;
    for (let i = 1; i < cuts.length; i += 2) {
      if (cuts[i] - cuts[i - 1] > widest) {
        widest = cuts[i] - cuts[i - 1];
        x = (cuts[i] + cuts[i - 1]) / 2;
      }
    }
    if (!widest) return null;
  }
  const point = unproject([x + ox, y + oy]);
  return {
    point,
    fallback,
    latitude: point[1].toFixed(7),
    longitude: point[0].toFixed(7),
  };
}
export type RoofCenter = NonNullable<ReturnType<typeof roofCenter>>;
