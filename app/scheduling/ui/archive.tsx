"use client";
import { useState } from "react";
type Row = {
  id: string;
  day: string;
  pattern: string;
  starts: string;
  ends: string;
  role: string;
  name: string | null;
  status: string;
  active: number;
};
export function Archive({ day }: { day: string }) {
  const [month, choose] = useState(day.slice(0, 7)),
    [rows, set] = useState<Row[]>(),
    [pending, wait] = useState(false),
    [error, fail] = useState("");
  async function load() {
    wait(true);
    fail("");
    set(undefined);
    try {
      const response = await fetch("/api/shift-board?archive=" + month, {
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.rows)) throw Error();
      set(data.rows);
    } catch {
      fail("History unavailable. Check your connection and try again.");
    } finally {
      wait(false);
    }
  }
  return (
    <details className="panel pad stack">
      <summary>Original schedules and archived imports</summary>
      <p>
        Read only. Archived rows and cancelled positions are excluded from
        staffing.
      </p>
      <div className="row">
        <label className="field">
          Month
          <input
            type="month"
            value={month}
            disabled={pending}
            onChange={(e) => {
              choose(e.target.value);
              set(undefined);
            }}
          />
        </label>
        <button disabled={!month || pending} onClick={load}>
          {pending ? "Loading…" : "View records"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {rows && (
        <>
          <p>{rows.length} saved positions</p>
          {[...new Set(rows.map((r) => r.day))].map((date) => (
            <details key={date}>
              <summary>{date}</summary>
              {rows
                .filter((r) => r.day === date)
                .map((r) => (
                  <p key={r.id}>
                    <strong>{!r.active ? "Archived" : r.status}</strong> ·{" "}
                    {r.pattern} · {r.starts}–{r.ends} · {r.role} ·{" "}
                    {r.name || "Open"}
                  </p>
                ))}
            </details>
          ))}
        </>
      )}
    </details>
  );
}
