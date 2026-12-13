import {
  distanceMeters,
  footprintIssue,
  pointInRing,
  type Coordinate,
  type Footprint,
} from "./footprint.ts";
import { roofCenter } from "./roof-center.ts";
import type { PlanData } from "./preplan.ts";

type AddressPoint = [number, number, [number, string][]];
export type Catalog = {
  points: Record<string, AddressPoint[]>;
  roofs: Record<string, Coordinate[][]>;
};
export type RoofLookup = {
  mode: "match" | "choices" | "area" | "none";
  roofs: Footprint[];
  shared: boolean;
  reference?: string;
  needsReview?: boolean;
};
type Site = Pick<
  PlanData,
  "address" | "city" | "region" | "latitude" | "longitude"
>;

export function streetKey(site: Pick<Site, "address" | "city" | "region">) {
  const [street, town, region] = site.address
    .toUpperCase()
    .split(",")
    .map((v) => v.trim());
  if (
    [site.region, region].some(
      (r) =>
        r?.trim() && !/^(il|illinois)(\s+\d{5}(-\d{4})?)?$/i.test(r.trim()),
    )
  )
    return "";
  if (
    [site.city, town].some(
      (c) =>
        c?.trim() &&
        !/^(stickney|berwyn|cicero|forest view|chicago|lyons|mccook)$/i.test(
          c.trim(),
        ),
    )
  )
    return "";
  return street
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .replace(/(\d)A /, "$1 ")
    .replace(/ (?:S|W|SOUTH|WEST) /, " ")
    .replace(/ \([AB]\)$/, "")
    .replace(/ (?:AVE|AVENUE|ROAD|RD|ST|STREET|BLVD|AV|PKWY)$/, "")
    .replace(/ PLACE$/, " PL")
    .replace(/ 39TH$/, " PERSHING");
}
// Hydrant distances require one exact address point, never a nearby roof,
// interpolated street number or an ambiguous unit.
export function exactAddressPoint(
  data: Catalog, site: Pick<Site, "address" | "city" | "region">, review: RoofReview,
): Coordinate | null {
  const key = streetKey(site);
  const [street, town] = site.address.split(",");
  if (!/^\d{4} [A-Z0-9 ]+$/.test(key) || /\d[a-z]\s|\([ab]\)/i.test(street) ||
      [town, site.city].some(c => c?.trim() && c.trim().toLowerCase() !== "stickney") ||
      review[key] === null || key === "6401 PERSHING") return null;
  const points = data.points[key];
  if (points?.length !== 1) return null;
  const [lng, lat] = points[0];
  return [lng, lat];
}

const within = (rings: Coordinate[][], pt: Coordinate) =>
  pointInRing(pt, rings[0]) && !rings.slice(1).some((r) => pointInRing(pt, r));
// Public address points and north-up polygons. A null entry suppresses neighbor
// suggestions where site identity or the roof boundary could not be resolved.
export type RoofReview = Record<
  string,
  {
    anchor: number[];
    ring: number[][];
    id?: string;
  } | null
