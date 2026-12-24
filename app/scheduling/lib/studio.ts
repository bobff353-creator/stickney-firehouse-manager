import { usedMinutes, limitLabel } from "./hour-limits.ts";
import { z } from "zod";
import {
  apply,
  command,
  type Cmd,
  type Board,
  type Seat,
  reason,
  flags,
  shift,
  label,
  title,
  pending,
  monthStart,
  monthEnd,
  sums,
  future,
  DIRECT_CONFIRMATION_SOURCE,
} from "./board.ts";
import { defaultPlan, rankForPlan } from "./planning.ts";
import { seniorityFromStartDate } from "./station-scheduler-logic.ts";
export const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), requireAck: z.boolean() }),
  z.object({ action: z.literal("discard"), id: z.string().min(1).optional() }),
  z.object({
    action: z.literal("readUpdate"),
    id: z.string().min(1),
    member: z.string().min(1),
  }),
]);
export type StudioCmd = Cmd | z.infer<typeof actions>;
type Change = NonNullable<Board["draft"]>["rows"][number];
type Result = ReturnType<typeof apply>;
export const staffingEdit = (action: string) =>
  [
    "seat",
    "month",
    "build",
    "fill",
    "clear",
    "clearEnded",
    "remove",
    "move",
    "split",
    "dropTour",
    "deadline",
  ].includes(action);
