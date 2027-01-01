"use client";
import { useEffect, useRef, useState } from "react";
import { Layers, PenLine, Trash2, Undo2, X } from "lucide-react";
import type { PlanData } from "../lib/preplan";
import {
  bearings,
  positionPin,
  sketchFrame,
  siteFrame,
  visiblePosition,
  type Position,
  type SketchFrame,
  type SketchPin,
} from "../lib/site-sketch";
import { exteriorWalls, pickFront, roofSides } from "../lib/roof-sides";
import {RoofCredit, RoofOptions, useRoofLookup} from "./roof-suggestion";
import {acceptRoof, streetKey} from "../lib/roof-lookup";
import { roofCenter } from "../lib/roof-center";
import AerialImage, { esriCredit, type AerialSource } from "./aerial-image";
import GoogleRoof, {type SatelliteView} from "./google-roof";
import FootprintCapture from "./footprint";
import { Field } from "./ui";
import { maxRoofScale } from "../lib/roof-camera";
import { mapHydrants, nearbyFeet, type RoofHydrant } from "../lib/roof-hydrants";
import type { HydrantOrigin } from "../lib/hydrant-distance";
import { HydrantInfo, HydrantMarkers, useRoofHydrants, useHydrantOrigin } from "./roof-hydrants";

type Props = { plan: PlanData; change: (fields: Partial<PlanData>) => void };

function OutlineDialog({ plan, change, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!pending) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  function cancel() {
    if (
      !pending ||
      window.confirm(
        "Discard unaccepted outline changes? Your saved outline will stay in place.",
      )
    )
      close();
  }
  return (
    <dialog
      className="roof-dialog"
      ref={dialog}
      aria-label="Trace roof outline"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <div className="roof-dialog-bar">
        <strong>{plan.name || plan.address || "Trace roof outline"}</strong>
        <button type="button" className="btn small" onClick={cancel}>
          <X size={16} /> Cancel
        </button>
      </div>
      <FootprintCapture
        embedded
        value={plan.footprint}
        address={[plan.address, plan.city, plan.region]
          .filter(Boolean)
          .join(", ")}
        latitude={plan.latitude}
        longitude={plan.longitude}
        onPendingChange={setPending}
        onChange={(footprint, center) => {
          change({
            footprint,
            ...(center && {
              latitude: center.latitude,
              longitude: center.longitude,
            }),
          });
          close();
        }}
      />
    </dialog>
  );
}

