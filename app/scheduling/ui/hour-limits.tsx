"use client";
import { useState } from "react";
import { type Board } from "../lib/board";
import {
  hourLimit,
  type HourLimit,
  hoursLabel,
  usedMinutes,
} from "../lib/hour-limits";
import { maxHourLimits, type Plan } from "../lib/planning";

export function HourLimits({
  b,
  p,
  from,
  to,
  save,
}: {
  b: Board;
  p: Plan;
  from: string;
  to: string;
  save: (p: Plan) => void;
}) {
  const [paused, setPaused] = useState<(HourLimit | null)[]>([]);
  const count = Math.max(2, p.limits?.length || 0);
  function update(i: number, limit: HourLimit | null) {
    const limits = Array.from(
      { length: count },
      (_, idx) => p.limits?.[idx] ?? null,
    );
    const previous = limits[i];
    if (!limit)
      setPaused((old) => {
        const copy = [...old];
        copy[i] = previous;
        return copy;
      });
    limits[i] = limit;
    save({ ...p, limits });
  }
  return (
    <fieldset className="order hourLimits">
      <legend>Scheduled hour limits</legend>
      <small>
        Each checked limit applies per member across all rigs, including
        recurring crews and manual assignments. Only hours inside each date
        range count. Overlapping periods must all fit.
      </small>
      {Array.from({ length: count }, (_, i) => {
        const rule = p.limits?.[i],
          title = "Limit " + (i + 1);
        const valid = rule && hourLimit.safeParse(rule).success;
        const used = valid
          ? usedMinutes(b.seats, rule)
          : new Map<string, number>();
        const members = rule
          ? b.people
              .filter((m) => m.active || used.has(m.id))
              .map((m) => ({ name: m.name, id: m.id, n: used.get(m.id) || 0 }))
              .sort((a, c) => c.n - a.n || a.name.localeCompare(c.name))
          : [];
        return (
          <div key={i} className="limitRow">
            <label className="box">
              <input
                type="checkbox"
                checked={!!rule}
                onChange={(ev) =>
                  update(
                    i,
                    ev.target.checked
                      ? paused[i] || { from, to, hours: 0 }
                      : null,
                  )
                }
              />
              <strong>{title}</strong>
            </label>
            {rule && (
              <>
                <div className="limitFields">
                  <label className="field">
                    Max hours
                    <input
                      autoFocus={
                        i >= 2 && rule.hours === 0 && !rule.from && !rule.to
                      }
                      aria-label={title + " max hours"}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="100000"
                      step="any"
                      placeholder="Hours"
                      required
                      value={rule.hours || ""}
                      onChange={(e) =>
                        update(i, { ...rule, hours: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label className="field">
                    From
                    <input
                      aria-label={title + " from"}
                      type="date"
                      min="2000-01-01"
                      max="2100-12-31"
                      required
                      value={rule.from}
                      onChange={(e) =>
                        update(i, { ...rule, from: e.target.value })
                      }
                    />
                  </label>
                  <label className="field">
                    Through
                    <input
                      aria-label={title + " through"}
                      type="date"
                      min={rule.from || "2000-01-01"}
                      max="2100-12-31"
                      required
                      value={rule.to}
                      onChange={(e) =>
                        update(i, { ...rule, to: e.target.value })
                      }
                    />
                  </label>
                </div>
                {rule.from && rule.to && rule.from > rule.to && (
                  <small className="alert">
                    Choose an end date on or after the start date.
                  </small>
                )}
                {valid && members.length > 0 && (
                  <details>
                    <summary>
                      Saved hours ·{" "}
                      {
                        members.filter((m) => m.n >= rule.hours * 60 - 1e-8)
                          .length
                      }{" "}
                      at or over the limit
                    </summary>
                    {members.map((m) => (
                      <div key={m.id} className="row between">
                        <span>{m.name}</span>
                        <strong>
                          {hoursLabel(m.n)} ·{" "}
                          {m.n > rule.hours * 60 + 1e-8
                            ? "Over limit"
                            : hoursLabel(
                                Math.max(
                                  0,
                                  Math.floor(rule.hours * 60 + 1e-8) - m.n,
                                ),
                              ) + " left"}
                        </strong>
                      </div>
                    ))}
                  </details>
                )}
              </>
            )}
          </div>
        );
      })}
      {count < maxHourLimits ? (
        <button
          type="button"
          onClick={() => update(count, { from: "", to: "", hours: 0 })}
        >
          + Add another limit
        </button>
      ) : (
        <small>
          All {maxHourLimits} rows are shown. Edit a row or uncheck it to
          disable the limit.
        </small>
      )}
      {p.limits?.some(Boolean) && (
        <small>
          Both dates are included. The limits stay on these dates until you
          change them. Existing assignments stay in place.
        </small>
      )}
    </fieldset>
  );
}