export const rowId = (r: Change) => (r.before || r.after)!.id;
function same(a?: Seat, b?: Seat) {
  if (!a || !b) return a === b;
  return Object.keys({ ...a, ...b }).every(
    (k) => (a[k as keyof Seat] ?? "") === (b[k as keyof Seat] ?? ""),
  );
}
function diff(old: Seat[], current: Seat[]) {
  const prior = new Map(old.map((s) => [s.id, s])),
    after = new Map(current.map((s) => [s.id, s]));
  const rows: Change[] = [];
  for (const id of new Set([...prior.keys(), ...after.keys()])) {
    const a = prior.get(id),
      b = after.get(id);
    if (!same(a, b)) rows.push({ before: a, after: b });
  }
  return rows;
}
export function workingBoard(b: Board): Board {
  if (!b.draft) return b;
  const map = new Map(b.seats.map((s) => [s.id, s]));
  for (const r of b.draft.rows)
    if (r.after) map.set(r.after.id, r.after);
    else map.delete(rowId(r));
  return { ...b, seats: [...map.values()] };
}
export function describe(b: Board, s: Seat) {
  return [
    title(b, s.pattern),
    shift(s),
    s.extra ? "Extra" : "",
    s.note,
    s.deadline ? "Due " + s.deadline : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function pickupFor(b: Board, s: Seat, member: string) {
  return b.tickets.find(
    (t) =>
      t.kind === "Pickup" &&
      t.state === "Pending" &&
      t.seat === s.id &&
      t.member === member &&
      t.dates[0] === s.date &&
      t.description === shift(s),
  );
}
export function suggestions(b: Board, s: Seat, now: string, manual = false) {
  const plan = b.plan || defaultPlan;
  const totals = sums(b, monthStart(s.date), monthEnd(s.date));
  const compare = rankForPlan(b, plan);
  const rows = b.people
    .filter((x) => x.active)
    .map((x) => {
      const hours = totals.get(x.id) || 0;
      const pickup = pickupFor(b, s, x.id);
      const availabilityReason = reason(b, x, s);
      const needsPickup = !!plan.requestedOnly && !pickup;
      const why =
        (manual ? reason(b, x, s, false) : availabilityReason) ||
        (!manual && needsPickup
          ? "No pickup request for this opening"
          : "");
      const requiresConfirmation = manual && !why &&
        (availabilityReason === "Needs full availability" || needsPickup);
      const confirmationReason = requiresConfirmation ? [
        availabilityReason === "Needs full availability"
          ? "No submitted availability covering these hours" : "",
        needsPickup ? "No pickup request for this opening" : "",
      ].filter(Boolean).join(" · ") : "";
      const person = {
        employeeId: x.id,
        name: x.name,
        rank: x.rank,
        hours,
        crossTrained: false,
        seniority: seniorityFromStartDate(x.start, now.slice(0, 10)),
      };
      const cautions: string[] = [];
      if (!why) {
        if (
          plan.ties.some((t) => t.by === "Hours worked") &&
          !Object.hasOwn(plan.worked, x.id)
        )
          cautions.push("Worked hours missing");
        if (
          b.tickets.some(
            (t) =>
              pending(t) &&
              t.member === x.id &&
              t.kind === "Leave" &&
              t.dates.some(
                (d) =>
                  d === s.date ||
                  (s.endTime < s.startTime &&
                    s.endTime !== "00:00" &&
                    Date.parse(d) === Date.parse(s.date) + 86400000),
              ),
          )
        )
          cautions.push("Pending leave");
        const candidate = { ...s, id: s.id || "candidate", member: x.id };
        const projected = {
          ...b,
          seats: [
            ...b.seats.filter((y) => y.member === x.id && y.id !== s.id),
            candidate,
          ],
        };
        for (const issue of flags(projected, s.date, s.date))
          if (issue.slotIds.includes(candidate.id))
            cautions.push(issue.message);
      }
      return {
        x,
        why,
        warning: cautions.join(" "),
        person,
        hours,
        pickup: !!pickup,
        requiresConfirmation,
        confirmationReason,
      };
    });
  return rows.sort(
    (a, c) =>
      Number(!!a.why) - Number(!!c.why) ||
      Number(!!a.warning) - Number(!!c.warning) ||
      compare(s.role, a.person, c.person),
  );
}
function addNotices(
  result: Result,
  rows: Change[],
  now: string,
  requireAck: boolean,
) {
  const b = result.board;
  const notices = new Map<string, { changes: string[]; slots: string[] }>();
  for (const { before: a, after: s } of rows) {
    if (a && s && a.member === s.member && describe(b, a) === describe(b, s))
      continue;
    for (const member of new Set([a?.member, s?.member])) {
      if (!member) continue;
      const item = notices.get(member) || { changes: [], slots: [] };
      const msg =
        s?.member === member
          ? (a?.member === member
              ? "Changed · " + describe(b, a) + " → "
              : "Added · ") + describe(b, s)
          : "Removed · " + describe(b, a!);
      item.changes.push(msg);
      item.slots.push((s || a)!.id);
      notices.set(member, item);
    }
  }
  if (!notices.size) return;
  b.updates ??= [];
  for (const [member, item] of notices) {
    b.updates.push({
      ...item,
      id: "notice" + ++b.counter,
      at: now,
      required: requireAck,
      member,
    });
  }
  result.changes.push(
    (requireAck ? "Acknowledgment required" : "In-app update") +
      " · " +
      [...notices.keys()].map((id) => label(b, id)).join(", "),
  );
}
export function staleRows(b: Board) {
  const seats = new Map(b.seats.map((s) => [s.id, s]));
  return (b.draft?.rows || []).filter(
    (r) => !same(r.before, seats.get(rowId(r))),
  );
}
function saveDraft(b: Board, c: Cmd, now: string): Result {
  const base = workingBoard(b);
  const result = apply(base, c, now);
  const { board: w, changes, warnings } = result;
  const prior = new Map((b.draft?.rows || []).map((r) => [rowId(r), r]));
  const published = new Map(b.seats.map((s) => [s.id, s]));
  const edits = diff(base.seats, w.seats);
  for (const edit of edits) {
    const id = rowId(edit);
    const old = prior.get(id);
    const before = published.get(id),
      s = edit.after;
    if (old && !same(old.before, before))
      throw Error(
        "Published assignment changed. Use the published version in draft review before editing it.",
      );
    if (same(before, s)) {
      prior.delete(id);
      continue;
    }
    const pickup =
      s?.member && s.member !== before?.member
        ? pickupFor(b, s, s.member)
        : undefined;
    if (
      s?.member &&
      w.plan?.requestedOnly &&
      (!before || before.member !== s.member || shift(before) !== shift(s)) &&
      !pickup &&
      s.source !== DIRECT_CONFIRMATION_SOURCE
    )
      throw Error(
        "Requested shifts only. Leave this seat open until the member requests this exact assignment.",
      );
    prior.set(id, {
      before: before ? { ...before } : undefined,
      after: s,
      pickup:
        pickup?.id ||
        (s?.member === old?.after?.member ? old?.pickup : undefined),
      plannedAt: old?.plannedAt || now,
    });
  }
  // The underlying editor cancels tickets when placing a member directly.
  // In a draft the selected person's pickup is approved only at publication.
  for (const edit of edits) {
    const s = edit.after;
    if (!s?.member) continue;
    const t = pickupFor(b, s, s.member);
    if (!t) continue;
    const summary = label(b, t.member) + " · " + t.description;
    const index = changes.indexOf("Cancel pickup · " + summary);
    if (index >= 0)
      changes[index] = "Approve pickup on publication · " + summary;
  }
  const rows = [...prior.values()];
  const board: Board = {
    ...b,
    counter: w.counter,
    plan: w.plan,
    recentPatterns: w.recentPatterns,
    draft: rows.length ? { rows, saved: now } : undefined,
  };
  if (c.action === "month")
    board.monthOptions = { mode: c.mode, overlap: c.overlap, update: c.update };
  if (changes.length)
    changes.unshift(
      "Save draft · " +
        rows.length +
        (rows.length === 1
          ? " position change waiting for publication"
          : " position changes waiting for publication"),
    );
  if (edits.length)
    warnings.unshift(
      "Only admins see the draft. Assignment and request changes take effect when published.",
    );
  return { board, changes, warnings };
}
function publish(b: Board, now: string, required: boolean): Result {
  const rows = b.draft?.rows || [];
  if (!rows.length) throw Error("No draft changes to publish.");
  if (staleRows(b).length)
    throw Error(
      "Published assignments changed. Resolve the highlighted rows in draft review.",
    );
  const board = structuredClone(workingBoard(b));
  const changes = [
      "Publish " +
        rows.length +
        (rows.length === 1 ? " position change" : " position changes"),
    ],
    warnings: string[] = [];
  const touched = new Set<string>(),
    recheck = new Set<string>();
  const winners = new Set<string>();
  const seats = new Map(board.seats.map((s) => [s.id, s]));
  for (const r of rows) {
    const a = r.before,
      s = r.after,
      id = rowId(r);
    const transfer =
      !a ||
      !s ||
      a.member !== s.member ||
      shift(a) !== shift(s) ||
      a.extra !== s.extra;
    const relevant = a || s!;
    if (r.plannedAt && future(relevant, r.plannedAt) && !future(relevant, now))
      throw Error(
        "Shift started while in draft · " +
          shift(relevant) +
          ". Undo that change before publishing.",
      );
    if (transfer) touched.add(id);
    recheck.add(id);
    if (
      s?.pattern &&
      !board.patterns.some((t) => t.active && t.id === s.pattern)
    )
      throw Error("Inactive shift. Check " + shift(s));
    if (s?.member && (transfer || s.source === DIRECT_CONFIRMATION_SOURCE)) {
      const p = board.people.find((p) => p.id === s.member);
      if (!p) throw Error("Member missing. Review " + shift(s));
      const standing = board.crews.some(
        (u) =>
          u.member === p.id &&
          u.id === s.source &&
          u.pattern === s.pattern &&
          u.role === s.role &&
          s.date >= u.from &&
          s.date <= u.to,
      );
      const why = reason(
        board,
        p,
        s,
        !standing &&
          s.source !== "Move" &&
          s.source !== DIRECT_CONFIRMATION_SOURCE &&
          (!a ||
            a.member !== s.member ||
            s.startTime !== a.startTime ||
            s.endTime !== a.endTime),
      );
      if (why)
        throw Error(
          p.name +
            " · " +
            why +
            " · " +
            shift(s) +
            ". Edit the draft or leave the seat open.",
        );
      const match = pickupFor(board, s, p.id);
      if (
        s.source !== DIRECT_CONFIRMATION_SOURCE &&
        (board.plan?.requestedOnly || r.pickup) &&
        (!match || (r.pickup && match.id !== r.pickup))
      )
        throw Error(
          "Pickup missing or withdrawn · " +
            shift(s) +
            ". Reopen this position before publishing.",
        );
      if (match) winners.add(match.id);
    }
    changes.push(
      (a ? label(b, a.member) + " · " + describe(b, a) : "New position") +
        " → " +
        (s ? label(b, s.member) + " · " + describe(b, s) : "Removed"),
    );
    if (s?.member && s.source === DIRECT_CONFIRMATION_SOURCE)
      changes.push(
        "Availability confirmed directly · " + label(board, s.member) + " · " + shift(s),
      );
  }
  for (const [index, limit] of (board.plan?.limits || []).entries()) {
    if (!limit) continue;
    const prev = usedMinutes(b.seats, limit);
    for (const [member, total] of usedMinutes(board.seats, limit)) {
      if (total > limit.hours * 60 + 1e-8 && total > (prev.get(member) || 0))
        throw Error(
          label(b, member) +
            " · " +
            limitLabel(limit, index) +
            " exceeded. Review draft assignments.",
        );
    }
  }
  for (const t of board.tickets)
    if (pending(t) && (touched.has(t.seat) || touched.has(t.other))) {
      t.state = winners.has(t.id) ? "Approved" : "Cancelled";
      t.decided = now;
      t.by = "Admin · Published schedule";
      changes.push(
        t.state +
          " · " +
          t.kind +
          " · " +
          label(b, t.member) +
          " · " +
          t.description,
      );
    }
  for (const i of flags(board, "2000-01-01", "2100-12-31"))
    if (i.slotIds.some((id) => recheck.has(id)))
      warnings.push(i.employeeName + " · " + i.date + " · " + i.message);
  const vacancies = rows.filter(
    (r) => r.after && !seats.get(rowId(r))?.member && !r.after.extra,
  ).length;
  if (vacancies)
    warnings.unshift(vacancies + " changed required positions will be open.");
  delete board.draft;
  board.publication = {
    at: now,
    requireAck: required,
    number: (b.publication?.number || 0) + 1,
  };
  const result = { board, changes, warnings };
  addNotices(result, rows, now, required);
  return result;
}
export function studioApply(
  original: Board,
  input: StudioCmd,
  now: string,
): Result {
  const special = actions.safeParse(input);
  if (special.success) {
    const c = special.data;
    if (c.action === "publish") return publish(original, now, c.requireAck);
    const board = structuredClone(original);
    if (c.action === "discard") {
      const rows = board.draft?.rows || [],
        next = c.id ? rows.filter((r) => rowId(r) !== c.id) : [];
      if (next.length === rows.length) throw Error("No matching draft change.");
      board.draft = next.length ? { rows: next, saved: now } : undefined;
      return {
        board,
        changes: [
          c.id
            ? "Revert draft position · " +
              describe(
                original,
                (rows.find((r) => rowId(r) === c.id)!.after ||
                  rows.find((r) => rowId(r) === c.id)!.before)!,
              )
            : "Discard unpublished position changes · " + rows.length,
        ],
        warnings: [
          "Published shifts stay in place. Saved setup rules stay in effect.",
        ],
      };
    }
    const item = board.updates?.find(
      (x) => x.member === c.member && x.id === c.id,
    );
    if (!item || item.read)
      throw Error("Refresh to see current schedule updates.");
    item.read = now;
    return {
      board,
      changes: [
        label(board, c.member) +
          (item.required ? " acknowledged " : " read ") +
          item.changes.join(" / "),
      ],
      warnings: [],
    };
  }
  const parsed = command.safeParse(input);
  if (!parsed.success)
    throw Error("Check the change · " + parsed.error.issues[0].message);
  const c = parsed.data;
  if (c.action === "clearEnded" && original.draft?.rows.length)
    throw Error("Finish the existing draft first so unrelated changes stay separate.");
  if (staffingEdit(c.action)) return saveDraft(original, c, now);
  if (
    c.action === "call" &&
    original.draft?.rows.some((r) => rowId(r) === c.id)
  )
    throw Error("Publish this position before using its overtime list.");
  const result = apply(original, c, now);
  if (c.action === "respond" || c.action === "person") {
    const rows = diff(original.seats, result.board.seats);
    if (rows.length) {
      addNotices(result, rows, now, !!original.publication?.requireAck);
      if (staleRows(result.board).length)
        result.warnings.push(
          "This changes the published schedule immediately. Review affected draft rows before publishing.",
        );
    }
  }
  return result;
}
