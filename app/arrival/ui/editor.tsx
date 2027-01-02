"use client";
import PreplanImage from "./preplan-image";
import StreetView, { referenceSide, streetAddress } from "./street-view";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Camera,
  CloudUpload,
  FileImage,
  Info,
  MapPin,
  Plus,
  Save,
  X,
} from "lucide-react";
import {
  type PlanData,
  type PlanRecord,
  steps,
  blockers,
  unknowns,
  systemKeys,
  systemLabels,
  chicagoDate,
  answered,
} from "../lib/preplan";
import { LocationOutline, Sketch } from "./roof-sketch";
import RoofField from "./roof-field";
import { Choices, Field, Pill, StepHint } from "./ui";
import { request } from "../lib/client";
import { downloadJson } from "../lib/device";
import { preplanDetailDestination, restoreEditorDraft } from "../lib/edit-navigation";
import {useArrivalAccess} from '../access';
export type Draft = {
  id: string;
  revision: number | null;
  data: PlanData;
  kind?: "quick" | "details" | "photos" | "full";
  detailTarget?: string;
  section?:"outline";
};
type Props = {
  initial: Draft;
  storageKey: string;
  onSaved: (record: PlanRecord) => void;
  onClose: (savedRecord?:PlanRecord) => void;
  onSubmitted: (record: PlanRecord) => void;
};
const hints = [
  "Check the address on the building. Maps and GPS are optional; they never replace address confirmation.",
  "Record what you can verify. Unknown is a useful answer. Never guess a construction type or roof system.",
  "Write locations the next crew can recognize, such as “A side, left of the entrance.” Do not enter key or gate codes in notes.",
  "“No” means you verified it is absent. “Unknown” means it still needs checking. This distinction stays visible on arrival.",
  "A is the front / designated main entrance; B is the left, C the rear, D the right when facing A. Follow your department’s side convention.",
  "Review sends a working copy to the queue. Only a separate approval changes the published arrival view.",
];
export default function Editor({
  initial,
  storageKey,
  onSaved,
  onClose,
  onSubmitted,
}: Props) {
  const access = useArrivalAccess();
  const canUpload = access.has("field_preplans.manage_attachments");
  const canPublish = access.has("field_preplans.edit") && access.has("field_preplans.publish");
  const publishDialog = useRef<HTMLDialogElement>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      return restoreEditorDraft(initial, localStorage.getItem(storageKey));
    } catch {}
    return initial;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cloudSaved, setCloudSaved] = useState(false);
  const [reviewAction, setReviewAction] = useState<"saving" | "sending" | "publishing" | null>(null);
  const [localStatus, setLocalStatus] = useState("");
  const [uploadSide, setUploadSide] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const fields = useRef<HTMLFieldSetElement>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const [localAvailable, setLocalAvailable] = useState(true);
  function showError(message: string) {
    setError(message);
    if (message)
      requestAnimationFrame(() => {
        errorBox.current?.focus();
        errorBox.current?.scrollIntoView({
          block: "center",
          behavior: "instant",
        });
      });
  }
  const p = draft.data;
  const photosOnly = initial.kind === "photos";
  const sketchOnly=photosOnly && (initial.detailTarget==="Add location"||initial.detailTarget==="Side A");
  const photoOnly=photosOnly && (initial.detailTarget==="Take photo"||initial.detailTarget?.endsWith("-side photo"));
  const step = photosOnly ? 4 : p.step;
  const destination = preplanDetailDestination(draft.detailTarget || "");
  const activeDetail = destination.step === step ? destination.target : "";
  const pending = blockers(p);
  const u = unknowns(p);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setLocalStatus("Device draft saved");
      setLocalAvailable(true);
    } catch {
      setLocalAvailable(false);
      setLocalStatus("Device storage full — use Export draft");
    }
  }, [draft, storageKey]);
  useEffect(() => {
    if (error) {
      errorBox.current?.focus();
      errorBox.current?.scrollIntoView({
        block: "center",
        behavior: "instant",
      });
    }
  }, [error]);
  useEffect(() => {
    const target = activeDetail && Array.from(fields.current?.querySelectorAll<HTMLElement>("[data-preplan-detail]") || [])
      .find(element => element.dataset.preplanDetail === activeDetail);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center", behavior: "instant" });
      return;
    }
    title.current?.focus();
    if (window.innerWidth <= 760)
      title.current
        ?.closest("header")
        ?.scrollIntoView({ block: "start", behavior: "instant" });
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [step, activeDetail]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!cloudSaved && !localAvailable) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [cloudSaved, localAvailable]);
  function changeSite(fields: Partial<PlanData>) {
    setCloudSaved(false);
    setDraft(current => ({ ...current, data: { ...current.data, ...fields } }));
    showError("");
  }
  function update<K extends keyof PlanData>(key: K, value: PlanData[K]) {
    setCloudSaved(false);
    setDraft((v) => ({ ...v, data: { ...v.data, [key]: value } }));
    showError("");
  }
  async function persist(value: PlanData): Promise<PlanRecord> {
    const result = await request<{ plan: PlanRecord }>(
      draft.revision === null ? "/api/arrival/plans" : "/api/arrival/plans/" + draft.id,
      {
        method: draft.revision === null ? "POST" : "PUT",
        body: JSON.stringify({
          id: draft.id,
          revision: draft.revision,
          data: value,
        }),
      },
    );
    setDraft({
      ...draft,
      id: result.plan.id,
      revision: result.plan.revision,
      data: result.plan.working,
    });
    setCloudSaved(true);
    onSaved(result.plan);
    return result.plan;
  }
  async function save(exit = false) {
    if (!exit) setReviewAction("saving");
    showError("");
    setBusy(true);
    try {
      const savedRecord=await persist(p);
      if (exit) {
        localStorage.removeItem(storageKey);
        onClose(savedRecord);
      }
    } catch (e) {
      showError((e as Error).message);
    } finally {
      setBusy(false);
      setReviewAction(null);
    }
  }
  async function recoverCloud() {
    setBusy(true);
    showError("");
    try {
      downloadJson(draft, "arrival-conflicting-device-draft.json");
      const result = await request<{ plan: PlanRecord }>(
        "/api/arrival/plans/" + draft.id,
      );
      setDraft({
        ...draft,
        id: result.plan.id,
        revision: result.plan.revision,
        data: result.plan.working,
      });
      onSaved(result.plan);
      setCloudSaved(true);
    } catch (e) {
      showError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function next(review = false) {
    const failures = pending.filter((x) => x.step === step);
    if (failures.length) {
      showError(failures.map((x) => x.text).join(" "));
      return;
    }
    setBusy(true);
    showError("");
    try {
      await persist({ ...p, step: review ? 5 : Math.min(5, step + 1) });
    } catch (e) {
      showError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(publish = false) {
    if (busy || (publish && (!canPublish || !acknowledged || pending.length))) return;
    if (pending.length) {
      showError(pending.map(issue => issue.text).join(" "));
      return;
    }
    setBusy(true);
    setReviewAction(publish ? "publishing" : "sending");
    showError("");
    try {
      const saved = cloudSaved && draft.revision !== null ? draft : await persist(p);
      const result = await request<{ plan: PlanRecord }>(
        "/api/arrival/plans/" + saved.id + "/transition",
        {
          method: "POST",
          body: JSON.stringify({
            action: publish ? "submit-and-publish" : "submit",
            revision: saved.revision,
            ...(publish && { acknowledged }),
          }),
        },
      );
      if (result.plan.id !== saved.id || result.plan.status !== (publish ? "published" : "review")) {
        throw new Error("The update was not confirmed. Check the saved copy before trying again.");
      }
      try { localStorage.removeItem(storageKey); } catch { /* The department confirmed the update. */ }
      onSubmitted(result.plan);
    } catch (e) {
      publishDialog.current?.close();
      showError((e as Error).message);
    } finally {
      setBusy(false);
      setReviewAction(null);
    }
  }
  async function upload(side: string, file: File | undefined,pinId?:string) {
    if (!file) return;
    if (side !== "Plan" && !file.type.startsWith("image/")) {
      showError(
        "Choose a JPG, PNG or WebP exterior photo. PDFs belong in Floor plans.",
      );
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showError("Choose a file under 8 MB.");
      return;
    }
    setBusy(true);
    showError("");
    setUploadSide(side);
    try {
      const saved = await persist(p);
      const form = new FormData();
      form.set("planId", saved.id);
      form.set("file", file);
      const result = await request<{
        file: {
          id: string;
          name: string;
          type: PlanData["photos"][number]["type"];
        };
      }>("/api/arrival/files", { method: "POST", body: form });
      const photo = {
        ...result.file,
        side: side as PlanData["photos"][number]["side"],
        caption: "",
      };
      const nextData = {
        ...saved.working,
        photos: [...saved.working.photos, photo],
      };
      const corrected = {
        ...nextData,
        photos:
          side === "Plan" || pinId
            ? nextData.photos
            : [...saved.working.photos.map(x=>x.side===side?{...x,side:"Overview" as const}:x), photo],
        pins: saved.working.pins.map(pin=>pinId&&pin.id===pinId?{...pin,photoId:photo.id}:pin),
      };
      const final = await request<{ plan: PlanRecord }>(
        "/api/arrival/plans/" + saved.id,
        {
          method: "PUT",
          body: JSON.stringify({ revision: saved.revision, data: corrected }),
        },
      );
      setDraft({
        ...draft,
        id: saved.id,
        revision: final.plan.revision,
        data: corrected,
      });
      onSaved(final.plan);
      setCloudSaved(true);
    } catch (e) {
      showError((e as Error).message);
    } finally {
      setBusy(false);
      setUploadSide("");
    }
  }
  const setSystem = (
    key: (typeof systemKeys)[number],
    field: "answer" | "location",
    value: string,
  ) =>
    update("systems", {
      ...p.systems,
      [key]: { ...p.systems[key], [field]: value },
    });
  return (
    <div className="editor-page">
      <div className="editor-top">
        <button
          className="btn ghost"
          onClick={() => {
            if (!localAvailable && !cloudSaved) {
              showError(
                "Device storage is unavailable. Save to cloud or export this draft before exiting.",
              );
              return;
            }
            onClose();
          }}
          disabled={busy}
        >
          <ArrowLeft size={17} /> Keep on this device & exit
        </button>
        <div className="save-state" role="status">
          <span className={cloudSaved ? "status-dot" : "status-dot amber"} />
          {busy
            ? "Saving…"
            : cloudSaved
              ? "Saved to department"
              : localStatus || "Preparing device draft"}
        </div>
        <button className="btn" disabled={busy} onClick={() => save(true)}>
          <Save size={16} /> Save to department & exit
        </button>
      </div>
      <p className="editor-save-help">A device draft stays only on this device. Save to department or Save &amp; continue shares the working copy with authorized department users. Send for review when ready; approval is separate.</p>
      <div className="editor-heading">
        <div>
          <div className="eyebrow">
            {photosOnly ? sketchOnly ? "ADD LOCATION" : "PHOTOS & PLANS" : "EDIT PREPLAN"}{" "}
            <span>/</span>{" "}
            {draft.revision === null ? "NEW PREPLAN" : "WORKING COPY"}
          </div>
          <h1>{p.name || "One building. One clear plan."}</h1>
          <p>{activeDetail ? `Updating ${activeDetail}.` : initial.kind === "full" ? "Use the section buttons to update building information, systems, contacts, and photos." : "Record what you see. We’ll guide the next step."}</p>
        </div>
        {!photosOnly && <Pill tone="orange">Step {step + 1} of 6</Pill>}
      </div>
      {!photosOnly && (
        <nav className="stepper" aria-label="Field visit steps">
          {steps.map((name, i) => (
            <button
              key={name}
              type="button"
              className={
                (i === step ? "active" : "") + " " + (i < step ? "done" : "")
              }
              aria-current={i === step ? "step" : undefined}
              disabled={busy}
              onClick={() => update("step", i)}
            >
              <span>
                {i < step ? (
                  <Check size={16} />
                ) : (
                  String(i + 1).padStart(2, "0")
                )}
              </span>
              <b>{name}</b>
            </button>
          ))}
        </nav>
      )}
      <div className={"editor-layout " + (photosOnly ? "photos-only" : "")}>
        <section className="editor-card">
          <header>
            <div className="eyebrow">
              {String(step + 1).padStart(2, "0")} / {steps[step].toUpperCase()}
            </div>
            <h2 tabIndex={-1} ref={title}>
              {
                [
                  "Let’s confirm the building.",
                  "What kind of building is it?",
                  "How will the next crew get in?",
                  "What needs the crew’s attention?",
                  sketchOnly?"Mark a location":photoOnly?"Take a building photo":"Photos & sketch",
                  "A final look before review.",
                ][step]
              }
            </h2>
            <p>
              {
                [
                  "Confirm the address. You can trace the roof to set the building coordinates.",
                  "Tap an occupancy, then record the details you know.",
                  "Use short, recognizable directions. Unknown is better than a guess.",
                  "Tap one answer for each system. Record locations when present.",
                  sketchOnly?"Pick a symbol and tap the outline. Add a note or photo below.":"Choose a side. The photo is saved to that side of the working copy.",
                  "Check the summary. You can return to any section without losing your work.",
                ][step]
              }
            </p>
          </header>
          <fieldset
            ref={fields}
            disabled={busy}
            className="form-body"
            aria-label={steps[step]}
          >
            {step === 0 && (
              <>
                <Field
                  detail="Building"
                  label="Building or business name"
                  help="Use the name crews will recognize."
                >
                  <input
                    autoComplete="organization"
                    value={p.name}
                    onChange={(e) => update("name", e.target.value)}
                    placeholder="e.g. Main Street Market"
                    maxLength={200}
                  />
                </Field>
                <Field label="Street address" detail="Address">
                  <input
                    autoComplete="street-address"
                    value={p.address}
                    onChange={(e) => {
                      update("address", e.target.value);
                      setDraft((d) => ({
                        ...d,
                        data: { ...d.data, addressConfirmed: false },
                      }));
                    }}
                    placeholder="Street number and street name"
                    maxLength={300}
                  />
                </Field>
                <div className="form-grid">
                  <Field label="City / town" detail="City / region">
                    <input
                      autoComplete="address-level2"
                      value={p.city}
                      onChange={(e) => {
                        update("city", e.target.value);
                        setDraft((d) => ({
                          ...d,
                          data: { ...d.data, addressConfirmed: false },
                        }));
                      }}
                      placeholder="City"
                      maxLength={100}
                    />
                  </Field>
                  <Field label="State / region">
                    <input
                      autoComplete="address-level1"
                      value={p.region}
                      onChange={(e) => {
                        update("region", e.target.value);
                        setDraft((d) => ({
                          ...d,
                          data: { ...d.data, addressConfirmed: false },
                        }));
                      }}
                      placeholder="e.g. IL"
                      maxLength={50}
                    />
                  </Field>
                </div>
                <label className="check-card" data-preplan-detail="Address confirmation" tabIndex={-1}>
                  <input
                    type="checkbox"
                    checked={p.addressConfirmed}
                    onChange={(e) =>
                      update("addressConfirmed", e.target.checked)
                    }
                  />
                  <span>
                    <b>I checked this address against the building</b>
                    <small>
                      Confirm the building number and street. Do not rely on GPS
                      alone.
                    </small>
                  </span>
                </label>
                <Field label="Date of field visit" detail="Visit date">
                  <input
                    type="date"
                    max={chicagoDate()}
                    value={p.visited}
                    onChange={(e) => update("visited", e.target.value)}
                  />
                </Field>
                <LocationOutline plan={p} change={changeSite}/>
                <details className="optional">
                  <summary>
                    <MapPin size={17} /> Enter or edit map coordinates{" "}
                    <span>Optional</span>
                  </summary>
                  <p>
                    Enter a verified location if you have one. Address entry
                    works without coordinates.
                  </p>
                  <div className="form-grid">
                    <Field label="Latitude">
                      <input
                        inputMode="decimal"
                        placeholder="-90 to 90"
                        value={p.latitude}
                        onChange={(e) => update("latitude", e.target.value)}
                      />
                    </Field>
                    <Field label="Longitude">
                      <input
                        inputMode="decimal"
                        placeholder="-180 to 180"
                        value={p.longitude}
                        onChange={(e) => update("longitude", e.target.value)}
                      />
                    </Field>
                  </div>
                </details>
              </>
            )}
            {step === 1 && (
              <>
                <Choices
                  detail="Occupancy"
                  label="Primary occupancy"
                  value={p.occupancy}
                  options={[
                    "Residential",
                    "Commercial",
                    "Industrial",
                    "School",
                    "Healthcare",
                    "Assembly",
                    "Mixed use",
                    "Unknown",
                  ]}
                  onChange={(v) => update("occupancy", v)}
                />
                <div className="form-grid">
                  <Field
                    detail="Floor count"
                    label="Floors above ground"
                    help="Leave blank if unknown."
                  >
                    <input
                      type="number"
                      min="1"
                      max="200"
                      inputMode="numeric"
                      placeholder="Unknown"
                      value={p.floors}
                      onChange={(e) => update("floors", e.target.value)}
                    />
                  </Field>
                  <Field label="Construction type" detail="Construction">
                    <select
                      value={p.construction}
                      onChange={(e) => update("construction", e.target.value)}
                    >
                      {[
                        "Unknown",
                        "Type I · Fire resistive",
                        "Type II · Noncombustible",
                        "Type III · Ordinary",
                        "Type IV · Heavy timber",
                        "Type V · Wood frame",
                      ].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Choices
                  detail="Basement"
                  label="Is there a basement?"
                  options={["Yes", "No", "Unknown"]}
                  value={p.basement}
                  onChange={(v) =>
                    update("basement", v as PlanData["basement"])
                  }
                />
                <RoofField
                  detail="Roof"
                  value={p.roof}
                  onChange={(roof) => update("roof", roof)}
                />
                <Field
                  detail="Occupant / rescue considerations"
                  label="Occupant / rescue considerations"
                  help="Example: sleeping rooms, mobility assistance, upper-floor classrooms. Leave blank if unknown."
                >
                  <textarea
                    rows={3}
                    value={p.lifeSafety}
                    onChange={(e) => update("lifeSafety", e.target.value)}
                    maxLength={2000}
                    placeholder="What would the next crew need to know?"
                  />
                </Field>
              </>
            )}
            {step === 2 && (
              <>
                <Field
                  detail="Main entrance"
                  label="Main entrance / A-side location"
                  help="If unverified, enter Unknown."
                >
                  <input
                    value={p.entrance}
                    onChange={(e) => update("entrance", e.target.value)}
                    maxLength={1500}
                    placeholder="e.g. Front entrance facing Main Street"
                  />
                </Field>
                <Field
                  label="Access restrictions"
                  help="Gates, narrow lanes, overhead obstructions or locked doors. Leave blank if unknown. Do not record access codes."
                >
                  <textarea
                    value={p.access}
                    onChange={(e) => update("access", e.target.value)}
                    rows={2}
                    maxLength={2000}
                    placeholder="Describe access conditions"
                  />
                </Field>
                <div className="section-rule">
                  <span>WATER SUPPLY</span>
                </div>
                <Field
                  detail="Water supply"
                  label="Hydrant / water-source location"
                  help="Describe a verified source, or enter Unknown. A nearby hydrant does not establish available flow."
                >
                  <input
                    value={p.hydrant}
                    onChange={(e) => update("hydrant", e.target.value)}
                    placeholder="e.g. Across Main Street at the A / D corner"
                    maxLength={1500}
                  />
                </Field>
                <Choices
                  label="Water-source status at this visit"
                  value={p.hydrantStatus}
                  options={["In service", "Out of service", "Unknown"]}
                  onChange={(v) =>
                    update("hydrantStatus", v as PlanData["hydrantStatus"])
                  }
                />
                <details className="optional" open={activeDetail === "Flow-test date" || undefined}>
                  <summary>
                    Record a tested flow <span>Optional</span>
                  </summary>
                  <p>
                    Use a verified test result. Arrival does not calculate
                    required fire flow or combine hydrant flows.
                  </p>
                  <div className="form-grid">
                    <Field label="Tested flow (GPM)">
                      <input
                        type="number"
                        min="1"
                        value={p.flow}
                        onChange={(e) => update("flow", e.target.value)}
                        placeholder="Not entered"
                      />
                    </Field>
                    <Field label="Flow-test date" detail="Flow-test date">
                      <input
                        type="date"
                        max={chicagoDate()}
                        value={p.flowDate}
                        onChange={(e) => update("flowDate", e.target.value)}
                      />
                    </Field>
                  </div>
                </details>
                <div className="section-rule">
                  <span>EMERGENCY CONTACT · OPTIONAL</span>
                </div>
                <div className="form-grid">
                  <Field label="Contact name / role" detail="Emergency contact">
                    <input
                      value={p.contactName}
                      onChange={(e) => update("contactName", e.target.value)}
                      placeholder="e.g. Building manager"
                      maxLength={150}
                    />
                  </Field>
                  <Field label="Contact phone">
                    <input
                      type="tel"
                      value={p.contactPhone}
                      onChange={(e) => update("contactPhone", e.target.value)}
                      placeholder="Phone number"
                      maxLength={60}
                    />
                  </Field>
                </div>
              </>
            )}
            {step === 3 && (
              <>
                <div className="system-questions">
                  {systemKeys.map((k) => (
                    <div className="system-question" key={k}>
                      <Choices
                        detail={systemLabels[k]}
                        label={systemLabels[k]}
                        help={
                          k === "fdc"
                            ? "The exterior connection used to supply the fire protection system."
                            : k === "keybox"
                              ? "A secure box that provides authorized building access."
                              : undefined
                        }
                        value={p.systems[k].answer}
                        options={["Yes", "No", "Unknown"]}
                        onChange={(v) => setSystem(k, "answer", v)}
                      />
                      {p.systems[k].answer === "Yes" && (
                        <Field
                          detail={systemLabels[k] + " location"}
                          label={systemLabels[k] + " location"}
                          help="Enter Unknown if the location needs checking."
                        >
                          <input
                            value={p.systems[k].location}
                            onChange={(e) =>
                              setSystem(k, "location", e.target.value)
                            }
                            maxLength={1000}
                            placeholder="Side, landmark and access details"
                          />
                        </Field>
                      )}
                    </div>
                  ))}
                </div>
                <div className="section-rule">
                  <span>HAZARDS & SPECIAL CONSIDERATIONS</span>
                </div>
                <Choices
                  detail="Hazards"
                  label="Did you identify hazards?"
                  help="None observed is a visit observation, not proof the building is hazard-free."
                  value={p.hazardStatus}
                  options={["Present", "None observed", "Unknown"]}
                  onChange={(v) =>
                    update("hazardStatus", v as PlanData["hazardStatus"])
                  }
                />
                {(p.hazardStatus === "Present" || p.hazards.length > 0) && (
                  <div className="hazard-picks">
                    {[
                      "Lightweight truss",
                      "Solar / battery",
                      "Hazardous materials",
                      "Collapse concern",
                      "Limited access",
                      "Vacant / unsafe",
                      "Other",
                    ].map((h) => (
                      <button
                        type="button"
                        aria-pressed={p.hazards.includes(h)}
                        className={p.hazards.includes(h) ? "selected" : ""}
                        key={h}
                        onClick={() =>
                          update(
                            "hazards",
                            p.hazards.includes(h)
                              ? p.hazards.filter((v) => v !== h)
                              : [...p.hazards, h],
                          )
                        }
                      >
                        {p.hazards.includes(h) ? (
                          <Check size={15} />
                        ) : (
                          <Plus size={15} />
                        )}{" "}
                        {h}
                      </button>
                    ))}
                  </div>
                )}
                <Field
                  label="Hazard observations and locations"
                  detail="Hazard locations"
                  help={
                    p.hazardStatus === "Present"
                      ? "Record known locations and what is unverified."
                      : "Optional. Record limitations or follow-up needs."
                  }
                >
                  <textarea
                    value={p.hazardNotes}
                    onChange={(e) => update("hazardNotes", e.target.value)}
                    maxLength={4000}
                    rows={3}
                    placeholder="What is the concern, and where is it?"
                  />
                </Field>
              </>
            )}
            {step === 4 && (
              <>
                {!sketchOnly && <>
                {!photoOnly && <StreetView key={streetAddress(p)} plan={p} opened={activeDetail === "Street View"}
                  change={value => update("streetViewReference", value)}/>}

                {!canUpload&&<p className="field-help">Your account can edit text. Ask a preplan attachment editor to upload or replace files.</p>}
                <div className="photo-grid">
                  {(["A", "B", "C", "D"] as const).map((side, i) => {
                    if (photoOnly && initial.detailTarget?.endsWith("-side photo") && initial.detailTarget[0] !== side) return null;
                    const photo = p.photos.find((x) => x.side === side);
                    return (
                      <div className="photo-tile" key={side} role="group" aria-label={`${side}-side photo`} data-preplan-detail={`${side}-side photo`} tabIndex={-1}>
                        <div className="photo-preview">
                          {photo ? (
                            <PreplanImage fill
                              src={"/api/arrival/files/" + photo.id}
                              alt={side + " side exterior"}
                            />
                          ) : (
                            <Camera size={30} strokeWidth={1.4} />
                          )}
                          <span className="side-tag">{side}</span>
                        </div>
                        <div className="photo-info">
                          <b>
                            {
                              [
                                "Front / main entrance",
                                "Left side",
                                "Rear side",
                                "Right side",
                              ][i]
                            }
                          </b>
                          <small>
                            {photo
                              ? "Uploaded · " + photo.name
                              : "No photo · will remain flagged"}
                          </small>
                          <label className="btn small upload-label">
                            <CloudUpload size={15} />
                            {uploadSide === side
                              ? "Uploading…"
                              : photo
                                ? "Replace photo"
                                : "Add photo"}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              capture={referenceSide(p) === side ? undefined : "environment"}
                              aria-label={"Add " + side + " side photo"}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                void upload(side, f);
                              }}
                              disabled={busy||!canUpload}
                            />
                          </label>
                          {photo && (
                            <>
                              <Field label={side + " side caption"}>
                                <input
                                  value={photo.caption}
                                  maxLength={1000}
                                  onChange={(e) =>
                                    update(
                                      "photos",
                                      p.photos.map((x) =>
                                        x.id === photo.id
                                          ? { ...x, caption: e.target.value }
                                          : x,
                                      ),
                                    )
                                  }
                                />
                              </Field>
                              <button
                                type="button"
                                className="text-button muted"
                                disabled={busy||!canUpload}
                                onClick={() =>
                                  update(
                                    "photos",
                                    p.photos.filter((x) => x.side !== side),
                                  )
                                }
                              >
                                Detach from working copy
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="field-help">
                  JPG, PNG or WebP · up to 8 MB each. The device offers camera
                  or photo-library options. Convert HEIC photos to JPG before
                  upload.
                </p>
                {!photoOnly && <details className="optional">
                  <summary>
                    <FileImage size={17} /> Add floor plans or documents{" "}
                    <span>Optional</span>
                  </summary>
                  <p>
                    Upload a PDF or image. Files stay private. PDF documents are
                    online-only.
                  </p>
                  <label className="btn upload-label">
                    <Plus size={16} /> Upload floor plan
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      aria-label="Upload floor plan"
                      disabled={busy||!canUpload}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        void upload("Plan", f);
                      }}
                    />
                  </label>
                  {p.photos
                    .filter((x) => x.side === "Plan")
                    .map((f) => (
                      <div className="file-row" key={f.id}>
                        <a
                          href={"/api/arrival/files/" + f.id}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {f.name}
                        </a>
                        <button
                          className="icon-button"
                          aria-label={"Detach " + f.name}
                          disabled={busy||!canUpload}
                          onClick={() =>
                            update(
                              "photos",
                              p.photos.filter((x) => x.id !== f.id),
                            )
                          }
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                </details>}
                </>}
                {!photoOnly && <Sketch plan={p} change={changeSite} onPhoto={canUpload?(pinId,file)=>void upload("Overview",file,pinId):undefined}/>}
              </>
            )}
            {step === 5 && (
              <>
                <div
                  className={
                    "review-notice " + (pending.length ? "warning" : "success")
                  }
                >
                  {pending.length ? (
                    <Info size={22} />
                  ) : (
                    <CheckCircle2 size={22} />
                  )}
                  <div>
                    <b>
                      {pending.length
                        ? "Check these entries before sending or publishing"
                        : "Ready to send for review"}
                    </b>
                    <p>
                      {pending.length
                        ? "Select an item to correct it."
                        : "Unknown answers remain visible. Sending for review does not publish this plan."}
                    </p>
                  </div>
                </div>
                {pending.length > 0 && (
                  <div className="issue-list">
                    {pending.map((x, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => update("step", x.step)}
                      >
                        {x.text}
                        <ArrowRight size={16} />
                      </button>
                    ))}
                  </div>
                )}
                {referenceSide(p) && <p>Google Street View · Side {referenceSide(p)} · Online reference only</p>}
                <div className="review-summary">
                  {[
                    [
                      "Location",
                      p.name +
                        " · " +
                        p.address +
                        ", " +
                        p.city +
                        " " +
                        p.region,
                      0,
                    ],
                    [
                      "Building",
                      [
                        p.occupancy || "Unknown occupancy",
                        p.floors ? p.floors + " floors" : "Unknown floors",
                        p.construction,
                      ].join(" · "),
                      1,
                    ],
                    [
                      "Access & water",
                      p.entrance || "Entrance not recorded",
                      2,
                    ],
                    [
                      "Systems & hazards",
                      systemKeys.filter((k) => p.systems[k].answer === "Yes")
                        .length +
                        " systems present · hazards " +
                        (p.hazardStatus || "unanswered"),
                      3,
                    ],
                    [
                      "Photos & sketch",
                      p.photos.filter((x) => x.side !== "Plan").length +
                        " exterior photos · " +
                        p.pins.length +
                        " sketch symbols",
                      4,
                    ],
                  ].map(([label, desc, i]) => (
                    <button
                      type="button"
                      key={String(label)}
                      onClick={() => update("step", Number(i))}
                    >
                      <div>
                        <b>{label}</b>
                        <small>{desc}</small>
                      </div>
                      <span>
                        Edit <ArrowRight size={15} />
                      </span>
                    </button>
                  ))}
                </div>
                {u.length > 0 && <div className="unknown-box">
                  <b>{u.length} unknown or missing details</b>
                  <p>
                    These do not mean “not present.” Reviewers and arriving
                    crews will see them.
                  </p>
                  <div className="tags">
                    {u.map(v => {
                      const detail = preplanDetailDestination(v);
                      return detail.photo && !canUpload ? <span key={v}>{v}</span> :
                        <button key={v} type="button" className="unknown-edit-link" onClick={() => {
                          setDraft(current => ({ ...current, detailTarget: v, data: { ...current.data, step: detail.step } }));
                          showError("");
                        }}><span>{v}</span><small>Edit · {detail.section}</small><ArrowRight size={14} /></button>;
                    })}
                  </div>
                </div>}
                <Field
                  label="Next review date"
                  help="Optional. Set this using your department’s policy; no interval is assumed."
                >
                  <input
                    type="date"
                    min={chicagoDate()}
                    value={p.reviewDue}
                    onChange={(e) => update("reviewDue", e.target.value)}
                  />
                </Field>
                <Field label="Additional field notes">
                  <textarea
                    value={p.notes}
                    onChange={(e) => update("notes", e.target.value)}
                    maxLength={4000}
                    rows={3}
                    placeholder="Follow-up needs or other verified observations"
                  />
                </Field>
              </>
            )}
          </fieldset>
          {error && (
            <div
              role="alert"
              className="form-error"
              tabIndex={-1}
              ref={errorBox}
            >
              {error}
              <button
                className="text-button"
                onClick={() => downloadJson(draft, "arrival-device-draft.json")}
              >
                Export device draft
              </button>
              {/newer version|already exists/i.test(error) && (
                <button
                  className="btn small"
                  onClick={() => void recoverCloud()}
                  disabled={busy}
                >
                  Export device draft & open latest cloud copy
                </button>
              )}
            </div>
          )}
          <footer className="editor-footer" data-review-step={step === 5 ? canPublish ? "publisher" : "editor" : undefined}>
            <button
              className="btn"
              disabled={busy || (photosOnly&&!localAvailable) || (!activeDetail && step === 0)}
              onClick={() => photosOnly?onClose():update("step", activeDetail ? 5 : Math.max(0, step - 1))}
            >
              <ArrowLeft size={16} /> {photosOnly?"Keep draft & exit":activeDetail ? "Back to review" : "Back"}
            </button>
            <span>
              {activeDetail ? "Saving a draft does not send it for review." : step === 4
                ? "Missing photos stay marked unknown."
                : step === 5
                  ? "Missing details stay marked unknown."
                  : "Progress is saved when you continue."}
            </span>
            {photosOnly ? (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => void save(true)}
              >
                {sketchOnly?"Save location & done":"Save photos & done"}
              </button>
            ) : step < 5 ? (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void next(Boolean(activeDetail))}
              >
                {busy ? "Saving…" : activeDetail ? "Save draft & return to review" : "Save & continue"}
                <ArrowRight size={17} />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || cloudSaved}
                  data-saved={cloudSaved || undefined}
                  onClick={() => void save()}
                  aria-live="polite"
                >
                  {cloudSaved ? <Check size={17} /> : <Save size={17} />}
                  {reviewAction === "saving" ? "Saving…" : cloudSaved ? "Draft saved" : "Save draft"}
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void submit()}
                >
                  {reviewAction === "sending" ? "Sending…" : "Send for review"}
                  <ArrowRight size={17} />
                </button>
                {canPublish && (
                  <button className="btn" type="button" disabled={busy} onClick={() => {
                    setAcknowledged(false);
                    publishDialog.current?.showModal();
                  }}>
                    <CheckCircle2 size={17} /> Publish
                  </button>
                )}
              </>
            )}
          </footer>
          {canPublish && step === 5 && (
            <dialog className="preplan-publish" ref={publishDialog} aria-labelledby="preplan-publish-title"
              onCancel={event => { if (busy) event.preventDefault(); }}>
              <h2 id="preplan-publish-title">{pending.length ? "Check entries before publishing" : "Publish this preplan?"}</h2>
              <strong>{p.name}</strong>
              <p>{[p.address, p.city, p.region].filter(Boolean).join(", ")}</p>
              {pending.length ? <>
                <p>Select an item to correct it. Unanswered questions can stay blank.</p>
                <div className="issue-list">
                  {pending.map(issue => <button type="button" key={issue.text} onClick={() => {
                    publishDialog.current?.close();
                    update("step", issue.step);
                  }}>{issue.text}<ArrowRight size={16} /></button>)}
                </div>
              </> : <>
                <p>This will make the working copy the approved arrival version for crews.</p>
                {u.length > 0 && <div className="unknown-box">
                  <b>Publishing with {u.length} unknown or missing {u.length === 1 ? "detail" : "details"}</b>
                  <p>{u.join(" · ")}</p>
                </div>}
                <label className="check-card">
                  <input type="checkbox" checked={acknowledged} disabled={busy}
                    onChange={event => setAcknowledged(event.target.checked)} />
                  <span><b>I reviewed this visit and any remaining unknowns.</b>
                    <small>Unknown details will stay marked unknown.</small></span>
                </label>
              </>}
              <div className="action-group">
                <button className="btn" type="button" disabled={busy} onClick={() => publishDialog.current?.close()}>
                  {pending.length ? "Back to review" : "Cancel"}
                </button>
                {!pending.length && <button className="btn primary" type="button" disabled={busy || !acknowledged}
                  onClick={() => void submit(true)}>{busy ? "Publishing…" : "Approve & publish"}</button>}
              </div>
            </dialog>
          )}
        </section>
        {!photosOnly && (
          <aside className="visit-sidebar">
            <StepHint>{hints[step]}</StepHint>
            <div className="visit-progress">
              <span className="eyebrow">THIS FIELD VISIT</span>
              <strong>
                {answered(p)}
                <small> / 12 essentials answered</small>
              </strong>
              <div className="progress-track">
                <span style={{ width: (answered(p) / 12) * 100 + "%" }} />
              </div>
              <p>
                Answers measure collection progress, not operational readiness.
              </p>
            </div>
            <div className="tip-note">
              <b>A call can interrupt the visit.</b>
              <p>
                Use Keep on this device &amp; exit to keep your answers here. Save to
                department &amp; exit also saves the working copy for authorized department users.
              </p>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => downloadJson(draft, "arrival-device-draft.json")}
              >
                Export draft <ArrowRight size={15} />
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
