import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { lookupRoofs, acceptRoof } from "../app/arrival/lib/roof-lookup.ts";
import { footprintSchema } from "../app/arrival/lib/footprint.ts";

const ring = [
  [-87.771, 41.819],
  [-87.769, 41.819],
  [-87.769, 41.821],
  [-87.771, 41.821],
];
const data = {
  points: { "4001 TEST": [[-87.77, 41.82, [[0, "shape"]]]] },
  roofs: { shape: [ring] },
};
const site = {
  address: "4001 S Test Avenue",
  city: "Stickney",
  region: "IL",
  latitude: "",
  longitude: "",
};
test("a suggestion cannot enter a saved plan before verification", () => {
  const result = lookupRoofs(data, site);
  assert.equal(result.mode, "match");
  const candidate = result.roofs[0];
  assert.equal(candidate.checked, false);
  assert.equal(footprintSchema.safeParse(candidate).success, false);
  const patch = acceptRoof(candidate);
  assert.equal(footprintSchema.safeParse(patch.footprint).success, true);
  assert.equal(+patch.latitude, 41.82);
  assert.equal(+patch.longitude, -87.77);
  assert.equal(patch.footprint.sourceId, "shape");
  assert.equal(candidate.checked, false);
  assert.equal("frontWall" in acceptRoof(candidate, candidate), false);
  assert.equal("addressConfirmed" in patch, false);
});
test("nearby points, conflicting roofs, courtyards and off-site saved positions cannot auto-select a roof", () => {
  assert.equal(
    lookupRoofs(data, { ...site, address: "4003 Test" }).mode,
    "area",
  );
  assert.equal(lookupRoofs(data, { ...site, city: "Other city" }).mode, "none");
  assert.equal(lookupRoofs(data, { ...site, region: "IN" }).mode, "none");
  assert.equal(
    lookupRoofs(data, { ...site, latitude: "42.2", longitude: "-87.77" }).mode,
    "none",
  );
  const multi = structuredClone(data);
  multi.roofs.second = [ring];
  multi.points["4001 TEST"][0][2].push([0, "second"]);
  assert.equal(lookupRoofs(multi, site).mode, "choices");
  const court = structuredClone(data);
  court.roofs.shape.push(
    ring.map(([x, y]) => [(x - 87.77) / 2, (y + 41.82) / 2]),
  );
  assert.equal(lookupRoofs(court, site).mode, "choices");
});
test("bundled public map has no private fields and all candidates enforce geometry validation", () => {
  const catalog = JSON.parse(
    readFileSync(
      new URL("../app/arrival/lib/area-roofs.json", import.meta.url),
    ),
  );
  assert.deepEqual(Object.keys(catalog), ["points", "roofs"]);
  assert.ok(Object.keys(catalog.points).length > 1000);
  for (const points of Object.values(catalog.points))
    for (const [x, y, links] of points) {
      assert.ok(x < -87 && y > 41);
      for (const [, id] of links) assert.ok(catalog.roofs[id]);
    }
  let matched = 0;
  for (const key of Object.keys(catalog.points).slice(0, 100)) {
    const choices = lookupRoofs(catalog, { ...site, address: key });
    if (choices.mode === "match") matched++;
    for (const candidate of choices.roofs)
      assert.ok(
        footprintSchema.safeParse(acceptRoof(candidate).footprint).success,
      );
  }
  assert.ok(matched > 0);
});
