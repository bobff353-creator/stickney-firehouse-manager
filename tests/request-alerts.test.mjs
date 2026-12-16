import test from "node:test";
import assert from "node:assert/strict";
import { requestEvents, messageFor } from "../app/scheduling/request-events.ts";
import { requestOptions } from "../app/scheduling/lib/request-alerts.ts";
const now = Date.parse("2027-01-05T12:00:00Z"); // 06:00 Central
const seat = { id: "s", member: "a", date: "2027-01-05", startTime: "18:00" };
const ticket = {
  kind: "Trade",
  id: "one",
  member: "a",
  state: "Offered",
  seat: "s",
  partner: "",
  other: "",
  dates: [seat.date],
  note: "private",
  description: "private",
};
const b = { tickets: [], seats: [seat] };
const activity = (t = ticket, s = seat, when = now) =>
  requestEvents({ ...b, seats: [s] }, { tickets: [t], seats: [s] }, when);
test("new request filters cover all five types without exposing notes", () => {
  for (const kind of ["Trade", "Giveaway", "Pickup", "Interest", "Leave"]) {
    const events = activity({ ...ticket, kind });
    assert.equal(events[0].kind, kind);
    assert.equal(messageFor(events, [], now), null);
    assert.ok(messageFor(events, [kind], now));
    assert.equal(JSON.stringify(events).includes("private"), false);
  }
  for (const text of [["unknown"], ["Trade", "Trade"]])
    assert.equal(requestOptions.safeParse({ push: [], text }).success, false);
});
test("12h is inclusive in Chicago, works on either trade leg and does not double send", () => {
  const events = activity();
  const msg = messageFor(events, ["urgent", "Trade"], now);
  assert.deepEqual(msg, messageFor(events, ["urgent"], now));
  assert.equal(
    messageFor(activity(ticket, seat, now - 1), ["urgent"], now - 1),
    null,
  );
  assert.equal(messageFor(events, ["Trade"], now + 12 * 3600000), null);
  const early = { ...seat, id: "return", startTime: "09:00" };
  const main = { ...seat, date: "2027-01-23" };
  assert.ok(
    requestEvents(
      b,
      { seats: [main, early], tickets: [{ ...ticket, other: "return" }] },
      now,
    )[0].soon,
  );
  const spring = { ...seat, date: "2027-03-14", startTime: "08:00" };
  assert.ok(activity(ticket, spring, Date.parse("2027-03-14T01:00Z"))[0].soon);
  const fall = { ...seat, date: "2027-11-07", startTime: "08:00" };
  assert.equal(
    activity(ticket, fall, Date.parse("2027-11-07T01:00Z"))[0].soon,
    false,
  );
});
test("an open shift request is distinct from a filled seat, drafts and existing assignments", () => {
  const empty = { ...seat, member: "" };
  const pending = { ...ticket, kind: "Pickup", state: "Pending" };
  const open = { seats: [empty], tickets: [pending] };
  assert.equal(activity(pending, empty)[0].kind, "Pickup");
  assert.deepEqual(
    requestEvents(open, { ...open, draft: { rows: [{ after: seat }] } }, now),
    [],
  );
  assert.deepEqual(
    requestEvents(
      open,
      { seats: [seat], tickets: [{ ...pending, state: "Approved" }] },
      now,
    ).map((e) => e.kind),
    ["filled"],
  );
  assert.deepEqual(
    requestEvents(b, { seats: [{ ...seat, member: "b" }], tickets: [] }, now),
    [],
  );
});
test("activity is emitted on real changes only, including replies and final approval", () => {
  for (const kind of ["Trade", "Giveaway"]) {
    const prev = { ...b, tickets: [{ ...ticket, kind }] };
    assert.deepEqual(requestEvents(prev, prev, now), []);
    for (const [state, event] of [
      ["Approved", "approved"],
      ["Pending", "reply"],
      ["Declined", "reply"],
      ["Withdrawn", "closed"],
      ["Denied", "closed"],
    ]) {
      const events = requestEvents(
        prev,
        { ...b, tickets: [{ ...ticket, kind, state }] },
        now,
      );
      assert.equal(events[0].kind, event);
    }
  }
});
