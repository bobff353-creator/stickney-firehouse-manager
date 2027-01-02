"use client";
import PreplanImage from "./preplan-image";
import { reloadPortal } from "../../portal-reload";
import {getSupabaseBrowserClient} from "../../supabase-browser";
import { useUnsavedWork } from "../../use-unsaved-work";
import {useArrivalAccess} from "../access";
import { useCallback, useEffect, useState, useRef } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  Building2,
  Check,
  ClipboardCheck,
  FilePlus2,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquarePlus,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  TriangleAlert,
  WifiOff,
  X,
} from "lucide-react";
import {
  blankPlan,
  type PlanRecord,
  planSchema,
  answered,
  formatDate,
  chicagoDate,
} from "../lib/preplan";
import Editor, { type Draft } from "./editor";
import { request } from "../lib/client";
import QuickPreplan from "./quick-preplan";
import { preplanDetailDraft } from "../lib/edit-navigation";
import BuildingDetailEditor from "./building-details";
import { ObservationCapture, ObservationList } from "./observation";
import type { Observation, ObservationDraft } from "../lib/observations";
import {
  observationDrafts,
  removeObservationDraft,
} from "../lib/observation-device";
import RecordView from "./record";
import { useWorkspaceViewState } from "../../workspace-view-state";
import {remember} from "../lib/crew";
import PreplanDirectory from "./preplan-directory";
import type {ImportSummary,ImportEntity} from "../lib/imports";
import ImportTools,{HydrantLibrary,ImportedSource} from "./import-tools";
import Overview from './overview';
import HydrantIcon from './hydrant-icon';
import {initialOverview,type OverviewState} from '../lib/overview';
import {recordEditingDraft,draftProgressLabel,preplanReturn} from '../lib/usability';

