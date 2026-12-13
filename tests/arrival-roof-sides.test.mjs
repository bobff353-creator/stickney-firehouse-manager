import test from "node:test";
import assert from "node:assert/strict";
import { planSchema, blankPlan } from "../app/arrival/lib/preplan.ts";
import {
  exteriorWalls,
  pickFront,
  roofSides,
} from "../app/arrival/lib/roof-sides.ts";
import { sketchFrame } from "../app/arrival/lib/site-sketch.ts";
import { project, unproject } from "../app/arrival/lib/footprint.ts";

const [east, north] = project([-87.77, 41.82]);
const xy = (x, y) => unproject([east + x, north + y]);
const rectangle = [xy(-40, -20), xy(40, -20), xy(40, 20), xy(-40, 20)];
function setup(ring = rectangle, holes = []) {
  const frame = sketchFrame({ rings: [ring, ...holes] });
  const walls = exteriorWalls(ring, frame);
  return {
    walls,
    frame,
    pick: (p) => pickFront(walls, frame.position(p), 390),
  };
}
test("all four fronts and both ring windings put B to the viewer's left, C behind, D right", () => {
  const fronts = [
    [xy(0, -20), "SWNE"],
    [xy(-40, 0), "WNES"],
    [xy(0, 20), "NESW"],
    [xy(40, 0), "ESWN"],
  ];
  for (const ring of [rectangle, rectangle.toReversed()]) {
    const { pick, walls, frame } = setup(ring);
    for (const [point, order] of fronts) {
      const fields = pick(point);
      assert.equal(fields.frontFacing, order[0]);
      const plan = planSchema.parse({ ...blankPlan(), ...fields });
      const { labels } = roofSides(walls, plan);
      assert.equal(labels.map((s) => s.side).join(""), "ABCD");
      assert.equal(labels.map((s) => s.direction).join(""), order);
      for (const label of labels) {
        const target = frame.position(
          fronts.find(([, seq]) => seq[0] === label.direction)[0],
        );
        assert.ok(Math.hypot(label.x - target.x, label.y - target.y) < 1e-5);
      }
    }
  }
});
test("a rotated wall keeps its exact angle and manual compass choices remain available", () => {
  const a = Math.PI / 6;
  const rotate = (x, y) =>
    xy(x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a));
  const { pick, walls, frame } = setup([
    rotate(-40, -20),
    rotate(40, -20),
    rotate(40, 20),
    rotate(-40, 20),
  ]);
  const { labels } = roofSides(walls, pick(rotate(0, -20)));
  assert.deepEqual(
    labels.map((s) => s.direction),
    ["SE", "SW", "NW", "NE"],
  );
  const b = frame.position(rotate(-40, 0));
  assert.ok(Math.hypot(b.x - labels[1].x, b.y - labels[1].y) < 1e-5);
  assert.equal(roofSides(walls, { frontFacing: "W" }).labels.length, 4);
  assert.deepEqual(roofSides(walls, {}).labels, []);
});
test("no false picks at corners, inside courtyards, far away or on degenerate outlines", () => {
  const { pick } = setup(rectangle, [
    [xy(-8, -5), xy(8, -5), xy(8, 5), xy(-8, 5)],
  ]);
  for (const point of [rectangle[0], xy(0, 5), xy(0, 0), xy(200, 0)])
    assert.equal(pick(point), null);
  assert.equal(pick(xy(0, 22)).frontFacing, "N");
  assert.equal(pickFront([], { x: 50, y: 50 }, 390), null);
});
test("recessed front stays on its exact wall, retracing invalidates a removed wall", () => {
  const ring = [
    xy(-40, -20),
    xy(-10, -20),
    xy(-10, 0),
    xy(40, 0),
    xy(40, 20),
    xy(-40, 20),
  ];
  const { pick, walls, frame } = setup(ring);
  const choice = pick(xy(12, 0));
  assert.equal(choice.frontFacing, "S");
  const result = roofSides(walls, choice);
  assert.ok(Math.abs(result.labels[0].y - frame.position(xy(15, 0)).y) < 1e-5);
  assert.equal(roofSides(setup(ring.toReversed()).walls, choice).stale, false);
  assert.deepEqual(roofSides(setup().walls, choice), {
    stale: true,
    labels: [],
  });
  assert.equal(
    planSchema.safeParse({
      ...blankPlan(),
      frontWall: [
        [999, 0],
        [0, 0],
      ],
    }).success,
    false,
  );
});