function TraceButton({ plan, change }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="btn primary"
        onClick={() => setOpen(true)}
      >
        <PenLine size={17} />{" "}
        {plan.footprint ? "Edit or trace roof outline" : "Trace roof outline"}
      </button>
      {open && (
        <OutlineDialog
          plan={plan}
          change={change}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Marker({ pos, label }: { pos: Position; label: string }) {
  return (
    <span
      className={"roof-pin" + (label === "Hazard" ? " hazard" : "")}
      style={{ left: pos.x + "%", top: pos.y + "%" }}
    >
      <b
        style={{
          transform: `translate(${pos.x < 16 ? "0" : pos.x > 84 ? "-100%" : "-50%"},${pos.y < 18 ? "8px" : "calc(-100% - 8px)"})`,
        }}
      >
        {label}
      </b>
    </span>
  );
}

export type RoofChoice = {kind:"side"; side:string}|{kind:"plans"}|{kind:"pin"; pin:SketchPin};
type RoofMapProps = {
  areaRows?: RoofHydrant[];
  areaOrigin?: HydrantOrigin;
  plan: PlanData;
  frame: NonNullable<SketchFrame>;
  inspect?: (choice:RoofChoice)=>void;
  suggested?: boolean;
  location?: boolean;
  change?: Props["change"];
  placing?: string;
  place?: (p: Position) => void;
};

// Share one frame between the displayed overlay, touch placement and the
// editable percentages. The provider can show a wider area at maximum zoom.
function useRoofView(plan: PlanData, base: SketchFrame, enabled: boolean) {
  const [aerial, setAerial] = useState(true);
  const [satellite, setSatellite] = useState<SatelliteView | null>(null);
  const [alternate, setAlternate] = useState(false);
  const satelliteEnabled = !!base?.aerial && enabled;
  // Reuse the current map when a new street-side pin expands the fallback
  // drawing but still fits the loaded Google view.
  const previous =
    base && satellite && satellite.requestedSpan < base.span && satellite.span >= base.span
      ? sketchFrame(plan.footprint, satellite.requestedSpan)
      : null;
  const camera = previous && previous.aerial === satellite?.url ? previous : base;
  const available = !!(
    satelliteEnabled && camera && satellite &&
    satellite.url === camera.aerial && satellite.span <= camera.maxSpan
  );
  const google = !!(available && aerial && !alternate);
  const frame = google && satellite ? sketchFrame(plan.footprint, satellite.span) ?? base : base;
  return {
    frame, camera, google, aerial, setAerial, alternate, setAlternate,
    satelliteEnabled, available, setSatellite,
  };
}

export function RoofMap(props: RoofMapProps) {
  const view = useRoofView(props.plan, props.frame, !!(props.inspect || props.change || props.areaRows));
  return <RoofSurface {...props} view={view} />;
}

// Keep the placement and Side A controls at roof scale. The wider
// neighborhood view is read-only and shares the same department snapshot.
function HydrantArea({ plan, span, rows, origin, close }: {
  origin: HydrantOrigin;
  plan: PlanData; span: number; rows: RoofHydrant[]; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const area = sketchFrame(plan.footprint, span);
  return <dialog className="roof-dialog hydrant-area" ref={dialog} aria-label="Nearby Stickney hydrants"
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="roof-dialog-bar">
      <strong>Within {nearbyFeet} ft of {origin.label} · {plan.address}</strong>
      <button type="button" className="btn small" onClick={close}><X size={16} /> Back to roof</button>
    </div>
    {area && <RoofMap frame={{ ...area, maxSpan: area.span * maxRoofScale }} plan={plan} areaRows={rows} areaOrigin={origin} />}
  </dialog>;
}

function RoofSurface({
  view,
  areaRows,
  areaOrigin,
  inspect,
  plan,
  frame: base,
  suggested = false,
  location = false,
  change,
  placing,
  place,
}: RoofMapProps & { view: ReturnType<typeof useRoofView> }) {
  const {
    google, aerial, setAerial, alternate, setAlternate,
    satelliteEnabled, available, setSatellite,
  } = view;
  const frame = view.frame ?? base;
  const hydrants = useRoofHydrants(!areaRows);
  const rows = areaRows ?? hydrants.rows;
  const [activeHydrant, setActiveHydrant] = useState("");
  const [areaSpan, setAreaSpan] = useState(0);
  const [loaded, setLoaded] = useState<{ url: string; source: AerialSource }>();
  const [failed, setFailed] = useState("");
  const show = google || (aerial && base.aerial && failed !== base.aerial);
  const [choosing, setChoosing] = useState(false);
  const [missed, setMissed] = useState(false);
  const [previous, setPrevious] =
    useState<Pick<PlanData, "frontWall" | "frontFacing">>();
  const walls = exteriorWalls(plan.footprint!.rings[0], frame);
  const { front, labels: sides, stale } = roofSides(walls, plan);
  const reference = useHydrantOrigin(plan, front?.endpoints, areaOrigin);
  const { origin } = reference;
  const water = mapHydrants(rows ?? [], frame, location || areaRows ? [] : plan.pins, origin);
  const canChoose = change && !suggested && walls.length > 0;
  const tapping = canChoose && !placing && (choosing || !sides.length);
  function setFront(fields: Pick<PlanData, "frontWall" | "frontFacing">) {
    setPrevious({ frontWall: plan.frontWall, frontFacing: plan.frontFacing });
    change?.(fields);
    setChoosing(false);
    setMissed(false);
  }
  const a = plan.aSidePoint && frame.position(plan.aSidePoint);
  const aVisible = a && a.x >= 0 && a.x <= 100 && a.y >= 0 && a.y <= 100;
  return (
    <div className="roof-map">
      <div className="roof-toolbar">
        <strong>
          ↑ True north ·{" "}
          {plan.footprint?.checked
            ? "Checked outline"
            : suggested ? "Suggested outline" : "Imported outline · verify"}
        </strong>
        {base.aerial && (
          <button
            type="button"
            className="btn small"
            aria-pressed={!!show}
            onClick={() => {
              setLoaded(undefined);
              setAerial(!show);
              setFailed("");
            }}
          >
            <Layers size={16} />
            {show ? "Outline only" : failed ? "Retry aerial" : "Show aerial"}
          </button>
        )}
      </div>
      {!areaRows && (plan.footprint?.source==="area-map"||plan.footprint?.sourceId?.startsWith("aerial-"))&&<RoofCredit id={plan.footprint.sourceId}/>}
      {location && plan.footprint?.source === "source-import" &&
        streetKey({...plan, address: plan.address || plan.name}) === "6401 PERSHING" &&
        <p role="alert">Check the street number on site. Imported records conflict at 6401 and 6441 Pershing. Verify the address and roof together.</p>}
      {location&&change&&plan.footprint&&!plan.footprint.checked&&<div className="roof-toolbar">
       {!suggested && <strong>Check the outline against this building.</strong>}
       <button className="btn primary" type="button" disabled={!show||(!google&&loaded?.url!==base.aerial)} onClick={()=>{
         const patch=acceptRoof(plan.footprint!,suggested ? undefined : plan.footprint);
         if(patch)change(patch);
       }}>Verify roof & set coordinates</button>
      </div>}
      {stale && (
        <p role="alert">
          The outline changed. Check Side A before using the side labels.
        </p>
      )}
      {canChoose && (
        <>
          <div className="roof-side-tools">
            {sides.length > 0 && (
              <button
                type="button"
                className="btn small"
                aria-pressed={choosing}
                disabled={!!placing}
                onClick={() => {
                  setChoosing(!choosing);
                  setMissed(false);
                }}
              >
                {choosing ? "Cancel" : "Change Side A"}
              </button>
            )}
            <label>
              Side A faces
              <select
                aria-label="Side A faces outward toward"
                value={sides[0]?.direction || ""}
                onChange={(e) =>
                  setFront({
                    frontWall: undefined,
                    frontFacing: (e.target.value ||
                      undefined) as PlanData["frontFacing"],
                  })
                }
              >
                <option value="">Unknown</option>
                {bearings.map((d, i) => (
                  <option value={d} key={d}>
                    {
                      [
                        "North",
                        "Northeast",
                        "East",
                        "Southeast",
                        "South",
                        "Southwest",
                        "West",
                        "Northwest",
                      ][i]
                    }
                  </option>
                ))}
              </select>
            </label>
            {previous && !choosing && (
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  change(previous);
                  setPrevious(undefined);
                  setMissed(false);
                }}
              >
                <Undo2 size={16} />
                Undo Side A
              </button>
            )}
          </div>
          {tapping && (
            <p role="status" className="roof-prompt">
              {missed
                ? "Tap closer to the middle of a front wall, away from corners."
                : "Tap the front wall on the outline to set Side A."}
            </p>
          )}
        </>
      )}
      {!google && failed && failed === base.aerial && (
        <p role="status">Aerial unavailable. Showing the saved outline.</p>
      )}
      <div className={google ? "crew-aerial active-satellite" : "crew-aerial"}>
      <div className="crew-aerial-frame">
      {satelliteEnabled && <GoogleRoof frame={view.camera ?? base} visible={google} onView={setSatellite}/>}
      <div
        className={
          "site-sketch roof-surface" + (placing || tapping ? " placing" : "")
        }
        role="group"
        aria-label="North-up roof outline"
      >
        <svg
          viewBox="0 0 1000 700"
          role="img"
          aria-label="Geographic roof outline with true north up"
        >
          {!google && show && frame.aerial && (
            <AerialImage
              key={frame.aerial}
              url={frame.aerial}
              onReady={(source) => {
                setLoaded({ url: frame.aerial!, source });
                // Keep the first loaded neighborhood image and its pin scale.
                // A late satellite result can still be selected explicitly.
                if (areaRows) setAlternate(true);
              }}
              onFailure={() => setFailed(frame.aerial!)}
            />
          )}
          <path
            d={frame.path}
            fillRule="evenodd"
            fill={show ? "#ffd4473d" : "#e4b64155"}
            stroke="#132f48"
            strokeWidth={6}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={frame.path}
            fill="none"
            stroke="#ffcd4b"
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
          />
          {front && (
            <line
              className="roof-front-wall"
              x1={front.start.x}
              y1={front.start.y}
              x2={front.end.x}
              y2={front.end.y}
              stroke="#ffab16"
              strokeWidth={6}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {["N", "E", "S", "W"].map((d) => (
          <span key={d} className={"roof-cardinal roof-" + d}>
            {d === "N" ? "↑ N" : d}
          </span>
        ))}
        {inspect && <button type="button" className="crew-floor-hit" aria-label="Open floor plans" onClick={()=>inspect({kind:"plans"})}/>}
        {!areaRows && sides.map((side) => inspect ? <button type="button" key={side.side}
          className={"crew-side-hit crew-side-"+side.side} aria-label={"View Side "+side.side+" photo · "+side.direction}
          style={{left:side.x+"%",top:side.y+"%"}} onClick={()=>inspect({kind:"side",side:side.side})}><b>{side.side}</b></button> : (
          <span
            key={side.side}
            className={"roof-side-label side-" + side.side}
            aria-label={"Side " + side.side + " facing " + side.direction}
            style={{ left: side.x + "%", top: side.y + "%" }}
          >
            {side.side}
          </span>
        ))}
        {!areaRows && !sides.length && a && aVisible && <Marker pos={a} label="A" />}
        {!areaRows && !location &&
          plan.pins.map((pin) => {
            const pos = visiblePosition(frame, pin);
            if(inspect&&pos)return <button className="crew-pin-hit" key={pin.id} type="button" aria-label={"View "+pin.label+" details"} style={{left:pos.x+"%",top:pos.y+"%"}} onClick={()=>inspect({kind:"pin",pin})}><b>{pin.label}</b></button>;
            return pos && <Marker key={pin.id} pos={pos} label={pin.label} />;
          })}
        <HydrantMarkers data={water} selected={activeHydrant} select={setActiveHydrant}
          passive={!!(placing || tapping)} />
        {tapping ? (
          <button
            type="button"
            className="sketch-surface"
            aria-label="Set Side A by tapping the front wall"
            onClick={(e) => {
              if (!e.detail) {
                e.currentTarget
                  .closest(".roof-map")
                  ?.querySelector("select")
                  ?.focus();
                return;
              }
              const box = e.currentTarget.getBoundingClientRect();
              const wall = pickFront(
                walls,
                {
                  x: ((e.clientX - box.left) * 100) / box.width,
                  y: ((e.clientY - box.top) * 100) / box.height,
                },
                box.width,
              );
              if (wall) setFront(wall);
              else setMissed(true);
            }}
          />
        ) : (
          place && <Placement label={placing} place={place} />
        )}
      </div>
      </div>
      </div>
      <HydrantInfo data={water} loading={!rows} reference={reference}
        failed={hydrants.failed} retry={hydrants.retry}
        showMore={areaRows ? undefined : () => setAreaSpan(water.widerSpan)} />
      {!areaRows && rows && origin && areaSpan > 0 && <HydrantArea plan={plan} origin={origin} span={areaSpan}
        rows={water.nearby} close={() => setAreaSpan(0)} />}
      <div className="roof-meta">
        {google && <span>Google satellite</span>}
        {!google && show && (
          <span>
            {loaded?.url !== frame.aerial
              ? "Loading aerial…"
              : loaded.source === "county"
                ? "Cook County · 2025 aerial"
                : esriCredit}
          </span>
        )}
        {available && aerial && <button className="btn small" type="button" onClick={()=>{setLoaded(undefined);setAlternate(!alternate);setFailed("")}}>{google ? "Other aerial" : "Google satellite"}</button>}
        {!areaRows && a && !sides.length && (
          <span>
            {aVisible
              ? "A · recorded Side A point"
              : "Recorded Side A point is outside this view"}
          </span>
        )}
        {!areaRows && sides.length > 0 && (
          <strong className="roof-side-key" aria-live="polite">
            {sides.map((s) => (
              <span key={s.side}>
                {s.side} · {s.direction}
              </span>
            ))}
          </strong>
        )}
      </div>
    </div>
  );
}

export function LocationOutline({ plan, change }: Props) {
  const [undo,setUndo]=useState<{prior:Partial<PlanData>;at:string|null}|null>(null);
  function verify(patch:Partial<PlanData>){
   if(patch.footprint) setUndo({at:patch.footprint.checkedAt,prior:{footprint:plan.footprint,latitude:plan.latitude,longitude:plan.longitude,frontWall:plan.frontWall,frontFacing:plan.frontFacing}});
   change(patch);
  }
  const frame = sketchFrame(plan.footprint);
  const lookup = useRoofLookup(plan, !frame);
  const candidate = lookup.chosen;
  const previewFrame = sketchFrame(candidate);
  const displayFrame = frame ?? (previewFrame?.aerial ? previewFrame : null);
  const displayPlan = candidate
    ? {...plan,footprint:candidate,frontWall:undefined,frontFacing:undefined,aSidePoint:undefined}
    : plan;
  const center = plan.footprint && roofCenter(plan.footprint.rings);
  const applied =
    center &&
    center.latitude === plan.latitude &&
    center.longitude === plan.longitude;
  return (
    <section className="roof-section" tabIndex={-1} data-preplan-detail="Roof outline">
      <div className="roof-toolbar">
        <h3>Roof outline</h3>
        <TraceButton plan={plan} change={change} />
      </div>
      {!frame && <RoofOptions lookup={lookup}/>}
      {displayFrame && <RoofMap key={displayFrame.aerial} plan={displayPlan}
        frame={displayFrame} suggested={!!candidate} location change={verify} />}
      {undo&&undo.at===plan.footprint?.checkedAt&&<button type="button" className="btn" onClick={()=>{change(undo.prior);setUndo(null)}}>Undo roof verification</button>}
      {center && (
        <div className="roof-toolbar roof-coordinates">
          <div>
            <b>{center.fallback ? "Interior roof point" : "Roof center"}</b>
            <strong>
              {center.latitude}, {center.longitude}
            </strong>
            {center.fallback && (
              <small>
                The center falls outside the roof. The coordinates are inside
                the outline.
              </small>
            )}
            {applied ? (
              <small>Used for this preplan’s latitude and longitude</small>
            ) : (
              plan.latitude &&
              plan.longitude && (
                <small>
                  Current coordinates {plan.latitude}, {plan.longitude}
                </small>
              )
            )}
          </div>
          {!applied && plan.footprint?.checked && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                change({
                  latitude: center.latitude,
                  longitude: center.longitude,
                })
              }
            >
              Use these coordinates
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Placement({
  label,
  place,
}: {
  label?: string;
  place: (p: Position) => void;
}) {
  return (
    <button
      type="button"
      className="sketch-surface"
      disabled={!label}
      aria-label={
        label
          ? "Place " + label + " on sketch. Keyboard places at center."
          : "Select a symbol to add to the sketch"
      }
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const percent = (v: number) => Math.max(0, Math.min(100, v * 100));
        place(
          e.detail === 0
            ? { x: 50, y: 50 }
            : {
                x: percent((e.clientX - r.left) / r.width),
                y: percent((e.clientY - r.top) / r.height),
              },
        );
      }}
    />
  );
}

function RelativeSketch({
  pins,
  placing,
  place,
}: {
  pins: SketchPin[];
  placing?: string;
  place?: (p: Position) => void;
}) {
  return (
    <>
      <p className="field-help">
        Relative sketch · A side at bottom · no compass orientation
      </p>
      <div
        className={"site-sketch" + (placing ? " placing" : "")}
        role="group"
        aria-label="Relative site sketch"
      >
        <div className="sketch-building">
          BUILDING<span>Not to scale</span>
        </div>
        <span className="sketch-side side-a">A · FRONT</span>
        <span className="sketch-side side-b">B</span>
        <span className="sketch-side side-c">C · REAR</span>
        <span className="sketch-side side-d">D</span>
        {place && <Placement label={placing} place={place} />}
        <div className="sketch-pins">
          {pins.map((mark) => (
            <span
              key={mark.id}
              className={
                "sketch-pin " + (mark.label === "Hazard" ? "hazard" : "")
              }
              style={{ left: mark.x + "%", top: mark.y + "%" }}
            >
              {mark.label}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

export function Sketch({
  onPhoto,
  plan,
  change,
}: {
  plan: PlanData;
  change?: Props["change"];
  onPhoto?:(pin:string,f:File)=>void;
}) {
  const base = siteFrame(plan);
  const view = useRoofView(plan, base, !!change);
  const frame = view.frame;
  const legacy = plan.pins.filter((p) => !p.point);
  const [tool, setTool] = useState("");
  const [moving, setMoving] = useState("");
  const selected = plan.pins.find((p) => p.id === moving);
  const placing = selected?.label || tool;
  function pins(next: SketchPin[]) {
    change?.({ pins: next });
    setTool("");
    setMoving("");
  }
  function place(pos: Position) {
    if (selected)
      pins(
        plan.pins.map((pin) =>
          pin === selected ? positionPin(pin, frame, pos) : pin,
        ),
      );
    else if (tool)
      pins([
        ...plan.pins,
        positionPin(
          { id: crypto.randomUUID(), label: tool, ...pos },
          frame,
          pos,
        ),
      ]);
  }
  return (
    <div className="roof-section">
      {change && (
        <>
          <div className="roof-toolbar">
            <h3>Site sketch</h3>
            <TraceButton plan={plan} change={change} />
          </div>
          <div className="sketch-tools">
            {["FDC", "Key box", "Gas", "Electrical", "Hydrant", "Hazard"].map(
              (label) => (
                <button
                  type="button"
                  key={label}
                  className={
                    "btn small " + (tool === label ? "active-tool" : "")
                  }
                  aria-pressed={tool === label}
                  disabled={plan.pins.length >= 60}
                  onClick={() => {
                    setMoving("");
                    setTool(tool === label ? "" : label);
                  }}
                >
                  {label === "Key box" ? "Knox / key box" : label}
                </button>
              ),
            )}
          </div>
          <div className="roof-toolbar" role="status">
            {placing ? (
              <>
                Tap the sketch to {selected ? "move" : "place"} {placing}.
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setMoving("");
                    setTool("");
                  }}
                >
                  Cancel
                </button>
              </>
            ) : plan.pins.length >= 60 ? (
              "60 symbols added. Remove a symbol to add another."
            ) : (
              "Choose a symbol, then tap the spot you confirmed on site."
            )}
          </div>
        </>
      )}
      {base && (
        <RoofSurface
          view={view}
          plan={plan}
          frame={base}
          change={change}
          placing={placing}
          place={change ? place : undefined}
        />
      )}
      {frame && legacy.length > 0 && (
        <p>
          Older symbols are shown separately below. Their diagram positions have
          no map coordinates.
        </p>
      )}
      {(!frame || legacy.length > 0) && (
        <RelativeSketch
          pins={legacy}
          placing={frame ? undefined : placing}
          place={!frame && change ? place : undefined}
        />
      )}
      {change && plan.pins.length > 0 && (
        <button
          type="button"
          className="btn small"
          onClick={() => pins(plan.pins.slice(0, -1))}
        >
          <Undo2 size={16} />
          Undo last symbol
        </button>
      )}
      {plan.pins.length > 0 && (
        <div className="roof-list">
          {plan.pins.map((mark) => {
            const pos = visiblePosition(frame, mark);
            return (
              <div key={mark.id} className="roof-row">
                <div>
                  <b>{mark.label}</b>
                  <small>
                    {!mark.point
                      ? "Relative sketch"
                      : pos
                        ? "Approximate position"
                        : "Outside current view · check location"}
                  </small>
                </div>
                {change && (
                  <>
                    <details className="crew-pin-info">
                     <summary>{mark.photoId||mark.note?"Edit details":"Add details or photo"}</summary>
                     <Field label="Location notes"><input value={mark.note||""} maxLength={600} onChange={e=>pins(plan.pins.map(p=>p===mark?{...p,note:e.target.value}:p))}/></Field>
                     <Field label="Linked photo"><select value={mark.photoId||""} onChange={e=>pins(plan.pins.map(p=>p===mark?{...p,photoId:e.target.value||undefined}:p))}>
                       <option value="">No linked photo</option>
                       {plan.photos.filter(p=>p.type.startsWith("image/")).map((p,i)=><option key={p.id} value={p.id}>{p.side} · {p.caption||p.name} ({i+1})</option>)}
                     </select></Field>
                     {onPhoto && <label className="btn upload-label">Take photo<input type="file" capture="environment" accept="image/jpeg,image/png,image/webp" aria-label={"Take "+mark.label+" photo"} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)onPhoto(mark.id,file)}}/></label>}
                    </details>
                    {pos && (
                      <details>
                        <summary>Edit position</summary>
                        {(["x", "y"] as const).map((axis) => (
                          <Field
                            key={axis}
                            label={axis === "x" ? "% from left" : "% from top"}
                          >
                            <input
                              aria-label={
                                (axis === "x" ? "Horizontal" : "Vertical") +
                                " position of " +
                                mark.label
                              }
                              type="number"
                              min="0"
                              max="100"
                              step="any"
                              value={Number(pos[axis].toFixed(3))}
                              onChange={(e) =>
                                pins(
                                  plan.pins.map((p) =>
                                    p === mark
                                      ? positionPin(p, frame, {
                                          ...pos,
                                          [axis]: Math.min(
                                            100,
                                            Math.max(0, Number(e.target.value)),
                                          ),
                                        })
                                      : p,
                                  ),
                                )
                              }
                            />
                          </Field>
                        ))}
                      </details>
                    )}
                    {(frame || !mark.point) && (
                      <button
                        type="button"
                        className="btn small"
                        onClick={(e) => {
                          setMoving(mark.id);
                          setTool("");
                          e.currentTarget
                            .closest(".roof-section")
                            ?.querySelector(".site-sketch")
                            ?.scrollIntoView({ block: "center" });
                        }}
                      >
                        {frame && !mark.point ? "Place on outline" : "Move"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={"Remove " + mark.label + " symbol"}
                      onClick={() => pins(plan.pins.filter((x) => x !== mark))}
                    >
                      <Trash2 size={17} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!change && !plan.pins.length && <p>No sketch symbols added.</p>}
      <p className="field-help">
        Verify symbols against written locations and current site conditions.
      </p>
    </div>
  );
}
