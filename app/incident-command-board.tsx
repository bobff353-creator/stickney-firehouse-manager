"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import PublishedBrief from "./arrival/ui/published-brief";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type SetStateAction } from "react";
import CommandReviewTools,{SavedCommandEvidence} from './command-review-tools';
import PositionEditor from "./incident-command-position";
import ConfirmDialog from "./confirm-dialog";
import MaydayEditor, { IncidentNote, ResolveMayday } from "./incident-mayday-details";
import { formatEmployeeName } from "./employee-names";
import styles from "./incident-command-board.module.css";
import { canDraftCommand, commandDraftKey, commandDraftReview, commandDraftSummary, commandSaveConfirmed, parseCommandDraft, type CommandDraft } from "./incident-command-recovery";
import { parseSavedTime, savedTimeLabel } from "./workflow-status";
import { changeCommandEditor, commandEditorDirty, reconcileCommandEditors, reviewCommandEditor, type CommandEditors, type RehabSector } from "./incident-command-editors";
import { confirmLeavingWork, useUnsavedWork } from "./use-unsaved-work";
import {
  positionList, positionLabel, positionAssignee, type CommandPosition,
  availableForRit, availableChief, chiefDuty, idleOnScene, incidentRoster, inRit, ritConflicts, type ChiefSector,
  emptyIncidentCommandState,
  searchPhases,
  supportResources,
  supportStatuses,
  tacticalAssignments,
  validateWriteInAssignment,
  writeInAssignmentLimit,
  assignmentElapsed, withAssignmentStarts,
  freeIncidentUnit,
  tacticalLevels,
  type CommandAction,
  type IncidentCommandState,
  type SearchPhase,
  type SearchStatus,
  type TacticalHazard,
  type AssignmentChoice,
  type TacticalAssignment,
} from "./incident-command-state";

function historyTime(value: string) {
  return parseSavedTime(value)?.toLocaleString("en-US", { timeZone: "America/Chicago", timeZoneName: "short" }) ?? "Time unavailable";
}

type Incident = {
  incidentId: string;
  reportNumber: string;
  callType: string;
  address: string;
  city: string;
  dispatchedAt: string;
  source: string;
  receivedAt: string;
};
type Personnel = { id: string; name: string; rank: string };
type Preplan = {
  id: string;
  businessName?: string;
  address?: string;
  floorCount?: number | null;
  construction?: string;
  status?: string;
  updatedAt?: string;
  match?: { method: string; distanceFeet: number };
};
type AuditEvent = { incidentNote?:string; firefighterNames?:string; maydayNotes?:string; transported?:string; id: string; revision: number; eventType: string; summary: string; actor: string; createdAt: string };
type BoardData = {
  departmentId: string;
  draftScope: string;
  selectedIncident: string;
  activeCalls: Pick<Incident, "incidentId" | "reportNumber" | "address" | "city" | "callType">[];
  incident: Incident | null;
  preplan: Preplan | null;
  personnel: Personnel[];
  cadUnits: string[];
  state: IncidentCommandState | null;
  events: AuditEvent[];
  canManage: boolean;
  connection: { status: string; label: string; stale: boolean; lastUpdatedAt: string | null };
  generatedAt: string;
  error?: string;
};
type ConfirmState =
  | { kind: "mayday"; scope:string; revision:number }
  | { kind: "search"; level: string; phase: SearchPhase; scope: string; revision: number }
  | { kind: "call-par"; scope: string; revision: number }
  | { kind: "end-call" | "reset-par"; scope: string; revision: number }
  | null;
type AssignmentDraft = {
  unitId: string;
  assignment: AssignmentChoice;
  customAssignment: string;
  status: IncidentCommandState["units"][string]["status"];
  floor: string;
  side: IncidentCommandState["units"][string]["side"];
  crewStrength: number | null;
  crewNames: string;
};
type BuildingSide = Exclude<AssignmentDraft["side"], "">;
type HazardStatusDraft = {
  original: TacticalHazard;
  scope: string;
  hazardId: string;
  status: TacticalHazard["status"];
  mitigationNote: string;
};
type MutationResponse = { ok?: boolean; state?: IncidentCommandState; event?: AuditEvent; error?: string; incidentId?: string; requestId?: string; savedRevision?: number; replayed?: boolean };

const hazardOptions = ["Collapse", "Electrical", "Hazardous material", "Hole / opening", "Propane / gas", "Solar panels", "Structural damage", "Utilities"];

const sentence = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const formatTime = (value?: string | null) => savedTimeLabel(value, "—");

