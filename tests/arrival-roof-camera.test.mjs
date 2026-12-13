import assert from "node:assert/strict";
import test from "node:test";
import { project, unproject } from "../app/arrival/lib/footprint.ts";
import {
  sketchFrame,
  visiblePosition,
} from "../app/arrival/lib/site-sketch.ts";
import { alignedRoofSpan, roofZoom } from "../app/arrival/lib/roof-camera.ts";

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
