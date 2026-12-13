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
}: {
  id: string;
  close: () => void;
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
          aria-label="Approved preplan"
          onCancel={close}
        >
          <div className="roof-dialog-bar">
            <strong>Approved preplan</strong>
            <button className="btn" type="button" onClick={close}>
              Close
            </button>
          </div>
          {error ? (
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
