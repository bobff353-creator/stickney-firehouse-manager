import assert from "node:assert/strict";
import test from "node:test";
import { project, unproject } from "../app/arrival/lib/footprint.ts";
import {
  sketchFrame,
  positionPin,
  siteFrame,
  visiblePosition,
} from "../app/arrival/lib/site-sketch.ts";
import { alignedRoofSpan, roofZoom } from "../app/arrival/lib/roof-camera.ts";
import { fieldGeometry } from "../app/arrival/lib/crew.ts";

const center = [-87.79, 41.82];
const [x, y] = project(center);
const world = 2 * Math.PI * 6378137;
function measured(span, width, actual, offset = 0) {
  const height = Math.round(width * 0.7) + 88;
  const dy = ((actual / width) * height) / 2;
  return alignedRoofSpan(
    center,
    span,
    width,
    height,
    unproject([x + offset - actual / 2, y - dy]),
    unproject([x + offset + actual / 2, y + dy]),
  );
}
test("satellite zoom respects local limits and retains geographic pin alignment at every width", () => {
  const outline = {
    rings: [
      [
        [-20, 10],
        [20, 10],
        [20, -10],
        [-20, -10],
      ].map(([a, b]) => unproject([x + a, y + b])),
    ],
  };
  const base = sketchFrame(outline);
  for (const width of [300, 390, 590, 840]) {
    for (const cap of [20, 22]) {
      const zoom = roofZoom(width, base.span, cap);
      assert.ok(zoom <= cap);
      const pixelSize = world / (256 * 2 ** zoom);
      const span = measured(base.span, width, pixelSize * width);
      assert.ok(span >= base.span);
      const map = sketchFrame(outline, span);
      const pin = { point: base.coordinate({ x: 99, y: 4 }) };
      const position = visiblePosition(map, pin);
      assert.ok(
        Math.abs(
          ((position.x - 50) * width) / 100 - (0.49 * base.span) / pixelSize,
        ) < 0.01,
      );
      assert.ok(
        Math.abs(
          ((position.y - 50) * width * 0.7) / 100 +
            (0.46 * base.span * 0.7) / pixelSize,
        ) < 0.01,
      );
    }
  }
});
test("shifted, cropped or extremely distant satellite views cannot replace the roof background", () => {
  assert.equal(measured(60, 590, 60, 1), null);
  assert.equal(measured(60, 590, 55), null);
  assert.equal(measured(60, 590, 300), null);
  assert.equal(measured(60, 0, 60), null);
  assert.equal(measured(60, 590, NaN), null);
});

test("a symbol tapped on a wider satellite view stays located in backup and offline views", () => {
  const footprint = {
    rings: [[[-9, 6], [9, 6], [9, -6], [-9, -6]].map(([a, b]) =>
      unproject([x + a, y + b]),
    )],
  };
  const roof = sketchFrame(footprint);
  const view = sketchFrame(footprint, measured(roof.span, 760, 110));
  const tap = { x: 91, y: 20 };
  const hydrant = positionPin({ id: "h", label: "Hydrant", note: "Test", photoId: "p" }, view, tap);
  assert.equal(visiblePosition(roof, hydrant), null);
  const plan = { footprint, pins: [hydrant] };
  const backup = siteFrame(plan);
  const offline = fieldGeometry(plan);
  assert.equal(offline.markers.length, 1);
  for (const frame of [view, backup]) {
    const pos = visiblePosition(frame, hydrant);
    assert.ok(pos.x < 100 && pos.y > 0);
    const projected = view.position(frame.coordinate(pos));
    assert.ok(Math.abs(projected.x - tap.x) < 1e-6);
    assert.ok(Math.abs(projected.y - tap.y) < 1e-6);
  }
  assert.equal(offline.markers[0].x, backup.position(hydrant.point).x);
  const moved = positionPin(hydrant, view, { x: 51, y: 52 });
  assert.equal(moved.photoId, "p");
  assert.equal(moved.note, "Test");
  assert.notDeepEqual(moved.point, hydrant.point);
  const distant = { ...hydrant, point: unproject([x + 1000, y]) };
  const relative = positionPin(hydrant, null, tap);
  const revised = { footprint, pins: [moved, distant, relative] };
  assert.equal(siteFrame(revised).span, roof.span);
  assert.equal(fieldGeometry(revised).markers.length, 1);
});
