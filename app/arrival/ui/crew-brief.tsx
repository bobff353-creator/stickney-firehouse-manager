"use client";
import PreplanImage from "./preplan-image";
import { useEffect, useRef, useState } from "react";
import StreetView, { referenceSide, streetAddress, StreetPreview } from "./street-view";
import { Camera, Globe, MapPin, MessageSquarePlus, X } from "lucide-react";
import {
  formatDate,
  systemLabels,
  systemKeys,
  systemWarnings,
  type PlanData,
} from "../lib/preplan";
import { siteFrame, visiblePosition } from "../lib/site-sketch";
import { pinSummary } from "../lib/crew";
import { BuildingHydrants } from "./roof-hydrants";
import { RoofMap, type RoofChoice } from "./roof-sketch";
import { request } from "../lib/client";
import type { HydrantRecord } from "../lib/hydrant-activity";

const file = (id: string) => "/api/arrival/files/" + encodeURIComponent(id);
function Picture({ photo }: { photo: PlanData["photos"][number] }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <p role="status">Photo unavailable. Check your connection and reopen.</p>
    );
  return (
    <figure>
      <PreplanImage
        width={640} height={400}
        src={file(photo.id)}
        alt={photo.side + " · " + (photo.caption || photo.name)}
        onError={() => setFailed(true)}
      />
      {photo.caption && <figcaption>{photo.caption}</figcaption>}
    </figure>
  );
}
function Inspect({
  p,
  choice,
  close,
  edit,
}: {
  p: PlanData;
  choice: RoofChoice;
  close: () => void;
  edit?: (label: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const title =
    choice.kind === "side"
      ? "Side " + choice.side
      : choice.kind === "plans"
        ? "Floor plans & documents"
        : choice.pin.label;
  const photos = p.photos.filter((photo) =>
    choice.kind === "side"
      ? photo.side === choice.side
      : choice.kind === "plans"
        ? photo.side === "Plan"
        : photo.id === choice.pin.photoId,
  );
  return (
    <dialog
      ref={ref}
      className="roof-dialog crew-inspect"
      aria-label={title}
      onCancel={close}
    >
      <div className="roof-dialog-bar">
        <strong>{title}</strong>
        <button type="button" className="btn" onClick={close}>
          <X size={16} /> Close
        </button>
      </div>
      {choice.kind === "pin" && <p>{pinSummary(p, choice.pin)}</p>}
      {photos.map((photo) =>
        photo.type.startsWith("image/") ? (
          <Picture key={photo.id} photo={photo} />
        ) : (
          <a
            key={photo.id}
            className="btn"
            href={file(photo.id)}
            rel="noreferrer"
            target="_blank"
          >
            {photo.caption || photo.name}
          </a>
        ),
      )}
      {choice.kind === "side" && referenceSide(p) === choice.side && (
        <StreetView key={streetAddress(p)} plan={p} opened />
      )}
      {!photos.length && (
        <p>
          {choice.kind === "plans"
            ? "No attached floor plans for this building."
            : choice.kind === "side"
              ? "No department photo assigned to this side."
              : "No photo linked to this symbol."}
        </p>
      )}
      {edit && choice.kind === "side" && (
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            close();
            edit(choice.side + "-side photo");
          }}
        >
          {photos.length ? "Update" : "Take"} Side {choice.side} photo
        </button>
      )}
    </dialog>
  );
}
function Water({ id }: { id: string }) {
  const [rows, setRows] = useState<HydrantRecord[] | null>(null),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    request<{ hydrants: HydrantRecord[] }>(
      "/api/arrival/hydrants?planId=" + encodeURIComponent(id),
    )
      .then((r) => {
        if (live) setRows(r.hydrants);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [id]);
  return (
    <div className="crew-water">
      {failed
        ? "Hydrant records unavailable"
        : !rows
          ? "Checking linked hydrants…"
          : !rows.length
            ? "No linked hydrant records returned"
            : rows.map((h) => (
                <p key={h.id}>
                  <b>Hydrant {h.number}</b> · {h.address} ·{" "}
                  {h.status || "Status unknown"}
                </p>
              ))}
    </div>
  );
}
export default function CrewBrief({
  id,
  plan: p,
  edit,
  report,
  canPhoto = false,
  linked = true,
}: {
  id: string;
  plan: PlanData;
  edit?: (label: string) => void;
  report?: () => void;
  canPhoto?: boolean;
  linked?: boolean;
}) {
  const [choice, setChoice] = useState<RoofChoice | null>(null);
  const frame = siteFrame(p);
  const photo = p.photos.find(
    (x) => x.side === "A" && x.type.startsWith("image/"),
  );
  const showFrontView = !photo && referenceSide(p) === "A";
  const warnings = systemWarnings(p);
  return (
    <section className="crew-brief" aria-label="Building at a glance">
      {!p.addressConfirmed && <div className="crew-alert">Address not confirmed against the building.</div>}
      {(warnings.length > 0 ||
        p.hydrantStatus === "Out of service" ||
        p.hazards.length > 0 ||
        p.hazardNotes ||
        p.hazardStatus === "Present") && (
        <div className="crew-alert">
          <strong>Recorded warnings</strong>
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          {p.hydrantStatus === "Out of service" && (
            <p>Water source out of service · {p.hydrant}</p>
          )}
          {(p.hazardNotes ||
            p.hazards.length > 0 ||
            p.hazardStatus === "Present") && (
            <p>
              {[...p.hazards, p.hazardNotes].filter(Boolean).join(" · ") ||
                "Hazards present · details unknown"}
            </p>
          )}
        </div>
      )}
      {edit && (
        <div className="crew-buttons crew-actions">
          {canPhoto && (
            <button className="btn primary" onClick={() => edit("Take photo")}>
              <Camera size={18} /> Take photo
            </button>
          )}
          <button className="btn primary" onClick={() => edit("Add location")}>
            <MapPin size={18} /> Add location
          </button>
          <button className="btn primary" onClick={report}>
            <MessageSquarePlus size={18} /> Report a change
          </button>
        </div>
      )}
      <div className="crew-visual">
        <div className="crew-photos">
          <button
            type="button"
            className={showFrontView ? "crew-front crew-front-online" : "crew-front"}
            onClick={() => setChoice({ kind: "side", side: "A" })}
          >
            {photo ? (
              <Picture key={photo.id} photo={photo} />
            ) : showFrontView ? (
              <StreetPreview key={streetAddress(p)} location={streetAddress(p)} />
            ) : (
              <span><Camera size={26} /> No Side A photo</span>
            )}
            <b>Side A · Front{showFrontView && <span><Globe size={15}/> Street View · Online</span>}</b>
          </button>
          {showFrontView && edit && canPhoto && (
            <button className="btn" type="button" onClick={() => edit("A-side photo")}>
              <Camera size={17}/> Take or upload Side A photo
            </button>
          )}
          <div className="crew-photo-tabs">
            {["A", "B", "C", "D"].map((side) => (
              <button
                type="button"
                className="btn"
                key={side}
                onClick={() => setChoice({ kind: "side", side })}
              >
                {side}
                {referenceSide(p) === side && <Globe size={15} aria-label="Street View reference" />}
                {p.photos.some((x) => x.side === side) && (
                  <Camera size={15} aria-label="Photo saved" />
                )}
              </button>
            ))}
          </div>
        </div>
        <div>
          {frame ? (
            <RoofMap frame={frame} plan={p} inspect={setChoice} />
          ) : (
            <>
              <p className="field-help">No mapped roof outline saved.</p>
              <BuildingHydrants plan={p} />
            </>
          )}
          <button
            className="btn crew-docs"
            type="button"
            onClick={() => setChoice({ kind: "plans" })}
          >
            Floor plans & documents ·{" "}
            {p.photos.filter((x) => x.side === "Plan").length}
          </button>
        </div>
      </div>
      <div className="crew-facts">
        <div>
          <b>Building</b>
          {[
            p.construction || "Construction unknown",
            p.floors ? p.floors + " floors" : "Floors unknown",
            "Basement " + (p.basement || "unknown"),
          ].join(" · ")}
        </div>
        <div>
          <b>Entrance & access</b>
          {[p.entrance.trim() || "Entrance unknown", p.access]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <div>
          <b>Hazards</b>
          {p.hazardStatus || "Unknown"}
        </div>
        <div>
          <b>Last visit</b>
          {p.visited ? formatDate(p.visited) : "Not recorded"}
        </div>
        <div>
          <b>Water supply</b>
          {[
            p.hydrant.trim() || "Location unknown",
            p.hydrantStatus || "Status unknown",
          ].join(" · ")}
          {linked && !!p.imported?.linkedHydrantIds.length && <Water id={id} />}
        </div>
        <div>
          <b>Occupant considerations</b>
          {p.lifeSafety || "Unknown"}
        </div>
        {systemKeys.map((k) => {
          const item = p.systems[k];
          return (
            <div key={k}>
              <b>{systemLabels[k]}</b>
              {[
                item.answer || "Unknown",
                item.location,
                item.answer === "Yes" && item.status,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          );
        })}
      </div>
      {p.pins.length > 0 && (
        <div className="crew-buttons">
          {p.pins.map((pin) => (
            <button
              className="btn"
              key={pin.id}
              onClick={() => setChoice({ kind: "pin", pin })}
            >
              {pin.label}
              {!pin.point
                ? " · sketch"
                : !visiblePosition(frame, pin)
                  ? " · outside view"
                  : ""}
            </button>
          ))}
        </div>
      )}
      {choice && (
        <Inspect
          p={p}
          choice={choice}
          close={() => setChoice(null)}
          edit={canPhoto ? edit : undefined}
        />
      )}
    </section>
  );
}
