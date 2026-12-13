"use client";
import { useEffect, useState } from "react";
import { request } from "../lib/client";
import {
  hydrantStatus, mapHydrants, nearbyFeet, type MappedHydrants, type RoofHydrant, type LocatedHydrant,
} from "../lib/roof-hydrants";
import type { PlanData } from "../lib/preplan";
import type { Coordinate } from "../lib/footprint";
import { recordedOrigin, validPoint, type HydrantOrigin } from "../lib/hydrant-distance";
import HydrantIcon from "./hydrant-icon";

export function useHydrantOrigin(
  plan: PlanData, wall?: [Coordinate, Coordinate], inherited?: HydrantOrigin,
) {
  const known = inherited ?? recordedOrigin(plan, wall);
  const { address, city, region } = plan;
  const body = !known && address.trim() ? JSON.stringify({ address, city, region }) : "";
  const [match, setMatch] = useState<{
    body: string; origin: HydrantOrigin | null; failed: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!body) return;
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      const deadline = window.setTimeout(() => {
        abort.abort();
        setMatch({ body, origin: null, failed: true });
      }, 10000);
      let origin: HydrantOrigin | null = null;
      let failed = false;
      try {
        const { point } = await request<{ point: Coordinate | null }>(
          "/api/arrival/map/address-point", { method: "POST", body, signal: abort.signal },
        );
        if (point && validPoint(point)) origin = { label: "address point", start: point };
      } catch {
        failed = true;
      } finally {
        window.clearTimeout(deadline);
      }
      if (!abort.signal.aborted) setMatch({ body, origin, failed });
    }, 250);
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [body, attempt]);
  return {
    origin: known ?? (match?.body === body ? match.origin : null),
    pending: !!body && match?.body !== body,
    retryAddress: body && match?.body === body && match.failed
      ? () => { setMatch(undefined); setAttempt(n => n + 1); } : undefined,
  };
}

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

function distance(feet: number) {
  return Math.round(feet).toLocaleString("en-US") + " ft";
}

function title(row: LocatedHydrant) {
  return "Hydrant" + (row.number ? " " + row.number : "") +
    (row.address ? " · " + row.address : "") + " · " + hydrantStatus(row) +
    (row.feet === null ? "" : " · " + distance(row.feet));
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
      <Entries rows={active.rows} manual={active.manual} />
      <small>{data.origin ? "Straight line from " + data.origin.label : "Stickney record"} · Verify on site</small>
    </div>}
  </>;
}

function Entries({ rows, manual }: Pick<Marker, "rows"> & { manual?: boolean }) {
  return rows.map(row => (
    <div key={row.id} className="roof-water-row">
      <strong>Hydrant {row.number || "· No number recorded"}</strong>
      <b className={row.status === "out_of_service" ? "water-out" : ""}>
        {hydrantStatus(row)}
      </b>
      <span>{row.address || "Address unavailable"}
        {row.feet !== null && <strong> · {distance(row.feet)}</strong>}
      </span>
      {manual && <small>A manual pin shares these coordinates.</small>}
    </div>
  ));
}

function NearestHydrant({ data }: { data: MappedHydrants }) {
  const row = data.nearest;
  if (!row || row.feet === null || !data.origin) return null;
  return <div className="roof-nearest">
    <HydrantIcon size={22} />
    <div>
      <strong>{row.address?.trim() || (row.number ? "Hydrant " + row.number : "Address unavailable")}</strong>
      <small>Nearest hydrant · Straight line from {data.origin.label}</small>
    </div>
    <div>
      <strong>{distance(row.feet)}</strong>
      <small className={row.status === "out_of_service" ? "water-out" : ""}>{hydrantStatus(row)}</small>
    </div>
  </div>;
}

export function BuildingHydrants({ plan }: { plan: PlanData }) {
  const hydrants = useRoofHydrants(true);
  const reference = useHydrantOrigin(plan);
  const data = mapHydrants(hydrants.rows ?? [], null, [], reference.origin);
  return <HydrantInfo data={data} loading={!hydrants.rows} failed={hydrants.failed}
    retry={hydrants.retry} reference={reference} withoutRoof />;
}

export function HydrantInfo({ data, loading, failed, retry, reference, showMore, withoutRoof }: {
  reference: ReturnType<typeof useHydrantOrigin>;
  data: MappedHydrants;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  showMore?: () => void;
  withoutRoof?: boolean;
}) {
  if (failed) return <div className="roof-water" role="status">
    Hydrant records unavailable.
    <button type="button" className="btn small" onClick={retry}>Retry hydrants</button>
  </div>;
  if (loading) return <small role="status">Loading Stickney hydrants…</small>;
  const outCount = data.markers.reduce((n, m) =>
    n + m.rows.filter(row => row.status === "out_of_service").length, 0);
  return <div className="roof-water">
    {(showMore || withoutRoof) && <NearestHydrant data={data} />}
    {reference.pending ? <small role="status">Checking building address…</small>
      : reference.retryAddress ? <button type="button" className="btn small"
          onClick={reference.retryAddress}>Address unavailable · Retry</button>
      : !data.origin ? <small>Distance unavailable · Confirm Side A or building location.</small>
      : !data.nearest && <small>No hydrants with saved coordinates.</small>}
    {withoutRoof ? (
      data.nearby.length > 0 && <details>
        <summary>Hydrants within {nearbyFeet} ft · {data.nearby.length}</summary>
        {data.nearby.map(row => <Entries key={row.id} rows={[row]} />)}
      </details>
    ) : data.visible ? <details>
      <summary><HydrantIcon /> Stickney hydrants · {data.visible} in view
        {outCount > 0 && <span className="water-out">{outCount} out of service</span>}
      </summary>
      {data.markers.map(marker => <Entries key={marker.key} rows={marker.rows} manual={marker.manual} />)}
      <small>{data.origin && "Straight line from " + data.origin.label + " · "}Verify on site.</small>
    </details> : null}
    {showMore && data.outside > 0 && <button type="button" className="btn small"
      onClick={showMore}>Show {data.nearby.length} within {nearbyFeet} ft</button>}
  </div>;
}
