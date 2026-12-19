"use client";
import { RequestDates } from "./request-dates";
import { dateSummary } from "../lib/request-dates";
import { useState } from "react";
import {
  type Alert,
  alertNames,
  alertsFor,
  audiences,
  blankAlert,
  dated,
  timings,
  timing,
  previewTimes,
} from "../lib/alerts";
import { type Board, type Cmd, reminderPreview, textOptIn } from "../lib/board";
import { Plus, ChevronRight } from "lucide-react";

export function ReminderList({
  b,
  id,
  now,
}: {
  b: Board;
  id: string;
  now: string;
}) {
  const items = reminderPreview(b, id, now);
  const [max, more] = useState(20);
  return (
    <>
      <h3>Reminder preview · Nothing sent</h3>
      {!items.length && (
        <small>No upcoming reminders for this selection.</small>
      )}
      {items.slice(0, max).map((m, i) => (
        <div className="limitRow" key={i}>
          <b>{m.when.replace(/(\d)T/, "$1 ")}</b>
          <span className="message">{m.what}</span>
          <small>
            {m.push} · {m.sms}
          </small>
        </div>
      ))}
      {items.length > max && (
        <button onClick={() => more(max + 20)}>
          Show more ({items.length - max} remaining)
        </button>
      )}
    </>
  );
}
export function AlertCenter({
  b,
  now,
  edit,
  notice,
  changePolicy,
}: {
  b: Board;
  now: string;
  edit: (id: string) => void;
  notice: () => void;
  changePolicy: (required: boolean) => void;
}) {
  const [id, select] = useState("admin");
  const people = b.people.filter((p) => p.active);
  return (
    <>
      <section className="panel pad stack">
        <div className="row between">
          <h3>Reminders & alerts</h3>
          <button className="primary" onClick={() => edit("")}>
            <Plus />
            Custom reminder
          </button>
        </div>
        <p>
          Choose a category to set the message, timing and delivery options.
          Members see due dates in My schedule. Blocking takes effect when saved.
          Delivery is preview only. Use My request alerts above for
          admin notifications. Members can see reminders in My schedule.
        </p>
        <div className="limitRow stack">
          <div className="row between">
            <strong>Push notifications</strong>
            <span>{b.requirePush ? "Required" : "Member choice"}</span>
          </div>
          <p>
            {b.requirePush
              ? "Members cannot switch off push in the portal. Each person still needs to allow notifications on their device."
              : "Require push for everyone with scheduling access. This locks the push setting in My reminders and the portal’s device settings."}
          </p>
          <button type="button" onClick={() => changePolicy(!b.requirePush)}>
            {b.requirePush
              ? "Let members choose"
              : "Require push for all members"}
          </button>
          <small>Text alerts always require each member’s consent.</small>
        </div>
        {alertsFor(b).map((a) => (
          <button
            key={a.id}
            className="panel pad between"
            onClick={() => edit(a.id)}
          >
            <span>
              {a.title}
              {a.kind !== "custom" && a.title !== alertNames[a.kind]
                ? " · " + alertNames[a.kind]
                : ""}
              <small>
                {a.enabled ? timings(a) : "Paused"}
                {dated(a) && a.target ? " · " + a.target.replace("T", " ") : ""}
              </small>
              {a.requestDates?.map((r,i) => <small key={i}>{!a.enabled && "Paused · "}{dateSummary(r)}</small>)}
              <small>
                Push {a.push ? "selected" : "off"} · Text{" "}
                {a.sms ? "opt-in only" : "off"}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
        <button onClick={notice}>
          Schedule acknowledgment · {b.notice.enabled ? "Required" : "Off"}
        </button>
      </section>
      <section className="panel pad stack">
        <h3>Member preferences</h3>
        <p>
          Each member controls text alerts under My schedule / Reminders. Admins
          cannot opt them in here.
        </p>
        <details>
          <summary>
            {people.filter((p) => textOptIn(b, p.id)).length} of {people.length}{" "}
            opted into texts
          </summary>
          {people.map((p) => (
            <p key={p.id}>
              {p.name} · Text {textOptIn(b, p.id) ? "on" : "off"} · Push{" "}
              {b.requirePush ? "required" : p.push ? "on" : "off"}
              <small>{b.textConsent?.[p.id]?.at.replace("T", " ")}</small>
            </p>
          ))}
        </details>
        <label className="field">
          Preview for
          <select value={id} onChange={(e) => select(e.target.value)}>
            <option value="admin">Admin request review</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <ReminderList key={id} b={b} id={id} now={now} />
      </section>
    </>
  );
}
const presets = [
  0,
  60,
  120,
  720,
  ...Array.from({ length: 6 }, (_, i) => (i + 1) * 1440),
  ...Array.from({ length: 6 }, (_, i) => (i + 1) * 10080),
];
export function AlertEditor({
  b,
  id,
  now,
  stage,
  mark,
  close,
}: {
  b: Board;
  id: string;
  now: string;
  stage: (c: Cmd) => void;
  mark: (v: boolean) => void;
  close: () => void;
}) {
  const [a, save] = useState(
    () => alertsFor(b).find((x) => x.id === id) || blankAlert("custom"),
  );
  const [custom, input] = useState(""),
    [unit, choose] = useState(1440);
  const patch = (v: Partial<Alert>) => {
    save({ ...a, ...v });
    mark(true);
  };
  const offset = Number(custom) * unit;
  const add = (n: number) =>
    patch({ offsets: [...new Set([...a.offsets, n])].sort((x, y) => y - x) });
  const due = dated(a) || a.kind === "availability";
  const [everyone, all] = useState(!a.members.length);
  const valid = Number.isInteger(+custom) && offset > 0 && offset <= 525600;
  return (
    <form
      className="stack sheet"
      onSubmit={(ev) => {
        ev.preventDefault();
        stage({ action: "alert", value: a });
      }}
    >
      <h3>{alertNames[a.kind]}</h3>
      <p>{audiences[a.kind]}</p>
      <label className="box">
        <input
          type="checkbox"
          checked={a.enabled}
          onChange={(e) => patch({ enabled: e.target.checked })}
        />
        Enable reminder
      </label>
      {a.kind === "shift_request" && (
        <RequestDates rules={a.requestDates ?? []} enabled={a.enabled} now={now}
          change={requestDates => patch({requestDates})}/>
      )}
      <label className="field">
        Title
        <input
          required
          maxLength={90}
          value={a.title}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </label>
      <label className="field">
        Message
        <textarea
          rows={3}
          maxLength={1000}
          required={a.enabled && a.kind === "custom"}
          placeholder="Add a message"
          value={a.text}
          onChange={(e) => patch({ text: e.target.value })}
        />
      </label>
      {dated(a) && (
        <label className="field">
          Target date and time · Central
          <input
            type="datetime-local"
            required={a.enabled}
            value={a.target}
            onChange={(e) => patch({ target: e.target.value })}
          />
        </label>
      )}
      {a.kind === "custom" && (
        <>
          <label className="box">
            <input
              type="checkbox"
              checked={everyone}
              onChange={(e) => {
                all(e.target.checked);
                patch({ members: [] });
              }}
            />
            All active members
          </label>
          {!everyone && (
            <div className="pair">
              {b.people
                .filter((p) => p.active)
                .map((p) => (
                  <label key={p.id} className="box">
                    <input
                      type="checkbox"
                      checked={a.members.includes(p.id)}
                      onChange={(e) =>
                        patch({
                          members: e.target.checked
                            ? [...a.members, p.id]
                            : a.members.filter((x) => x !== p.id),
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
            </div>
          )}
        </>
      )}
      <h3>When to remind</h3>
      <small>
        Check as many times in advance as you need. Duplicate times count once.
      </small>
      <div className="timingGrid">
        {[...new Set([...presets, ...a.offsets])]
          .sort((x, y) => x - y)
          .map((n) => (
            <label key={n} className="box">
              <input
                type="checkbox"
                checked={a.offsets.includes(n)}
                onChange={(e) =>
                  e.target.checked
                    ? add(n)
                    : patch({ offsets: a.offsets.filter((v) => v !== n) })
                }
              />
              {!n && due ? "At target" : timing(n)}
            </label>
          ))}
      </div>
      <div className="row">
        <label className="field">
          Custom interval
          <input
            type="number"
            min="1"
            max={Math.floor(525600 / unit)}
            value={custom}
            onChange={(e) => input(e.target.value)}
          />
        </label>
        <label className="field">
          Unit
          <select value={unit} onChange={(e) => choose(+e.target.value)}>
            <option value="60">Hours</option>
            <option value="1440">Days</option>
            <option value="10080">Weeks</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!valid || a.offsets.includes(offset)}
          onClick={() => {
            add(offset);
            input("");
          }}
        >
          Add time
        </button>
      </div>
      <small>
        {custom && a.offsets.includes(offset)
          ? "Already selected. "
          : custom && !valid
            ? "Enter a whole number up to one year. "
            : custom
              ? "Choose Add time to include the custom interval. "
              : ""}
        Selected · {timings(a) || "None"}
      </small>
      {dated(a) &&
        a.target.length === 16 &&
        Number.isFinite(Date.parse(a.target + "Z")) && (
          <small>
            Upcoming ·{" "}
            {previewTimes(a, a.target, now)
              .map((v) => v.replace("T", " "))
              .join(", ") || "None"}
          </small>
        )}
      <h3>Delivery options</h3>
      <label className="box">
        <input
          type="checkbox"
          checked={a.push}
          onChange={(e) => patch({ push: e.target.checked })}
        />
        Push notification
      </label>
      <label className="box">
        <input
          type="checkbox"
          checked={a.sms}
          onChange={(e) => patch({ sms: e.target.checked })}
        />
        Text message · Opted-in members only
      </label>
      <small>
        Delivery is a preview only. Admin request alerts are separate.
      </small>
      {!everyone && !a.members.length && (
        <small className="alert">Choose at least one member.</small>
      )}
      <div className="row foot">
        <button type="button" onClick={close}>
          Back
        </button>
        <button
          type="submit"
          className="primary"
          disabled={
            (!everyone && !a.members.length) ||
            !!(custom && !a.offsets.includes(offset))
          }
        >
          Review reminder
        </button>
      </div>
    </form>
  );
}
