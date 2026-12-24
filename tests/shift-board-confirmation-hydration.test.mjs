import test from "node:test";
import assert from "node:assert/strict";
import { hydrate } from "../app/scheduling/store.ts";
import { DIRECT_CONFIRMATION_SOURCE, emptyBoard } from "../app/scheduling/lib/board.ts";
import { evaluate } from "../app/scheduling/access.ts";
import { workingBoard } from "../app/scheduling/lib/studio.ts";
import { defaultPlan } from "../app/scheduling/lib/planning.ts";

const now = "2030-06-01T09:00";
const day = "2030-06-10";
const admin = { id: "manager", admin: true, setup: false };
const person = {
  id: "a", name: "Fixture Member A", rank: "Firefighter", active: true,
  driverStatus: "Cleared", actingOfficerEligible: false, start: "2020-01-01",
  ot: 0, mandatory: 0, email: false, sms: false, push: false,
};
const pattern = {
  id: "tour", name: "Fixture tour", anchor: day, every: 1,
  startTime: "06:00", endTime: "18:00", counts: [0, 0, 0, 1], active: true,
};
const assigned = {
  id: "seat", pattern: "tour", date: day, member: "a", role: "FF/Attendant",
  startTime: "06:00", endTime: "18:00", rig: "", note: "", extra: false,
  source: DIRECT_CONFIRMATION_SOURCE,
};
function fixture(source = DIRECT_CONFIRMATION_SOURCE) {
  const saved = {
    ...emptyBoard(), people: [person, { ...person, id: "b", name: "Fixture Member B" }],
    patterns: [{ ...pattern }], seats: [{ ...assigned, source }],
    plan: { ...structuredClone(defaultPlan), requestedOnly: true },
  };
  const raw = {
    people: saved.people.map(p => ({
      id: p.id, name: p.name, rank: p.rank, active: 1, single: 0, acting: 0,
      start: p.start, endday: "", driver: "Cleared", ot: 0, mandatory: 0,
      email: 0, emailok: false, sms: 0, phoneok: false, offduty: 0,
      mandated: "", consecutive: 0,
    })),
    patterns: [{ id: "tour", name: pattern.name, start_time: "06:00", end_time: "18:00", anchor_date: day, repeat_every_days: 1 }],
    counts: [{ shift_type_id: "tour", role: "FF/Attendant", count: 1 }],
    entries: [{ id: "entry", entry_date: day, shift_type_id: "tour" }],
    positions: [{
      id: "seat", entry_id: "entry", member: "a", role: "FF/Attendant",
      starts: "06:00", ends: "18:00", is_extra: 0, staffing_reason: "",
      request_deadline: "", status: "filled", sort_order: 0,
    }],
    availability: [], standing: [], legacy: [], off: [], safety: [], settings: [], timing: [], alerts: [],
  };
  return { raw, saved: JSON.parse(JSON.stringify(saved)) };
}

test("hydration preserves direct confirmation for the same native assignment terms", () => {
  const { raw, saved } = fixture();
  raw.positions[0].staffing_reason = "Updated fixture note";
  raw.positions[0].is_extra = 1;
  const board = hydrate(raw, saved);
  assert.equal(board.seats[0].source, DIRECT_CONFIRMATION_SOURCE);
  assert.equal(board.seats[0].note, "Updated fixture note");
  assert.equal(board.seats[0].extra, true);
  assert.deepEqual(board.availability, []);
});

test("native member, date, tour, role or hour changes invalidate earlier direct confirmation", () => {
  for (const change of [
    raw => { raw.positions[0].member = "b"; },
    raw => { raw.entries[0].entry_date = "2030-06-11"; },
    raw => {
      raw.entries[0].shift_type_id = "other-tour";
      raw.patterns.push({ ...raw.patterns[0], id: "other-tour" });
      raw.counts.push({ ...raw.counts[0], shift_type_id: "other-tour" });
    },
    raw => { raw.positions[0].role = "Engine Driver"; },
    raw => { raw.positions[0].starts = "07:00"; },
    raw => { raw.positions[0].ends = "19:00"; },
  ]) {
    const { raw, saved } = fixture();
    change(raw);
    const board = hydrate(raw, saved);
    assert.equal(board.seats[0].source, undefined);
    assert.equal(saved.seats[0].source, DIRECT_CONFIRMATION_SOURCE, "original metadata is preserved");
    assert.deepEqual(board.availability, []);
  }
});

test("native staffing changes retain existing non-confirmation source behavior", () => {
  for (const source of ["Manual", "Move", "Auto", "fixture-standing-crew"]) {
    const { raw, saved } = fixture(source);
    raw.positions[0].member = "b";
    raw.positions[0].starts = "07:00";
    assert.equal(hydrate(raw, saved).seats[0].source, source);
  }
});

test("an externally reassigned member needs fresh direct confirmation before skipping a pickup on another board edit", () => {
  const { raw, saved } = fixture();
  raw.positions[0].member = "b";
  const board = hydrate(raw, saved);
  const cmd = { action: "seat", value: { ...board.seats[0], rig: "Fixture rig" } };
  assert.throws(() => evaluate(board, cmd, admin, now), /Requested shifts only/);

  const result = evaluate(board, { ...cmd, availabilityConfirmed: true }, admin, now);
  const draft = workingBoard(result.board).seats[0];
  assert.equal(draft.member, "b");
  assert.equal(draft.source, DIRECT_CONFIRMATION_SOURCE);
  const done = evaluate(JSON.parse(JSON.stringify(result.board)),
    { action: "publish", requireAck: false }, admin, now);
  assert.equal(done.board.seats[0].member, "b");
  assert.equal(done.board.seats[0].source, DIRECT_CONFIRMATION_SOURCE);
  assert.deepEqual(done.board.availability, []);
  assert.deepEqual(done.board.tickets, []);
});
