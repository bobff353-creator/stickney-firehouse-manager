"use client";
import { PatternWorkers } from "./pattern-workers";
import { rosterEntries, submissionSummary } from "../lib/schedule-review";
import { HourLimits } from "./hour-limits";
import { useState, type ReactNode } from "react";
import {
  ChevronUp,
  ChevronDown,
  GripVertical,
  Plus,
  CalendarDays,
  Check,
} from "lucide-react";
import {
  type Board,
  type Cmd,
  type Pattern,
  type PatternInput,
  type Person,
  monthStart,
  monthEnd,
  plus,
  roles,
  between,
} from "../lib/board";
import {
  criteria,
  defaultPlan,
  direction,
  planText,
  qualifierList,
  patternOn,
  type Plan,
  builtIn,
} from "../lib/planning";

type Props = {
  b: Board;
  day: string;
  now: string;
  stage: (c: Cmd) => void;
  mark: (v: boolean) => void;
  close: () => void;
};
export const sixNames = ["Black", "Black 2", "Gold", "Gold 2", "Red", "Red 2"];
export function firstNext(d: string) {
  return monthStart(plus(monthEnd(d), 1));
}
const shortDate = (date: string) =>
  new Date(date + "T12:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    weekday: "short",
  });
const clean = (name: string) => name.toLowerCase().replaceAll(" ", "");
function Actions({
  close,
  label,
  disabled = false,
}: {
  close: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="row foot">
      <button type="button" onClick={close}>
        Back
      </button>
      <button disabled={disabled} className="primary">
        {label}
      </button>
    </div>
  );
}
export function Counts({
  value,
  onChange,
}: {
  value: number[];
  onChange: (a: number[]) => void;
}) {
  const arr = roles.map((_, i) => value[i] || 0);
  function set(i: number, n: number) {
    onChange(arr.map((x, j) => (i === j ? n : x)));
  }
  return (
    <div className="seatCounts">
      {roles.map((role, i) => (
        <div key={role} className="row between">
          <label className="box">
            <input
              type="checkbox"
              checked={arr[i] > 0}
              onChange={(ev) => set(i, ev.target.checked ? 1 : 0)}
            />
            {role}
            {i >= 4 ? " · Extra" : ""}
          </label>
          <input
            type="number"
            min={0}
            max={12}
            aria-label={role + " count"}
            value={arr[i]}
            onChange={(e) => set(i, Number(e.target.value))}
          />
        </div>
      ))}
    </div>
  );
}
function Ordered({
  label,
  items,
  order,
  onChange,
  detail,
}: {
  label: string;
  items: readonly string[];
  order: string[];
  onChange: (items: string[]) => void;
  detail?: (key: string) => ReactNode;
}) {
  const [grab, pick] = useState("");
  const move = (from: string, to: number) => {
    const i = order.indexOf(from);
    if (i < 0 || to < 0 || to >= order.length || to === i) return;
    const result = [...order];
    result.splice(i, 1);
    result.splice(to, 0, from);
    onChange(result);
  };
  return (
    <fieldset className="order">
      <legend>{label}</legend>
      {[...order, ...items.filter((x) => !order.includes(x))].map((x) => {
        const i = order.indexOf(x);
        return (
          <div
            key={x}
            className={"priority " + (i >= 0 ? "enabled" : "")}
            draggable={i >= 0}
            onDragStart={(ev) => {
              pick(x);
              ev.dataTransfer.setData("text/plain", x);
            }}
            onDragEnd={() => pick("")}
            onDragOver={(ev) => {
              if (grab && i >= 0) ev.preventDefault();
            }}
            onDrop={(ev) => {
              ev.preventDefault();
              move(grab, i);
              pick("");
            }}
          >
            <label className="box">
              <input
                type="checkbox"
                checked={i >= 0}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...order, x]
                      : order.filter((k) => x !== k),
                  )
                }
              />
              {i >= 0 && <b aria-hidden>{i + 1}.</b>}
              {x}
            </label>
            {i >= 0 && (
              <>
                <div className="sorters">
                  <GripVertical />
                  <button
                    aria-label={"Move " + x + " up"}
                    type="button"
                    disabled={!i}
                    onClick={() => move(x, i - 1)}
                  >
                    <ChevronUp />
                  </button>
                  <button
                    type="button"
                    aria-label={"Move " + x + " down"}
                    disabled={i === order.length - 1}
                    onClick={() => move(x, i + 1)}
                  >
                    <ChevronDown />
                  </button>
                </div>
                {detail?.(x)}
              </>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
export function Tags({
  b,
  p,
  change,
}: {
  b: Board;
  p: Person;
  change: (p: Person) => void;
}) {
  const tags = p.qualifiers || [];
  const [value, setValue] = useState("");
  const available = qualifierList(b).filter(
    (x) => !builtIn.some((y) => y === x),
  );
  return (
    <details>
      <summary>Additional qualifiers ({tags.length})</summary>
      <p>
        These are preferences for filling openings. They never grant driver or
        officer clearance.
      </p>
      {[...new Set([...available, ...tags])].map((t) => (
        <label key={t} className="box">
          <input
            type="checkbox"
            checked={tags.includes(t)}
            onChange={(ev) =>
              change({
                ...p,
                qualifiers: ev.target.checked
                  ? [...tags, t]
                  : tags.filter((k) => k !== t),
              })
            }
          />
          {t}
        </label>
      ))}
      <div className="row">
        <input
          aria-label="New qualifier"
          value={value}
          maxLength={48}
          placeholder="New qualifier"
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          type="button"
          disabled={
            !value.trim() ||
            [...qualifierList(b), ...tags].some(
              (x) => clean(x) === clean(value),
            )
          }
          onClick={() => {
            change({ ...p, qualifiers: [...tags, value.trim()] });
            setValue("");
          }}
        >
          Add qualifier
        </button>
      </div>
    </details>
  );
}
function RequestedOnly({ p, save }: { p: Plan; save: (v: Plan) => void }) {
  return (
    <section className="panel pad stack">
      <label className="box">
        <input
          type="checkbox"
          checked={!!p.requestedOnly}
          onChange={(e) => save({ ...p, requestedOnly: e.target.checked })}
        />
        Only fill shifts members requested
      </label>
      <small>
        Require a Pickup request for the exact date, hours, rig and position,
        plus full availability. Interest alone never counts.
      </small>
      {p.requestedOnly && (
        <small>
          Recurring crews are paused. Build openings first, collect pickups,
          then preview auto-fill. Saving approves the selected pickups. Existing
          assignments stay in place.
        </small>
      )}
    </section>
  );
}
function Rules({
  b,
  value: p,
  save,
}: {
  b: Board;
  value: Plan;
  save: (p: Plan) => void;
}) {
  const patch = (v: Partial<Plan>) => save({ ...p, ...v });
  return (
    <div className="stack">
      <RequestedOnly p={p} save={save} />
      <p>
        Check what to use. Drag checked rows into order or use the up and down
        buttons.
      </p>
      <Ordered
        label="Positions to fill first"
        items={roles}
        order={p.order}
        onChange={(order) => patch({ order })}
      />
      <small>
        Unchecked openings stay available for manual staffing. Full submitted
        availability, clearance, leave and overlap checks always apply.
      </small>
      <label className="box">
        <input
          type="checkbox"
          checked={p.officerFirst}
          onChange={(e) => patch({ officerFirst: e.target.checked })}
        />
        Prefer officers over qualified acting officers for Officer/AO
      </label>
      <details>
        <summary>Preferred qualifiers ({p.preferences.length})</summary>
        <p>
          After required checks, prefer members with the first checked
          qualifier. If tied, compare the next. Add custom qualifiers under
          Schedule roster.
        </p>
        <Ordered
          label="Prefer these qualifications"
          items={qualifierList(b)}
          order={p.preferences}
          onChange={(preferences) => patch({ preferences })}
        />
      </details>
      <label className="field">
        Set tie-breakers quickly
        <select
          value=""
          onChange={(event) => {
            const by = event.target.value;
            if (by === "Scheduled hours" || by === "Hours worked") {
              patch({
                ties: [
                  { by: "Seniority", reverse: false },
                  { by, reverse: false },
                ],
              });
            }
          }}
        >
          <option value="" disabled>
            Choose a preset or customize below
          </option>
          <option value="Hours worked">
            Seniority then fewer hours worked
          </option>
          <option value="Scheduled hours">
            Seniority then fewer scheduled hours
          </option>
        </select>
      </label>
      <Ordered
        label="Tie-breakers"
        items={criteria}
        order={p.ties.map((t) => t.by)}
        onChange={(keys) =>
          patch({
            ties: keys.map(
              (k) =>
                p.ties.find((t) => t.by === k) || {
                  by: k as Plan["ties"][number]["by"],
                  reverse: false,
                },
            ),
          })
        }
        detail={(k) => {
          const rule = p.ties.find((t) => t.by === k)!;
          return (
            <select
              aria-label={k + " direction"}
              value={Number(rule.reverse)}
              onChange={(e) =>
                patch({
                  ties: p.ties.map((t) =>
                    t.by === k ? { ...t, reverse: e.target.value === "1" } : t,
                  ),
                })
              }
            >
              <option value="0">{direction(rule.by, false)}</option>
              <option value="1">{direction(rule.by, true)}</option>
            </select>
          );
        }}
      />
      <small>
        Scheduled hours count saved and proposed work across the selected dates.
        Seniority uses recorded start dates. Missing dates sort last. Name
        settles a final tie.
      </small>
      {p.ties.some((t) => t.by === "Hours worked") && (
        <section className="stack panel pad">
          <h3>Worked hours for comparison</h3>
          <p>
            Enter actual totals for one period. There is no payroll connection.
            A blank is unknown and blocks a fill if that member qualifies.
          </p>
          <label className="field">
            Period label
            <input
              required
              value={p.period}
              maxLength={75}
              placeholder="Example · December 1–15"
              onChange={(e) => patch({ period: e.target.value })}
            />
          </label>
          {b.people
            .filter((x) => x.active)
            .map((x) => (
              <label key={x.id} className="row between worked">
                {x.name}
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Unknown"
                  value={p.worked[x.id] ?? ""}
                  onChange={(e) => {
                    const worked = { ...p.worked };
                    if (e.target.value === "") delete worked[x.id];
                    else worked[x.id] = +e.target.value;
                    patch({ worked });
                  }}
                />
              </label>
            ))}
        </section>
      )}
    </div>
  );
}
export function RuleEditor({ b, stage, mark, close, day }: Props) {
  const [p, set] = useState(b.plan || defaultPlan);
  return (
    <form
      className="stack sheet"
      onSubmit={(ev) => {
        ev.preventDefault();
        stage({ action: "plan", value: p });
      }}
    >
      <HourLimits
        b={b}
        p={p}
        from={monthStart(day)}
        to={monthEnd(day)}
        save={(v) => {
          mark(true);
          set(v);
        }}
      />
      <Rules
        b={b}
        value={p}
        save={(v) => {
          mark(true);
          set(v);
        }}
      />
      <Actions close={close} label="Review rules" disabled={!p.order.length} />
    </form>
  );
}
export function NewShifts({ b, stage, close, mark, day, now }: Props) {
  const [rows, write] = useState<PatternInput[]>(() =>
    sixNames
      .filter(
        (name) =>
          !b.patterns.some((t) => t.active && clean(t.name) === clean(name)),
      )
      .map((name) => ({
        name,
        id: "",
        active: true,
        anchor: "",
        every: 0,
        startTime: "18:00",
        endTime: "06:00",
        counts: [1, 1, 1, 1],
      })),
  );
  const [interval, setIntervalDays] = useState("");
  const [first, setFirst] = useState(day);
  const put = (values: PatternInput[]) => {
    mark(true);
    write(values);
  };
  const patch = (i: number, v: Partial<PatternInput>) =>
    put(rows.map((x, n) => (n === i ? { ...x, ...v } : x)));
  return (
    <form
      className="stack sheet"
      onSubmit={(e) => {
        e.preventDefault();
        stage({ action: "patterns", values: rows });
      }}
    >
      <p>
        Each row creates a separate shift. Set its first start date and how
        often it repeats. Remove any you don’t need.
      </p>
      <details>
        <summary>Optional shortcuts</summary>
        <div className="stack">
          <div className="row">
            <label className="field">
              Repeat every (days)
              <input
                type="number"
                min={1}
                max={365}
                value={interval}
                onChange={(e) => setIntervalDays(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={!+interval}
              onClick={() => put(rows.map((x) => ({ ...x, every: +interval })))}
            >
              Apply interval to all
            </button>
          </div>
          <div className="row">
            <label className="field">
              First night
              <input
                type="date"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={!first}
              onClick={() =>
                put(rows.map((x, i) => ({ ...x, anchor: plus(first, i) })))
              }
            >
              Start one per night in listed order
            </button>
          </div>
        </div>
      </details>
      {!rows.length && (
        <p>
          No new names selected. Edit saved shifts in Setup / Shift Builder or add a
          new shift below.
        </p>
      )}
      {rows.map((t, i) => (
        <section className="panel pad stack" key={i}>
          <div className="row between">
            <input
              required
              maxLength={70}
              aria-label={"Shift name " + (i + 1)}
              value={t.name}
              onChange={(e) => patch(i, { name: e.target.value })}
            />
            <button
              type="button"
              className="link"
              onClick={() => put(rows.filter((_, j) => i !== j))}
            >
              Remove row
            </button>
          </div>
          <div className="pair">
            <label className="field">
              First date
              <input
                type="date"
                required
                value={t.anchor}
                onChange={(e) => patch(i, { anchor: e.target.value })}
              />
            </label>
            <label className="field">
              Repeat every (days)
              <input
                required
                min={1}
                max={365}
                type="number"
                value={t.every || ""}
                placeholder="Days"
                onChange={(e) => patch(i, { every: +e.target.value })}
              />
            </label>
            <label className="field">
              Start
              <input
                type="time"
                required
                value={t.startTime}
                onChange={(e) => patch(i, { startTime: e.target.value })}
              />
            </label>
            <label className="field">
              End {t.endTime <= t.startTime ? "· next day" : ""}
              <input
                type="time"
                required
                value={t.endTime}
                onChange={(e) => patch(i, { endTime: e.target.value })}
              />
            </label>
          </div>
          <details>
            <summary>
              {t.counts.reduce((a, n) => a + n, 0)} positions · Optional last
              date
            </summary>
            <Counts
              value={t.counts}
              onChange={(counts) => patch(i, { counts })}
            />
            <label className="field">
              Last shift start date
              <input
                type="date"
                value={t.until || ""}
                min={t.anchor}
                onChange={(e) =>
                  patch(i, { until: e.target.value || undefined })
                }
              />
            </label>
          </details>
          <PatternWorkers
            b={b}
            today={now.slice(0, 10)}
            t={t}
            save={(workers) => patch(i, { workers })}
          />
        </section>
      ))}
      <button
        type="button"
        disabled={rows.length >= 15}
        onClick={() =>
          put([
            ...rows,
            {
              id: "",
              name: "",
              every: 0,
              anchor: "",
              counts: [1, 1, 1, 1],
              active: true,
              startTime: "18:00",
              endTime: "06:00",
            },
          ])
        }
      >
        <Plus />
        Add another shift
      </button>
      <Actions close={close} label="Review shifts" disabled={!rows.length} />
    </form>
  );
}
export function MonthSetup({ b, stage, day, now, mark, close }: Props) {
  const [from, setFrom] = useState(monthStart(day)),
    [to, setTo] = useState(monthEnd(day));
  const active = b.patterns.filter((t) => t.active);
  const [ids, setIds] = useState(() => {
    const recent = b.recentPatterns?.filter((id) =>
      active.some((t) => t.id === id),
    );
    return recent?.length ? recent : active.map((t) => t.id);
  });
  const [p, set] = useState(b.plan || defaultPlan);
  type MonthCmd = Extract<Cmd, { action: "month" }>;
  const [mode, modeSet] = useState<MonthCmd["mode"]>(
      b.monthOptions?.mode || "both",
    ),
    [overlap, resolve] = useState<MonthCmd["overlap"]>(
      b.monthOptions?.overlap || "keep",
    ),
    [update, amend] = useState(b.monthOptions?.update || false);
  const dates: string[] = [];
  if (from && to)
    for (let d = from; d <= to && dates.length < 94; d = plus(d, 1))
      dates.push(d);
  const invalid = !dates.length || dates.length > 93;
  const responses = invalid ? [] : rosterEntries(b, from, to);
  const totals = submissionSummary(responses);
  const instances = active.map((t) => ({
    t,
    dates: dates.filter((d) => patternOn(t, d) && d + "T" + t.startTime > now),
  }));
  const selected = instances.filter((x) => ids.includes(x.t.id));
  const count = selected.reduce((n, x) => n + x.dates.length, 0);
  const existing = b.seats.filter(
    (s) =>
      ids.includes(s.pattern) &&
      between(s.date, from, to) &&
      s.date + "T" + s.startTime > now,
  );
  function month(d: string) {
    mark(true);
    setFrom(monthStart(d));
    setTo(monthEnd(d));
  }
  const next = firstNext(now.slice(0, 10));
  return (
    <form
      className="stack sheet"
      onSubmit={(e) => {
        e.preventDefault();
        stage({
          action: "month",
          from,
          to,
          patterns: ids,
          mode,
          overlap,
          plan: p,
          update,
        });
      }}
    >
      <div className="row between">
        <label className="field">
          1 · Choose month
          <input
            type="month"
            value={from.slice(0, 7)}
            onChange={(e) => {
              if (e.target.value) month(e.target.value + "-01");
            }}
          />
        </label>
        <button type="button" onClick={() => month(next)}>
          <CalendarDays />
          Next month
        </button>
      </div>
      <div className="pair">
        <label className="field">
          From
          <input
            required
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="field">
          Through
          <input
            required
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      {invalid ? (
        <div className="alert">Choose 1 to 93 consecutive dates.</div>
      ) : (
        <small>
          Start dates are inclusive. An overnight starting {shortDate(to)} ends{" "}
          {shortDate(plus(to, 1))}.
        </small>
      )}
      {!invalid && (
        <section className="panel pad stack">
          <h3>2 · Check availability</h3>
          <strong>
            {totals.submitted} of {totals.total} responded · {totals.missing}{" "}
            missing
          </strong>
          <small>
            {totals.unavailableOnly} marked only unavailable. Auto-fill checks
            the full shift.
          </small>
          {!!totals.missing && (
            <details>
              <summary>Who hasn’t responded?</summary>
              <p>
                {responses
                  .filter((r) => !r.entries.length)
                  .map((r) => r.person.name)
                  .join(", ")}
              </p>
            </details>
          )}
        </section>
      )}
      <h3>3 · Prepare the draft</h3>
      <label className="field">
        What should happen?
        <select
          value={mode}
          onChange={(e) => modeSet(e.target.value as MonthCmd["mode"])}
        >
          <option value="both">Build and auto-fill openings</option>
          <option value="build">
            {p.requestedOnly
              ? "Build dates with open positions"
              : "Build dates and apply recurring crews"}
          </option>
          <option value="fill">Only fill existing openings</option>
        </select>
      </label>
      <small>
        {ids.length} shift patterns · {count} future starts ·{" "}
        {p.requestedOnly
          ? "Pickup requests only. Publish openings first to collect requests."
          : "Using saved fill rules."}
      </small>
      <details open={!ids.length}>
        <summary>Shift patterns and rules</summary>
        <div className="stack">
          <h3>Which shifts?</h3>
          <div className="row">
            {[
              ["All", active],
              ["Nights only", active.filter((t) => t.startTime > t.endTime)],
              [
                "Named six",
                active.filter((t) =>
                  sixNames.some((k) => clean(k) === clean(t.name)),
                ),
              ],
              ["None", []],
            ].map(([label, items]) => {
              const matches = items as Pattern[];
              return (
                <button
                  type="button"
                  key={String(label)}
                  disabled={label !== "None" && !matches.length}
                  onClick={() => {
                    mark(true);
                    setIds(matches.map((t) => t.id));
                  }}
                >
                  {String(label)}
                </button>
              );
            })}
          </div>
          {instances.map(({ t, dates: ds }) => (
            <label key={t.id} className="box patternChoice">
              <input
                type="checkbox"
                checked={ids.includes(t.id)}
                onChange={(e) =>
                  setIds(
                    e.target.checked
                      ? [...ids, t.id]
                      : ids.filter((x) => x !== t.id),
                  )
                }
              />
              <span>
                <strong>{t.name}</strong>
                <small>
                  {t.startTime}–{t.endTime}
                  {t.endTime <= t.startTime ? " +1" : ""} · Every {t.every} days
                  · {t.counts.reduce((a, n) => a + n, 0)} seats
                </small>
              </span>
              <b>{ds.length} starts</b>
            </label>
          ))}
          <small>
            All times Central. Only future starts can be built. Create or edit
            independent shifts under Setup / Shift Builder.
          </small>

          {mode !== "fill" && (
            <>
              <label className="field">
                When another shift has the same hours
                <select
                  value={overlap}
                  onChange={(e) =>
                    resolve(e.target.value as MonthCmd["overlap"])
                  }
                >
                  <option value="keep">
                    Keep existing shift and skip duplicates
                  </option>
                  <option value="reuse">
                    Reuse exact matches from unselected shifts
                  </option>
                  <option value="parallel">
                    Create separate simultaneous shifts
                  </option>
                </select>
              </label>
              {overlap === "reuse" && (
                <p>
                  Matching seats keep their IDs, rigs, assignments and requests.
                  The shift name changes. Different staffing or standing crews
                  are skipped.
                </p>
              )}
              {overlap === "parallel" && (
                <p className="alert">
                  This can create extra openings for the same hours. Check the
                  preview.
                </p>
              )}
              <label className="box">
                <input
                  type="checkbox"
                  checked={update}
                  onChange={(e) => amend(e.target.checked)}
                />
                Update open seats to the shift’s saved hours
              </label>
              <details>
                <summary>{count} matching starts · View dates</summary>
                {selected.map((x) => (
                  <p key={x.t.id}>
                    <strong>{x.t.name}</strong> ·{" "}
                    {x.dates.map(shortDate).join(", ") || "None"}
                  </p>
                ))}
              </details>
            </>
          )}
          <p>
            {existing.length} positions already scheduled in the selected
            shifts. Existing assignments stay in place.
          </p>
          <HourLimits
            b={b}
            p={p}
            from={from}
            to={to}
            save={(v) => {
              mark(true);
              set(v);
            }}
          />
          {mode === "build" && (
            <RequestedOnly
              p={p}
              save={(v) => {
                mark(true);
                set(v);
              }}
            />
          )}
          {mode !== "build" && (
            <>
              <details>
                <summary>Adjust fill rules</summary>
                <Rules
                  b={b}
                  value={p}
                  save={(v) => {
                    mark(true);
                    set(v);
                  }}
                />
              </details>
              <small>{p.order.join(" → ")}</small>
              <small>{planText(p)}</small>
              <p>
                Rule edits become the saved defaults after confirmation.
                Unfilled positions stay open.
              </p>
            </>
          )}
        </div>
      </details>
      <small>
        Review and save privately, then publish from draft review. Setup choices
        are remembered when saved.
      </small>
      <Actions
        close={close}
        label="Preview schedule"
        disabled={!ids.length || invalid || !p.order.length}
      />
    </form>
  );
}
export function ScheduleSummary({
  b,
  cmd,
  original,
}: {
  b: Board;
  cmd: Extract<Cmd, { action: "month" }>;
  original: Board;
}) {
  const seats = b.seats.filter(
    (s) =>
      cmd.patterns.includes(s.pattern) && between(s.date, cmd.from, cmd.to),
  );
  const prev = new Map(original.seats.map((s) => [s.id, s]));
  const selected = b.patterns.filter((t) => cmd.patterns.includes(t.id));
  return (
    <section className="panel pad stack">
      <h3>
        {cmd.from} through {cmd.to}
      </h3>
      <p>
        {seats.filter((s) => !prev.has(s.id)).length} new positions ·{" "}
        {seats.filter((s) => s.member && !prev.get(s.id)?.member).length} newly
        assigned · {seats.filter((s) => !s.member).length} open in range
      </p>
      {selected.map((t) => {
        const rows = seats.filter((s) => s.pattern === t.id);
        return (
          <div key={t.id}>
            <b>{t.name}</b> · {t.startTime}–{t.endTime}
            {t.startTime >= t.endTime ? " next day" : ""}
            <small>
              {new Set(rows.map((s) => s.date)).size} dates ·{" "}
              {rows.filter((s) => s.member).length} filled ·{" "}
              {rows.filter((s) => !s.member).length} open
            </small>
          </div>
        );
      })}
      {cmd.mode !== "build" && (
        <p>
          <Check /> {planText(cmd.plan)}
        </p>
      )}
    </section>
  );
}
