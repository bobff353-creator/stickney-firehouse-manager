import assert from "node:assert/strict";
import test from "node:test";
import { sketchFrame } from "../app/arrival/lib/site-sketch.ts";
import { mapHydrants, hydrantStatus } from "../app/arrival/lib/roof-hydrants.ts";

const footprint = { rings: [[
  [-87.7701, 41.81995], [-87.7699, 41.81995],
  [-87.7699, 41.82005], [-87.7701, 41.82005],
]] };
const roof = sketchFrame(footprint);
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
    assert.deepEqual(result.markers.map(m => m.rows[0].id), ["one", "two"]);
    const [lng, lat] = frame.coordinate(result.markers[0]);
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
  assert.deepEqual(small.nearby.map(row => row.id), ["one", "north", "east"]);
  const widerFrame = sketchFrame(footprint, small.widerSpan);
  assert.equal(mapHydrants(rows, widerFrame, []).visible, 4);
  const larger = mapHydrants(small.nearby, widerFrame, []);
  assert.equal(larger.visible, 3);
  assert.equal(larger.outside, 0);
  assert.equal(roof.span, 40);
});
