"use client";
import { useEffect, useRef, useState } from "react";
import type { PlanData } from "../lib/preplan";
import { acceptRoof, type RoofLookup } from "../lib/roof-lookup";
import { sketchFrame } from "../lib/site-sketch";
import { request } from "../lib/client";
import AerialImage, { esriCredit, type AerialSource } from "./aerial-image";

type Site = Pick<
  PlanData,
  "address" | "city" | "region" | "latitude" | "longitude"
>;
type Props = { plan: Site; change?: (patch: Partial<PlanData>) => void };
export function RoofCredit({ id }: { id?: string | null }) {
  if (id?.startsWith("aerial-")) return <small>Traced from Esri World Imagery · Check roof edges on site.</small>;
  return (
    <small>
      {id?.startsWith("ml-") ? (
        <a
          href="https://github.com/microsoft/GlobalMLBuildingFootprints"
          target="_blank"
          rel="noreferrer"
        >
          Microsoft building footprints
        </a>
      ) : (
        <>
          <a
            href="https://docs.overturemaps.org/attribution/"
            target="_blank"
            rel="noreferrer"
          >
            Overture Maps Foundation
          </a>{" "}
          ·{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            © OpenStreetMap contributors
          </a>
        </>
      )}
    </small>
  );
}
export default function RoofSuggestion({ plan, change }: Props) {
  const { address, city, region, latitude, longitude } = plan;
  if (!/^\s*\d+\s*\w+/.test(address)) return null;
  const body = JSON.stringify({ address, city, region, latitude, longitude });
  return <Lookup key={body} body={body} change={change} />;
}
function Lookup({ body, change }: { body: string; change?: Props["change"] }) {
  const [result, setResult] = useState<RoofLookup>(),
    [failed, setFailed] = useState(false),
    [retry, setRetry] = useState(0);
  const [selection, select] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<RoofLookup>("/api/arrival/map/roof-suggestions", {
        method: "POST",
        body,
        signal: controller.signal,
      })
        .then((data) => {
          if (!controller.signal.aborted) {
            setResult(data);
            select(data.mode === "match" ? 0 : null);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [body, retry]);
  if (failed)
    return (
      <p role="status">
        Roof lookup unavailable.{" "}
        <button
          type="button"
          className="btn"
          onClick={() => {
            setFailed(false);
            setRetry((n) => n + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (!result) return <p role="status">Looking for the roof…</p>;
  if (result.needsReview)
    return <p role="status">Roof unconfirmed. Check the address and building on site before tracing.</p>;
  if (!result.roofs.length)
    return <p>No local roof found. Check the address or trace the building.</p>;
  const chosen = selection === null ? null : result.roofs[selection];
  const view = chosen || {
    ...result.roofs[0],
    rings: result.roofs.flatMap((r) => r.rings),
  };
  const frame = sketchFrame(view);
  if (!frame?.aerial) return <p>Check the address or trace the building.</p>;
  return (
    <div className="roof-offer">
      {result.mode === "area" && (
        <p role="alert">
          No exact address point. Showing nearby roofs around {result.reference}. Check the street number.
        </p>
      )}
      {!change && <p>Address held for review. Preview only.</p>}
      <strong>
        {chosen
          ? change ? "Verify the highlighted roof, then tap the front wall for Side A." : "Suggested roof · verify the address before starting a plan."
          : "Tap the correct roof to preview it."}
      </strong>
      {chosen && result.shared && (
        <p>More than one address or unit may share this roof.</p>
      )}
      <Preview
        key={frame.aerial + selection}
        url={frame.aerial}
        paths={(chosen ? [chosen] : result.roofs).map((r) =>
          r.rings
            .map(
              (ring) =>
                ring
                  .map((pt, i) => {
                    const pos = frame.position(pt);
                    return (i ? "L" : "M") + pos.x * 10 + "," + pos.y * 7;
                  })
                  .join(" ") + " Z",
            )
            .join(" "),
        )}
        pick={!chosen ? select : undefined}
        verify={
          chosen && change
            ? () => {
                const patch = acceptRoof(chosen);
                if (patch) change(patch);
              }
            : undefined
        }
      />
      <div className="roof-toolbar">
        {chosen && result.roofs.length > 1 && (
          <button type="button" className="btn" onClick={() => select(null)}>
            Choose another roof
          </button>
        )}
        {(!chosen || !chosen.sourceId?.startsWith("ml-")) && <RoofCredit id={chosen?.sourceId} />}
        {(chosen ? [chosen] : result.roofs).some((r) =>
          r.sourceId?.startsWith("ml-"),
        ) && <RoofCredit id="ml-" />}
      </div>
    </div>
  );
}
function Preview({
  url,
  paths,
  pick,
  verify,
}: {
  url: string;
  paths: string[];
  pick?: (i: number) => void;
  verify?: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [zoom, zoomTo] = useState(false);
  useEffect(() => {
    const el = scroll.current;
    if (el && zoom) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    }
  }, [zoom]);
  const [source, ready] = useState<AerialSource>(),
    [failed, fail] = useState(false),
    [retry, setRetry] = useState(0);
  return (
    <>
      <div className="roof-pan" ref={scroll}>
        <div
          className="site-sketch roof-surface"
          style={zoom ? { width: "300%" } : undefined}
        >
          <svg
            viewBox="0 0 1000 700"
            aria-label="Suggested building outlines, north up"
          >
            <AerialImage
              key={retry}
              url={url}
              onReady={ready}
              onFailure={() => fail(true)}
            />
            {paths.map((d, i) => (
              <path
                key={i}
                d={d}
                fillRule="evenodd"
                stroke="#ffce41"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
                fill="#ffd44742"
                role={pick ? "button" : undefined}
                tabIndex={pick ? 0 : undefined}
                aria-label={pick ? "Preview roof " + (i + 1) : "Suggested roof"}
                onClick={() => pick?.(i)}
                onKeyDown={(e) => {
                  if (pick && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    pick(i);
                  }
                }}
              />
            ))}
          </svg>
          <span className="roof-cardinal roof-N">↑ N</span>
        </div>
      </div>
      <div className="roof-toolbar">
        {pick && (
          <button
            type="button"
            className="btn"
            aria-pressed={zoom}
            onClick={() => zoomTo(!zoom)}
          >
            {zoom ? "Zoom out" : "Zoom in"}
          </button>
        )}
        {failed ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              fail(false);
              setRetry((n) => n + 1);
            }}
          >
            Retry aerial
          </button>
        ) : (
          <small role="status">
            {!source
              ? "Loading aerial…"
              : source === "county"
                ? "Cook County · 2025 aerial"
                : esriCredit}
          </small>
        )}
        {verify && (
          <button
            type="button"
            className="btn primary"
            disabled={!source || failed}
            onClick={verify}
          >
            Verify roof & set coordinates
          </button>
        )}
      </div>
    </>
  );
}
