"use client";

import {
  defaultRequestDate,
  defaultWindow,
  frequencies,
  nextDates,
  requestDateSchema,
  requestDay,
  type RequestDate,
} from "../lib/request-dates";

export function RequestDates({
  rules, now, change, enabled,
}: {
  rules: RequestDate[];
  now: string;
  change: (next: RequestDate[]) => void;
  enabled: boolean;
}) {
  function update(i: number, patch: Partial<RequestDate>) {
    change(rules.map((r, j) => i === j ? { ...r, ...patch } : r));
  }
  const today = now.slice(0, 10);
  return (
    <section className="stack">
      <h3>Shift request due dates</h3>
      <small>
        Add a date for each request cycle. For twice a month, add two monthly
        dates. All times are Central. The first due date sets the repeat day.
      </small>
      {rules.map((r, i) => {
        const valid = requestDateSchema.safeParse(r);
        const upcoming = valid.success ? nextDates(r, now) : [];
        const block = r.block;
        return (
          <fieldset className="limitRow" key={i}>
            <legend>Due date {i + 1}</legend>
            <label className="field">
              Repeat
              <select value={r.repeat} onChange={e => update(i, {repeat: e.target.value as RequestDate["repeat"]})}>
                {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <div className="pair">
              <label className="field">
                First due date
                <input type="date" required min="2000-01-01" max="2100-12-31" value={r.first}
                  onChange={e => update(i, {first:e.target.value})}/>
              </label>
              <label className="field">
                Due time
                <input type="time" required value={r.time} onChange={e => update(i, {time:e.target.value})}/>
              </label>
            </div>
            <label className="box">
              <input type="checkbox" checked={!!block}
                disabled={!block && !requestDay.safeParse(r.first).success}
                onChange={e => update(i, {block: e.target.checked ? defaultWindow(r.first, r.repeat) : undefined})}/>
              Block late requests
            </label>
            {block ? (
              <>
                <p>At the cutoff, close new Pickup and Interest requests for shifts starting in this range. Both dates count. Existing requests stay in review.</p>
                <div className="pair">
                  <label className="field">
                    Start date
                    <input type="date" required value={block.from} min={r.first} max="2100-12-31"
                      onChange={e => update(i,{block:{...block,from:e.target.value}})}/>
                  </label>
                  <label className="field">
                    End date
                    <input type="date" required min={block.from} max="2100-12-31" value={block.to}
                      onChange={e => update(i,{block:{...block,to:e.target.value}})}/>
                  </label>
                </div>
                <small>
                  The range repeats with the due date. The earliest cutoff applies, including individual shift deadlines.
                  {["monthly","alternate"].includes(r.repeat) && " Short months use their last day. A multi-day range ending at month-end keeps ending at month-end."}
                </small>
              </>
            ) : <small>Reminder only. Individual shift cutoffs still apply.</small>}
            {!valid.success ? <small className="danger">Check the due date, time and order of the dates.</small> : (
              <div aria-live="polite">
                <strong>{enabled ? "Upcoming dates" : "Preview while paused"}</strong>
                {upcoming.map(({due, range}) => (
                  <small key={due}>{due.replace("T"," ")}{range && " · Shifts " + range.from + " through " + range.to}</small>
                ))}
                {!upcoming.length && <small>This due time has passed.</small>}
              </div>
            )}
            <button type="button" onClick={() => change(rules.filter((_,j) => j !== i))}>Remove due date {i+1}</button>
          </fieldset>
        );
      })}
      <button type="button" disabled={rules.length >= 12} onClick={() => change([...rules,defaultRequestDate(today)])}>
        {rules.length ? "Add another due date" : "Add due date · Monthly on the 15th"}
      </button>
      {!!rules.length && (
        <small>
          {enabled ? "Immediate includes the due time. Advance reminders count back from each due date and each pending shift." :
            "Paused. These due dates and their blocks are off until you enable this reminder."}
        </small>
      )}
    </section>
  );
}
