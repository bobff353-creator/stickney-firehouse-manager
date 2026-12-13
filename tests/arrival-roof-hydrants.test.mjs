import assert from "node:assert/strict";
import test from "node:test";
import { sketchFrame } from "../app/arrival/lib/site-sketch.ts";
import { mapHydrants as projectHydrants, hydrantStatus } from "../app/arrival/lib/roof-hydrants.ts";

import { hydrantMeasure, recordedOrigin } from "../app/arrival/lib/hydrant-distance.ts";
import { exactAddressPoint } from "../app/arrival/lib/roof-lookup.ts";
import { exteriorWalls, roofSides } from "../app/arrival/lib/roof-sides.ts";

const footprint = { rings: [[
  [-87.7701, 41.81995], [-87.7699, 41.81995],
  [-87.7699, 41.82005], [-87.7701, 41.82005],
]] };
const roof = sketchFrame(footprint);
const origin = { label: "saved coordinates", start: [-87.77, 41.82] };
const mapHydrants = (rows, frame, pins) => projectHydrants(rows, frame, pins, origin);
const source = { id: "one", number: "1", address: "Fixture",
  longitude: -87.77013, latitude: 41.82008, status: "out_of_service" };

test("only recorded geographic locations appear, independent of service status or plan links", () => {
  const unknown = { ...source, id: "two", status: "unclear", longitude: -87.77 };
  const rows = [
    source, source, unknown,
    { ...source, id: "retired", status: "archived" },
    { ...source, id: "no-lat", latitude: null },
    { ...source, id: "non-numeric", longitude: "-87.77" },
    { ...source, id: "no-lng", longitude: NaN },
    { ...source, id: "unlocated", longitude: 0, latitude: 0 },
    { ...source, id: "reversed", longitude: source.latitude, latitude: source.longitude },
  ];
  for (const frame of [roof, sketchFrame(footprint, 110)]) {
    const result = mapHydrants(rows, frame, []);
    assert.equal(result.visible, 2);
    assert.equal(result.outside, 0);
    assert.deepEqual(result.markers.map(m => m.rows[0].id), ["two", "one"]);
    const [lng, lat] = frame.coordinate(result.markers[1]);
    assert.ok(Math.abs(lng - source.longitude) < 1e-8);
    assert.ok(Math.abs(lat - source.latitude) < 1e-8);
  }
  assert.equal(hydrantStatus(source), "Out of service");
  assert.equal(hydrantStatus(unknown), "Status unknown");
  assert.equal(hydrantStatus({ ...source, status: "in_service" }), "In service");
});

test("only exact coordinate matches share a marker and preserve all manual and department records", () => {
  const pins = [{ label: "Hydrant", id: "manual", note: "Test", photoId: "photo",
    point: [source.longitude, source.latitude] }];
  const rows = [source, { ...source, id: "two" }, { ...source, id: "three", latitude: source.latitude + 1e-7 }];
  const original = structuredClone({ pins, rows });
  const result = mapHydrants(rows, roof, pins);
  assert.equal(result.visible, 3);
  assert.equal(result.markers.length, 2);
  assert.equal(result.markers[0].manual, true);
  assert.equal(result.markers[0].rows.length, 2);
  assert.equal(result.markers[1].manual, false);
  assert.deepEqual({ pins, rows }, original);
});

test("wider view fits street records inside 500 feet without changing the roof frame", () => {
  const rows = [source, { ...source, id: "north", latitude: 41.8213 },
    { ...source, id: "east", longitude: -87.7684 },
    { ...source, id: "outside-radius-in-rectangle", longitude: -87.768, latitude: 41.821 },
    { ...source, id: "far", latitude: 41.84 }];
  const small = mapHydrants(rows, roof, []);
  assert.equal(small.visible, 1);
  assert.equal(small.outside, 2);
  assert.deepEqual(small.nearby.map(row => row.id), ["one", "east", "north"]);
  const widerFrame = sketchFrame(footprint, small.widerSpan);
  assert.equal(mapHydrants(rows, widerFrame, []).visible, 4);
  const larger = mapHydrants(small.nearby, widerFrame, []);
  assert.equal(larger.visible, 3);
  assert.equal(larger.outside, 0);
  assert.equal(roof.span, 40);
});