>;
export function lookupRoofs(
  data: Catalog,
  site: Site,
  review?: RoofReview,
): RoofLookup {
  const key = streetKey(site),
    empty: RoofLookup = { mode: "none", roofs: [], shared: false };
  if (!/^\d{4} [A-Z0-9 ]+$/.test(key)) return empty;
  const exact = data.points[key];
  if (review && Object.hasOwn(review, key)) {
    const held = { ...empty, needsReview: true };
    const entry = review[key];
    if (
      !entry ||
      /\d[a-z]\s|\([ab]\)/i.test(site.address.split(",")[0]) ||
      [site.city, site.address.split(",")[1]].some(
        (town) => town?.trim() && town.trim().toLowerCase() !== "stickney",
      )
    )
      return held;
    const rings = [entry.ring as Coordinate[]];
    if (
      footprintIssue(rings) ||
      !within(rings, entry.anchor as Coordinate) ||
      exact?.some(([x, y]) => !within(rings, [x, y]))
    )
      return held;
    if (site.latitude.trim() || site.longitude.trim()) {
      const position: Coordinate = [
        Number(site.longitude),
        Number(site.latitude),
      ];
      if (!position.every(Number.isFinite) || !within(rings, position))
        return held;
    }
    return {
      mode: "match",
      shared: false,
      roofs: [
        {
          rings,
          source: entry.id ? "area-map" : "traced",
          sourceId: entry.id ?? "aerial-" + key.replaceAll(" ", "-"),
          sourceYear: "Unknown",
          sourceAreaSqFt: null,
          checked: false,
          checkedAt: null,
        },
      ],
    };
  }
  const [num, ...words] = key.split(" ");
  const close = exact
    ? []
    : Object.keys(data.points)
        .filter(
          (k) =>
            k.slice(5) === words.join(" ") &&
            Math.abs(+k.slice(0, 4) - +num) <= 12,
        )
        .sort(
          (a, b) =>
            Math.abs(+a.slice(0, 4) - +num) - Math.abs(+b.slice(0, 4) - +num),
        )
        .slice(0, 4);
  // With no address on the block, provide only a labeled street reference.
  if (!exact && !close.length) {
    const anchor = Object.keys(data.points)
      .filter(
        (k) =>
          k.slice(5) === words.join(" ") &&
          Math.abs(+k.slice(0, 4) - +num) <= 100,
      )
      .sort(
        (a, b) =>
          Math.abs(+a.slice(0, 4) - +num) - Math.abs(+b.slice(0, 4) - +num),
      )[0];
    if (anchor) close.push(anchor);
  }
  const gps: Coordinate = [Number(site.longitude), Number(site.latitude)];
  const located = !!(
    site.latitude.trim() &&
    site.longitude.trim() &&
    gps.every(Number.isFinite)
  );
  const points = (exact || close.flatMap((k) => data.points[k])).filter(
    ([x, y]) => !located || distanceMeters([x, y], gps) < 120,
  );
  if (!points.length) return empty;
  const byId = new Map<string, number>();
  const inside = points.map(([x, y, hits]) => {
    const ids: string[] = [];
    for (const [distance, id] of hits) {
      const rings = data.roofs[id];
      if (!rings || footprintIssue(rings)) continue;
      if (distance < 0.1 && within(rings, [x, y])) ids.push(id);
      byId.set(id, Math.min(distance, byId.get(id) ?? Infinity));
    }
    return ids;
  });
  const first = inside[0]?.[0];
  const match =
    !!exact &&
    !!first &&
    inside.every((ids) => ids.length === 1 && ids[0] === first) &&
    (!located || within(data.roofs[first], gps));
  const sorted = [...byId.keys()].sort(
    (a, b) =>
      Number(b === first) - Number(a === first) || byId.get(a)! - byId.get(b)!,
  );
  const roofs: Footprint[] = sorted.slice(0, 6).map((id) => ({
    rings: data.roofs[id],
    source: "area-map",
    sourceId: id,
    sourceYear: "Unknown",
    sourceAreaSqFt: null,
    checked: false,
    checkedAt: null,
  }));
  if (!roofs.length) return empty;
  return {
    roofs,
    reference: close[0],
    mode: match ? "match" : exact ? "choices" : "area",
    shared:
      /[0-9]a |\([ab]\)/i.test(site.address) ||
      (!!first &&
        Object.entries(data.points).some(
          ([k, ps]) =>
            k !== key &&
            ps.some(([, , hits]) =>
              hits.some(([d, id]) => d === 0 && id === first),
            ),
        )),
  };
}

// A suggestion lives outside the draft until the user explicitly verifies this outline.
export function acceptRoof(
  roof: Footprint,
  previous?: Footprint,
): Partial<PlanData> | null {
  if (footprintIssue(roof.rings)) return null;
  const center = roofCenter(roof.rings);
  if (!center) return null;
  return {
    footprint: { ...roof, checked: true, checkedAt: new Date().toISOString() },
    latitude: center.latitude,
    longitude: center.longitude,
    ...(previous !== roof
      ? { frontWall: undefined, frontFacing: undefined }
      : {}),
  };
}
