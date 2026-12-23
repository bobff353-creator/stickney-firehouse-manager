"use client";
import { useEffect, useState } from "react";
import {
  requestLabels,
  requestKinds,
  type RequestKind,
  type RequestOptions,
  type RequestSettings,
} from "../lib/request-alerts";
function Toggles({
  routed,
  value,
  update,
  disabled = false,
  canText = true,
}: {
  routed: boolean;
  value: RequestOptions;
  update: (v: RequestOptions) => void;
  disabled?: boolean;
  canText?: boolean;
}) {
  const visible = (k: RequestKind) => !routed || !["Trade", "Giveaway", "approved", "reply"].includes(k);
  const newTypes = requestKinds.slice(0, 5).filter(visible);
  function row(k: RequestKind | "all") {
    const label = k === "all" ? "All new requests" : requestLabels[k];
    const keys = k === "all" ? newTypes : [k];
    return (
      <div
        className={"raRow " + (k === "all" || k === "urgent" ? "raStrong" : "")}
        key={k}
      >
        <span>{label}</span>
        {(["push", "text"] as const).map((channel) => {
          const enabled = keys.every((x) => value[channel].includes(x));
          const some = !enabled && keys.some((x) => value[channel].includes(x));
          const next = enabled
            ? value[channel].filter((x) => !keys.includes(x))
            : [...new Set([...value[channel], ...keys])];
          return (
            <button
              type="button"
              role={k === "all" ? "checkbox" : "switch"}
              aria-checked={some ? "mixed" : enabled}
              key={channel}
              aria-label={
                label + " · " + (channel === "text" ? "Text" : "Push")
              }
              className="raToggle"
              disabled={
                disabled || (channel === "text" && !canText && !enabled)
              }
              onClick={() => update({ ...value, [channel]: next })}
            >
              <span />
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div className="raGrid">
      <div className="raRow raHead">
        <b>New requests</b>
        <b>Push</b>
        <b>Text</b>
      </div>
      {row("all")}
      {newTypes.map(row)}
      <div className="raRow raHead">
        <b>Updates</b>
        <b>Push</b>
        <b>Text</b>
      </div>
      {requestKinds.slice(5, -1).filter(visible).map(row)}
      <div className="raRow raHead">
        <b>Starting soon</b>
        <b>Push</b>
        <b>Text</b>
      </div>
      {row("urgent")}
      <small>
        Includes every type above when a shift starts in the next 12 hours, even
        if its switch is off. For only last-minute alerts, turn on just this
        row.
      </small>
    </div>
  );
}

const url = "/api/shift-board/request-alerts";
export function RequestAlertEditor({
  routed = false,
  mark,
  close,
}: {
  routed?: boolean;
  mark: (dirty: boolean) => void;
  close: () => void;
}) {
  const [loaded, set] = useState<RequestSettings>(),
    [draft, edit] = useState<RequestOptions>(),
    [message, status] = useState(""),
    [problem, error] = useState(""),
    [busy, working] = useState(false),
    [reload, refresh] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(url, { cache: "no-store", signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!ctrl.signal.aborted) {
          set(data);
          edit(data.options);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          error("Could not load your settings. Check your sign-in and retry.");
      });
    return () => ctrl.abort();
  }, [reload]);
  const reset = () => {
    error("");
    status("");
    set(undefined);
    edit(undefined);
    mark(false);
    refresh((x) => x + 1);
  };
  if (!loaded || !draft)
    return (
      <div className="pad stack">
        {problem ? (
          <>
            <p role="alert">{problem}</p>
            <button onClick={reset}>Retry</button>
          </>
        ) : (
          <p role="status">Loading your alerts…</p>
        )}
      </div>
    );
  const canText = loaded.consent && loaded.mobile;
  const changed = JSON.stringify(draft) !== JSON.stringify(loaded.options);
  async function save() {
    if (!loaded || !draft || busy) return;
    error("");
    status("");
    working(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: loaded.version, options: draft }),
      });
      const result = await r.json();
      if (!r.ok) {
        error(result.error || "Could not save. Please retry.");
        return;
      }
      if (JSON.stringify(result.options) !== JSON.stringify(draft))
        throw Error();
      set(result);
      edit(result.options);
      mark(false);
      status("Your alert settings were saved.");
    } catch {
      error("Save not confirmed. Reload to check your settings.");
    } finally {
      working(false);
    }
  }
  return (
    <div className="sheet stack">
      <p>
        Choose what you receive when a change is saved. These settings are just
        for your account.
      </p>
      <div className="raStatus">
        <small>
          <b>Push</b> ·{" "}
          {!loaded.pushConfigured
            ? "Service unavailable"
            : loaded.devices
              ? loaded.devices +
                " registered device" +
                (loaded.devices === 1 ? "" : "s")
              : "Turn on Push in the portal on this device."}
        </small>
        <small>
          <b>Text</b> ·{" "}
          {!loaded.textConfigured
            ? "Service off. Choices won’t send texts. "
            : ""}
          {!loaded.mobile
            ? "Add a mobile number in Employees."
            : !loaded.consent
              ? "Opt in under My schedule → Reminders."
              : "You’re opted in."}
        </small>
        {loaded.last && <small>Last attempt · {loaded.last}</small>}
      </div>
      {routed && <p>Trades and giveaways follow Immediate shift alerts. These personal settings cover other requests.</p>}
      <Toggles
        routed={routed}
        value={draft}
        disabled={busy}
        canText={canText}
        update={(v) => {
          edit(v);
          mark(JSON.stringify(v) !== JSON.stringify(loaded.options));
          status("");
          error("");
        }}
      />
      <div className="foot row">
        {problem && (
          <div style={{ width: "100%" }} role="alert">
            {problem}{" "}
            <button
              onClick={() => {
                if (!changed || confirm("Discard unsaved changes and reload?"))
                  reset();
              }}
            >
              Reload
            </button>
          </div>
        )}
        {message && <small role="status">{message}</small>}
        <button disabled={busy} onClick={close}>
          {changed ? "Cancel" : "Done"}
        </button>
        <button className="primary" onClick={save} disabled={busy || !changed}>
          {busy ? "Saving…" : "Save alerts"}
        </button>
      </div>
    </div>
  );
}
