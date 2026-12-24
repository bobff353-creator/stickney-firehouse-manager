import test from "node:test";
import assert from "node:assert/strict";
import {
  DIRECT_CONFIRMATION_SOURCE,
  emptyBoard,
  shift,
} from "../app/scheduling/lib/board.ts";
import { evaluate } from "../app/scheduling/access.ts";
import { suggestions, workingBoard } from "../app/scheduling/lib/studio.ts";
import { defaultPlan } from "../app/scheduling/lib/planning.ts";

const now = "2030-06-01T09:00";
const day = "2030-06-10";
const admin = { id: "manager", admin: true, setup: false };
const member = { id: "a", admin: false, setup: false };
const person = {
  id: "a", name: "Fixture Member", active: true, rank: "Firefighter",
  driverStatus: "Cleared", actingOfficerEligible: false, start: "2020-01-01",
  ot: 0, mandatory: 0, email: false, sms: false, push: false,
};
const seat = {
  id: "open", date: day, pattern: "tour", rig: "", role: "FF/Attendant",
  member: "", startTime: "06:00", endTime: "18:00", note: "", extra: false,
};
const available = {
  employeeId: "a", availabilityDate: day, status: "available", allDay: 1,
  startTime: "00:00", endTime: "00:00", note: "Original submitted hours",
};
const board = () => ({
  ...emptyBoard(), people: [{ ...person }, { ...person, id: "b", name: "Other Fixture Member" }],
  patterns: [{
    id: "tour", name: "Fixture tour", anchor: day, every: 1,
    startTime: "06:00", endTime: "18:00", counts: [0, 0, 0, 1], active: true,
  }],
  seats: [{ ...seat }], plan: structuredClone(defaultPlan),
});
const command = (value = {}, availabilityConfirmed) => ({
  action: "seat", value: { ...seat, member: "a", ...value },
  ...(availabilityConfirmed === undefined ? {} : { availabilityConfirmed }),
});
const edit = (b, cmd = command({}, true)) => evaluate(b, cmd, admin, now);
const publish = (b) => evaluate(b, { action: "publish", requireAck: false }, admin, now);
const pickup = () => ({
  id: "pickup", kind: "Pickup", member: "a", partner: "", other: "", seat: "open",
  state: "Pending", dates: [day], description: shift(seat), note: "", type: "Pickup",
});

test("an admin can confirm direct contact for exact draft hours without inventing availability or a pickup", () => {
  const original = board();
  original.plan.requestedOnly = true;
  assert.throws(() => edit(original, command()), /Needs full availability/);
  const submitted = { ...original, availability: [{ ...available }] };
  assert.throws(() => edit(submitted, command()), /Requested shifts only/);

  const result = edit(original);
  assert.deepEqual(original.seats, [seat]);
  assert.deepEqual(result.board.seats, original.seats, "published assignments stay in place during draft");
  assert.equal(result.board.draft.rows[0].after.source, DIRECT_CONFIRMATION_SOURCE);
  assert.match(result.changes.join("\n"), /Availability confirmed directly/);
  assert.deepEqual(result.board.availability, []);
  assert.deepEqual(result.board.tickets, []);

  // The same confirmation must survive the JSON metadata storage boundary.
  const storedDraft = JSON.parse(JSON.stringify(result.board));
  const done = publish(storedDraft);
  assert.equal(done.board.seats[0].member, "a");
  assert.equal(done.board.seats[0].source, DIRECT_CONFIRMATION_SOURCE);
  assert.equal(done.board.plan.requestedOnly, true);
  assert.deepEqual(done.board.availability, []);
  assert.deepEqual(done.board.tickets, []);
  assert.match(done.changes.join("\n"), /Availability confirmed directly/);
  assert.equal(done.board.draft, undefined);
});

test("manual suggestions explain direct-confirmation gaps while ordinary suggestions stay strict", () => {
  const b = board();
  b.plan.requestedOnly = true;
  const ordinary = suggestions(b, seat, now).find(row => row.x.id === "a");
  assert.equal(ordinary.why, "Needs full availability");
  assert.equal(ordinary.requiresConfirmation, false);
  const manual = suggestions(b, seat, now, true).find(row => row.x.id === "a");
  assert.equal(manual.why, "");
  assert.equal(manual.requiresConfirmation, true);
  assert.match(manual.confirmationReason, /No submitted availability/);
  assert.match(manual.confirmationReason, /No pickup request/);

  b.availability = [{ ...available }];
  const pickupOnly = suggestions(b, seat, now, true).find(row => row.x.id === "a");
  assert.equal(pickupOnly.requiresConfirmation, true);
  assert.equal(pickupOnly.confirmationReason, "No pickup request for this opening");
  assert.equal(suggestions(b, seat, now).find(row => row.x.id === "a").why,
    "No pickup request for this opening");
  b.tickets = [pickup()];
  assert.equal(suggestions(b, seat, now, true).find(row => row.x.id === "a").requiresConfirmation, false);
});

