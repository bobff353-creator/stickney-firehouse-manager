"use client";
import { Plus } from "lucide-react";
import {
  type Board,
  type Crew,
  type PatternInput,
  qualified,
  roles,
  monthEnd,
  plus,
} from "../lib/board";

export function PatternWorkers({
  b,
  t,
  today,
  save,
}: {
  b: Board;
  t: PatternInput;
  today: string;
  save: (v: Crew[]) => void;
}) {
  const rows = t.workers || [];
  const people = b.people
    .filter((p) => p.active)
    .sort((a, c) => a.name.localeCompare(c.name));
  const enabled = roles.filter((_, i) => !!t.counts[i]);
  const first =
    enabled.find(
      (r) =>
        rows.filter((u) => u.role === r).length < t.counts[roles.indexOf(r)],
    ) || enabled[0];
  const ready =
    t.active &&
    !!first &&
    !!t.anchor &&
    t.every > 0 &&
    (!t.until || t.until >= today);
  function update(i: number, change: Partial<Crew>) {
    save(rows.map((u, j) => (i === j ? { ...u, ...change } : u)));
  }
  function dates() {
    if (!t.anchor || !t.every)
      return { from: today, to: monthEnd(today), every: 1 };
    const gap = (Date.parse(today) - Date.parse(t.anchor)) / 86400000;
    const from = plus(
      t.anchor,
      Math.max(0, Math.ceil(gap / t.every)) * t.every,
    );
    return { from, to: t.until || monthEnd(from), every: t.every };
  }
  return (
    <section className="stack patternWorkers">
      <div className="row between">
        <h3>
          Workers on this shift{rows.length ? " (" + rows.length + ")" : ""}
        </h3>
        <button
          type="button"
          disabled={!ready || !people.length}
          onClick={() =>
            save([
              ...rows,
              {
                id: "",
                member: "",
                pattern: t.id,
                role: first,
                linked: true,
                ...dates(),
              },
            ])
          }
        >
          <Plus />
          Add worker
        </button>
      </div>
      {!people.length ? (
        <p>Add members under People first.</p>
      ) : !ready ? (
        <small>
          Set an active shift, first date, repeat interval and positions to add
          workers.
        </small>
      ) : (
        <small>
          {b.plan?.requestedOnly
            ? "Recurring crews are paused. Members need a Pickup request and full availability for auto-fill."
            : "Standing assignments repeat when you build dates, even without new availability. Leave spots open for auto-fill. Hour limits still apply."}
        </small>
      )}
      {rows.map((u, i) => {
        const candidates = people.filter((p) => qualified(p, u.role));
        return (
          <div key={u.id || "new" + i} className="limitRow">
            <div className="pair">
              <label className="field">
                Position
                <select
                  required
                  aria-label={"Worker " + (i + 1) + " position"}
                  value={u.role}
                  onChange={(e) => {
                    const role = e.target.value as Crew["role"];
                    update(i, {
                      role,
                      member: people.some(
                        (p) => p.id === u.member && qualified(p, role),
                      )
                        ? u.member
                        : "",
                    });
                  }}
                >
                  {!enabled.includes(u.role) && (
                    <option disabled value={u.role}>
                      {u.role} · disabled
                    </option>
                  )}
                  {enabled.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Qualified member
                <select
                  required
                  aria-label={"Worker " + (i + 1) + " member"}
                  value={u.member}
                  onChange={(e) => update(i, { member: e.target.value })}
                >
                  <option value="">
                    {candidates.length ? "Select member" : "None qualified"}
                  </option>
                  {u.member && !candidates.some((x) => x.id === u.member) && (
                    <option disabled value={u.member}>
                      Check qualifications
                    </option>
                  )}
                  {candidates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="row between">
              <label className="box">
                <input
                  type="checkbox"
                  checked={!!u.linked}
                  onChange={(e) =>
                    update(i, {
                      linked: e.target.checked,
                      ...(!e.target.checked ? dates() : {}),
                    })
                  }
                />
                Every occurrence of this shift
              </label>
              <button
                type="button"
                className="link"
                onClick={() => save(rows.filter((_, j) => i !== j))}
              >
                Remove worker
              </button>
            </div>
            {!u.linked && (
              <div className="limitFields">
                <label className="field">
                  Every (days)
                  <input
                    type="number"
                    min={t.every || 1}
                    step={t.every || 1}
                    max="365"
                    required
                    value={u.every || ""}
                    onChange={(e) => update(i, { every: +e.target.value })}
                  />
                </label>
                <label className="field">
                  First shift
                  <input
                    type="date"
                    min={t.anchor}
                    required
                    value={u.from}
                    onChange={(e) => update(i, { from: e.target.value })}
                  />
                </label>
                <label className="field">
                  Last day
                  <input
                    type="date"
                    min={u.from}
                    max={t.until}
                    required
                    value={u.to}
                    onChange={(e) => update(i, { to: e.target.value })}
                  />
                </label>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
