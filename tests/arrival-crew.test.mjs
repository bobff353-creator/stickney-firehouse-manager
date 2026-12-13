import test from "node:test";
import assert from "node:assert/strict";
import { approvedResponseVisuals } from "../app/respond-match.ts";
import { blankPlan } from "../app/arrival/lib/preplan.ts";
import {
  addressMatches,
  fieldGeometry,
  missingItems,
  nearby,
  pinSummary,
  recentPlans,
} from "../app/arrival/lib/crew.ts";

const published = {
  ...blankPlan(),
  address: "100 Training Lane",
  city: "Test City",
  latitude: "41.82",
  longitude: "-87.77",
};
const record = {
  id: "fixture",
  working: { ...published, address: "999 Changed", latitude: "42" },
  published,
};
test("active calls use approved addresses, preserve units and leave duplicate choices to crews", () => {
  const find = (address, records = [record]) =>
    addressMatches(records, address, "Test City");
  assert.deepEqual(find("100 Training Ln., Test City, IL"), [record]);
  assert.deepEqual(find("999 Changed"), []);
  assert.deepEqual(
    find("100 Training Ln", [record, { ...record, id: "two" }]).length,
    2,
  );
  assert.deepEqual(
    find("100 Training Ln", [{ ...record, published: null }]),
    [],
  );
  assert.deepEqual(find("100 Training Lane, Unit 2"), []);
  const suite = {
    ...record,
    published: { ...published, address: "100 Training Ln Suite 2" },
  };
  assert.deepEqual(find("100 Training Lane #2", [suite]), [suite]);
  assert.deepEqual(find("100 Training Lane Suite 3", [suite]), []);
  assert.deepEqual(
    addressMatches([record], "100 Training Ln", "Other Town"),
    [],
  );
  assert.deepEqual(find(""), []);
});
test("nearby and recent exclude unavailable IDs and use published location first", () => {
  const other = { id: "other", working: { ...published, latitude: "41.821" } };
  assert.deepEqual(
    nearby([other, record], -87.77, 41.82).map((x) => x.record.id),
    ["fixture", "other"],
  );
  assert.deepEqual(nearby([other, record], -87, 41), []);
  assert.deepEqual(
    recentPlans(["deleted", "other", "fixture"], [record, other]),
    [other, record],
  );
});
test("offline layout retains side labels and pin details without guessing the front", () => {
  const plan = {
    ...published,
    footprint: {
      rings: [
        [
          [-87.7703, 41.81985],
          [-87.7697, 41.81985],
          [-87.7697, 41.82015],
          [-87.7703, 41.82015],
        ],
      ],
      checked: true,
    },
    pins: [
      {
        label: "FDC",
        note: "Example note",
        point: [-87.77016, 41.81991],
        id: "pin-1",
        x: 25,
        y: 70,
        photoId: "img-A",
      },
    ],
  };
  assert.ok(missingItems(plan).includes("Side A"));
  assert.equal(fieldGeometry(plan).labels.length, 0);
  plan.frontFacing = "S";
  const drawing = fieldGeometry(plan);
  assert.deepEqual(drawing.labels.map((x) => x.side + x.direction).sort(), [
    "AS",
    "BW",
    "CN",
    "DE",
  ]);
  assert.equal(drawing.markers[0].id, "pin-1");
  assert.match(pinSummary(plan, plan.pins[0]), /Example note/);
  assert.ok(!missingItems(plan).includes("Side A"));
});

test("Respond displays the approved roof and side photos without changing native features or accepting stale revisions", () => {
  const source = { id: "fixture", updatedAt: "v1", footprint: [] };
  const photos = [
    { id: "old", side: "A" },
    { id: "arrival-new", side: "Overview" },
    { id: "pin", featureId: "system", side: "FEATURE" },
  ];
  const approved = {
    ...published,
    imported: { importedAt: "v1" },
    footprint: {
      checked: true,
      rings: [
        [
          [1, 2],
          [3, 4],
          [5, 6],
        ],
      ],
    },
    photos: [{ id: "new", side: "A" }],
  };
  const visuals = approvedResponseVisuals(source, photos, {
    ...record,
    published: approved,
  });
  assert.deepEqual(visuals.footprint[0], { lng: 1, lat: 2 });
  assert.deepEqual(
    visuals.photos.map((p) => p.side),
    ["Overview", "A", "FEATURE"],
  );
  assert.equal(photos[0].side, "A");
  assert.equal(
    approvedResponseVisuals(source, photos, {
      ...record,
      working: approved,
      published: null,
    }).photos,
    photos,
  );
  assert.equal(
    approvedResponseVisuals({ ...source, updatedAt: "v2" }, photos, {
      ...record,
      published: approved,
    }).footprint,
    source.footprint,
  );
});