const hardCases = [
  ["inactive service", b => { b.people[0].active = false; }, /active member/],
  ["not started service", b => { b.people[0].start = "2030-06-11"; }, /Outside active service/],
  ["ended service", b => { b.people[0].lastDay = "2030-06-09"; }, /Outside active service/],
  ["qualification", b => { b.people[0].driverStatus = "Not cleared"; b.seats[0].role = "Engine Driver"; }, /Not cleared/],
  ["approved leave", b => { b.tickets = [{ ...pickup(), kind: "Leave", state: "Approved" }]; }, /Approved leave/],
  ["explicit unavailability", b => { b.availability = [{ ...available, status: "unavailable" }]; }, /Marked unavailable/],
  ["overlapping work", b => { b.seats.push({ ...seat, id: "busy", member: "a", startTime: "10:00", endTime: "12:00" }); }, /Already scheduled/],
  ["hour limits", b => { b.plan.limits = [{ from: day, to: day, hours: 6 }]; }, /Limit 1/],
];
for (const [name, change, message] of hardCases) {
  test("direct confirmation still blocks " + name, () => {
    const b = board();
    change(b);
    assert.throws(() => edit(b, command({ role: b.seats[0].role }, true)), message);
    const candidate = suggestions(b, b.seats[0], now, true).find(row => row.x.id === "a");
    if (candidate) {
      assert.match(candidate.why, message);
      assert.equal(candidate.requiresConfirmation, false);
    }
  });
}

test("a member cannot submit an administrator's direct confirmation", () => {
  assert.throws(() => evaluate(board(), command({}, true), member, now), /not permitted/);
});

test("a client-supplied source cannot manufacture confirmed consent", () => {
  assert.throws(() => edit(board(), command({ source: DIRECT_CONFIRMATION_SOURCE })), /Needs full availability/);
  const b = board();
  b.availability = [{ ...available }];
  const result = edit(b, command({ source: DIRECT_CONFIRMATION_SOURCE }));
  assert.equal(workingBoard(result.board).seats[0].source, "Manual");
  result.board.availability = [];
  assert.throws(() => publish(result.board), /Needs full availability/);
});

test("manual confirmation does not relax automatic distribution or requested-only auto-fill", () => {
  for (const requestedOnly of [false, true]) {
    const b = board();
    b.plan.requestedOnly = requestedOnly;
    if (requestedOnly) b.availability = [{ ...available }];
    const result = evaluate(b, {
      action: "fill", from: day, to: day, pattern: "tour", availabilityConfirmed: true,
    }, admin, now);
    assert.deepEqual(result.board.seats, b.seats);
    assert.equal(result.board.draft, undefined);
    assert.deepEqual(result.board.availability, b.availability);
  }
});

test("confirmation is kept for notes and rig edits, but changed assignment terms need fresh consent", () => {
  const published = publish(edit(board()).board).board;
  const confirmed = published.seats[0];
  const revised = edit(published, command({ ...confirmed, note: "Fixture note", rig: "Fixture rig" }));
  assert.equal(workingBoard(revised.board).seats[0].source, DIRECT_CONFIRMATION_SOURCE);
  const done = publish(revised.board).board;
  assert.equal(done.seats[0].source, DIRECT_CONFIRMATION_SOURCE);
  assert.equal(done.seats[0].note, "Fixture note");
  assert.deepEqual(done.availability, []);

  for (const changed of [{ startTime: "07:00" }, { endTime: "19:00" },
    { role: "Engine Driver" }, { member: "b" }]) {
    assert.throws(() => edit(published, command({ ...confirmed, ...changed })), /Needs full availability/);
  }
  const fresh = edit(published, command({ ...confirmed, endTime: "19:00" }, true));
  assert.equal(publish(fresh.board).board.seats[0].endTime, "19:00");

  const withHours = { ...published, availability: [{ ...available }] };
  const ordinary = edit(withHours, command({ ...confirmed, startTime: "07:00" }));
  assert.equal(workingBoard(ordinary.board).seats[0].source, "Manual");
  ordinary.board.availability = [];
  assert.throws(() => publish(ordinary.board), /Needs full availability/);
});

test("publication rechecks new hard conflicts even after directly confirmed consent was saved", () => {
  for (const [name, change, message] of hardCases) {
    const initial = board();
    if (name === "qualification") initial.seats[0].role = "Engine Driver";
    const draft = edit(initial, command({ role: initial.seats[0].role }, true)).board;
    if (name === "qualification") draft.people[0].driverStatus = "Not cleared";
    else change(draft);
    assert.throws(() => publish(draft), name === "inactive service" ? /Outside active service/ : message, name);
  }
});

test("a new hard conflict also blocks a notes-only edit to a confirmed assignment", () => {
  const published = publish(edit(board()).board).board;
  published.availability = [{ ...available, status: "unavailable" }];
  assert.throws(() => edit(published, command({ ...published.seats[0], note: "Changed note" })), /Marked unavailable/);
});

test("splitting existing confirmed duty uses the existing move policy without retaining stale exact-hour confirmation", () => {
  const published = publish(edit(board()).board).board;
  const split = { action: "split", id: "open", at: "12:00", keep: true, role: "FF/Attendant", rig: "Fixture rig" };
  const result = evaluate(published, split, admin, now);
  assert.ok(workingBoard(result.board).seats.every(s => s.source === "Move"));
  const done = publish(result.board).board;
  assert.deepEqual(done.seats.map(s => [s.member, s.startTime, s.endTime]),
    [["a", "06:00", "12:00"], ["a", "12:00", "18:00"]]);
  assert.deepEqual(done.availability, []);
  published.availability = [{ ...available, status: "unavailable" }];
  assert.throws(() => evaluate(published, split, admin, now), /Marked unavailable/);
});
