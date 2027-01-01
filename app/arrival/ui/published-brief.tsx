"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { request } from "../lib/client";
import { chicagoDate, formatDate, type PlanData } from "../lib/preplan";
import type { Observation } from "../lib/observations";
import CrewBrief from "./crew-brief";
import "../arrival.css";
import "../firehouse-preplans.css";

type Snapshot = {
  plan: PlanData;
  revision: number | null;
  publishedAt: string | null;
};
export default function PublishedBrief({
  id,
  close,
  command,
}: {
  id: string;
  close: () => void;
  command?: {
    address: string;
    nearbyFeet?: number;
    buildingMatch?: boolean;
    mayday: boolean;
    parDue: boolean;
    interrupted: boolean;
  };
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Snapshot>(),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const [alerts, setAlerts] = useState<Observation[]>([]),
    [notice, setNotice] = useState("Checking crew alerts…");
  const [theme] = useState(() => {
    try {
      return localStorage.getItem("stickney-arrival-theme") === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });
  const host = document.getElementById("portal-workspace");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController(),
      signal = controller.signal;
    const key = encodeURIComponent(id);
    request<Snapshot>("/api/arrival/brief/" + key, { signal })
      .then((value) => {
        if (!signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!signal.aborted) setError(e.message);
      });
    request<{ observations: Observation[]; limited: boolean }>(
      "/api/arrival/observations?active=1&planId=" + key,
      { signal },
    )
      .then((r) => {
        if (!signal.aborted) {
          setAlerts(
            r.observations.filter(
              (o) => o.priority === "crew-alert" && o.state !== "resolved",
            ),
          );
          setNotice(r.limited ? "Some observations are unavailable." : "");
        }
      })
      .catch(() => {
        if (!signal.aborted)
          setNotice(
            "Crew alerts unavailable. Check the building’s observations.",
          );
      });
    return () => controller.abort();
  }, [id, retry]);
  return createPortal(
    <div id={host ? undefined : "portal-workspace"}>
      <div className="arrival-app sfm-preplans" data-theme={theme}>
        <dialog
          ref={ref}
          className="roof-dialog crew-published"
          aria-label={id ? "Approved preplan" : "Incident preplan"}
          onCancel={close}
        >
          <div className="roof-dialog-bar" style={command ? {flexWrap:"wrap"} : undefined}>
            <strong>{id ? "Approved preplan" : "Incident preplan"}</strong>
            <button className="btn" type="button" onClick={close}>
              {command ? "← Back to Command Board" : "Close"}
            </button>
            {command && (command.mayday || command.parDue || command.interrupted) && (
              <strong className="crew-alert" role="alert" style={{whiteSpace:"normal",flexBasis:"100%",padding:"5px 10px"}}>
                {[command.mayday && "MAYDAY ACTIVE", command.parDue && "PAR DUE", command.interrupted && "Board updates interrupted"].filter(Boolean).join(" · ")}
              </strong>
            )}
          </div>
          {command && <p>Call · {command.address}</p>}
          {command?.buildingMatch && (
            <p className="crew-alert" role="alert">Possible building match · Verify the address and unit before use.</p>
          )}
          {command?.nearbyFeet !== undefined && (
            <p className="crew-alert" role="alert">Nearby GPS match · {command.nearbyFeet} ft away. Verify the building and address before use.</p>
          )}
          {!id ? (
            <p role="status">No approved preplan matched this call.</p>
          ) : error ? (
            <p role="alert">
              {error}{" "}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setError("");
                  setRetry((x) => x + 1);
                }}
              >
                Retry
              </button>
            </p>
          ) : !data ? (
            <p role="status">Loading published record…</p>
          ) : (
            <>
              <h2>{data.plan.name}</h2>
              <p>
                {[data.plan.address, data.plan.city, data.plan.region]
                  .filter(Boolean)
                  .join(", ")}{" "}
                · Published {formatDate(data.publishedAt)}
              </p>
              {data.plan.imported && <p>Imported record · verify on site.</p>}
              {data.plan.reviewDue && data.plan.reviewDue <= chicagoDate() && (
                <p className="crew-alert">
                  Review due {formatDate(data.plan.reviewDue)}
                </p>
              )}
              {notice && <p role="status">{notice}</p>}
              {alerts.map((o) => (
                <p className="crew-alert" key={o.id}>
                  Crew alert · {o.state} · {o.text}
                </p>
              ))}
              <CrewBrief id={id} plan={data.plan} />
            </>
          )}
        </dialog>
      </div>
    </div>,
    host || document.body,
  );
}