function AddRitUnit({ units, onAdd }: { units: string[]; onAdd: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" ref={addButton} aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? "Cancel" : "+ Add unit"}
    </button>
    {open && (units.length ? <label>Unit in staging
      <select value="" onChange={event => {
        const id = event.target.value;
        if (!units.includes(id)) return;
        onAdd(id);
        setOpen(false);
        addButton.current?.focus({preventScroll:true});
      }}>
        <option value="" disabled>Select a staged unit</option>
        {units.map(id => <option key={id} value={id}>{id}</option>)}
      </select>
    </label> : <span role="status">No additional units in staging.</span>)}
  </>;
}

// Keep taps and normal scrolling native. Only a deliberate hold starts a touch drag.
function useUnitTouchDrag(board: React.RefObject<HTMLElement | null>, scope:string, disabled:boolean,
  revision:number | undefined, place:(id:string,target:HTMLElement)=>void) {
  const drop = useEffectEvent(place);
  useEffect(()=>{
    const root=board.current;
    if (!root || disabled || !scope) return;
    let pending: { source:HTMLElement; unit:string; x:number; y:number; id:number } | undefined;
    let timer:number | undefined;
    let badge:HTMLElement | undefined;
    let target:HTMLElement | undefined;
    function cancel() {
      window.clearTimeout(timer);
      pending=undefined;
      badge?.remove();
      badge=undefined;
      target?.removeAttribute("data-drop-target");
      target=undefined;
    }
    function start(event:TouchEvent) {
      cancel();
      if (event.touches.length!==1 || !(event.target instanceof Element)) return;
      const source=event.target.closest<HTMLElement>('[data-drag-unit][draggable="true"]');
      if (!source?.dataset.dragUnit) return;
      const point=event.touches[0];
      pending={source,unit:source.dataset.dragUnit,x:point.clientX,y:point.clientY,id:point.identifier};
      timer=window.setTimeout(()=>{
        if (!pending || !pending.source.isConnected) return cancel();
        badge=document.createElement("div");
        badge.className=styles.dragBadge;
        badge.textContent=pending.unit;
        badge.style.left=pending.x+"px";
        badge.style.top=pending.y+"px";
        root!.appendChild(badge);
      },300);
    }
    function destination(x:number,y:number) {
      const el=document.elementFromPoint(x,y)?.closest<HTMLElement>("[data-drop-floor],[data-side],.icb-rehab-list");
      return el && root?.contains(el) ? el : undefined;
    }
    function move(event:TouchEvent) {
      if (!pending) return;
      const point=event.touches[0];
      if (event.touches.length!==1 || point.identifier!==pending.id || !event.cancelable) return cancel();
      const {clientX:x,clientY:y}=point;
      if (!badge) {
        if (Math.hypot(x-pending.x,y-pending.y)>8) cancel();
        return;
      }
      event.preventDefault();
      badge.style.left=x+"px";
      badge.style.top=y+"px";
      target?.removeAttribute("data-drop-target");
      target=destination(x,y);
      target?.setAttribute("data-drop-target","");
    }
    function finish(event:TouchEvent) {
      const point=event.changedTouches[0];
      if (badge && pending && point?.identifier===pending.id) {
        if (event.cancelable) event.preventDefault();
        if (target && target===destination(point.clientX,point.clientY)) drop(pending.unit,target);
      }
      cancel();
    }
    function preventNative(event:Event) { if (pending) event.preventDefault(); }
    root.addEventListener("touchstart",start,{passive:true});
    root.addEventListener("touchmove",move,{passive:false});
    root.addEventListener("touchend",finish,{passive:false});
    root.addEventListener("touchcancel",cancel);
    root.addEventListener("contextmenu",preventNative);
    root.addEventListener("dragstart",preventNative,true);
    window.addEventListener("blur",cancel);
    return ()=>{
      cancel();
      root.removeEventListener("touchstart",start);
      root.removeEventListener("touchmove",move);
      root.removeEventListener("touchend",finish);
      root.removeEventListener("touchcancel",cancel);
      root.removeEventListener("contextmenu",preventNative);
      root.removeEventListener("dragstart",preventNative,true);
      window.removeEventListener("blur",cancel);
    };
  },[board,scope,disabled,revision]);
}

export default function IncidentCommandBoard({ embedded = false, onExit }: { embedded?: boolean; onExit?: () => void } = {}) {
  const returnToPortal = () => { if (onExit) onExit(); else if (confirmLeavingWork()) window.location.href = window.location.pathname; };
  const boardRef = useRef<HTMLElement>(null);
  const currentCall = useRef("");
  const callDialog = useRef<HTMLDialogElement>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [inlineSectors, setInlineSectors] = useState<string[]>([]);
  const alertAudioRef = useRef<AudioContext | null>(null);
  const alertedParRef = useRef("");
  const savingRef = useRef(false);
  const readGeneration = useRef(0);
  const loadingRef = useRef(0);
  const closedRef = useRef(false);
  const [data, setData] = useState<BoardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(true);
  const [readHealthy, setReadHealthy] = useState(false);
  const [draft, setDraft] = useState<CommandDraft | null>(null);
  const [draftStorageReady, setDraftStorageReady] = useState(false);
  const [clock, setClock] = useState(0);
  const [planScope, setPlanScope] = useState("");
  const [serverOffset, setServerOffset] = useState(0);
  const [selection, setSelection] = useState({ scope: "", unitId: "" });
  const [selectedLevel, setSelectedLevel] = useState("Level unknown");
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [editorState, setEditorState] = useState<CommandEditors | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [positionEditor,setPositionEditor] = useState<{scope:string; role:CommandPosition | null} | null>(null);
  const [noteScope, setNoteScope] = useState<string | null>(null);
  const [resolutionScope, setResolutionScope] = useState<string | null>(null);
  const [maydayEditorScope, setMaydayEditorScope] = useState<string | null>(null);
  const [screenSection, setScreenSection] = useState("Building Profile");
  const [showManualUnitEntry, setShowManualUnitEntry] = useState(false);
  const [manualUnitDraft, setManualUnitDraft] = useState("");
  const [freeFirst, setFreeFirst] = useState(false);
  const [unitsExpanded, setUnitsExpanded] = useState(true);
  const [assignmentsExpanded, setAssignmentsExpanded] = useState(true);
  const [rehabExpanded, setRehabExpanded] = useState(true);
  const [ritExpanded, setRitExpanded] = useState(true);
  const [assignmentDraft, setAssignmentDraft] = useState<(AssignmentDraft & { scope: string; revision: number }) | null>(null);
  const [hazardEditorOpen, setHazardEditorOpen] = useState(false);
  const [hazardDraft, setHazardDraft] = useState<{ label: string; floor: string; side: TacticalHazard["side"] }>({ label: "", floor: "Level unknown", side: "" });
  const [sideList, setSideList] = useState<BuildingSide | null>(null);
  const [hazardStatusDraft, setHazardStatusDraft] = useState<HazardStatusDraft | null>(null);
  const [zoom, setZoom] = useState<{scope:string;name:string} | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const editorScope = data?.incident ? `${data.draftScope}:${data.incident.incidentId}` : "";
  const editors = reconcileCommandEditors(editorState, editorScope, data?.state ?? emptyIncidentCommandState());
  const radioDraft = editors.radio.draft, ritDraft = editors.rit.draft, rehabDraft = editors.rehab.draft;
  const editorConflict = editors.radio.conflict || editors.rit.conflict || editors.rehab.conflict;
  const [editingRadio, setEditingRadio] = useState(false);
  const radioDirty = commandEditorDirty(editors.radio);
  const reviewRadio = editors.radio.conflict || (radioDirty && !editingRadio && !saving && draft?.mutation.action !== "set-radio");
  const ritDirty = commandEditorDirty(editors.rit), rehabDirty = commandEditorDirty(editors.rehab);
  useUnsavedWork(Boolean(data?.state && (radioDirty || ritDirty || rehabDirty || assignmentDraft || hazardStatusDraft || hazardEditorOpen && hazardDraft.label.trim() || showManualUnitEntry && manualUnitDraft.trim())), saving);
  const setRadioDraft = (value: string) => setEditorState((current) => {
    const latest = reconcileCommandEditors(current, editorScope, data?.state ?? emptyIncidentCommandState());
    return { ...latest, radio: changeCommandEditor(latest.radio, value) };
  });
  const setRitDraft = (update: SetStateAction<IncidentCommandState["rit"]>) => setEditorState((current) => {
    const latest = reconcileCommandEditors(current, editorScope, data?.state ?? emptyIncidentCommandState());
    return { ...latest, rit: changeCommandEditor(latest.rit, typeof update === "function" ? update(latest.rit.draft) : update) };
  });
  const setRehabDraft = (update: SetStateAction<RehabSector>) => setEditorState((current) => {
    const latest = reconcileCommandEditors(current, editorScope, data?.state ?? emptyIncidentCommandState());
    return { ...latest, rehab: changeCommandEditor(latest.rehab, typeof update === "function" ? update(latest.rehab.draft) : update) };
  });
  useLayoutEffect(() => {
    savingRef.current = saving;
    closedRef.current = Boolean(data?.state?.closeout.endedAt);
  }, [saving, data]);

  const load = useCallback(async (quiet = false, switchTo = "") => {
    if (loadingRef.current && !switchTo) return;
    if (switchTo) {
      setSwitching(true);
      setSwitchError("");
    }
    const generation = ++readGeneration.current;
    loadingRef.current = generation;
    if (!quiet) setLoading(true);
    try {
      const selected = switchTo || currentCall.current || new URLSearchParams(window.location.search).get("incident");
      const response = await fetch(`/api/incident-command${selected ? `?incident=${encodeURIComponent(selected)}` : ""}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
      const payload = await response.json() as BoardData;
      if (generation !== readGeneration.current) return;
      if ([401, 403, 423].includes(response.status)) {
        callDialog.current?.close();
        setData(null); setEditorState(null); setDraft(null); setDraftStorageReady(false);
        setNotice("Command Board access could not be verified. Sign in and retry.");
        setReadHealthy(false);
        return;
      }
      if (!response.ok) throw new Error(payload.error || "Unable to load the Command Board.");
      if (switchTo) {
        if (payload.incident?.incidentId !== switchTo || !payload.state) {
          setSwitchError("That call is no longer open. Choose another call or go back.");
          setData(previous => previous && {...previous, activeCalls:payload.activeCalls});
          return;
        }
        const url = new URL(window.location.href);
        url.searchParams.set("incident", switchTo);
        window.history.replaceState(window.history.state, "", url);
        callDialog.current?.close();
        setHistoryOpen(false);
        setZoom(null);
        setConfirm(null);
        setAssignmentDraft(null);
        setMaydayEditorScope(null);
        setResolutionScope(null);
        setPositionEditor(null);
        setNoteScope(null);
        setPlanScope("");
        setFreeFirst(false);
        setHazardEditorOpen(false);
        setSideList(null);
        setHazardStatusDraft(null);
        setHazardDraft({label:"", floor:"Level unknown", side:""});
        setManualUnitDraft("");
        setShowManualUnitEntry(false);
        setSelection({scope:"",unitId:""});
        setSelectedLevel("Level unknown");
        setScreenSection("Building Profile");
        setInlineSectors([]);
        setEditingRadio(false);
        alertedParRef.current = "";
      }
      // Newer calls must not redirect a refresh or an in-progress assignment.
      if (payload.incident) currentCall.current = payload.incident.incidentId;
      const received = Date.now();
      setServerOffset(Date.parse(payload.generatedAt) - received);
      setClock(received);
      setData(payload);
      setEditorState((current) => payload.state && payload.incident ? reconcileCommandEditors(current, `${payload.draftScope}:${payload.incident.incidentId}`, payload.state) : null);
      setReadHealthy(true);
      if (!quiet) setNotice("");
      try {
        const stored = parseCommandDraft(sessionStorage.getItem(commandDraftKey(payload.draftScope)), payload.draftScope);
        setDraft(current => stored || (current?.scope === payload.draftScope ? current : null));
        setDraftStorageReady(true);
      } catch { setDraftStorageReady(false); }
    } catch (error) {
      if (generation !== readGeneration.current) return;
      if (switchTo) {
        setSwitchError("Could not open that call. The board has not switched. Try again.");
        return;
      }
      setReadHealthy(false);
      setNotice(error instanceof Error ? error.message : "Unable to load the Command Board.");
    } finally {
      if (loadingRef.current === generation) {
        loadingRef.current = 0;
        setLoading(false);
      }
      if (switchTo) setSwitching(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void load(), 0);
    const poll = window.setInterval(() => { if (!savingRef.current && !closedRef.current) void load(true); }, 10_000);
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    const updateOnline = () => setOnline(navigator.onLine);
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === boardRef.current);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(timer);
      window.clearTimeout(initialLoad);
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
      document.removeEventListener("fullscreenchange", updateFullscreen);
    };
  }, [load]);

  const saveDraftLocally = useCallback((entry: CommandDraft) => {
    setDraft(entry);
    try { sessionStorage.setItem(commandDraftKey(entry.scope), JSON.stringify(entry)); setDraftStorageReady(true); }
    catch { setDraftStorageReady(false); setNotice("Draft retained in this page only. Browser storage is unavailable; download it before leaving."); }
  }, []);
  const sendUpdate = useCallback(async (entry: CommandDraft, receiptOnly = false) => {
    if (savingRef.current) return;
    savingRef.current = true;
    ++readGeneration.current;
    setSaving(true);
    setNotice("");
    if (canDraftCommand(entry.mutation)) saveDraftLocally(entry);
    try {
      const response = await fetch("/api/incident-command", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ incidentId: entry.incidentId, expectedRevision: entry.expectedRevision, requestId: entry.requestId, mutation: entry.mutation, receiptOnly }),
        signal: AbortSignal.timeout(12_000),
      });
      const payload = await response.json() as MutationResponse;
      if (!response.ok) {
        if ([401, 403, 423].includes(response.status)) { setData(null); setEditorState(null); setDraft(null); setDraftStorageReady(false); }
        else if (canDraftCommand(entry.mutation)) saveDraftLocally(entry);
        if (response.status === 409) await load(true);
        throw new Error(payload.error || "Unable to save the command-board update.");
      }
      if (!commandSaveConfirmed(entry, payload)) throw new Error(canDraftCommand(entry.mutation) ? "The server did not confirm this update. The draft remains available for review." : "The server did not confirm this update. Refresh and check the command history before taking another action.");
      setDraft(null);
      try { sessionStorage.removeItem(commandDraftKey(entry.scope)); } catch { /* The confirmed receipt remains authoritative. */ }
      if (payload.state) {
        setData((current) => current ? {
          ...current,
          state: payload.state && current.state && current.incident?.incidentId === entry.incidentId &&
            current.state.revision === entry.expectedRevision && payload.state.revision === entry.expectedRevision + 1
            ? withAssignmentStarts(payload.state, current.state) : payload.state ?? current.state,
          events: payload.event ? [payload.event, ...current.events] : current.events,
        } : current);
        setEditorState((current) => reconcileCommandEditors(current, `${entry.scope}:${entry.incidentId}`, payload.state!));
      }
      if (entry.mutation.action !== "end-call") await load(true);
      if (payload.replayed) setNotice("Previously saved update confirmed. No duplicate was created.");
      return true;
    } catch (error) {
      if (error instanceof TypeError || (error instanceof DOMException && ["TimeoutError", "AbortError"].includes(error.name))) {
        setReadHealthy(false);
        if (canDraftCommand(entry.mutation)) saveDraftLocally(entry);
      }
      setNotice(error instanceof Error ? error.message : "Unable to save the command-board update.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [load, saveDraftLocally]);
  const mutate = useCallback(async (mutation: CommandAction) => {
    if (!data?.incident || !data.state || !data.canManage || savingRef.current || draft || data.state.closeout.endedAt) return;
    const entry: CommandDraft = { scope: data.draftScope, incidentId: data.incident.incidentId, expectedRevision: data.state.revision, requestId: crypto.randomUUID(), mutation, queuedAt: new Date().toISOString() };
    if (!online || !readHealthy) {
      if (!canDraftCommand(mutation)) { setNotice("Reconnect and refresh before recording a timed or critical confirmation."); return; }
      saveDraftLocally(entry);
      setNotice("Draft only — the department board has not changed. Reconnect, review, then send this update.");
      return;
    }
    return sendUpdate(entry);
  }, [data, draft, online, readHealthy, saveDraftLocally, sendUpdate]);
  const downloadDraft = () => {
    if (!draft) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "command-board-draft.json"; anchor.click(); URL.revokeObjectURL(url);
  };
  function saveRadio() {
    setEditingRadio(false);
    const radioChannel = radioDraft.trim();
    if (radioChannel !== radioDraft) setRadioDraft(radioChannel);
    if (!editors.radio.conflict && radioChannel !== editors.radio.saved) void mutate({ action: "set-radio", radioChannel });
  }

  // Keep a backup while waiting for the receipt without changing the board layout.
  const recoveryPanel = draft && !saving && <section className={styles.recovery} aria-label="Unsent command update">
    <strong>Unsent command draft · {draft.mutation.action.replaceAll("-", " ")}</strong>
    <p>Incident {draft.incidentId} · based on revision {draft.expectedRevision} · prepared {new Date(draft.queuedAt).toLocaleString()}. This change is not shown on the shared board until the server confirms it.</p>
    <p><b>{commandDraftSummary(draft.mutation, id => commandAssigneeLabel(id),
      id => data?.state?.hazards.find(item => item.id === id)?.label || id)}</b></p>
    <p role="status">{commandDraftReview(draft, data?.incident?.incidentId, data?.state?.revision) || "Review the proposed change before sending."} {!draftStorageReady ? "Stored in this page only; download before leaving." : "Saved on this tab. Closing the tab may remove it."}</p>
    <div><button disabled={saving || !online || !data?.canManage} onClick={() => void load()}>Refresh board</button><button disabled={saving || !online || !readHealthy || !data?.canManage || Boolean(data?.state?.closeout.endedAt) || Boolean(commandDraftReview(draft, data?.incident?.incidentId, data?.state?.revision))} onClick={() => void sendUpdate(draft)}>Send reviewed draft</button><button disabled={saving || !online || !readHealthy || !data?.canManage || draft.incidentId !== data?.incident?.incidentId} onClick={() => void sendUpdate(draft, true)}>Check previous save</button><button onClick={downloadDraft}>Download draft</button><button disabled={saving} onClick={() => { try { sessionStorage.removeItem(commandDraftKey(draft.scope)); setDraft(null); } catch { setDraft(null); setNotice("The in-memory draft was discarded, but browser storage could not remove its saved copy."); } }}>Discard draft</button></div>
  </section>;

  const state = data?.state;
  const levels = useMemo(
    () => state ? tacticalLevels(state, data?.preplan?.floorCount) : ["Level unknown"],
    [data?.preplan?.floorCount, state],
  );
  const singleUnconfirmed = levels.length === 1 && levels[0] === "Level unknown";
  const activeLevel = levels.includes(selectedLevel) ? selectedLevel : levels[levels.length - 1];
  const parSeconds = useMemo(() => {
    if (!state) return 0;
    if (state.par.status !== "running" || !state.par.startedAt) return state.par.remainingSeconds;
    return Math.max(0, state.par.remainingSeconds - Math.max(0, Math.floor((clock + serverOffset - Date.parse(state.par.startedAt)) / 1000)));
  }, [clock, serverOffset, state]);
  const parText = `${String(Math.floor(parSeconds / 60)).padStart(2, "0")}:${String(parSeconds % 60).padStart(2, "0")}`;
  const [toneUnavailable, setToneUnavailable] = useState(false);
  const armAlertTone = useCallback(async () => {
    try {
      const audio = alertAudioRef.current ??= new AudioContext();
      if (audio.state !== "running") await audio.resume();
      setToneUnavailable(audio.state !== "running");
    } catch {
      // The timer is a shared board action even without audio on this device.
      setToneUnavailable(true);
    }
  }, []);
  const playAlertTone = useCallback(() => {
    const audio = alertAudioRef.current;
    if (!audio || audio.state !== "running") {
      setToneUnavailable(true);
      return;
    }
    const start = audio.currentTime;
    [0, 0.24].forEach((offset) => {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, start + offset);
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.18);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.2);
    });
  }, []);
  useEffect(() => {
    const alarmKey = state?.par.startedAt ?? "";
    if (state?.par.status === "running" && alarmKey && parSeconds === 0 && alertedParRef.current !== alarmKey) {
      const notify = window.setTimeout(() => {
        alertedParRef.current = alarmKey;
        try { playAlertTone(); } catch { setToneUnavailable(true); }
        setNotice("PAR interval is due. Complete accountability, then reset the timer.");
      }, 0);
      return () => window.clearTimeout(notify);
    }
  }, [parSeconds, playAlertTone, state?.par.startedAt, state?.par.status]);
  const floorCount = state?.building.floorCount || data?.preplan?.floorCount || 1;
  const retainedLevels = levels.filter((level) => level === "Basement" ? state?.building.basement !== "present" : level === "Level unknown" ? Boolean(state?.building.floorCount || data?.preplan?.floorCount) : Number(/^Floor (\d+)$/.exec(level)?.[1]) > floorCount);
  const commandDisabled = !data?.canManage || saving || Boolean(draft) || Boolean(state?.closeout.endedAt);
  const criticalDisabled = commandDisabled || !online || !readHealthy;
  const incidentUnits = state ? incidentRoster(state, data?.cadUnits ?? []) : [];
  const missingFromDispatch = (id:string) => !data?.cadUnits.includes(id) && !state?.manualUnits.includes(id);
  const onSceneUnits = incidentUnits.filter(id => state?.units[id]?.status !== "Released");
  const releasedUnits = incidentUnits.filter(id => state?.units[id]?.status === "Released");
  const returningUnit = releasedUnits.find(id => id.toUpperCase() === manualUnitDraft.trim().replace(/\s+/g, " ").toUpperCase());
  const selectedUnit = selection.scope === editorScope && onSceneUnits.includes(selection.unitId) && data?.canManage ? selection.unitId : "";
  const setSelectedUnit = (unitId: string) => setSelection({ scope: editorScope, unitId });
  const toggleUnit = (unitId: string) => {
    if (!commandDisabled) setSelectedUnit(selectedUnit === unitId ? "" : unitId);
  };
  const stagedUnits = onSceneUnits.filter((unitId) => state?.units[unitId]?.status === "Staged" || state?.units[unitId]?.assignment === "Staging");
  const employeeName = (employeeId: string) => {
    if (employeeId.startsWith("unit:")) return employeeId.slice(5);
    if (employeeId.startsWith("manual:")) return employeeId.slice(7);
    const person = data?.personnel.find((candidate) => candidate.id === employeeId);
    return person ? formatEmployeeName(person.name) : "Assign";
  };
  function commandAssigneeLabel(assignee: string) {
    if (assignee.startsWith("unit:")) return assignee.slice(5);
    if (assignee.startsWith("manual:")) return assignee.slice(7);
    const person = data?.personnel.find((candidate) => candidate.id === assignee);
    return person ? formatEmployeeName(person.name) : assignee;
  }
  const addManualUnit = () => {
    const unitId = manualUnitDraft.trim().replace(/\s+/g, " ");
    if (!unitId) return setNotice("Enter a unit name or identifier.");
    const existing = onSceneUnits.find(id => id.toUpperCase() === unitId.toUpperCase());
    if (existing) return setNotice(`${existing} is already on the board. Review its saved assignment.`);
    setManualUnitDraft("");
    setShowManualUnitEntry(false);
    void mutate(returningUnit ? { action: "return-unit", unitId: returningUnit } : { action: "add-manual-unit", unitId });
  };
  const assignmentNow = state?.closeout.endedAt ? Date.parse(state.closeout.endedAt) : clock + serverOffset;
  const assignmentTimer = (id: string) => {
    const unit = state?.units[id];
    if (!unit || unit.status === "Released") return null;
    const elapsed = assignmentElapsed(unit.assignmentStartedAt, assignmentNow);
    const label = elapsed ? "Time on assignment · " + elapsed.text : "Assignment start unknown";
    return <span className={styles.assignmentTime} data-review={elapsed?.highlight || undefined}
      data-unknown={!elapsed || undefined} title={label} aria-label={label} role="timer">{elapsed?.text ?? "Start unknown"}</span>;
  };
  const unitsAtLevel = (level: string) => Object.entries(state?.units ?? {}).filter(([unitId, unit]) => onSceneUnits.includes(unitId) && unit.floor === level);
  const roofCrews = unitsAtLevel("Roof");
  const roofHazards = state?.hazards.filter(hazard => hazard.floor === "Roof" && !hazard.side) ?? [];
  const hazardsOn = (side: BuildingSide) => state?.hazards.filter(h => h.side === side) ?? [];
  const latestHazard = state?.hazards.find(h => h.id === hazardStatusDraft?.hazardId);
  const hazardChanged = hazardStatusDraft && (editorScope !== hazardStatusDraft.scope ||
    JSON.stringify(latestHazard) !== JSON.stringify(hazardStatusDraft.original));

  const openAssignmentEditor = (
    unitId: string,
    placement: Partial<Pick<AssignmentDraft, "status" | "floor" | "side">> & { assignment?: TacticalAssignment } = {},
  ) => {
    if (commandDisabled || !state) return;
    if (!onSceneUnits.includes(unitId)) return setNotice("Select an on-scene unit first.");
    const current = state?.units[unitId] ?? { assignment: "Staging" as const, status: "Responding" as const, floor: "", side: "" as const, crewStrength: null };
    const standardAssignment = placement.assignment ?? tacticalAssignments.find(option => option === current.assignment);
    setSelectedUnit(unitId);
    setAssignmentDraft({
      scope: editorScope, revision: state.revision,
      unitId,
      assignment: standardAssignment ?? "write-in",
      customAssignment: standardAssignment ? "" : current.assignment,
      status: placement.status ?? current.status,
      floor: placement.floor ?? current.floor,
      side: placement.side ?? current.side,
      crewStrength: current.crewStrength,
      crewNames: current.crewNames ?? "",
    });
  };
  const releasing = assignmentDraft?.status === "Released";
  const writeIn = !releasing && assignmentDraft?.assignment === "write-in" ? validateWriteInAssignment(assignmentDraft.customAssignment) : null;
  const assignmentIssue = !assignmentDraft ? "" :
    assignmentDraft.scope !== editorScope || assignmentDraft.revision !== state?.revision || !onSceneUnits.includes(assignmentDraft.unitId)
      ? "The board changed. Close this window and review the current assignment before trying again."
      : releasing ? ""
      : state && chiefDuty(state,assignmentDraft.unitId) && !idleOnScene(assignmentDraft)
        ? "Replace or clear the "+chiefDuty(state,assignmentDraft.unitId)+" before moving this unit."
      : assignmentDraft.assignment === "Rehab" && assignmentDraft.unitId === state?.rehab.providerUnitId
        ? "Replace or clear the crew running Rehab before sending it to rest."
      : assignmentDraft.assignment === "Rehab" && (assignmentDraft.floor || assignmentDraft.side || assignmentDraft.status !== "Rehab")
        ? "Choose a new assignment to move this unit out of Rehab."
        : assignmentDraft.assignment !== "Rehab" && assignmentDraft.status === "Rehab"
          ? "Select Rehab as the assignment or change the status."
          : assignmentDraft.crewStrength !== null && (!Number.isInteger(assignmentDraft.crewStrength) || assignmentDraft.crewStrength < 1 || assignmentDraft.crewStrength > 20)
            ? "Enter a crew count from 1 to 20 or leave it blank." : "";
  const closeAssignment = () => {
    setAssignmentDraft(null);
    setSelectedUnit("");
  };
  const saveAssignment = () => {
    if (!assignmentDraft || commandDisabled || assignmentIssue || writeIn?.error) return;
    const { unitId, assignment, status, floor, side, crewStrength } = assignmentDraft;
    closeAssignment();
    void mutate(status === "Released"
      ? { action: "assign-unit", unitId, assignment, status }
      : { action: "assign-unit", unitId, assignment, status, floor, side, crewStrength, crewNames: assignmentDraft.crewNames.trim(), customAssignment: writeIn?.label });
  };
  const placeUnitOutside = (unitId: string, side: BuildingSide) => {
    if (commandDisabled) return;
    if (!unitId) return setNotice("Select a unit, then tap an outside side.");
    if (!onSceneUnits.includes(unitId)) return setNotice("Only an incident unit can be placed on a building side.");
    openAssignmentEditor(unitId, { floor: "", side, status: "On scene" });
  };
  const selectFloor = (level: string, unitId = selectedUnit) => {
    if (level !== "Roof") setSelectedLevel(level);
    else if (!unitId) return setNotice("Select a unit, then tap Roof.");
    if (unitId && !commandDisabled) openAssignmentEditor(unitId, { status: "On scene", floor: level, side: "" });
  };
  const dropUnitOnFloor = (event: DragEvent<HTMLElement>, level: string) => {
    event.preventDefault();
    const unitId = event.dataTransfer.getData("text/plain");
    if (commandDisabled || !onSceneUnits.includes(unitId)) return;
    selectFloor(level, unitId);
  };
  const dropUnitOnSide = (event: DragEvent<HTMLElement>, side: BuildingSide) => {
    event.preventDefault();
    placeUnitOutside(event.dataTransfer.getData("text/plain"), side);
  };
  const placeInRehab = (unitId: string) => {
    if (commandDisabled) return;
    if (!onSceneUnits.includes(unitId)) return setNotice("Only an on-scene incident unit can be assigned to rehab.");
    openAssignmentEditor(unitId, { assignment: "Rehab", status: "Rehab", floor: "", side: "" });
  };
  useUnitTouchDrag(boardRef,editorScope,commandDisabled,state?.revision,(id,target)=>{
    if (commandDisabled || !onSceneUnits.includes(id)) return;
    if (target.dataset.dropFloor) selectFloor(target.dataset.dropFloor,id);
    else if (target.dataset.side) placeUnitOutside(id,target.dataset.side as BuildingSide);
    else if (target.classList.contains("icb-rehab-list")) placeInRehab(id);
  });
  const dropUnitInRehab = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    placeInRehab(event.dataTransfer.getData("text/plain"));
  };
  const startUnitDrag = (event: DragEvent<HTMLElement>, unitId: string) => {
    if (commandDisabled || event.defaultPrevented) return event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", unitId);
    setSelectedUnit(unitId);
  };
  const openHazardStatusEditor = (hazard: TacticalHazard) => {
    if (commandDisabled) return;
    setSideList(null);
    setHazardStatusDraft({ original: hazard, scope: editorScope, hazardId: hazard.id, status: hazard.status, mitigationNote: hazard.mitigationNote });
  };
  const outsideSide = (side: BuildingSide) => {
    const outsideUnits = unitsAtLevel("").filter(([, unit]) => unit.side === side);
    const hazards = hazardsOn(side);
    return <div className={styles.outsideSide} data-side={side} onDragOver={event => {
      if (commandDisabled) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }} onDrop={event => dropUnitOnSide(event, side)}>
      <button type="button" className="icb-side" disabled={commandDisabled} aria-label={`Outside Side ${side}${side === "A" ? ", address side" : ""}`}
        onClick={() => placeUnitOutside(selectedUnit, side)}><b>{side}</b><span>{side === "A" ? "Outside · address side" : "Outside"}</span></button>
      {outsideUnits.length > 0 && <ul className={styles.outsideUnits} aria-label={`Units outside Side ${side}`}>
        {outsideUnits.map(([unitId, unit]) => <li key={unitId}><button type="button" disabled={commandDisabled} data-drag-unit={unitId} draggable={!commandDisabled}
          onDragStart={event => startUnitDrag(event, unitId)} onClick={() => openAssignmentEditor(unitId)} title={unit.assignment} aria-label={`${unitId} · ${unit.assignment}`}>
          {unitId}{assignmentTimer(unitId)}
        </button></li>)}
      </ul>}
      {hazards.length > 0 && <button type="button" className={styles.outsideHazard}
        aria-label={`Side ${side} hazards (${hazards.length})`} aria-haspopup="dialog"
        onClick={() => hazards.length === 1 && !commandDisabled ? openHazardStatusEditor(hazards[0]) : setSideList(side)}>
        {hazards.every(h => h.status === "resolved") ? "✓" : "!"} {hazards.length}
      </button>}
    </div>;
  };
  const saveHazardStatus = () => {
    if (!hazardStatusDraft || hazardChanged || commandDisabled) return;
    if (hazardStatusDraft.status !== "active" && !hazardStatusDraft.mitigationNote.trim()) return setNotice("Describe how the hazard was mitigated or resolved.");
    const {hazardId,status,mitigationNote} = hazardStatusDraft;
    setHazardStatusDraft(null);
    void mutate({ action: "update-hazard", hazardId, status, mitigationNote });
  };
  const searchStatus = (level: string, phase: SearchPhase): SearchStatus => state?.searches[level]?.[phase] ?? "not_started";
  const changeSearch = (level: string, phase: SearchPhase) => {
    const current = searchStatus(level, phase);
    if (current === "not_started") void mutate({ action: "set-search", level, phase, status: "in_progress" });
    else if (current === "in_progress" && state) setConfirm({ kind: "search", level, phase, scope: editorScope, revision: state.revision });
  };
  // Some tablet browsers only support full screen for video. Fit the same
  // mounted board to the visible viewport there, preserving every draft.
  const toggleFullscreen = async () => {
    if (document.fullscreenElement === boardRef.current) {
      await document.exitFullscreen().catch(() => setNotice("Use the browser’s full-screen control to exit."));
    } else if (isFullscreen) {
      setIsFullscreen(false);
    } else {
      if (document.fullscreenEnabled && boardRef.current?.requestFullscreen) {
        try {
          await boardRef.current.requestFullscreen();
          return;
        } catch { /* Use the in-page view if native full screen is blocked. */ }
      }
      setIsFullscreen(true);
    }
  };

  useLayoutEffect(() => {
    if (!isFullscreen) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.fullscreenElement || document.querySelector("dialog.crew-published[open]")) return;
      if (!boardRef.current?.querySelector("[data-large-panel], .icb-editor-backdrop, dialog[open], [role=alertdialog], .icb-history-drawer, .icb-hazard-editor, details[open]:not([hidden] *)")) setIsFullscreen(false);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [isFullscreen]);
  const confirmAction = async () => {
    const pending = confirm;
    setConfirm(null);
    if (!pending) return;
    if (criticalDisabled || pending.scope !== editorScope || pending.revision !== state?.revision) {
      setNotice(pending.kind === "call-par" ? "PAR was not cleared. Review the current board and call for PAR again."
        : pending.kind === "mayday" ? "MAYDAY status was not changed. Review the current board and confirm again."
        : "The board changed or is unavailable. Review the current board and confirm again.");
      return;
    }
    if (pending.kind === "reset-par") {
      void armAlertTone();
      alertedParRef.current = "";
      await mutate({action:"reset-par"});
    } else if (pending.kind === "call-par") {
      await mutate({ action: "call-par", confirmation: "CALL FOR PAR" });
    } else if (pending.kind === "mayday") {
      await mutate({ action: "set-mayday", active: true, confirmation: "CONFIRM MAYDAY" });
    } else if (pending.kind === "search") {
      await mutate({ action: "set-search", level: pending.level, phase: pending.phase, status: "confirmed" });
    } else {
      await mutate({ action: "end-call", confirmation: "END INCIDENT" });
    }
  };

  // Enlarge the existing controls in place. Re-mounting a second copy would
  // lose in-progress edits and duplicate control IDs.
  const canExpand = !!state && !state.closeout.endedAt && !recoveryPanel && !reviewRadio && !editorConflict && online && readHealthy;
  const panel = canExpand && zoom?.scope === editorScope ? zoom.name : "";
  const searchExpanded = panel === "Search Progress";
  useLayoutEffect(() => {
    if (!panel) return;
    const root = boardRef.current?.querySelector<HTMLElement>("[data-large-panel]");
    if (!root) return;
    const control = root.querySelector<HTMLButtonElement>("[data-panel-toggle]");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    control?.focus({preventScroll:true});
    const keys = (event: KeyboardEvent) => {
      if (boardRef.current?.querySelector(".icb-editor-backdrop, dialog[open], [role=alertdialog]") || event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setZoom(null);
      }
      if (event.key === "Tab") {
        const items = [...root.querySelectorAll<HTMLElement>("button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex='0']")].filter(item=>item.getClientRects().length);
        const first=items[0], last=items.at(-1);
        if (!root.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    document.addEventListener("keydown",keys);
    return () => {
      document.removeEventListener("keydown",keys);
      document.body.style.overflow=overflow;
      control?.focus({preventScroll:true});
    };
  },[panel]);

  const panelProps = (name:string) => ({
    "data-current-section": isFullscreen && name === screenSection || undefined,
    ...(panel === name
    ? {"data-large-panel":true,role:"dialog","aria-modal":true,"aria-label":name} as const
    : {inert:Boolean(panel)})
  });
  // The disclosure controls resize in place. Only the arrows enter panel view.
  const sectorOpen = (name:string, expanded:boolean) =>
    panel === name || (isFullscreen ? inlineSectors.includes(name) : expanded);
  function toggleSector(name:string, toggleInline:()=>void) {
    if (panel === name) setZoom(null);
    if (!isFullscreen) {
      toggleInline();
      return;
    }
    setInlineSectors(current => current.includes(name) || panel === name
      ? current.filter(item => item !== name) : [...current, name]);
  }
  const rehabOpen = sectorOpen("Rehab Sector",rehabExpanded);
  const ritOpen = sectorOpen("RIT Team",ritExpanded);
  function togglePanel(name:string) {
    if (panel === name) return setZoom(null);
    if (name === "Assignment Status") setAssignmentsExpanded(true);
    if (name === "Units on Scene") setUnitsExpanded(true);
    if (!isFullscreen && name === "Rehab Sector") setRehabExpanded(true);
    if (!isFullscreen && name === "RIT Team") setRitExpanded(true);
    setZoom({scope:editorScope,name});
  }
  const panelMayday = panel && state?.mayday.active && (
    <strong className={styles.panelMayday} role="alert">
      MAYDAY ACTIVE{state.mayday.details?.floor && ` · ${state.mayday.details.floor}`}
    </strong>
  );
  function panelButton(name:string) {
    const large = panel === name;
    const label = (large ? "Minimize " : "Expand ") + name;
    return <><button type="button" className={styles.panelButton} data-panel-toggle aria-label={label} disabled={!canExpand} title={canExpand ? label : "Review board alerts before expanding"}
      aria-expanded={large} onClick={() => togglePanel(name)}>
      {large ? <><Minimize2 size={18} aria-hidden/> Minimize</> : <Maximize2 size={18} aria-hidden/>}
    </button>{large && panelMayday}</>;
  }

  const activeCalls = (data?.activeCalls ?? []).filter(call => !state?.closeout.endedAt || call.incidentId !== data?.incident?.incidentId);
  const showPicker = () => {
    setSwitchError("");
    callDialog.current?.showModal();
  };
  const switchCall = (id: string) => {
    if (savingRef.current || switching || id === data?.incident?.incidentId) return;
    if (draft && draft.incidentId !== id) {
      setSwitchError("Review the unsent command draft before switching calls.");
      return;
    }
    if (state?.mayday.active && !window.confirm("MAYDAY is active on this call. Switch boards and leave this MAYDAY active?")) return;
    if (confirmLeavingWork()) void load(false, id);
  };
  const picker = <dialog className={styles.callPicker} ref={callDialog} aria-labelledby="command-call-title"
    onCancel={event => { if (switching) event.preventDefault(); }}>
    <header><h2 id="command-call-title">Open calls</h2>
      <button type="button" disabled={switching} onClick={()=>callDialog.current?.close()}>Back</button>
    </header>
    {state?.mayday.active && <p role="alert">MAYDAY ACTIVE · {data?.incident?.address || data?.incident?.reportNumber}</p>}
    {switchError && <p role="alert">{switchError}</p>}
    {switching && <p role="status">Opening call…</p>}
    {!activeCalls.length && <p>No open calls listed.</p>}
    {activeCalls.map(call => {
      const current = call.incidentId === data?.incident?.incidentId;
      return <button type="button" key={call.incidentId} aria-current={current || undefined}
        disabled={saving || switching || current || !online} onClick={()=>switchCall(call.incidentId)}>
        <strong>{call.address || "Address not provided"}{call.city && !call.address?.toLowerCase().includes(call.city.toLowerCase()) ? `, ${call.city}` : ""}</strong>
        <span>{call.callType || "Call type not provided"} · #{call.reportNumber || "Unavailable"}</span>
        {current && <b>Current call</b>}
      </button>;
    })}
  </dialog>;
  const chooseOpenCall = activeCalls.length > 0 && <button type="button" className={styles.chooseCall} onClick={showPicker} aria-haspopup="dialog">
    Choose open call ({activeCalls.length})
  </button>;
  if (loading && !data) return <section ref={boardRef} className="icb-page"><div className="icb-empty"><strong>Loading Command Board…</strong><span>Checking the active incident and command record.</span></div></section>;
  if (!data?.incident || !state) return <section ref={boardRef} data-fit-screen={isFullscreen || undefined} className={`icb-page icb-reference${embedded ? ` ${styles.portalBoard}` : ""} icb-idle${recoveryPanel ? ` ${styles.recoveryBoard}` : ""}`}>
    <header className="icb-reference-header">
      <button className="icb-brand" onClick={returnToPortal} aria-label="Return to operations portal"><b>SFD</b><span><small>STICKNEY FIRE DEPARTMENT</small><strong>COMMAND BOARD</strong></span></button>
      <div className="icb-no-call">{!readHealthy ? "STATUS UNAVAILABLE" : activeCalls.length ? "CHOOSE A CALL" : "NO ACTIVE INCIDENT"}</div>
      <button className="icb-fullscreen" onClick={() => void toggleFullscreen()}>{isFullscreen ? "EXIT FULL SCREEN" : "FULL SCREEN"}</button>
    </header>
    {notice && <div className="icb-notice">{notice}<button onClick={() => void load()}>Retry</button></div>}
    {recoveryPanel}
    {picker}
    <div className="icb-idle-body">
      <div className="icb-idle-copy">
        <small>COMMAND WORKSPACE READY</small>
        <strong>{data?.selectedIncident ? "Selected incident unavailable" : "Awaiting CAD incident"}</strong>
        {data?.selectedIncident && <span>{data.connection.label}</span>}
        {chooseOpenCall}
        <span>The active board will populate from the verified call, assigned units, and department command record.</span>
        <div>
          <span><i /> Incident and preplan</span>
          <span><i /> Units and assignments</span>
          <span><i /> PAR and benchmarks</span>
        </div>
      </div>
      <section className="icb-idle-preview" aria-label="Command Board active-incident layout preview">
        <header><span>ACTIVE-INCIDENT LAYOUT</span><b>PREVIEW · NOT ACTIVE</b></header>
        <div className="icb-preview-address"><small>INCIDENT HEADER</small><strong>CAD address and call type</strong><span>Report number · elapsed time · radio channel</span></div>
        <div className="icb-preview-grid">
          <article><small>UNITS & ASSIGNMENTS</small><b>Responding and on-scene crews</b><span>Command roles · staging · tactical location</span></article>
          <article><small>PAR / ACCOUNTABILITY</small><b>Countdown and crew confirmations</b><span>RIT · rehab · MAYDAY status</span></article>
          <article><small>TACTICAL BENCHMARKS</small><b>Searches, utilities, and fire control</b><span>Timestamped actions from command</span></article>
        </div>
      </section>
    </div>
  </section>;

  const address = <>
    <strong>{state.mayday.active && <span role="alert" className={styles.maydayAlert}>MAYDAY ACTIVE</span>}{data.incident.address || "Address not provided"} <b className={styles.planHint}>{data.preplan?.match?.method === "gps" ? "Nearby plan" : "Preplan"} ↗</b></strong>
    <span>{data.incident.callType || "Call type not provided"} · #{data.incident.reportNumber || "Unavailable"}</span>
  </>;
  const proposed = { ...state, rit:ritDraft, rehab:{ ...state.rehab, ...rehabDraft } };
  const reservedChief = (id:string) => chiefDuty(state,id) || chiefDuty(proposed,id);
  const chiefOptions = (sector:ChiefSector) => onSceneUnits.filter(id=>!missingFromDispatch(id) &&
    availableChief(state,id,sector) && availableChief(proposed,id,sector));
  const ritChiefs = chiefOptions("rit"), rehabChiefs = chiefOptions("rehab");
  const staleChief = (sector:ChiefSector, options:string[]) => {
    const value = proposed[sector].chiefEmployeeId;
    return Boolean(value && value !== state[sector].chiefEmployeeId && !options.includes(value.slice(5)));
  };
  const staleRitChief = staleChief("rit",ritChiefs);
  const staleRehabChief = staleChief("rehab",rehabChiefs);
  function chiefPicker(sector:ChiefSector, options:string[]) {
    const value = proposed[sector].chiefEmployeeId;
    const title = sector === "rit" ? "RIT Chief" : "Rehab Chief";
    return <label><span>{title.toUpperCase()}</span>
      <select aria-label={title} disabled={commandDisabled} value={value} onChange={event=>{
        const chiefEmployeeId = event.target.value;
        if (sector === "rit") setRitDraft({...ritDraft,chiefEmployeeId});
        else setRehabDraft({...rehabDraft,chiefEmployeeId});
      }}>
        <option value="">{options.length || value ? "Not assigned" : "No free units"}</option>
        {value && !options.some(id=>"unit:"+id===value) && <option value={value} disabled>
          {commandAssigneeLabel(value)} · {value.startsWith("unit:") ? "Unavailable" : "Saved"}
        </option>}
        {options.map(id=><option key={id} value={"unit:"+id}>{id}</option>)}
      </select>
    </label>;
  }
  const freeCrews = new Set(onSceneUnits.filter(id=>!missingFromDispatch(id) && freeIncidentUnit(state,id) && freeIncidentUnit(proposed,id)));
  const largeRoster = onSceneUnits.length > 6;
  const unitCards = largeRoster && freeFirst
    ? [...freeCrews, ...onSceneUnits.filter(id=>!freeCrews.has(id))]
    : onSceneUnits;
  const ritProblems = (board: IncidentCommandState) => [...new Set([...ritConflicts(board),
    ...[board.rit.unitId,...board.rit.additionalUnitIds].filter(id => id && missingFromDispatch(id))])];
  const savedRitProblems = ritProblems(state);
  const blockedReady = ritProblems(proposed);
  const reservedRit = (id:string) => inRit(state,id) || inRit(proposed,id);
  const extraRit = ritDraft.additionalUnitIds ?? [];
  const ritOptions = stagedUnits.filter(id => !missingFromDispatch(id) && !reservedChief(id) && id !== ritDraft.unitId && !extraRit.includes(id) && availableForRit(state, id));
  const unavailableRit = extraRit.filter(id => !onSceneUnits.includes(id) ||
    (!state.rit.additionalUnitIds.includes(id) && !availableForRit(state, id)));
  const emergency = state.mayday.active ? state.mayday.details : undefined;
  const confirmCopy = confirm?.kind === "mayday"
    ? {
        title: "Activate MAYDAY / emergency traffic?",
        description: "This records a timestamped emergency event. Confirm only after the radio declaration.",
        label: "Activate MAYDAY",
        tone: "danger" as const,
      }
    : confirm?.kind === "reset-par"
      ? {
          title: "Reset PAR and clear checkmarks?",
          description: "The countdown will restart. Previous confirmations stay in History.",
          label: "Reset and clear PAR",
          tone: "warning" as const,
        }
    : confirm?.kind === "call-par"
      ? {
          title: "Call for a new PAR?",
          description: "Clear all current PAR checkmarks and record this round in History. The countdown stays unchanged. Make the radio call separately.",
          label: "Start new PAR round",
          tone: "warning" as const,
        }
    : confirm?.kind === "search"
      ? {
          title: `Confirm ${confirm.phase} search?`,
          description: `${confirm.level} will be timestamped as confirmed complete under your identity.`,
          label: "Confirm Search",
          tone: "warning" as const,
        }
      : confirm?.kind === "end-call"
        ? {
            title: "End and lock this incident?",
            description: "This is the second and final action. The board will be locked, the incident termination will be timestamped, and the closeout report will be available to print or email.",
            label: "End Incident & Lock Board",
            tone: "danger" as const,
          }
      : { title: "", description: "", label: "", tone: "default" as const };

  const roles = positionList(state);
  const filledRoles = roles.filter(role=>positionAssignee(state,role)).length;
  const reportLines = [
    "STICKNEY FIRE DEPARTMENT — COMMAND BOARD REPORT",
    `${data.incident.address || "Address not provided"} — ${data.incident.callType || "Call type not provided"}`,
    `Report: ${data.incident.reportNumber || "Unavailable"}`,
    `Dispatched: ${new Date(data.incident.dispatchedAt).toLocaleString()}`,
    `Ended: ${state.closeout.endedAt ? new Date(state.closeout.endedAt).toLocaleString() : "Active"}`,
    "",
    "ACTIVITY HISTORY",
    ...data.events.slice().reverse().map((event) => `${historyTime(event.createdAt)} — ${event.summary} — ${event.actor}`),
  ];
  const emailReportHref = `mailto:?subject=${encodeURIComponent(`Command Board report ${data.incident.reportNumber || data.incident.address}`)}&body=${encodeURIComponent(reportLines.join("\n"))}`;

  return <section ref={boardRef} data-fit-screen={isFullscreen || undefined} className={`icb-page icb-reference${embedded ? ` ${styles.portalBoard}` : ""} ${styles.activeBoard}${state.mayday.active ? " mayday-active" : ""}${recoveryPanel || !online || !readHealthy || editorConflict || reviewRadio ? ` ${styles.recoveryBoard}` : ""}`}>
    {picker}
    {planScope === editorScope && <PublishedBrief key={editorScope + ":" + data.preplan?.id}
      id={data.preplan?.id || ""} close={()=>setPlanScope("")}
      command={{
        address:data.incident.address || data.incident.reportNumber,
        buildingMatch:data.preplan?.match?.method === "building",
        nearbyFeet:data.preplan?.match?.method === "gps" ? data.preplan.match.distanceFeet : undefined,
        mayday:state.mayday.active, parDue:parSeconds === 0, interrupted:!online || !readHealthy,
      }}/>}
    {state.mayday.active && <div className={styles.maydayFrame} aria-hidden="true" />}
    {positionEditor?.scope === editorScope && data.canManage && <PositionEditor
      initial={positionEditor.role} state={state} units={onSceneUnits.filter(id=>!reservedChief(id))} ritChiefs={ritChiefs} personnel={data.personnel}
      ritDirty={ritDirty} disabled={commandDisabled} online={online && readHealthy} label={commandAssigneeLabel}
      onClose={()=>setPositionEditor(null)} onSave={(position,assignee)=>{
        setPositionEditor(null);
        void mutate({action:"assign-position",position,assignee});
      }}/>}
    {noteScope === editorScope && data.canManage && <IncidentNote
      address={data.incident.address || data.incident.reportNumber} saving={commandDisabled} online={online && readHealthy}
      onClose={()=>setNoteScope(null)} onSubmit={note=>{
        setNoteScope(null);
        void mutate({action:"add-note",note});
      }}/>}
    {resolutionScope === editorScope && data.canManage && <ResolveMayday
      mayday={state.mayday} revision={state.revision} blocked={criticalDisabled} saving={saving}
      onClose={()=>setResolutionScope(null)}
      onResolve={resolution=>mutate({action:"set-mayday",active:false,confirmation:"RESOLVE MAYDAY",resolution})}/>}
    {maydayEditorScope === editorScope && <MaydayEditor
      mayday={state.mayday} levels={levels} units={onSceneUnits} editable={data.canManage}
      blocked={criticalDisabled} saving={saving} onClose={()=>setMaydayEditorScope(null)}
      onSave={details=>mutate({action:"mayday-details",activatedAt:state.mayday.activatedAt,details})}/>}
    <ConfirmDialog open={Boolean(confirm)} title={confirmCopy.title} description={confirmCopy.description} confirmLabel={confirmCopy.label} tone={confirmCopy.tone} busy={saving} onCancel={() => setConfirm(null)} onConfirm={() => void confirmAction()} />

    {assignmentDraft && assignmentDraft.scope === editorScope && data.canManage && <div className="icb-editor-backdrop" role="presentation" onKeyDown={event => { if (event.key === "Escape") closeAssignment(); }}>
      <section className={`icb-quick-editor ${styles.assignmentEditor}`} role="dialog" aria-modal="true" aria-labelledby="icb-assignment-title">
        <header><div><small>UNIT ASSIGNMENT</small><strong id="icb-assignment-title">{assignmentDraft.unitId}</strong></div><button type="button" onClick={closeAssignment} aria-label="Close assignment editor">×</button></header>
        <div className="icb-quick-editor-grid">
          <label><span>Assignment</span><select disabled={releasing} value={assignmentDraft.assignment} onChange={(event) => {
            const assignment = event.target.value as AssignmentChoice;
            setAssignmentDraft(current => !current ? current : assignment === "Rehab"
              ? { ...current, assignment, status: "Rehab", floor: "", side: "" }
              : { ...current, assignment, status: current.status === "Rehab" ? "On scene" : current.status });
          }}>{tacticalAssignments.map((assignment) => <option key={assignment}>{assignment}</option>)}<option value="write-in">Write in</option></select></label>
          {writeIn && <label className={styles.writeInAssignment}><span id="icb-write-in-label">Write-in assignment</span><input aria-labelledby="icb-write-in-label" value={assignmentDraft.customAssignment} maxLength={writeInAssignmentLimit} required aria-describedby={writeIn.error ? "icb-write-in-help" : undefined} onChange={event => setAssignmentDraft(current => current ? { ...current, customAssignment: event.target.value } : current)} />{writeIn.error && <small className={styles.editorHint} id="icb-write-in-help">{writeIn.error}</small>}</label>}
          <label><span>Status</span><select value={assignmentDraft.status} onChange={(event) => setAssignmentDraft((current) => current ? { ...current, status: event.target.value as AssignmentDraft["status"] } : current)}>{["Responding", "Staged", "On scene", "Rehab", "Released"].map((status) => <option key={status}>{status}</option>)}</select></label>
          <label><span>Level</span><select disabled={releasing} value={assignmentDraft.floor} onChange={(event) => setAssignmentDraft((current) => current ? { ...current, floor: event.target.value, side: event.target.value === "Roof" ? "" : current.side } : current)}><option value="">Outside / no level</option><option>Roof</option>{levels.map((level) => <option key={level} value={level}>{singleUnconfirmed ? "Inside / floor unconfirmed" : level}</option>)}</select></label>
          <label><span>Side</span><select disabled={releasing || assignmentDraft.floor === "Roof"} value={assignmentDraft.side} onChange={(event) => setAssignmentDraft((current) => current ? { ...current, side: event.target.value as AssignmentDraft["side"] } : current)}><option value="">{assignmentDraft.floor === "Roof" ? "Roof / no side" : "Inside / no side"}</option>{["A", "B", "C", "D"].map((side) => <option key={side}>{side}</option>)}</select></label>
          <label><span>Crew count</span><input disabled={releasing} type="number" inputMode="numeric" min="1" max="20" value={assignmentDraft.crewStrength ?? ""} onChange={(event) => setAssignmentDraft((current) => current ? { ...current, crewStrength: event.target.value ? Number(event.target.value) : null } : current)} placeholder="Not reported" /></label>
          <label><span>Crew names (optional)</span><input disabled={releasing} type="text" maxLength={500} autoComplete="off" placeholder="Names, separated by commas" value={assignmentDraft.crewNames} onChange={event => setAssignmentDraft(current => current ? { ...current, crewNames: event.target.value } : current)} /></label>
        </div>
        {assignmentIssue && <p role="alert" className={styles.editorHint}>{assignmentIssue}</p>}
        <p>{assignmentIssue ? "" : releasing ? `Release ${assignmentDraft.unitId} from the active board and clear its roles and PAR confirmation. History stays available. Return the unit through Add Unit.` : assignmentDraft.assignment === "Primary Search" ? "Saving starts the primary search for this level if it has not started." : assignmentDraft.assignment === "Rehab" ? "Saving moves the unit into Rehab automatically." : "Review the assignment and location, then save."}</p>
        <footer><button type="button" onClick={closeAssignment}>Cancel</button><button type="button" className="primary" disabled={commandDisabled || Boolean(assignmentIssue || writeIn?.error)} onClick={saveAssignment}>{releasing ? "Release Unit" : "Save Assignment"}</button></footer>
      </section>
    </div>}

    {sideList && <div className="icb-editor-backdrop" role="presentation" onKeyDown={event => { if (event.key === "Escape") setSideList(null); }}>
      <section className={`icb-quick-editor ${styles.hazardEditor}`} role="dialog" aria-modal="true" aria-label={`Side ${sideList} hazards`}>
        <header><strong>Side {sideList} hazards</strong><button autoFocus type="button" onClick={() => setSideList(null)}>Close</button></header>
        <div className={styles.sideList}>
          {hazardsOn(sideList).map(h => <button type="button" key={h.id} disabled={commandDisabled} onClick={() => openHazardStatusEditor(h)}>
            <b>{sentence(h.status)} · {h.label}</b>
            {h.mitigationNote && <span>{h.mitigationNote}</span>}
          </button>)}
        </div>
      </section>
    </div>}
    {hazardStatusDraft && hazardStatusDraft.scope === editorScope && (() => {
      const hazard = hazardStatusDraft.original;
      return <div className="icb-editor-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHazardStatusDraft(null); }}>
        <section className={`icb-quick-editor icb-hazard-status-editor ${styles.hazardEditor}`} role="dialog" aria-modal="true" aria-labelledby="icb-hazard-status-title">
          <header><div><small>TACTICAL HAZARD</small><strong id="icb-hazard-status-title">{hazard.label}</strong></div><button type="button" onClick={() => setHazardStatusDraft(null)} aria-label="Close hazard editor">×</button></header>
          <p className="icb-hazard-location">{hazard.side ? `Outside · Side ${hazard.side}` : hazard.floor === "Roof" ? "Roof" : `Inside · ${hazard.floor}`} · Added {formatTime(hazard.createdAt)} by {hazard.createdBy}</p>
          <div className="icb-hazard-status-options" role="group" aria-label="Hazard status">
            {(["active", "mitigated", "resolved"] as const).map((status) => <button type="button" key={status} className={hazardStatusDraft.status === status ? `active ${status}` : status} onClick={() => setHazardStatusDraft((current) => current ? { ...current, status } : current)}>{status === "active" ? "⚠ Active" : status === "mitigated" ? "◐ Mitigated" : "✓ Resolved"}</button>)}
          </div>
          <label className="icb-hazard-note"><span>MITIGATION / RESOLUTION NOTE {hazardStatusDraft.status === "active" ? "(OPTIONAL)" : "(REQUIRED)"}</span><textarea autoFocus={hazardStatusDraft.status !== "active"} maxLength={240} value={hazardStatusDraft.mitigationNote} onChange={(event) => setHazardStatusDraft((current) => current ? { ...current, mitigationNote: event.target.value } : current)} placeholder="Describe what was corrected, isolated, or made safe" /></label>
          {hazardChanged && <p role="alert" className={styles.editorHint}>
            This hazard changed. Your draft has not been saved. {latestHazard
              ? <button type="button" disabled={commandDisabled} onClick={() => openHazardStatusEditor(latestHazard)}>Discard draft and view latest · {sentence(latestHazard.status)}</button>
              : "Close and review the board."}
          </p>}
          <p>Saving creates a timestamped Command Board history entry. The hazard stays visible so crews can see its current status.</p>
          <footer><button type="button" onClick={() => setHazardStatusDraft(null)}>Cancel</button><button type="button" className="primary" disabled={commandDisabled || !!hazardChanged || (hazardStatusDraft.status !== "active" && !hazardStatusDraft.mitigationNote.trim())} onClick={saveHazardStatus}>Save Hazard Status</button></footer>
        </section>
      </div>;
    })()}

    <aside hidden={!historyOpen} className={historyOpen ? "icb-history-drawer" : undefined} aria-label="Timestamped Command Board history">
      <header><div><small>DOCUMENTED ACTIVITY</small><strong>{data.events.length} timestamped changes</strong></div><button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close history">×</button></header>
      <div>
        <CommandReviewTools key={editorScope} state={state} incidentId={data.incident.incidentId} onRefresh={() => void load()} refreshing={loading} incidentSource={`${data.incident.source} · Received ${formatTime(data.incident.receivedAt)}`} />
        {historyOpen && (data.events.length ? data.events.map((event) => <article key={event.id}><time>{historyTime(event.createdAt)}</time><strong>{event.summary}</strong>
        {event.incidentNote && <div className={styles.noteText}>{event.incidentNote}</div>}
        {event.firefighterNames && <strong className={styles.noteText}>Firefighter(s) · {event.firefighterNames}</strong>}
        {event.transported && <strong>Firefighter transported · {event.transported}</strong>}
        {event.maydayNotes && <details className={styles.historyNote}>
          <summary>{event.eventType === "mayday-resolved" ? "View resolution notes" : "View MAYDAY notes"}</summary>
          <div className={styles.noteText}>{event.maydayNotes}</div>
        </details>}
        <span>{event.actor} · revision {event.revision}</span></article>) : <p>No Command Board changes have been recorded yet.</p>)}</div>
    </aside>

    {state.closeout.endedAt && <section className="icb-closeout" role="dialog" aria-modal="true" aria-labelledby="icb-closeout-title">
      <small>INCIDENT ENDED · BOARD LOCKED</small>
      <h2 id="icb-closeout-title">Command report is ready</h2>
      <p>Ended {new Date(state.closeout.endedAt).toLocaleString()} by {state.closeout.endedBy}. All {data.events.length} recorded changes remain timestamped.</p>
      {chooseOpenCall}
      <SavedCommandEvidence incidentId={data.incident.incidentId} revision={state.revision} closed/>
      <div><button type="button" onClick={() => window.print()}>Print Report</button><a href={emailReportHref}>Email Report</a><button type="button" onClick={() => setHistoryOpen(true)}>View Activity</button><button type="button" className="secondary" onClick={returnToPortal}>Return to Portal</button></div>
    </section>}
    <section className="icb-print-report" aria-hidden="true">
      <h1>Stickney Fire Department — Command Board Report</h1>
      <p><strong>{data.incident.address || "Address not provided"}</strong><br />{data.incident.callType || "Call type not provided"} · Report {data.incident.reportNumber || "Unavailable"}</p>
      <p>Dispatched: {new Date(data.incident.dispatchedAt).toLocaleString()}<br />Ended: {state.closeout.endedAt ? new Date(state.closeout.endedAt).toLocaleString() : "Active"}</p>
      <h2>Timestamped activity</h2>
      {data.events.slice().reverse().map((event) => <article key={event.id}><time>{historyTime(event.createdAt)}</time><strong>{event.summary}</strong><span>{event.actor}</span></article>)}
    </section>

    <header className="icb-reference-header">
      <button className="icb-brand" onClick={returnToPortal} aria-label="Return to operations portal">
        <b>SFD</b>
        <span><small>STICKNEY FIRE DEPARTMENT</small><strong>COMMAND BOARD</strong></span>
      </button>
      <div className="icb-address">
        <div className={styles.addressActions}>
          <button type="button" className={styles.callAddress} onClick={()=>setPlanScope(editorScope)} aria-haspopup="dialog">
            {address}
          </button>
          {activeCalls.length > 1 && <button type="button" className={styles.switchCall} onClick={showPicker}
            disabled={saving} aria-haspopup="dialog" aria-label={`Choose open call (${activeCalls.length})`}>{activeCalls.length} calls ▾</button>}
        </div>
        <div className={`${styles.headerStatus} ${!online || !readHealthy ? styles.connectionWarning : ""}`}>
          {toneUnavailable && <b role="status">PAR sound unavailable on this device</b>}
          <span role="status">{!online || !readHealthy ? "Updates interrupted · Last known incident shown" : data.connection.label}</span>
          {!data.canManage && <b>Read only</b>}
        </div>
      </div>
      <button className="icb-add-note" type="button" disabled={commandDisabled} aria-haspopup="dialog"
        onClick={()=>setNoteScope(editorScope)}>Add Note</button>
      <div className="icb-header-par"><span>PAR COUNTDOWN</span><strong className={parSeconds === 0 ? "due" : ""}>{parSeconds === 0 ? "DUE" : parText}</strong></div>
      <label className="icb-interval"><span>INTERVAL</span><select disabled={criticalDisabled} value={state.par.intervalMinutes} onChange={(event) => void mutate({ action: "set-par-interval", intervalMinutes: Number(event.target.value) })}>{[10, 15, 20, 30].map((minutes) => <option key={minutes} value={minutes}>{minutes}</option>)}</select></label>
      <button className="icb-header-action" disabled={criticalDisabled} onClick={() => { void armAlertTone(); void mutate({ action: "toggle-par" }); }}>{state.par.status === "running" ? "Pause" : "Start"}</button>
      <button className="icb-header-action" disabled={criticalDisabled} onClick={() => setConfirm({ kind: "reset-par", scope: editorScope, revision: state.revision })}>Reset</button>
      <label className="icb-radio"><span>RADIO CHANNEL</span><input disabled={commandDisabled} value={radioDraft} maxLength={80} onFocus={() => setEditingRadio(true)} onChange={(event) => setRadioDraft(event.target.value)} onBlur={saveRadio} placeholder="Not assigned" /></label>
      <button className="icb-fullscreen" onClick={() => void toggleFullscreen()}>{isFullscreen ? "EXIT FULL SCREEN" : "FULL SCREEN"}</button>
      <div className={styles.emergencyActions}>
        {state.mayday.active && <button type="button" onClick={()=>setMaydayEditorScope(editorScope)} aria-haspopup="dialog">MAYDAY Details</button>}
        <button className={`icb-mayday ${state.mayday.active ? "active" : ""}`} disabled={criticalDisabled}
          onClick={() => state.mayday.active ? setResolutionScope(editorScope) : setConfirm({ kind: "mayday", scope:editorScope, revision:state.revision })}>
          {state.mayday.active ? "RESOLVE MAYDAY" : "MAYDAY"}
        </button>
      </div>
    </header>

    {(!online || !readHealthy) && <p className={styles.offlineInfo} role="status">Ordinary changes prepare one local draft for review after reconnecting. Timed and critical confirmations require a successful live refresh. The shared board stays unchanged until a save is confirmed.</p>}
    {notice && <div className="icb-notice" role="alert">{notice}<button onClick={() => setNotice("")}>Dismiss</button></div>}
    {recoveryPanel}
    {(editorConflict || reviewRadio) && <section className={`${styles.recovery} ${styles.editorReview}`} aria-label="Review command edits">
      <strong>{editorConflict ? "Saved command details changed while you were editing" : "Unsaved radio channel"}</strong>
      <p>Your draft is retained. Review the current department value before replacing it.</p>
      {reviewRadio && <div className={styles.editorReviewRow}>
        <p><b>Radio channel</b> · Your draft: {radioDraft || "Not assigned"} · Saved: {editors.radio.saved || "Not assigned"}</p>
        {editors.radio.conflict ? <><button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, radio: reviewCommandEditor(editors.radio, false) })}>Use saved radio</button><button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, radio: reviewCommandEditor(editors.radio, true) })}>Keep my radio draft</button></> : <button disabled={commandDisabled} onClick={saveRadio}>Save radio draft</button>}
      </div>}
      {editors.rit.conflict && <div className={styles.editorReviewRow}>
        <p><b>RIT</b> · Saved: {[editors.rit.saved.unitId,...(editors.rit.saved.additionalUnitIds ?? [])].filter(Boolean).join(", ") || "No unit"} · {employeeName(editors.rit.saved.chiefEmployeeId)} · {sentence(editors.rit.saved.readiness)}. Your draft remains in the RIT fields.</p>
        <button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, rit: reviewCommandEditor(editors.rit, false) })}>Use saved RIT</button><button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, rit: reviewCommandEditor(editors.rit, true) })}>Keep my RIT draft</button>
      </div>}
      {editors.rehab.conflict && <div className={styles.editorReviewRow}>
        <p><b>Rehab</b> · Saved: {editors.rehab.saved.providerUnitId || "No crew assigned"} · {employeeName(editors.rehab.saved.chiefEmployeeId)} · {editors.rehab.saved.assignmentNote || "No location entered"}. Your draft remains in the Rehab fields.</p>
        <button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, rehab: reviewCommandEditor(editors.rehab, false) })}>Use saved Rehab</button><button disabled={commandDisabled} onClick={() => setEditorState({ ...editors, rehab: reviewCommandEditor(editors.rehab, true) })}>Keep my Rehab draft</button>
      </div>}
    </section>}

    {isFullscreen && <select className={styles.sectionPicker} aria-label="Board section" value={screenSection} onChange={event => setScreenSection(event.target.value)}>
      {["Building Profile", "Units on Scene", "Assignment Status", "Command Positions", "Search Progress", "Units in Rehab", "Rehab Sector", "RIT Team", "Utilities & Support"].map(name => <option key={name}>{name}</option>)}
    </select>}
    <div key={editorScope} className={`icb-reference-grid ${styles.boardGrid}`}>
      <aside className="icb-reference-left">
        <section {...panelProps("Command Positions")} className="icb-dark-panel icb-command-positions">
          <header><span>COMMAND POSITIONS</span><small>{filledRoles} {filledRoles === 1 ? "ROLE" : "ROLES"}</small>{panelButton("Command Positions")}</header>
          <div className={styles.positionGrid}>
            {roles.map(role=>{
              const assignee = positionAssignee(state,role);
              return <button key={role} type="button" disabled={commandDisabled} data-assigned={!!assignee}
                onClick={()=>setPositionEditor({scope:editorScope,role})}>
                <span>{positionLabel(role)}</span>
                <strong>{assignee ? commandAssigneeLabel(assignee) : "Assign"}</strong>
              </button>;
            })}
            {data.canManage && <button className={styles.addPosition} type="button" disabled={commandDisabled}
              onClick={()=>setPositionEditor({scope:editorScope,role:null})}>+ Add position</button>}
          </div>
        </section>

        <section {...panelProps("Units on Scene")} className={`icb-dark-panel icb-onscene${unitsExpanded ? "" : " collapsed"}`}>
          <header data-roster={largeRoster || undefined}><button type="button" className="icb-panel-toggle" aria-label="Units on Scene" aria-expanded={unitsExpanded} onClick={() => panel ? setZoom(null) : setUnitsExpanded((current) => !current)}><span>{largeRoster && !panel ? "UNITS" : "UNITS ON SCENE"}</span><b>{unitsExpanded ? "−" : "+"}</b></button><div className="icb-onscene-heading-actions"><small>{onSceneUnits.length} {onSceneUnits.length === 1 ? "UNIT" : "UNITS"}</small>
            {largeRoster && <button type="button" className={styles.freeFirst} aria-pressed={freeFirst}
              aria-label={`Show available crews first (${freeCrews.size})`}
              title="Bring free on-scene and staged crews to the top. Tap again for original order."
              onClick={event=>{
                event.currentTarget.closest("section")?.scrollTo(0,0);
                setUnitsExpanded(true);
                setFreeFirst(value=>!value);
              }}>Free {freeCrews.size}</button>}
            <button type="button" disabled={commandDisabled} aria-expanded={showManualUnitEntry} onClick={(event) => { event.currentTarget.closest("section")?.scrollTo(0,0); setUnitsExpanded(true); setShowManualUnitEntry((current) => !current); }}>+ ADD UNIT</button></div>{panelButton("Units on Scene")}</header>
          {unitsExpanded && <>
          {showManualUnitEntry && <form className="icb-add-unit-form" onSubmit={(event) => { event.preventDefault(); addManualUnit(); }}>
            <input autoFocus aria-label="Unit name or identifier" disabled={commandDisabled} maxLength={32} value={manualUnitDraft} onChange={(event) => setManualUnitDraft(event.target.value)} placeholder="Type unit, e.g. BC 1" />
            <button type="submit" disabled={commandDisabled || !manualUnitDraft.trim()}>{returningUnit ? "RETURN" : "ADD"}</button>
            <button type="button" disabled={commandDisabled} onClick={() => { setManualUnitDraft(""); setShowManualUnitEntry(false); }}>CANCEL</button>
            {releasedUnits.length > 0 && <label className={styles.returnUnit}>Return a released unit to Staging
              <select disabled={commandDisabled || Boolean(manualUnitDraft && !returningUnit)} value={returningUnit || ""} onChange={event => setManualUnitDraft(event.target.value)}>
                <option value="">Select released unit</option>
                {releasedUnits.map(id => <option key={id}>{id}</option>)}
              </select>
            </label>}
          </form>}
          <div className="icb-unit-cards">{unitCards.map((unitId) => {
            const index = onSceneUnits.indexOf(unitId);
            const unit = state.units[unitId];
            const draggable = !commandDisabled;
            return <button key={unitId} data-drag-unit={unitId} draggable={draggable} disabled={commandDisabled} aria-pressed={selectedUnit === unitId} title={draggable ? "Tap to select, or drag to a floor, side or Rehab" : undefined} style={{ "--unit-color": ["#d9932f", "#32a975", "#28a9d1"][index % 3] } as CSSProperties} className={selectedUnit === unitId ? "selected" : ""} onDragStart={(event) => startUnitDrag(event, unitId)} onClick={() => toggleUnit(unitId)}><strong>{unitId}</strong>{missingFromDispatch(unitId) && <span className={styles.editorHint} title="Saved on the board but missing from the latest dispatch list">Verify roster</span>}<span>{largeRoster && freeCrews.has(unitId) ? "Free · " : ""}{unit?.status || "Responding"}</span><i /></button>;
          })}</div>
          <div className="icb-stage-strip">
            <span>{panel === "Units on Scene"
              ? selectedUnit ? `${selectedUnit} selected. Minimize to place on the board.` : "Tap a unit, then minimize to place it."
              : selectedUnit ? `${selectedUnit} selected. Tap a floor, side or Rehab.` : "Tap to select, or hold and drag to a floor, side or Rehab."}</span>
            {stagedUnits.filter(id=>freeCrews.has(id)).map((unitId) => <button type="button" key={unitId} disabled={commandDisabled} aria-pressed={selectedUnit === unitId} onClick={() => toggleUnit(unitId)} data-drag-unit={unitId} draggable={!commandDisabled} onDragStart={(event) => startUnitDrag(event, unitId)}>{unitId}</button>)}
          </div>
          </>}
        </section>

        <section {...panelProps("Assignment Status")} className={`icb-dark-panel icb-assignment-panel${assignmentsExpanded ? "" : " collapsed"}`}>
          <header><button type="button" className="icb-panel-toggle" aria-expanded={assignmentsExpanded} onClick={() => panel ? setZoom(null) : setAssignmentsExpanded((current) => !current)}><span>ASSIGNMENT STATUS</span><b>{assignmentsExpanded ? "−" : "+"}</b></button><small>{onSceneUnits.length} {onSceneUnits.length === 1 ? "UNIT" : "UNITS"}</small>{panelButton("Assignment Status")}</header>
          {assignmentsExpanded && <div className="icb-assignment-list">{onSceneUnits.map((unitId) => {
            const unit = state.units[unitId];
            const confirmed = state.par.confirmations[unitId];
            return <article key={unitId} className={selectedUnit === unitId ? "selected" : ""} onClick={() => toggleUnit(unitId)}>
              <div data-drag-unit={unitId} draggable={!commandDisabled}
                role="button" tabIndex={commandDisabled ? -1 : 0} aria-disabled={commandDisabled} aria-pressed={selectedUnit === unitId}
                title={commandDisabled ? undefined : "Tap to select or hold and drag to a floor, side or Rehab"}
                onDragStart={event=>startUnitDrag(event,unitId)}
                onKeyDown={event=>{if(event.key==="Enter" || event.key===" "){event.preventDefault();toggleUnit(unitId);}}}>
                <strong>{unitId}</strong><small>{unit ? `${unit.floor || (unit.side ? "Outside" : "No level")} · ${unit.side ? `Side ${unit.side}` : "No side"}` : "Not assigned"}</small>
                {assignmentTimer(unitId)}
                {unit?.crewNames && <small className={styles.crewNames}>{unit.crewNames}</small>}
              </div>
              <button type="button" className="icb-edit-assignment" disabled={commandDisabled} onClick={(event) => { event.stopPropagation(); openAssignmentEditor(unitId); }}>{chiefDuty(state,unitId) || (idleOnScene(unit) && inRit(state,unitId) ? "RIT" : idleOnScene(unit) && state.rehab.providerUnitId === unitId ? "Rehab crew" : unit?.assignment || "Assign unit")}</button>
              <button className={confirmed ? "confirmed" : ""} disabled={criticalDisabled || Boolean(confirmed)} onClick={(event) => { event.stopPropagation(); void mutate({ action: "confirm-par-unit", unitId }); }}>{confirmed ? "PAR ✓" : "PAR"}</button>
            </article>;
          })}</div>}
        </section>
      </aside>

      <main className="icb-reference-center">
        <section {...panelProps("Building Profile")} className="icb-dark-panel icb-building-panel">
          <header className="icb-building-heading">
            <div><span>TACTICAL WORKSHEET</span><h2>BUILDING PROFILE</h2></div>
            <div className="icb-building-settings">
              <button type="button" className={styles.callPar} disabled={criticalDisabled}
                onClick={() => setConfirm({ kind: "call-par", scope: editorScope, revision: state.revision })}>Call for PAR</button>
              <label><span>BUILDING HEIGHT</span><select disabled={commandDisabled} value={state.building.floorCount || data.preplan?.floorCount || ""} onChange={(event) => void mutate({ action: "set-building", floorCount: Number(event.target.value), basement: state.building.basement })}><option value="" disabled aria-label="Height unconfirmed"></option>{Array.from({ length: 20 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count} {count === 1 ? "Floor" : "Floors"}</option>)}</select></label>
              <label className="icb-basement"><input type="checkbox" disabled={commandDisabled} checked={state.building.basement === "present"} onChange={(event) => void mutate({ action: "set-building", floorCount, basement: event.target.checked ? "present" : "none" })} /><span>BASEMENT</span></label>
              <button type="button" className="icb-add-hazard" disabled={commandDisabled} onClick={() => { setHazardDraft({ label: "", floor: activeLevel, side: "" }); setHazardEditorOpen(true); }}>+ HAZARD</button>{panelButton("Building Profile")}
            </div>
          </header>

          {emergency && <button type="button" className={styles.emergencySummary} onClick={()=>setMaydayEditorScope(editorScope)}>
            <strong>MAYDAY · {emergency.floor || "Floor unknown"}</strong>
            <span>{emergency.names || "Names unknown"} · {emergency.crew || "Crew unknown"} · Channel {emergency.channel || "unknown"}</span>
            <span>Alarm upgraded {emergency.alarmUpgraded} · Extra ambulance {emergency.extraAmbulance}</span>
          </button>}
          {retainedLevels.length > 0 && <p className={styles.retainedLevels} role="status">Recorded crews, hazards or search results keep {retainedLevels.join(", ")} visible despite the current building profile. Review these levels before clearing any record.</p>}
          {data.canManage && panel === "Building Profile" && <div className={styles.placement}>
            <select aria-label="Unit to place" value={selectedUnit} disabled={commandDisabled} onChange={event => setSelectedUnit(event.target.value)}>
              <option value="">Select unit</option>
              {onSceneUnits.map(id => <option key={id} value={id}>{id} — {state.units[id]?.assignment || "Unassigned"}</option>)}
            </select>
            <button type="button" disabled={!selectedUnit || commandDisabled} onClick={() => openAssignmentEditor(selectedUnit)}>Edit</button>
            <button type="button" disabled={!selectedUnit || commandDisabled} onClick={() => placeInRehab(selectedUnit)}>Rehab</button>
            <button type="button" disabled={!selectedUnit} onClick={() => setSelectedUnit("")}>Deselect</button>
            <small role="status">{selectedUnit ? `${selectedUnit} · ${state.units[selectedUnit]?.assignment || "Unassigned"}. Tap a floor or outside side, then review and save.` : "Select a unit to place it. Tap a floor to view it."}</small>
          </div>}
          {roofCrews.length > 0 && <section className={styles.roofCrews} aria-label="Units on Roof">
            <strong>Roof · {roofCrews.length}</strong>
            {roofCrews.map(([id,unit])=><button type="button" key={id} disabled={commandDisabled}
              aria-label={id+" · "+unit.assignment+" · Roof"} data-drag-unit={id} draggable={!commandDisabled}
              onDragStart={event=>startUnitDrag(event,id)} onClick={()=>openAssignmentEditor(id)}>
              {id} · {unit.assignment} {assignmentTimer(id)}
            </button>)}
          </section>}
          {roofHazards.length > 0 && <section className={styles.roofHazards} aria-label="Roof hazards">
            <strong>Roof</strong>
            {roofHazards.map(hazard => <button type="button" className={`icb-hazard-chip ${hazard.status}`} key={hazard.id}
              disabled={commandDisabled} onClick={() => openHazardStatusEditor(hazard)}>
              {hazard.label} · {sentence(hazard.status)}
            </button>)}
          </section>}
          {levels.length > 1 && <nav className="icb-floor-tabs" aria-label="Building floors">{levels.map((level) => <button type="button" key={level} data-mayday-floor={emergency?.floor === level || undefined} aria-pressed={activeLevel === level} className={activeLevel === level ? "active" : ""} onClick={() => selectFloor(level)}>{level}</button>)}</nav>}

          {hazardEditorOpen && <form className="icb-hazard-editor" onSubmit={(event) => { event.preventDefault(); if (!hazardDraft.label.trim()) return setNotice("Select or type a hazard."); setHazardEditorOpen(false); void mutate({ action: "add-hazard", ...hazardDraft }); }}>
            <label><span>HAZARD</span><input autoFocus list="icb-hazard-options" value={hazardDraft.label} onChange={(event) => setHazardDraft((current) => ({ ...current, label: event.target.value }))} placeholder="Select or type a hazard" /><datalist id="icb-hazard-options">{hazardOptions.map((hazard) => <option key={hazard}>{hazard}</option>)}</datalist></label>
            <label><span>PLACE IT</span><select value={hazardDraft.side ? `side:${hazardDraft.side}` : `floor:${hazardDraft.floor}`} onChange={(event) => { const [kind, value] = event.target.value.split(":"); setHazardDraft((current) => kind === "side" ? { ...current, floor: "", side: value as TacticalHazard["side"] } : { ...current, floor: value, side: "" }); }}><optgroup label="Inside building">{levels.map((level) => <option key={level} value={`floor:${level}`}>{singleUnconfirmed ? "Inside / floor unconfirmed" : level}</option>)}</optgroup><optgroup label="Outside building"><option value="floor:Roof">Roof</option>{["A", "B", "C", "D"].map((side) => <option key={side} value={`side:${side}`}>Side {side}</option>)}</optgroup></select></label>
            <button type="submit">Place Hazard</button><button type="button" onClick={() => setHazardEditorOpen(false)}>Cancel</button>
          </form>}

          <div className={`icb-building-orientation ${styles.outsideOrientation}`}>
            <button type="button" className={styles.roofTarget} data-drop-floor="Roof" disabled={commandDisabled}
              data-mayday-floor={emergency?.floor === "Roof" || undefined}
              onClick={()=>selectFloor("Roof")} onDrop={event=>dropUnitOnFloor(event,"Roof")}
              onDragOver={event=>{if (!commandDisabled) {event.preventDefault();event.dataTransfer.dropEffect="move";}}}>
              Roof
            </button>
            {outsideSide("C")}
            {outsideSide("B")}
            <div className="icb-building-stack" aria-label="Selectable stacked building floors">
              {levels.map((level, index) => {
                const floorUnits = unitsAtLevel(level);
                return <div role="button" tabIndex={0} aria-label={singleUnconfirmed ? "Inside building, floor unconfirmed" : undefined} aria-pressed={activeLevel === level} data-mayday-floor={emergency?.floor === level || undefined} key={level} data-drop-floor={level} className={`icb-building-floor${activeLevel === level ? " active" : ""}`} style={{ "--floor-order": index } as CSSProperties} onDragOver={(event) => { if (!commandDisabled) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }} onDrop={(event) => dropUnitOnFloor(event, level)} onClick={() => selectFloor(level)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectFloor(level); } }}>
                  <span>{!singleUnconfirmed && `LEVEL ${levels.length - index}`}</span>
                  <strong>{!singleUnconfirmed && level}{emergency?.floor === level && <small className={styles.floorAlert}>MAYDAY</small>}</strong>
                  <div>{floorUnits.length ? floorUnits.map(([unitId, unit]) => <span role="button" tabIndex={0} data-drag-unit={unitId} draggable={!commandDisabled} className="icb-floor-unit" key={unitId} title={`${unit.assignment} · Side ${unit.side || "unassigned"} · drag or tap to reassign`} onDragStart={(event) => startUnitDrag(event, unitId)} onClick={(event) => { event.stopPropagation(); openAssignmentEditor(unitId); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); openAssignmentEditor(unitId); } }}>{unitId}{unit.side && <small>{unit.side}</small>}{assignmentTimer(unitId)}</span>) : <em>No crews assigned</em>}{state.hazards.filter((hazard) => hazard.floor === level && !hazard.side).map((hazard) => <span role="button" tabIndex={0} className={`icb-hazard-chip ${hazard.status}`} key={hazard.id} title={`${hazard.label} · ${hazard.status}${hazard.mitigationNote ? ` · ${hazard.mitigationNote}` : ""} · updated ${formatTime(hazard.updatedAt)}`} onClick={(event) => { event.stopPropagation(); openHazardStatusEditor(hazard); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); openHazardStatusEditor(hazard); } }}>{hazard.status === "active" ? "⚠" : hazard.status === "mitigated" ? "◐" : "✓"} {hazard.label}</span>)}</div>
                </div>;
              })}
            </div>
            {outsideSide("D")}
            {outsideSide("A")}
          </div>
        </section>

        <div className="icb-lower-center">
          <section {...panelProps("Rehab Sector")} className={`icb-dark-panel icb-rehab-sector ${styles.centerDisclosure}`}>
            <header>
              <button type="button" className="icb-panel-toggle" aria-expanded={rehabOpen} aria-controls="icb-rehab-fields" onClick={() => toggleSector("Rehab Sector", () => setRehabExpanded(current => !current))}><span>REHAB SECTOR</span><b aria-hidden="true">{rehabOpen ? "−" : "+"}</b></button>
              <small>{!rehabOpen && rehabDirty ? "Unsaved edits" : state.rehab.providerUnitId || (state.rehab.chiefEmployeeId ? "Chief · "+commandAssigneeLabel(state.rehab.chiefEmployeeId) : "Not assigned")}</small>{panelButton("Rehab Sector")}
            </header>
            <div id="icb-rehab-fields" className="icb-rehab-fields" hidden={!rehabOpen}>
              <label><span>REHAB CREW / AMBULANCE</span>
                <select disabled={commandDisabled} value={rehabDraft.providerUnitId} onChange={event => setRehabDraft({...rehabDraft, providerUnitId:event.target.value})}>
                  <option value="">Not assigned</option>
                  {rehabDraft.providerUnitId && !onSceneUnits.includes(rehabDraft.providerUnitId) && <option disabled value={rehabDraft.providerUnitId}>{rehabDraft.providerUnitId} · unavailable</option>}
                  {onSceneUnits.map(id => {
                    const resting = state.rehab.unitIds.includes(id) || state.units[id]?.status === "Rehab";
                    return <option key={id} value={id} disabled={resting || reservedRit(id) || !!reservedChief(id)}>{id}{reservedRit(id) ? " · RIT" : resting ? " · resting" : reservedChief(id) ? " · Chief" : ""}</option>;
                  })}
                </select>
              </label>
              {chiefPicker("rehab",rehabChiefs)}
              {staleRehabChief && <p className={styles.editorHint} role="alert">Rehab Chief is unavailable. Choose another unit or clear the selection.</p>}
              <label className="icb-rehab-note"><span>REHAB ASSIGNMENT / LOCATION</span><input disabled={!data.canManage} maxLength={120} value={rehabDraft.assignmentNote} onChange={(event) => setRehabDraft((current) => ({ ...current, assignmentNote: event.target.value }))} placeholder="Type assignment or rehab location" /></label>
              {rehabDirty && <p className={styles.editorHint} role="status">{editors.rehab.conflict ? "Saved Rehab changed. Review the comparison above before saving." : "Unsaved Rehab changes"}</p>}
              <p className={styles.sectorHelp}>Choose the unit running Rehab. Use Units in Rehab for crews resting here.</p>
              <button disabled={commandDisabled || staleRehabChief || editors.rehab.conflict || Boolean(rehabDraft.providerUnitId && (!onSceneUnits.includes(rehabDraft.providerUnitId) || reservedRit(rehabDraft.providerUnitId) || state.rehab.unitIds.includes(rehabDraft.providerUnitId)))} onClick={() => {
                const sector = { ...rehabDraft, assignmentNote: rehabDraft.assignmentNote.trim().replace(/\s+/g, " ") };
                setRehabDraft(sector);
                void mutate({ action: "set-rehab-sector", ...sector });
              }}>SAVE REHAB</button>
            </div>
          </section>

          <section {...panelProps("RIT Team")} className={`icb-dark-panel icb-rit-team ${styles.centerDisclosure}`}>
            <header>
              <button type="button" className="icb-panel-toggle" aria-expanded={ritOpen} aria-controls="icb-rit-fields" onClick={() => toggleSector("RIT Team", () => setRitExpanded(current => !current))}><span>RIT TEAM</span><b aria-hidden="true">{ritOpen ? "−" : "+"}</b></button>
              <small className={!savedRitProblems.length && state.rit.readiness === "ready" ? "ready" : ""}>{savedRitProblems.length ? "Review units" : !ritOpen && ritDirty ? "Unsaved edits" : `${sentence(state.rit.readiness)}${state.rit.additionalUnitIds?.length ? ` · ${state.rit.additionalUnitIds.length+1} units` : ""}`}</small>{panelButton("RIT Team")}
            </header>
            <div id="icb-rit-fields" className="icb-rit-fields" hidden={!ritOpen}>
              {chiefPicker("rit",ritChiefs)}
              {staleRitChief && <p className={styles.editorHint} role="alert">RIT Chief is unavailable. Choose another unit or clear the selection.</p>}
              <label><span>RIT UNIT</span><select disabled={!data.canManage} value={ritDraft.unitId} onChange={(event) => setRitDraft((current) => ({ ...current, unitId: event.target.value }))}><option value="" disabled={extraRit.length>0}>Assign unit</option>{onSceneUnits.map((unitId) => <option key={unitId} value={unitId} disabled={extraRit.includes(unitId) || !!reservedChief(unitId) || unitId === state.rehab.providerUnitId || unitId === rehabDraft.providerUnitId || state.rehab.unitIds.includes(unitId)}>{unitId}</option>)}</select></label>
              <label><span>READINESS</span><select disabled={!data.canManage} value={ritDraft.readiness} onChange={(event) => setRitDraft((current) => ({ ...current, readiness: event.target.value as typeof current.readiness }))}><option value="not_reported">Not reported</option><option value="assembling">Assembling</option><option value="ready">Ready</option></select></label>
              {ritDraft.unitId && <fieldset className={styles.extraRit} disabled={!data.canManage || saving}>
                <legend>Additional RIT units</legend>
                {extraRit.map(id => <div key={id}>
                  <span>{id}{unavailableRit.includes(id) && " · unavailable"}</span>
                  <button type="button" aria-label={`Remove ${id} from RIT`}
                    onClick={() => setRitDraft({...ritDraft, additionalUnitIds:extraRit.filter(unit => unit !== id)})}>Remove</button>
                </div>)}
                {unavailableRit.length > 0 && <span role="alert">Remove unavailable units before saving RIT.</span>}
                <AddRitUnit key={editorScope} units={ritOptions}
                  onAdd={id => setRitDraft({...ritDraft, additionalUnitIds:[...extraRit,id]})}/>
              </fieldset>}
              {ritDirty && <p className={styles.editorHint} role="status">{editors.rit.conflict ? "Saved RIT changed. Review the comparison above before saving." : "Unsaved RIT changes"}</p>}
              {blockedReady.length > 0 && <p className={styles.editorHint} role="alert">Review {blockedReady.join(", ")}. Ready requires available crews on scene, staged or assigned to RIT. Check dispatch and Rehab.</p>}
              {ritDraft.readiness === "ready" && !ritDraft.unitId && <p className={styles.editorHint} role="status">Assign a RIT unit before marking the team ready.</p>}
              <button disabled={commandDisabled || staleRitChief || editors.rit.conflict || unavailableRit.length > 0 || inRit(proposed,state.rehab.providerUnitId) || (ritDraft.readiness === "ready" && (!ritDraft.unitId || blockedReady.length > 0))} onClick={() => void mutate({ action: "set-rit", ...ritDraft })}>SAVE RIT</button>
            </div>
          </section>
        </div>
      </main>

      <aside className="icb-reference-right">
        <section {...panelProps("Search Progress")} className={`icb-dark-panel icb-search-panel ${styles.searchPanel}${searchExpanded ? ` ${styles.expanded}` : ""}`}>
          <header><button type="button" className={styles.searchToggle} disabled={!canExpand} data-panel-toggle aria-label={searchExpanded ? "Minimize Search Progress" : "Expand Search Progress"} aria-expanded={searchExpanded} title={searchExpanded ? "Return Search Progress to the board" : "Expand Search Progress"} onClick={() => togglePanel("Search Progress")}><span>SEARCH PROGRESS</span><small>{searchExpanded ? "MINIMIZE ↙" : "EXPAND ↗"}</small></button>{searchExpanded && panelMayday}</header>
          <div className="icb-search-head"><span>LEVEL</span>{searchPhases.map((phase) => <span key={phase}>{phase.toUpperCase()}</span>)}</div>
          <div className="icb-search-grid">{levels.map((level) => <div className="icb-search-row" key={level} data-mayday-floor={emergency?.floor === level || undefined}><strong>{!singleUnconfirmed && level}</strong>{searchPhases.map((phase) => {
            const status = searchStatus(level, phase);
            return <button key={phase} aria-label={`${level} ${phase} search, ${status.replaceAll("_", " ")}`} className={status} disabled={criticalDisabled || status === "confirmed"} onClick={() => changeSearch(level, phase)}><i />{status === "not_started" ? "—" : status === "in_progress" ? "ACTIVE" : "CLEAR"}</button>;
          })}</div>)}</div>
          <div className="icb-search-key"><span><i className="active" /> ACTIVE</span><span><i className="clear" /> CLEAR</span></div>
        </section>

        <section {...panelProps("Units in Rehab")} className="icb-dark-panel icb-rehab-list" onDragOver={(event) => { if (!commandDisabled) event.preventDefault(); }} onDrop={dropUnitInRehab}>
          <header><span>UNITS IN REHAB</span><small>{state.rehab.unitIds.length}</small>{panelButton("Units in Rehab")}</header>
          <div>{selectedUnit && <button className={styles.rehabAction} type="button" disabled={commandDisabled} onClick={() => placeInRehab(selectedUnit)}>Move {selectedUnit} to Rehab</button>}
          {state.rehab.unitIds.length ? state.rehab.unitIds.map((unitId) => <article key={unitId}><button type="button" className={styles.rehabAction} data-drag-unit={unitId} draggable={!commandDisabled && onSceneUnits.includes(unitId)} onDragStart={event=>startUnitDrag(event,unitId)} disabled={commandDisabled || !onSceneUnits.includes(unitId)} onClick={() => openAssignmentEditor(unitId)} aria-label={unitId}>{unitId}{assignmentTimer(unitId)}</button><span>{state.rehab.assignmentNote || employeeName(state.rehab.chiefEmployeeId)}</span></article>) : <p>{data.canManage ? "Select a unit and tap Rehab, or drag it here." : "No units in Rehab"}</p>}</div>
        </section>

        <section {...panelProps("Utilities & Support")} className="icb-dark-panel icb-utilities">
          <header><span>UTILITIES &amp; SUPPORT</span><small>RESOURCE STATUS</small>{panelButton("Utilities & Support")}</header>
          <small className={styles.resourceHint}>Select a status to record it.</small>
          {supportResources.map(resource => <label key={resource} className={styles.resource}>
            <strong>{resource}</strong>
            <select aria-label={`${resource} status`} disabled={commandDisabled} value={state.support[resource] ?? "not_reported"}
              onChange={event => void mutate({ action: "set-support", resource, status: event.target.value as typeof supportStatuses[number] })}>
              {supportStatuses.map(status => <option key={status} value={status}>{sentence(status)}</option>)}
            </select>
          </label>)}
        </section>
      </aside>
    </div>

    <footer className="icb-reference-footer">
      <span role="status" title={`Revision ${state.revision}${state.updatedBy ? ` · ${state.updatedBy}` : ""}`}>{saving ? "Saving…" : state.updatedAt ? `Last saved ${formatTime(state.updatedAt)}` : "No board changes yet"}</span>
      <div className="icb-footer-actions"><button type="button" onClick={() => setHistoryOpen(true)}>History · {data.events.length}</button><button type="button" className="end" disabled={criticalDisabled || state.mayday.active} onClick={() => setConfirm({ kind: "end-call", scope: editorScope, revision: state.revision })}>End Call</button></div>
    </footer>
  </section>;
}
