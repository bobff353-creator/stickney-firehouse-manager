import test from "node:test";
import assert from "node:assert/strict";
import { readingRecovery, readingVersion } from "../app/inventory-reading-recovery.ts";

function tab() {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  return { data, open: scope => readingRecovery(scope, () => storage) };
}
const items = [{ id: "gauge", equipment_id: "test-A", numeric_reading: 15 }, { id: "engine", notes: "checked" }];
const vehicle = { engine: { value: "OK", comments: "Sample entry" } };

test("tab recovery keeps both kinds of reading, the original versions and the viewer scope", () => {
  const { open, data } = tab();
  const source = open("one:check");
  let notifications = 0;
  source.subscribe(() => notifications++);
  source.sync(items, {gauge:"1"}, vehicle, true);
  const refreshed = [{ ...items[0], numeric_reading: 18 }, items[1]];
  source.sync(refreshed, {gauge:"12"}, vehicle, true);
  assert.equal(notifications, 0);
  assert.ok(data.has("sf-readings-v1:one:check"));
  for (const scope of ["two:check","one:other"]) {
    const other = open(scope);
    other.sync(items, {}, {}, false);
    assert.equal(other.snapshot().saved, null);
  }
  const reopened = open("one:check");
  reopened.sync(refreshed, {}, {}, false);
  const draft = reopened.snapshot().saved;
  assert.deepEqual(draft.numeric, {gauge:"12"});
  assert.deepEqual(draft.vehicle, vehicle);
  assert.equal(draft.versions.gauge, readingVersion(items[0]));
  assert.deepEqual(refreshed.filter(i=>draft.versions[i.id]===readingVersion(i)),[items[1]]);
  reopened.discard();
  assert.equal(reopened.snapshot().saved, null);
  assert.equal(data.size, 0);
});

test("save clears only its own recovery key and resets comparison versions", () => {
  const { open, data } = tab();
  const source = open("one:check");
  open("two:check").sync(items, {gauge:"2"}, {}, true);
  source.sync(items, {gauge:"1"}, {}, true);
  source.sync(items, {}, {}, false);
  assert.deepEqual([...data.keys()], ["sf-readings-v1:two:check"]);
  const changed = [{...items[0], checked_at:"2026-12-29"}];
  source.sync(changed, {gauge:"0"}, {}, true);
  const next = open("one:check");
  next.sync(changed, {}, {}, false);
  assert.equal(next.snapshot().saved.versions.gauge,readingVersion(changed[0]));
});

test("expired drafts are discarded and blocked tab storage produces a stable warning", () => {
  const { open, data } = tab();
  data.set("sf-readings-v1:one:check", JSON.stringify({at:0,versions:{},numeric:{},vehicle:{}}));
  const expired = open("one:check");
  expired.sync(items, {}, {}, false);
  assert.equal(expired.snapshot().saved, null);
  assert.equal(data.size, 0);
  const blocked = readingRecovery("blocked", () => {throw Error("Unavailable")});
  let notifications = 0;
  const unsubscribe = blocked.subscribe(() => notifications++);
  blocked.sync(items, {gauge:"1"}, {}, true);
  blocked.sync(items, {gauge:"12"}, {}, true);
  assert.equal(blocked.snapshot().failed,true);
  assert.equal(notifications,1);
  unsubscribe();
});
