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
};
type Site = Pick<
  PlanData,
  "address" | "city" | "region" | "latitude" | "longitude"
>;

function streetKey(site: Site) {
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
    .replace(/ 39TH$/, " PERSHING");
}
const within = (rings: Coordinate[][], pt: Coordinate) =>
  pointInRing(pt, rings[0]) && !rings.slice(1).some((r) => pointInRing(pt, r));
export function lookupRoofs(data: Catalog, site: Site): RoofLookup {
  const key = streetKey(site),
    empty: RoofLookup = { mode: "none", roofs: [], shared: false };
  if (!/^\d{4} [A-Z0-9 ]+$/.test(key)) return empty;
  const exact = data.points[key];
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
  const roofs: Footprint[] = sorted
    .slice(0, 6)
    .map((id) => ({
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