import { Empty, Pill } from "./ui";
import {
  packets,
  removePacket,
  type Packet,
  downloadJson,
} from "../lib/device";
type User = { id: string; name: string } | null;
const nav = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "preplans", label: "Preplans", icon: Building2 },
  { key: "hydrants", label: "Hydrants", icon: HydrantIcon },
  { key: "observations", label: "Observations", icon: MessageSquarePlus },
  { key: "review", label: "Review queue", icon: ClipboardCheck },
  { key: "offline", label: "Offline library", icon: ArrowDownToLine },
];
export default function Workspace({ user, readOnly = false,inspectionPilot=false }: { user: User; readOnly?: boolean;inspectionPilot?:boolean }) {
  const access=useArrivalAccess();
  const canSetup = !readOnly && access.has("field_preplans.manage_settings");
  const canImport = canSetup && access.has("field_preplans.edit");
  const initialRoute=useRef(false);
  const [page, setPage] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("preplanView") === "setup" ? "setup" : typeof window !== "undefined" && new URLSearchParams(window.location.search).has("hydrant") ? "hydrants" : "preplans");
  const [overview,setOverview]=useState<OverviewState>(initialOverview);
  const [importBusy,setImportBusy]=useState(false);
  const [records, setRecords] = useState<PlanRecord[]>([]);
  const [sources,setSources]=useState<ImportSummary[]>([]),[sourceError,setSourceError]=useState(""),[sourcePreview,setSourcePreview]=useState<string|null>(null);
  const [loading, setLoading] = useState(!!user);
  const [loadError, setLoadError] = useState("");
  const [limited, setLimited] = useState(false);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [observationsLoadedAt, setObservationsLoadedAt] = useState<
    string | null
  >(null);
  const [observationQuery, setObservationQuery] = useState("");
  const [observationError, setObservationError] = useState("");
  const [observationLimited, setObservationLimited] = useState(false);
  const [capture, setCapture] = useState<ObservationDraft | null>(null);
  const [pendingObservations, setPendingObservations] = useState<
    ObservationDraft[]
  >([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [localDrafts, setLocalDrafts] = useState<Draft[]>([]);
  const [current, setCurrent] = useState<PlanRecord | null>(null);
  const [reviewMode, setReviewMode] = useState(false);
  const [query, setQuery] = useState("");
  const [hydrantSelection, setHydrantSelection] = useState<{ ownerId: string; ids: string[] } | null>(null);
  const hydrantWorkList = user && hydrantSelection?.ownerId === user.id ? hydrantSelection.ids : [];
  function changeHydrantWorkList(id: string) {
    if (!user) return;
    const ownerId = user.id;
    setHydrantSelection(previous => {
      const ids = previous?.ownerId === ownerId ? previous.ids : [];
      return { ownerId, ids: ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id] };
    });
  }
  const [filter, setFilter] = useWorkspaceViewState("preplans-list-status", "all");
  const [offlinePackets, setOfflinePackets] = useState<Packet[]>([]);
  useEffect(()=>{if(sourcePreview){const panel=document.getElementById("arrival-source-preview");panel?.focus({preventScroll:true});panel?.scrollIntoView({block:"start"});}},[sourcePreview]);
  const [toast, setToast] = useState("");
  const [, setMobileNav] = useState(false);
  const [, setOnline] = useState(true);
  const [dark, setDark] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  useUnsavedWork(Boolean(draft||capture),importBusy);
  const prefix = "stickney-arrival-draft-" + (user?.id || "guest") + "-";
  const [missingPlan,setMissingPlan]=useState(false);
  useEffect(()=>{
    if(initialRoute.current||loading||loadError)return;
    initialRoute.current=true;
    const id=new URLSearchParams(window.location.search).get('preplan');
    if(!id)return;
    const record=records.find(row=>row.id===id);
    if(record)setCurrent(record);
    else setMissingPlan(true);
  },[records,loading,loadError]);
  useEffect(()=>{if(current&&user&&current.id!=="example")remember(user.id,current.id)},[current,user]);
  const notify = useCallback((s: string) => {
    setToast(s);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 8000);
    return () => clearTimeout(t);
  }, [toast]);
  const refreshDrafts = useCallback(() => {
    try {
      const values: Draft[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix)) {
          try {
            const v = JSON.parse(localStorage.getItem(k) || "null");
            if (
              v?.id &&
              planSchema.safeParse(v.data).success &&
              (v.revision === null || Number.isSafeInteger(v.revision))
            )
              values.push(v);
          } catch {}
        }
      }
      setLocalDrafts(values);
    } catch {
      setDeviceError(
        "Device drafts are unavailable in this browser. Use cloud Save or Export draft.",
      );
    }
  }, [prefix]);
  const refreshObservationDrafts = useCallback(() => {
    if (user)
      observationDrafts(user.id)
        .then(setPendingObservations)
        .catch(() =>
          setDeviceError(
            "Observation drafts could not be read from this device.",
          ),
        );
  }, [user]);
  const loadObservations = useCallback(async () => {
    if (!user) return;
    try {
      const result = await request<{
        observations: Observation[];
        limited: boolean;
      }>("/api/arrival/observations");
      setObservations(result.observations);
      setObservationLimited(result.limited);
      setObservationError("");
      setObservationsLoadedAt(new Date().toISOString());
    } catch (e) {
      setObservationError((e as Error).message);
    }
  }, [user]);
  useEffect(() => {
    void loadObservations();
    refreshObservationDrafts();
  }, [loadObservations, refreshObservationDrafts]);
  function addObservation(plan?: PlanRecord) {
    if(!access.has("field_preplans.edit")){notify("Your account has read-only preplan access.");return;}
    if (!user) {
      reloadPortal("field-preplans");
      return;
    }
    const id = crypto.randomUUID();
    setCapture({
      id,
      owner: user.id,
      data: {
        id,
        planId: plan && plan.id !== "example" ? plan.id : null,
        address: plan ? (plan.published||plan.working).address : "",
        text: "",
        priority: "note",
      },
      photo: null,
      modifiedAt: Date.now(),
    });
    setMobileNav(false);
  }
  function observationSaved(o: Observation) {
    setObservationsLoadedAt(new Date().toISOString());
    setObservations((prev) =>
      [o, ...prev.filter((x) => x.id !== o.id)].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    );
    setCapture(null);
    refreshObservationDrafts();
    notify(
      o.priority === "crew-alert"
        ? "Crew alert saved as a field observation."
        : "Observation saved. The approved preplan is unchanged.",
    );
  }
  function closeEditor(savedRecord?:PlanRecord) {
    setDraft(null);
    setCurrent(savedRecord||null);
    if(savedRecord){setPage('preplans');setReviewMode(savedRecord.status!=='published');notify('Working copy saved to the department. Review and send it when ready; approval is separate.');}
    else {setPage('preplans');notify('Draft kept on this device. Choose Resume under Saved on this device to continue.');}
    refreshDrafts();
  }
  function submitted(r: PlanRecord) {
    merge(r);
    setDraft(null);
    const published = r.status === "published";
    setPage(published ? "preplans" : "review");
    setReviewMode(!published);
    refreshDrafts();
    notify(published ? "Approved arrival version published." : "Working copy sent for review. It is not published yet.");
  }
  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError("");
    try {
      const [result,sourceResult] = await Promise.all([request<{ plans: PlanRecord[]; limited?: boolean }>("/api/arrival/plans"),request<{records:ImportSummary[]}>("/api/arrival/imports").then(value=>({value,error:false})).catch(()=>({value:null,error:true}))]);
      setRecords(result.plans);
      if(sourceResult.value){setSources(sourceResult.value.records);setSourceError("");}else{setSourceError("Saved preplans loaded, but imported addresses could not be refreshed.");}
      setLimited(!!result.limited);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [user]);
  useEffect(() => {
    void load();
    refreshDrafts();
    try {
      setDark(localStorage.getItem("stickney-arrival-theme") === "dark");
    } catch {}
    if ("serviceWorker" in navigator)
      navigator.serviceWorker
        .register("/sw.js")
        .catch(() =>
          setDeviceError(
            "Offline page installation failed. Retry online before relying on offline access.",
          ),
        );
    const change = () => setOnline(navigator.onLine);
    change();
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, [load, refreshDrafts]);
  useEffect(() => {
    document.querySelector<HTMLElement>(".arrival-app")?.setAttribute("data-theme",dark ? "dark" : "light");
    try {
      localStorage.setItem("stickney-arrival-theme", dark ? "dark" : "light");
    } catch {}
  }, [dark]);
  useEffect(() => {
    if (page === "offline" && user)
      packets(user.id)
        .then(setOfflinePackets)
        .catch(() => setDeviceError("Device storage could not be opened."));
  }, [page, user]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNav(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  function navigate(key: string) {
    if ((key === "setup" && !canSetup) || (key === "imports" && !canImport)) return;
    if(importBusy){notify("The data import is running. Wait for the result before leaving this screen.");return;}
    if (draft) { notify("Save or keep this draft and exit before opening another workspace section."); setMobileNav(false); return; }
    const url = new URL(window.location.href);
    const setupOpen = url.searchParams.get("preplanView") === "setup";
    if (setupOpen !== (key === "setup")) {
      if (key === "setup") url.searchParams.set("preplanView", "setup");
      else url.searchParams.delete("preplanView");
      window.history.replaceState(window.history.state, "", url);
    }
    setPage(key);
    setCurrent(null);
    setMobileNav(false);
    setQuery("");
    setFilter("all");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function merge(r: PlanRecord) {
    setDraft((d) =>
      d?.id === r.id
        ? { ...d, id: r.id, revision: r.revision, data: r.working }
        : d,
    );
    setRecords((prev) => [r, ...prev.filter((x) => x.id !== r.id)]);
    setCurrent(r);
  }
  function start(address = "", local?: Draft) {
    if(!access.has("field_preplans.edit")){notify("Your account has read-only preplan access.");return;}
    if (draft) { notify("Save or keep your current draft and exit before starting another preplan."); setMobileNav(false); return; }
    if (!user) {
      reloadPortal("field-preplans");
      return;
    }
    setCurrent(null);
    setDraft(local ? preplanDetailDraft(local, "Roof outline") : {
      id: crypto.randomUUID(),
      revision: null,
      kind: address ? "full" : "quick",
      ...(address ? { detailTarget: "Roof outline" as const } : {}),
      data: { ...blankPlan(), scope: "quick", ...(address ? {address, name: address, city: "Stickney", region: "IL"} : {}) },
    });
    setMobileNav(false);
  }
  function edit(r: PlanRecord) {
    if(!access.has("field_preplans.edit")){notify("Your account has read-only preplan access.");return;}
    const local = localDrafts.find((x) => x.id === r.id);
    setDraft(recordEditingDraft(r,local));
    setCurrent(null);
  }
  function editDetail(r:PlanRecord,label:string){
    if(!access.has('field_preplans.edit')){notify('Your account has read-only preplan access.');return;}
    const local=localDrafts.find(d=>d.id===r.id);
    const next=recordEditingDraft(r,local,label);
    if(["Add location","Side A","Take photo","Photos & plans"].includes(label)||label.endsWith("-side photo"))next.kind="photos";
    setDraft(next);setCurrent(null);
    if(local)notify('Your saved device draft was restored. Save to department when you are ready.');
  }
  function open(r: PlanRecord, review = false) {
    void loadObservations();
    setCurrent(r);
    setReviewMode(review);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function buildingDetails(r: PlanRecord, section?: "outline") {
    if(!access.has("field_preplans.edit")){notify("Your account has read-only preplan access.");return;}
    const local = localDrafts.find((x) => x.id === r.id);
    setDraft({
      id: r.id,
      revision: local?.revision ?? r.revision,
      data: local?.data || structuredClone(r.working),
      kind: "details",
      section,
    });
    setCurrent(null);
  }
  function openPhotoTools(r: PlanRecord) {
    if(!access.has("field_preplans.edit")){notify("Your account has read-only preplan access.");return;}
    setDraft({
      ...recordEditingDraft(r,localDrafts.find(d=>d.id===r.id),"Photos & plans"),
      kind: "photos",
    });
    setCurrent(null);
  }
  const visible = records.filter(
    (r) =>
      (page !== "review" || r.status === "review") &&
      (page === "review" || filter === "all" ||
        (filter === "published"
          ? !!r.published
          : filter === "due"
            ? !!r.published?.reviewDue && r.published.reviewDue <= chicagoDate()
            : r.status === filter)) &&
      (!query ||
        [r.name, r.address, r.working.city, r.working.occupancy]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  async function clearLocal() {
    localStorage.removeItem("stickney-arrival-owner");
    try {
      const saved = await packets(user?.id || "");
      for (const p of saved) await removePacket(p.id);
      for (const o of await observationDrafts(user?.id || ""))
        await removeObservationDraft(o.id);
      setPendingObservations([]);
      for (const d of localDrafts) localStorage.removeItem(prefix + d.id);
      const hydrantPrefix="arrival-hydrant-activity-"+(user?.id||"")+"-";for(const key of Object.keys(localStorage))if(key.startsWith(hydrantPrefix))localStorage.removeItem(key);
      setLocalDrafts([]);
      setOfflinePackets([]);
      notify(
        "Device drafts and offline packets cleared. Cloud records are unchanged.",
      );
      return true;
    } catch {
      notify("Device storage could not be cleared. Try again.");
      return false;
    }
  }
  async function signout() {
    if (!(await clearLocal())) return;
    const response=await fetch("/api/auth/pin",{method:"DELETE"});if(!response.ok){notify("Sign-out could not be confirmed. Use the portal sign-out control.");return;}
    await getSupabaseBrowserClient().auth.signOut({scope:"local"});
    reloadPortal("portal");
  }
  async function openImported(source:ImportSummary){
    try{const response=await request<{source:ImportEntity}>("/api/arrival/imports/"+encodeURIComponent(source.id));const p=response.source;if(p.kind!=="queue"||!access.has("field_preplans.edit")){setSourcePreview(source.id);return;}const id="plan-"+source.id,existing=records.find(r=>r.id===id);if(existing){open(existing);return;}const local=localDrafts.find(d=>d.id===id);if(local){setDraft(preplanDetailDraft(local,"Roof outline"));return;}setDraft({id,revision:null,kind:"full",detailTarget:"Roof outline",data:{...blankPlan(),name:p.name,address:p.address,scope:"quick",imported:{recordId:p.id,sources:["Imported address"],importedAt:new Date().toISOString(),linkedHydrantIds:[]}}});}catch(e){notify((e as Error).message);}
  }
  const DraftEditor =
    draft?.kind === "details"
      ? BuildingDetailEditor
      : draft?.kind === "photos" || draft?.kind === "full"
        ? Editor
        : QuickPreplan;
  return (
    <div className={"app-shell " + (draft ? "editing" : "")}>
      <a className="skip-link" href="#main">
        Skip to workspace
      </a>
      <div className="app-content" inert={!!capture}>
        {!current && <header className="sfm-header">
          <button className="sfm-brand" disabled={!!draft||importBusy} onClick={()=>navigate("preplans")}><PreplanImage src="/stickney-fd-patch.png" alt="" width={58} height={58} /><span><strong>Stickney</strong><small>Firehouse Manager</small></span></button>
          <nav className="sfm-main-nav" aria-label="Preplan navigation">
            <button className={page==="overview"&&!current?"active":""} disabled={!!draft||importBusy} onClick={()=>navigate("overview")}><MapPin size={18}/>Map</button>
            <button className={(page==="preplans"||page==="review"||!!current)?"active":""} disabled={!!draft||importBusy} onClick={()=>navigate("preplans")}><Building2 size={18}/>Preplans</button>
            <button className={page==="hydrants"?"active":""} disabled={!!draft||importBusy} onClick={()=>navigate("hydrants")}><HydrantIcon size={18}/>Hydrants</button>
            {inspectionPilot&&<a className="btn" target="_blank" rel="noopener noreferrer" href="/?display=portal&page=fire-inspections"><ClipboardCheck size={18}/>Inspections ↗</a>}
          </nav>
          <button className="sfm-admin" disabled={!!draft||importBusy} onClick={()=>navigate("settings")}><Settings size={18}/><span>Tools</span></button>
        </header>}
        {!draft&&!current&&["settings","observations","offline","imports","setup"].includes(page)&&<nav className="sfm-secondary-nav" aria-label="Preplan tools">{[...nav.filter(n=>["observations","offline","review"].includes(n.key)),{key:"setup",label:"Preplan setup",icon:Settings},...(canImport?[{key:"imports",label:"Data & imports",icon:FolderOpen}]:[])].map(n=><button className="btn" key={n.key} aria-pressed={page===n.key} disabled={importBusy} onClick={()=>navigate(n.key)}><n.icon size={18}/>{n.label}</button>)}</nav>}
        <main id="main" className={draft ? "main editor-main" : "main"}>
          {missingPlan&&!draft&&!current&&<div role="alert" className="panel">The linked preplan is unavailable. Check the address and your access before choosing a different building. <button className="btn" onClick={()=>{setMissingPlan(false);navigate('preplans');}}>Browse preplans</button></div>}
          {draft ? (
            <DraftEditor
              key={draft.id}
              initial={draft}
              storageKey={prefix + draft.id}
              onSaved={merge}
              onClose={closeEditor}
              onSubmitted={submitted}
              onPhotos={openPhotoTools}
              onEditDetails={(currentDraft: Draft, label: string) => {
                if (!access.has("field_preplans.edit")) { notify("Your account has read-only preplan access."); return; }
                setDraft(preplanDetailDraft(currentDraft, label));
              }}
            />
          ) : current ? (
            <RecordView
              key={current.id + (reviewMode ? "-review" : "-brief")}
              inspectionPilot={inspectionPilot&&!!current.working.imported?.recordId&&current.working.imported.recordId==="native-"+current.id}
              record={current}
              userId={user?.id || null}
              review={reviewMode}
              backLabel={preplanReturn(page).label}
              onBack={() => {
                setCurrent(null);
                setPage(preplanReturn(page).page);
              }}
              onReviewCopy={()=>open(current,true)}
              onEdit={edit}
              onEditDetails={editDetail}
              onDetails={buildingDetails}
              onFootprint={() => buildingDetails(current, "outline")}
              onObserve={() => addObservation(current)}
              onObservationUpdate={observationSaved}
              observationsLoadedAt={observationsLoadedAt}
              onUpdate={(r) => {
                merge(r);
                setReviewMode(r.status === "review");
              }}
              onToast={notify}
            />
          ) : (
            <>
              {!user && (
                <div className="signin-banner">
                  <ShieldCheck size={20} />
                  <span>
                    <b>Your workspace is private.</b> Sign in to create and save
                    preplans. You can explore the fictional example now.
                  </span>
                  <a
                    className="btn primary small"
                    href="/signin-with-chatgpt?return_to=%2F"
                    target="_top"
                  >
                    Sign in
                  </a>
                </div>
              )}
              {limited && (
                <div className="review-notice warning">
                  Showing the latest 1,000 cloud records. Counts, search and
                  export cover those loaded records; older records are retained
                  in the cloud. This pilot needs pagination before a larger
                  department rollout.
                </div>
              )}
              {loadError && (
                <div className="form-error" role="alert">
                  {loadError}
                  <button className="text-button" onClick={() => void load()}>
                    <RefreshCw size={15} />
                    Retry cloud connection
                  </button>
                </div>
              )}
              {deviceError && (
                <div className="review-notice warning">
                  <TriangleAlert size={18} />
                  {deviceError}
                </div>
              )}
              {page === "hydrants" && user && <HydrantLibrary initialId={typeof window!=="undefined"?new URLSearchParams(window.location.search).get("hydrant"):null} key={user.id} plans={records} onPlan={r=>open(r)} ownerId={user.id} workList={hydrantWorkList} onToggleWorkList={changeHydrantWorkList}/>}
              {page === "imports" && user && canImport && <ImportTools onImported={load} onBusyChange={setImportBusy} onOpen={async id=>{try {const r=await request<{plan:PlanRecord}>("/api/arrival/plans/"+id);merge(r.plan);open(r.plan);}catch(e){notify((e as Error).message);}}} onStart={(v,id)=>{const planId="plan-"+id;const found=records.find(r=>r.id===planId);if(found){edit(found);return;}setDraft({id:planId,revision:null,kind:"quick",data:{...blankPlan(),scope:"quick",...v,imported:{recordId:id,sources:["Imported address"],importedAt:new Date().toISOString(),linkedHydrantIds:[]}}});}}/>}
              {(page === "observations" || page === "review") && (
                <section className="panel observations-workspace">
                  <div className="panel-title">
                    <div>
                      <span className="eyebrow">
                        FIELD NOTES · SEPARATE FROM THE APPROVED PLAN
                      </span>
                      <h2>
                        {page === "review"
                          ? "Observations to review"
                          : "Observations"}
                      </h2>
                      <p>
                        Capture what you notice. Check it later without
                        repeating the quick preplan.
                      </p>
                    </div>
                    {access.has('field_preplans.edit')&&<button
                      className="btn primary"
                      onClick={() => addObservation()}
                    >
                      <MessageSquarePlus size={17} />
                      Add observation
                    </button>}
                  </div>
                  {pendingObservations.length > 0 && (
                    <div className="pending-observations">
                      <h3>Kept on this device · not yet saved online</h3>
                      {pendingObservations.map((d) => (
                        <div className="draft-row" key={d.id}>
                          <div>
                            <b>
                              {d.data.address ||
                                records.find((r) => r.id === d.data.planId)
                                  ?.name ||
                                "Selected building"}
                            </b>
                            <small>
                              {d.data.text.slice(0, 120) ||
                                "Photo observation draft"}
                              {d.photo ? " · photo kept" : ""}
                            </small>
                          </div>
                          <button
                            className="btn small"
                            onClick={() => setCapture(d)}
                          >
                            Resume note
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {observationError ? (
                    <div role="alert" className="form-error">
                      {observationError}
                      <button
                        className="text-button"
                        onClick={() => void loadObservations()}
                      >
                        Retry loading observations
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="observation-search">
                        <label className="search-field">
                          <Search size={17} />
                          <input
                            aria-label="Search field observations"
                            type="search"
                            placeholder="Find an address or observation"
                            value={observationQuery}
                            onChange={(e) =>
                              setObservationQuery(e.target.value)
                            }
                          />
                        </label>
                        <button
                          className="btn small"
                          onClick={() => void loadObservations()}
                        >
                          Refresh notes
                        </button>
                      </div>
                      <ObservationList
                        observations={observations.filter(
                          (o) =>
                            (page !== "review" || o.state === "unreviewed") &&
                            [o.address, o.text]
                              .join(" ")
                              .toLowerCase()
                              .includes(observationQuery.toLowerCase()),
                        )}
                        review
                        onUpdate={observationSaved}
                        onOpenBuilding={(id) => {
                          const r = records.find((r) => r.id === id);
                          if (r) open(r);
                          else
                            notify(
                              "This building is not in the loaded list. Refresh the preplans.",
                            );
                        }}
                      />
                      {!observations.some(
                        (o) => page !== "review" || o.state === "unreviewed",
                      ) && (
                        <p className="empty-note">
                          {page === "review"
                            ? "No unreviewed observations loaded."
                            : "Nothing recorded yet. A building or address and a short note are enough."}
                        </p>
                      )}
                    </>
                  )}
                  {observationLimited && (
                    <p className="field-help">
                      Latest 200 observations shown. Older observations remain
                      saved in the cloud.
                    </p>
                  )}
                </section>
              )}
              {page === "overview" && <>
                <header className="page-heading with-action"><div><h1>Maps & preplans</h1><p>Find a building, open its preplan, then read or update its details.</p></div><div className="action-group"><button className="btn" onClick={()=>navigate('preplans')}>{access.has('field_preplans.edit')?'Find or edit a preplan':'Find a preplan'}</button>{access.has('field_preplans.edit')&&<button className="btn primary" onClick={()=>start()}><Plus size={18}/>Add preplan</button>}</div></header>
                <Overview records={records} loading={loading} signedIn={!!user} ownerId={user?.id||""} state={overview} onChange={setOverview} onOpen={r=>open(r)} onObserve={addObservation} workList={hydrantWorkList} onToggleWorkList={user ? changeHydrantWorkList : undefined}/>
                {localDrafts.length>0&&<div className="resume-strip"><span>{localDrafts.length} saved device {localDrafts.length===1?"draft":"drafts"}</span><button className="btn small" onClick={()=>navigate("preplans")}>Resume draft</button></div>}
              </>}
              {page==="preplans"&&<>
                {localDrafts.length>0&&<section className="panel device-drafts"><div className="panel-title"><h2>Saved on this device</h2><Pill>{localDrafts.length} drafts</Pill></div>{localDrafts.map(d=><div className="draft-row" key={d.id}><FilePlus2 size={20}/><div><b>{d.data.name||"Untitled field visit"}</b><small>{d.data.address||"Address not entered"} · {draftProgressLabel(d)}</small></div><button className="btn small" disabled={!access.has("field_preplans.edit")} onClick={()=>setDraft(d)}>Resume</button><button className="icon-button" aria-label={"Export draft "+(d.data.name||"Untitled")} onClick={()=>downloadJson(d,"stickney-preplan-draft.json")}><ArrowDownToLine size={17}/></button></div>)}</section>}
                <PreplanDirectory records={records} sources={sources} sourceError={sourceError || loadError} loading={loading} userId={user?.id||""} canEdit={access.has("field_preplans.edit")} query={query} onQuery={setQuery} onOpen={r=>open(r)} onEdit={edit} onRoof={r=>editDetail(r,"Roof outline")} onSource={source=>void openImported(source)} onNew={()=>start()} drafts={localDrafts} onHousing={limited ? undefined : start} onReview={()=>navigate("review")} onRefresh={()=>void load()}/>{sourcePreview&&<section id="arrival-source-preview" tabIndex={-1} className="panel"><button className="btn" onClick={()=>setSourcePreview(null)}>Close source details</button><ImportedSource recordId={sourcePreview}/></section>}
              </>}
              {page==="review"&&<><header className="page-heading with-action"><h1>Review queue</h1><button className="btn" onClick={()=>navigate("preplans")}>Back to preplans</button></header><section className="panel"><p>Review submitted working copies before publishing. Published arrival versions stay available while changes are being reviewed.</p><label className="search-field"><Search size={18}/><input type="search" aria-label="Search review queue" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a submitted preplan"/></label>{loading?<p role="status">Loading preplans…</p>:visible.length?<div className="plan-rows">{visible.map(r=><PlanRow key={r.id} record={r} onClick={()=>open(r,true)}/>)}</div>:<Empty title="Nothing waiting for review">Submitted preplans appear here.</Empty>}</section></>}
              {page === "offline" && (
                <>
                  <header className="page-heading">
                    <div className="eyebrow">
                      READY WHEN THE CONNECTION ISN’T
                    </div>
                    <h1>Offline library</h1>
                    <p>
                      Deliberately downloaded, published arrival packets on this
                      device.
                    </p>
                  </header>
                  <div className="offline-intro">
                    <WifiOff size={26} />
                    <div>
                      <h2>Published text and exterior photos.</h2>
                      <p>
                        Download a published preplan from its arrival brief
                        while online. Packets keep their revision and download
                        timestamp. CAD, maps, PDFs and live service status are
                        not available offline. Device packets stay until you
                        clear them or sign out here.
                      </p>
                      <a className="btn" href="/arrival-offline/index.html">
                        Open offline reader
                        <ArrowRight size={16} />
                      </a>
                    </div>
                  </div>
                  {offlinePackets.length ? (
                    <section className="panel">
                      {offlinePackets.map((packet) => (
                        <div className="draft-row" key={packet.id}>
                          <Building2 size={22} />
                          <div>
                            <b>{packet.record.name}</b>
                            <small>
                              Published revision{" "}
                              {packet.record.publishedRevision} · saved{" "}
                              {formatDate(packet.savedAt)}
                              {records.find((x) => x.id === packet.id)
                                ?.publishedRevision !==
                              packet.record.publishedRevision
                                ? " · check for newer publication"
                                : ""}
                            </small>
                          </div>
                          <a
                            className="btn small"
                            href={"/arrival-offline/index.html#" + packet.id}
                          >
                            Read packet
                          </a>
                          <button
                            className="icon-button"
                            aria-label={
                              "Remove device packet " + packet.record.name
                            }
                            onClick={async () => {
                              try {
                                await removePacket(packet.id);
                                setOfflinePackets((prev) =>
                                  prev.filter((x) => x.id !== packet.id),
                                );
                                notify(
                                  "Device packet removed. Cloud preplan kept.",
                                );
                              } catch {
                                notify("Could not remove the device packet.");
                              }
                            }}
                          >
                            <X size={17} />
                          </button>
                        </div>
                      ))}
                    </section>
                  ) : (
                    <section className="panel">
                      <Empty
                        title="No packets downloaded yet"
                        action={
                          <button
                            className="btn primary"
                            onClick={() => navigate("preplans")}
                          >
                            Choose a published preplan
                            <ArrowRight size={17} />
                          </button>
                        }
                      >
                        Open a published arrival brief and choose Save published
                        plan offline. Drafts never become offline arrival
                        packets.
                      </Empty>
                    </section>
                  )}
                </>
              )}
              {page === "setup" && <section className="panel">
                <h1>{canSetup ? "Preplans setup" : "Setup access is required"}</h1>
                <div className="action-group">
                  {canImport && <button className="btn" onClick={() => navigate("imports")}>Data &amp; imports</button>}
                  {canSetup && <button className="btn" disabled={!records.length} onClick={() => downloadJson({ exportedAt: new Date().toISOString(), plans: records }, "arrival-workspace-export.json")}>Export loaded workspace</button>}
                  <button className="btn" onClick={() => navigate("overview")}>Back to preplans</button>
                </div>
              </section>}
              {page === "settings" && (
                <>
                  <header className="page-heading"><h1>Settings</h1></header>
                  <section className="panel"><div className="action-group"><button className="btn" onClick={()=>setDark(!dark)}>{dark?<Sun size={17}/>:<Moon size={17}/>} {dark?"Light appearance":"Dark appearance"}</button></div></section>
                  <div className="detail-grid">
                    <section className="panel">
                      <h2>Device storage</h2>
                      <p>
                        Clear device drafts and downloaded arrival packets from
                        this browser. Cloud records remain saved.
                      </p>
                      <button className="btn" onClick={() => void clearLocal()}>
                        Clear device drafts & packets
                      </button>
                    </section>
                    <section className="panel">
                      <h2>Sign-in</h2>
                      <p>
                        {user
                          ? "Sign out clears this browser’s draft and offline packet copies through this app."
                          : "Sign in with ChatGPT to save records and upload private photos."}
                      </p>
                      {user ? (
                        <button className="btn" onClick={() => void signout()}>
                          <LogOut size={16} /> Clear device copies & sign out
                        </button>
                      ) : (
                        <a
                          className="btn primary"
                          href="/signin-with-chatgpt?return_to=%2F"
                          target="_top"
                        >
                          Sign in with ChatGPT
                        </a>
                      )}
                    </section>
                  </div>
                </>
              )}
            </>
          )}
        </main>

      </div>
      {capture && (
        <ObservationCapture
          key={capture.id}
          initial={capture}
          records={records}
          onClose={() => {
            setCapture(null);
            refreshObservationDrafts();
          }}
          onSaved={observationSaved}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={19} />
          <span>{toast}</span>
          <button
            className="icon-button"
            aria-label="Dismiss message"
            onClick={() => setToast("")}
          >
            <X size={17} />
          </button>
        </div>
      )}
    </div>
  );
}
function PlanRow({
  record: r,
  onClick,
}: {
  record: PlanRecord;
  onClick: () => void;
}) {
  return (
    <button className="plan-row" onClick={onClick}>
      <span
        className={"plan-icon " + (r.status === "published" ? "green" : "")}
      >
        <Building2 size={23} />
      </span>
      <div className="plan-info">
        <b>{r.name}</b>
        <small>
          {r.address} · {r.working.city}
        </small>
      </div>
      <div className="plan-row-meta">
        <Pill
          tone={
            r.status === "published"
              ? "green"
              : r.status === "review"
                ? "blue"
                : "orange"
          }
        >
          {r.status === "published"
            ? "Published"
            : r.status === "review"
              ? "In review"
              : "Working draft"}
        </Pill>
        <small>
          {r.status === "draft"
            ? r.working.scope === "quick"
              ? "Quick preplan · working copy"
              : answered(r.working) + "/12 details answered"
            : "Saved " + formatDate(r.updatedAt)}
        </small>
        {r.published && r.status !== "published" && (
          <small>Previous arrival version kept</small>
        )}
      </div>
      <ArrowRight size={18} />
    </button>
  );
}
