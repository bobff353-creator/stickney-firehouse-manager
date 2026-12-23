import assert from "node:assert/strict";
import test from "node:test";
import { savedVehicleReading, vehicleReading, vehicleReadingNotes, vehicleReadingResult } from "../app/inventory-vehicle-readings.ts";
import { airTemplateLines } from "../app/inventory-air-checks.ts";

test("vehicle observations are scoped to their equipment and checklist", () => {
  const fuelId = "3ed8dce1-7cff-499b-be03-e7c936ea3b31";
  const fuel = vehicleReading(fuelId, "daily");
  assert.equal(vehicleReading(fuelId, "weekly"), undefined);
  assert.equal(vehicleReadingResult(fuel, "3/4"), "pass");
  assert.equal(vehicleReadingResult(fuel, "5/8"), "failed");
  assert.equal(vehicleReadingResult(fuel, "unknown"), null);
  const notes = vehicleReadingNotes(fuel, "5/8", "The gauge was checked on level ground.");
  assert.deepEqual(savedVehicleReading(fuel, notes), {
    value: "5/8",
    comments: "The gauge was checked on level ground.",
  });
});

test("weekly fluid choices, required readings, and optional foam preserve their distinct meanings", () => {
  const def = vehicleReading("89f1d86f-1e43-4d56-99af-339287508823", "weekly");
  assert.equal(vehicleReadingResult(def, "1/2"), "failed");
  assert.equal(vehicleReadingResult(def, "5/8"), "pass");
  const hours = vehicleReading("0ce6d666-1886-4ef3-b310-e8812da80928", "weekly");
  assert.equal(vehicleReadingResult(hours, "0"), "pass");
  assert.equal(vehicleReadingResult(hours, "45.4"), "pass");
  assert.equal(vehicleReadingResult(hours, "-1"), null);
  assert.equal(savedVehicleReading(hours, vehicleReadingNotes(hours, "45.4", "")).value, "45.4");
  const rit = vehicleReading("df3d5955-0e6d-4699-9467-818856a765a0", "daily");
  assert.equal(vehicleReadingResult(rit, "4500"), "pass");
  assert.equal(vehicleReadingResult(rit, "4000"), "failed");
  const foam = vehicleReading("d2aabe6d-3467-45d8-9cf3-c254e2588a8f", "daily");
  assert.equal(vehicleReadingResult(foam, "Not checked"), "not_applicable");
});

test("custom spare labels preserve the slot used by registered cylinders", () => {
  const template = { pack_positions: [], spare_bottle_count: 2, spare_bottle_labels: ["Compartment 3 · Cylinder 1", "Driver’s side · Front 30-minute bottle"] };
  assert.deepEqual(airTemplateLines(template).map(({ slot, label }) => [slot, label]), [
    ["spare:Spare #1", "Compartment 3 · Cylinder 1"],
    ["spare:Spare #2", "Driver’s side · Front 30-minute bottle"],
  ]);
  assert.equal(airTemplateLines({ ...template, spare_bottle_count: 1 })[0].label, "Spare #1");
});
test("fuel shortcuts preserve exact readings and rig-specific refill limits",()=>{
 const engine = vehicleReading("ed0d02bf-5b36-4ae2-b919-748493e391be", "daily");
 const refill = vehicleReading("35e82fda-62b1-445b-a5c2-d74dd2740bc6", "daily");
 for (const spec of [engine,refill]) {
   assert.deepEqual(spec.options.slice(0,3),["Full","7/8","3/4"]);
   assert.equal(vehicleReadingResult(spec,"Under 3/4"),null);
   for(const level of spec.options){
     assert.equal(vehicleReadingResult(spec,level),["Full","7/8"].includes(level) || (level==="3/4" && spec===engine) ? "pass" : "failed");
     assert.deepEqual(savedVehicleReading(spec,vehicleReadingNotes(spec,level,"Checked")),{value:level,comments:"Checked"});
   }
 }
});
