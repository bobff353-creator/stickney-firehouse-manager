"use client";
import { useEffect, useRef, useState } from "react";
import type { PlanData } from "../lib/preplan";
import type { RoofLookup } from "../lib/roof-lookup";
import { sketchFrame } from "../lib/site-sketch";
import { request } from "../lib/client";
import AerialImage, { esriCredit, type AerialSource } from "./aerial-image";

type Site = Pick<
  PlanData,
  "address" | "city" | "region" | "latitude" | "longitude"
>;

export function RoofCredit({ id }: { id?: string | null }) {
  if (id?.startsWith("aerial-"))
    return (
      <small>Traced from Esri World Imagery · Check roof edges on site.</small>
    );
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
// A suggested roof stays out of PlanData until the crew accepts it. Keep each
// result tied to its request so editing an address cannot reuse a previous roof.
export function useRoofLookup(plan: Site, enabled: boolean) {
  const { address, city, region, latitude, longitude } = plan;
  const body =
    enabled && /^\s*\d+\s*\w+/.test(address)
      ? JSON.stringify({ address, city, region, latitude, longitude })
      : "";
  const [response, setResponse] = useState<{
    body: string;
    result?: RoofLookup;
    selection: number | null;
  }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request<RoofLookup>("/api/arrival/map/roof-suggestions", {
        method: "POST",
        body,
        signal: controller.signal,
      })
        .then((result) => {
          if (!controller.signal.aborted)
            setResponse({
              body,
              result,
              selection: result.mode === "match" ? 0 : null,
            });
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setResponse({ body, selection: null });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [body, retry]);
  const current = response?.body === body ? response : undefined;
  const selection = current?.selection ?? null;
  const result = current?.result;
  return {
    body,
    result,
    selection,
    failed: !!current && !result,
    chosen: selection === null ? undefined : result?.roofs[selection],
    select: (index: number | null) => {
      if (current) setResponse({ ...current, selection: index });
    },
    retry: () => {
      setResponse(undefined);
      setRetry((n) => n + 1);
    },
  };
}

export default function RoofSuggestion({ plan }: { plan: Site }) {
  const lookup = useRoofLookup(plan, true);
  return <RoofOptions lookup={lookup} previewOnly />;
}

export function RoofOptions({
  lookup,
  previewOnly = false,
}: {
  lookup: ReturnType<typeof useRoofLookup>;
  previewOnly?: boolean;
}) {
  const { body, result, selection, failed, select, chosen, retry } = lookup;
  if (!body) return null;
  if (failed)
    return (
      <p role="status">
        Roof lookup unavailable.{" "}
        <button type="button" className="btn" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (!result) return <p role="status">Looking for the roof…</p>;
  if (result.needsReview)
    return (
      <p role="status">
        Roof unconfirmed. Check the address and building on site before tracing.
      </p>
    );
  if (!result.roofs.length)
    return <p>No local roof found. Check the address or trace the building.</p>;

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
          No exact address point. Showing nearby roofs around {result.reference}
          . Check the street number.
        </p>
      )}
      {previewOnly && <p>Address held for review. Preview only.</p>}
      <strong>
        {chosen
          ? previewOnly
            ? "Suggested roof · verify the address before starting a plan."
            : "Verify the highlighted roof, then tap the front wall for Side A."
          : "Tap the correct roof to preview it."}
      </strong>
      {chosen && result.shared && (
        <p>More than one address or unit may share this roof.</p>
      )}
      {(!chosen || previewOnly) && (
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
        />
      )}
      <div className="roof-toolbar">
        {chosen && result.roofs.length > 1 && (
          <button type="button" className="btn" onClick={() => select(null)}>
            Choose another roof
          </button>
        )}
        {(!chosen || (previewOnly && !chosen.sourceId?.startsWith("ml-"))) && (
          <RoofCredit id={chosen?.sourceId} />
        )}
        {(!chosen || previewOnly) &&
          (chosen ? [chosen] : result.roofs).some((r) =>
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
}: {
  url: string;
  paths: string[];
  pick?: (i: number) => void;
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
      </div>
    </>
  );
}
