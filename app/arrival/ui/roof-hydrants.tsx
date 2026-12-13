"use client";
import { useEffect, useState } from "react";
import { request } from "../lib/client";
import {
  hydrantStatus, nearbyFeet, type MappedHydrants, type RoofHydrant,
} from "../lib/roof-hydrants";
import HydrantIcon from "./hydrant-icon";

export function useRoofHydrants(enabled: boolean) {
  const [rows, setRows] = useState<RoofHydrant[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const timeout = window.setTimeout(() => {
      abort.abort();
      setFailed(true);
    }, 15000);
    request<{hydrants: RoofHydrant[]}>("/api/arrival/roof-hydrants", { signal: abort.signal })
      .then(result => {
        if (!Array.isArray(result.hydrants)) throw new Error("Hydrants unavailable");
        if (!abort.signal.aborted) setRows(result.hydrants);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      abort.abort();
      window.clearTimeout(timeout);
    };
  }, [enabled, revision]);
  function retry() {
    setFailed(false);
    setRows(null);
    setRevision(value => value + 1);
  }
  return { rows, failed, retry };
}

function title(row: RoofHydrant) {
  return "Hydrant" + (row.number ? " " + row.number : "") +
    (row.address ? " · " + row.address : "") + " · " + hydrantStatus(row);
}

type Marker = MappedHydrants["markers"][number];
export function HydrantMarkers({ data, selected, select, passive }: {
  data: MappedHydrants;
  selected: string;
  select: (key: string) => void;
  passive: boolean;
}) {
  const active = !passive && data.markers.find(marker => marker.key === selected);
  const icons = data.markers.map(({ key, x, y, rows, manual }) => {
    if (manual) return null;
    const out = rows.some(row => row.status === "out_of_service");
    const unknown = rows.some(row => row.status !== "in_service");
    const style = { left: x + "%", top: y + "%" };
    const className = "roof-hydrant" + (out ? " is-out" : unknown ? " is-unknown" : "");
    // Keep the anchor at the stored coordinate, even at a clipped map edge.
    const dx = x < 8 ? 18 : x > 92 ? -18 : 0;
    const dy = y < 10 ? 18 : y > 86 ? -26 : 0;
    const icon = <>
      {(dx !== 0 || dy !== 0) && <i aria-hidden="true" />}
      <b style={{ transform: "translate(" + dx + "px," + dy + "px)" }}>
      <HydrantIcon size={22} />
      {out ? <em>OUT</em> : unknown ? <em>?</em> : null}
      </b>
    </>;
    return passive
      ? <span key={key} className={className} style={style} aria-hidden="true">{icon}</span>
      : <button key={key} type="button" className={className} style={style}
          aria-label={rows.map(title).join(" / ")} aria-pressed={key === selected}
          onClick={() => select(key === selected ? "" : key)}>{icon}</button>;
  });
  return <>
    {icons}
    {active && <div role="status" className="roof-water-selected"
      style={active.y < 50 ? { top: "calc(" + active.y + "% + 30px)" }
        : { bottom: "calc(" + (100 - active.y) + "% + 30px)" }}>
      <Entries marker={active} />
      <small>Stickney record · Verify on site</small>
    </div>}
  </>;
}

function Entries({ marker }: { marker: Marker }) {
  return marker.rows.map(row => (
    <div key={row.id} className="roof-water-row">
      <strong>Hydrant {row.number || "· No number recorded"}</strong>
      <b className={row.status === "out_of_service" ? "water-out" : ""}>
        {hydrantStatus(row)}
      </b>
      {row.address && <span>{row.address}</span>}
      {marker.manual && <small>A manual pin shares these coordinates.</small>}
    </div>
  ));
}

export function HydrantInfo({ data, loading, failed, retry, showMore }: {
  data: MappedHydrants;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  showMore?: () => void;
}) {
  if (failed) return <div className="roof-water" role="status">
    Hydrant records unavailable.
    <button type="button" className="btn small" onClick={retry}>Retry hydrants</button>
  </div>;
  if (loading) return <small role="status">Loading Stickney hydrants…</small>;
  const outCount = data.markers.reduce((n, m) =>
    n + m.rows.filter(row => row.status === "out_of_service").length, 0);
  return <div className="roof-water">
    {data.visible ? <details>
      <summary><HydrantIcon /> Stickney hydrants · {data.visible} in view
        {outCount > 0 && <span className="water-out">{outCount} out of service</span>}
      </summary>
      {data.markers.map(marker => <Entries key={marker.key} marker={marker} />)}
      <small>Saved locations and status. Verify on site.</small>
    </details> : <span>No mapped hydrants in this view</span>}
    {showMore && data.outside > 0 && <button type="button" className="btn small"
      onClick={showMore}>Show {data.nearby.length} within {nearbyFeet} ft</button>}
  </div>;
}
