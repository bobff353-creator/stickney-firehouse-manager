"use client";
import PreplanImage from "./preplan-image";
import { useState } from "react";
import { Camera } from "lucide-react";
import type { PlanData } from "../lib/preplan";

type Reference = PlanData["streetViewReference"];
export function streetAddress(p: PlanData) {
  return [p.address, p.city, p.region].map(part => part.trim()).filter(Boolean).join(", ");
}

export function referenceSide(p: PlanData) {
  return p.streetViewReference?.location === streetAddress(p) ? p.streetViewReference.side : undefined;
}

function imageUrl(location: string) {
  return "/api/arrival/map/street-view?location=" + encodeURIComponent(location);
}

// Read the tagged view only while it is displayed. It is never a department file.
export function StreetPreview({ location }: { location: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span role="status">Street View unavailable</span>
  ) : (
    <PreplanImage className="street-preview" loading="lazy" width={640} height={400}
      src={imageUrl(location)} alt={"Google Street View of " + location}
      onError={() => setFailed(true)} />
  );
}

export default function StreetView({ plan, edit, change, opened = false }: {
  plan: PlanData;
  edit?: () => void;
  change?: (value: Reference) => void;
  opened?: boolean;
}) {
  const [shown, setShown] = useState(opened);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const location = streetAddress(plan);
  const side = referenceSide(plan);
  if (!plan.address.trim()) return null;

  return (
    <section className="panel sfm-street-view" data-preplan-detail="Street View" tabIndex={-1}>
      <h2>Street View{side && ` · Side ${side}`}</h2>
      <p>Google reference imagery · Online only. The view may change. Verify the building and side.</p>
      {!shown ? (
        <button type="button" className="btn" onClick={() => setShown(true)}>
          <Camera size={18}/> Show street view
        </button>
      ) : status === "failed" ? (
        <p role="status">Street View is unavailable. Saved preplan photos remain available.{" "}
          <button className="btn" type="button" onClick={() => setStatus("loading")}>Retry</button>
        </p>
      ) : (
        <PreplanImage width={640} height={400} src={imageUrl(location)}
          alt={"Google Street View reference for " + location}
          onLoad={() => setStatus("ready")} onError={() => setStatus("failed")}
          style={{ display:"block", width:"100%", maxWidth:640, height:"auto", borderRadius:10 }}/>
      )}
      {edit && (shown || side) && (
        <button type="button" className="btn" onClick={edit}>
          {side ? "Change Street View side" : "Set Street View side"}
        </button>
      )}
      {change && (shown || plan.streetViewReference) && (
        <>
          <p>Tag only the side shown. Publish the draft to share this reference. Department photos stay separate.</p>
          {plan.streetViewReference && !side && <p role="status">The address changed. Check the new view before choosing a side.</p>}
          {status === "ready" && (
            <div role="group" aria-label="Street View side" className="street-side-options">
              {(["A","B","C","D"] as const).map(value => (
                <button type="button" key={value} className={side === value ? "btn primary" : "btn"}
                  aria-pressed={side === value} onClick={() => change({location, side:value})}>
                  {side === value ? "✓ " : ""}Side {value}
                </button>
              ))}
            </div>
          )}
          {plan.streetViewReference && <button type="button" className="btn" onClick={() => change(undefined)}>Remove side reference</button>}
        </>
      )}
    </section>
  );
}
