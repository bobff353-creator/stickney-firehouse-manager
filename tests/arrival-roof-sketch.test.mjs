import { aerialTiles } from "../app/arrival/lib/aerial-tiles.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { blankPlan, planSchema } from "../app/arrival/lib/preplan.ts";
import { toArrival } from "../app/arrival/lib/native-model.ts";
import {
  mapBounds,
  project,
  unproject,
  pointInRing,
} from "../app/arrival/lib/footprint.ts";
import { roofCenter } from "../app/arrival/lib/roof-center.ts";
import {
  sketchFrame,
  positionPin,
  visiblePosition,
  buildingSides,
} from "../app/arrival/lib/site-sketch.ts";
import { planPosition } from "../app/arrival/lib/overview.ts";

const origin = project([-87.77, 41.82]);
const xy = (x, y) => unproject([origin[0] + x, origin[1] + y]);
const box = (x, y, w, h) => [
  xy(x, y),
  xy(x + w, y),
  xy(x + w, y + h),
  xy(x, y + h),
];
const outline = {
  rings: [box(0, 0, 80, 40)],
  source: "source-import",
  sourceId: "fixture",
  sourceYear: "Unknown",
  checkedAt: null,
  checked: false,
  sourceAreaSqFt: null,
};
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " ≠ " + b);

test("roof location is the area centroid independent of extra corners or winding", () => {
  const ring = [xy(0, 0), xy(20, 0), xy(90, 0), xy(0, 60)];
  for (const points of [ring, ring.toReversed()]) {
    const center = roofCenter([points]);
    assert.equal(center.fallback, false);
    const [x, y] = project(center.point);
    close(x - origin[0], 30);
    close(y - origin[1], 20);
    assert.deepEqual(planPosition({ footprint: { rings: [points] } }), [
      center.point[1],
      center.point[0],
    ]);
  }
  assert.equal(roofCenter([ring.slice(0, 2)]), null);
  assert.equal(roofCenter([ring.slice(0, 3)]), null);
});
test("courtyards are subtracted and a center in open space gets an interior alternative", () => {
  const outer = box(0, 0, 100, 100);
  const hole = box(30, 30, 40, 40);
  const c = roofCenter([outer, hole.toReversed()]);
  assert.ok(c.fallback);
  assert.ok(pointInRing(c.point, outer));
  assert.equal(pointInRing(c.point, hole), false);
  const l = [
    xy(0, 0),
    xy(100, 0),
    xy(100, 10),
    xy(10, 10),
    xy(10, 100),
    xy(0, 100),
  ];
  assert.ok(pointInRing(roofCenter([l]).point, l));
  const offcenter = roofCenter([outer, box(10, 10, 20, 20)]);
  close(project(offcenter.point)[0] - origin[0], 51.25);
});
test("aerial bounds, polygon, true north and tap positions share one projection", () => {
  const f = sketchFrame({
    ...outline,
    rings: [...outline.rings, box(20, 10, 20, 20)],
  });
  assert.equal(f.path.match(/M/g).length, 2);
  const q = new URL(f.aerial, "https://example.test").searchParams;
  const [w, s, e, n] = mapBounds(+q.get("lng"), +q.get("lat"), +q.get("span"));
  close(project(f.coordinate({ x: 0, y: 0 }))[0], w);
  close(project(f.coordinate({ x: 0, y: 0 }))[1], n);
  close(project(f.coordinate({ x: 100, y: 100 }))[0], e);
  close(project(f.coordinate({ x: 100, y: 100 }))[1], s);
  assert.ok(f.position(xy(0, 30)).y < f.position(xy(0, 0)).y);
  assert.ok(f.position(xy(30, 0)).x > f.position(xy(0, 0)).x);
  close(
    (f.position(xy(30, 0)).x - f.position(xy(0, 0)).x) * 10,
    (f.position(xy(0, 0)).y - f.position(xy(0, 30)).y) * 7,
  );
});
test("legacy symbols stay separate and new geographic symbols retain their location after retracing", () => {
  const old = { id: "p", label: "FDC", x: 10, y: 90 };
  const f = sketchFrame(outline);
  assert.equal(visiblePosition(f, old), null);
  assert.deepEqual(visiblePosition(null, old), { x: 10, y: 90 });
  const pin = positionPin(old, f, { x: 38, y: 26 });
  const plan = planSchema.parse({
    ...blankPlan(),
    footprint: outline,
    pins: [pin],
    frontFacing: "SW",
  });
  const revised = sketchFrame({ ...outline, rings: [box(-10, -10, 150, 90)] });
  const pos = visiblePosition(revised, plan.pins[0]);
  const point = revised.coordinate(pos);
  close(point[0], pin.point[0]);
  close(point[1], pin.point[1]);
  assert.equal(visiblePosition(null, pin), null);
  assert.equal(
    visiblePosition(
      sketchFrame({ ...outline, rings: [box(1000, 1000, 50, 50)] }),
      pin,
    ),
    null,
  );
  assert.equal(
    planSchema.safeParse({ ...plan, pins: [{ ...pin, point: [999, 100] }] })
      .success,
    false,
  );
});
test("an imported closing vertex is normalized without mutating the source or guessing an entrance direction", () => {
  const ring = outline.rings[0];
  const row = {
    id: "fixture",
    address: "Test",
    businessName: "Test",
    photos: [],
    features: [],
    footprint: [...ring, ring[0]].map(([lng, lat]) => ({ lat, lng })),
    aSideLatitude: 41.82,
    aSideLongitude: -87.77,
    updatedAt: "2026-01-01",
    contactInfo: "",
    accessInfo: "",
    construction: "",
    riser: "",
    sprinklerSystem: "",
    fdc: "",
    knoxBox: "",
    alarmSystem: "",
  };
  const p = toArrival(row).working;
  assert.equal(row.footprint.length, 5);
  assert.deepEqual(p.footprint.rings, [ring]);
  assert.deepEqual(p.aSidePoint, [-87.77, 41.82]);
  assert.equal(planSchema.safeParse(p).success, true);
  assert.deepEqual(buildingSides(p.frontFacing), []);
  assert.deepEqual(
    buildingSides("S").map((x) => x.direction),
    ["S", "W", "N", "E"],
  );
  assert.deepEqual(
    buildingSides("NE").map((x) => x.direction),
    ["NE", "SE", "SW", "NW"],
  );
});

test("backup imagery covers the full 1000 by 700 sketch without stretching", () => {
  for (const span of [40, 180, 1024, 5000]) {
    const tiles = aerialTiles(-87.77, 41.82, span);
    assert.ok(tiles.length > 0 && tiles.length <= 20);
    const first = tiles[0],
      last = tiles.at(-1);
    assert.ok(first.x <= 0 && first.y <= 0);
    assert.ok(last.x + last.size >= 1000 && last.y + last.size >= 700);
    for (const tile of tiles) {
      const [zoom, row, col] = tile.href.split("/").slice(-3).map(Number);
      const world = 2 * Math.PI * 6378137;
      const [west, , , north] = mapBounds(-87.77, 41.82, span);
      close(west + (tile.x * span) / 1000, (col / 2 ** zoom - 0.5) * world);
      close(north - (tile.y * span) / 1000, (0.5 - row / 2 ** zoom) * world);
    }
  }
});