test("Side A uses the nearest point of the current wall, including its corners, at every zoom", () => {
  const wall = [[-87.771, 41.82], [-87.77, 41.82]];
  const along = { label: "Side A", start: wall[0], end: wall[1] };
  const feet = hydrantMeasure(along);
  // Independent GeographicLib WGS84 inverse distances in international feet.
  assert.ok(Math.abs(feet([-87.7705, 41.821]) - 364.4022) < 0.01);
  assert.ok(Math.abs(feet([-87.769, 41.821]) - 455.0717) < 0.01);
  assert.ok(Math.abs(feet([-87.769, 41.82]) - 272.5848) < 0.01);
  assert.equal(feet(wall[0]), 0);
  const plan = { frontWall: footprint.rings[0].slice(0, 2), latitude: "41.82", longitude: "-87.77" };
  const rows = [source, { ...source, id: "south", latitude: 41.81994, longitude: -87.77 }];
  for (const span of [40, 130, 550]) {
    const frame = sketchFrame(footprint, span);
    const { front } = roofSides(exteriorWalls(footprint.rings[0], frame), plan);
    const start = recordedOrigin(plan, front.endpoints);
    const data = projectHydrants(rows, frame, [], start);
    assert.equal(data.nearest.id, "south");
    assert.equal(Math.round(data.nearest.feet), 4);
    assert.equal(data.origin.label, "Side A");
  }
});

test("distance falls back to recorded points, never a compass label or stale wall", () => {
  const plan = { latitude: "41.82", longitude: "-87.77", frontFacing: "W" };
  assert.deepEqual(recordedOrigin(plan), origin);
  const stale = { ...plan, frontWall: [[-87.771, 41.82], [-87.77, 41.82]] };
  const { front } = roofSides(exteriorWalls(footprint.rings[0], roof), stale);
  assert.deepEqual(recordedOrigin(stale, front?.endpoints), origin);
  assert.equal(recordedOrigin({ ...plan, frontFacing: undefined, aSidePoint: [-87.77, 41.8201] }).label, "Side A point");
  assert.equal(recordedOrigin({ ...plan, longitude: "" }), null);
  assert.equal(projectHydrants([source], roof, [], null).nearest, null);
  const rows = [41.82137238453655, 41.82137183569257].map((latitude, i) =>
    ({...source, id: String(i), latitude, longitude: -87.77}));
  const data = projectHydrants(rows, null, [], origin);
  assert.equal(data.nearest.id, "1");
  assert.equal(data.nearest.status, "out_of_service");
  assert.equal(data.nearby.length, 1);
  assert.ok(Math.abs(data.nearest.feet - 499.9) < 0.001);
});

test("address fallback requires an exact, unique local point and never borrows a neighbor", () => {
  const site = { address: "4100 Sample Ave", city: "Stickney", region: "IL" };
  const key = "4100 SAMPLE";
  const point = [-87.77, 41.82, []];
  const catalog = { points: { [key]: [point] } };
  assert.deepEqual(exactAddressPoint(catalog, site, {}), point.slice(0, 2));
  assert.equal(exactAddressPoint(catalog, site, { [key]: null }), null);
  assert.equal(exactAddressPoint(catalog, { ...site, address: "4102 Sample" }, {}), null);
  assert.equal(exactAddressPoint(catalog, { ...site, city: "Chicago" }, {}), null);
  assert.equal(exactAddressPoint(catalog, { ...site, address: "4100A Sample" }, {}), null);
  assert.equal(exactAddressPoint({ points: { [key]: [point, point] } }, site, {}), null);
});
