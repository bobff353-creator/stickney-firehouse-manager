"use client";
import {CheckAlertActions} from "./check-alert-actions";
import { operationalStatusLabel } from "./workflow-status";
import './board-configuration.css';
import type { OperationsReadiness } from './operations-readiness';
import { respondingUnitsIncludeUnit } from './respond-device';
import type { Program } from './tv-model';
import StationBoard from './station-board';
import type { StationBulletins } from './chief-board-panel';
import type { SchedulePayload } from './staffing-rotation';
import { STICKNEY_BOARD_SECONDS, RESPOND_ALERT_DURATION_SECONDS } from './respond-device';

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatEmployeeName } from "./employee-names";
import { nextOperationsShiftChange } from "./operations-shift-time";
import { createTvExitVisibility } from "./tv-exit-visibility";
import ChiefBoardPanel from "./chief-board-panel";
import { ifsiScheduleSource } from "./lib/training-parsers";
import type { TrainingProvider as SavedTrainingProvider } from "./lib/external-feeds";
import { useBoardFeeds, trainingFeedsChanged } from "./use-board-feeds";
import TrainingSourceEditor from './training-source-editor';
import { TrainingClassCards } from './training-class-cards';
import trainingStyles from './training-source.module.css';
import { isTrainingSource, trainingSources, type TrainingSourceId } from './lib/training-sources';
import { refreshPermissions } from "./use-permissions";
import { savedFeedLabel } from "./board-feeds-client";
import StaffingRotation, { type NewMember, type StaffingPerson } from "./staffing-rotation";
import BoardLinksEditor, { BoardSectionLinks } from './board-links-panel';
import { boardLinkSections, defaultBoardLinks, isBoardLinkSection, type BoardLinksSignal, type BoardLinkSectionId } from './board-links';
import linkStyles from './board-links.module.css';
import { createConditionalJsonReader } from './conditional-json-reader';
import { synchronizedSlide } from './board-sync-clock';
import BoardFatalities, { type UsfaData } from './board-fatalities';
import dynamic from 'next/dynamic';
import BoardManager from './board-manager';
import { announcementIsActive, boardSlideAt, defaultBoardConfiguration, type BoardConfiguration, type BoardConfigurationSignal } from './board-configuration';
const StationReadiness = dynamic(() => import('./station-readiness'));
import { BoardEquipmentSummary } from './board-equipment-summary';
import { onOperationalPush } from './operational-push-refresh';
import { useOperationalUpdates } from './use-operational-updates';
import BoardActiveCalls from './board-active-calls';
import { normalizeFleetApparatusName } from './respond-device';
import type { OperationalSection } from './operational-signals';

type BoardRoadClosure = { id:string;roadName:string;reason:string;path:Array<{lat:number;lng:number}>;detourLatitude:number|null;detourLongitude:number|null;startedAt:string;expectedClearAt:string|null };
export type BoardData = { fleetConfirmed?: boolean; staffingSource?: 'daily_log' | 'department_schedule'; fleetIssuesAvailable?: boolean; asOf: string; currentShift: string; onDuty: StaffingPerson[]; newMembers: NewMember[]; officerInCharge: string | null; staffing: { filled: number; required: number; complete: boolean }; equipmentIssues: Array<{ id?: string; item: string; status: string; detail: string; recheck?: import("./lib/fleet-projections").Recheck }>; activeCalls: Array<{ reportNumber: string; timeOut: string; respondingUnits: string; address: string; callType: string; narrative?: string; source?: string }>; apparatus: Array<{ unit: string; status: string; outOfService?: boolean }>; roadClosures:BoardRoadClosure[]; error?: string };
export type CurrentDuty = { dayOfWeek: number; shiftKey: "morning" | "afternoon" | "night"; duty: string; fleetChecks?: Array<{ meterStatus?: string; apparatusId: string; unit: string; checkType: "daily" | "weekly" | "inventory" | "air_pack" | "drug"; startTime: string; endTime: string; status: "pending" | "in_progress" | "completed" | "not_needed" }> };
export type DailyFleetCheck = { meterStatus?: string; apparatusId: string; unit: string; checkType: "daily" | "weekly" | "inventory" | "air_pack" | "drug"; startTime: string; endTime: string; status: "pending" | "in_progress"; startedAt: string | null };
export type CloseCallReport = { title: string; url: string; publishedAt: string; excerpt: string };
type WeatherDay = { date: string; condition: string; high: number | null; low: number | null; precipitationChance: number | null; windGust: number | null };
type WeatherHour = { time: string; condition: string; temperature: number; precipitationChance: number | null; windSpeed: number | null };
export type WeatherData = { location: string; days: WeatherDay[]; hours?: WeatherHour[]; source?: string; detailUrl?: string };
type FleetApparatus = { id:string; unitNumber:string; name:string; status:string };
type TrainingCourse = { title: string; dates: string; startDate: string; endDate: string; location: string; detail: string; url: string };
export type TrainingProvider = { name: string; shortName: string; sourceUrl: string; checked: string; courses: TrainingCourse[]; error?: string };
type WakeLockHandle = { release: () => Promise<void>; addEventListener: (type: "release", listener: () => void) => void };
type JsonResponse<T> = { ok: boolean; status: number; payload: T | null };
type BoardBundle = { dashboard?: JsonResponse<BoardData & { nextChangeAt?: number }>; duties?: JsonResponse<{ currentDuty?: CurrentDuty | null; dailyFleetChecks?: DailyFleetCheck[]; dailyConfirmed?: boolean; weeklyConfirmed?: boolean }>; fleet?: JsonResponse<{ apparatus?: FleetApparatus[] }>; error?: string };
type Rotation = "equipment" | "duty" | "news" | "fatalities" | "romeoville" | "ifsi" | "nipsta";
type HeaderRotation = "title" | "today" | "hourly" | "tomorrow";
const headerRotationOrder: HeaderRotation[] = ["title", "today", "hourly", "tomorrow"];
function boardDetourUrl(closure:BoardRoadClosure){const destination=closure.path.at(-1);if(!destination||closure.detourLatitude==null||closure.detourLongitude==null)return null;return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${destination.lat},${destination.lng}`)}&waypoints=${encodeURIComponent(`${closure.detourLatitude},${closure.detourLongitude}`)}&travelmode=driving`;}
function boardClosureTime(value:string|null){return value?new Date(value).toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"Until reopened";}
const initialTrainingProviders: Record<"romeoville" | "ifsi" | "nipsta", TrainingProvider> = {
  romeoville: { name: "Romeoville Fire Academy", shortName: "Romeoville", sourceUrl: "https://www.romeoville.org/562/Fire-Rescue-Courses", checked: "", courses: [] },
  ifsi: { name: "Illinois Fire Service Institute", shortName: "IFSI", sourceUrl: ifsiScheduleSource, checked: "", courses: [] },
  nipsta: { name: "NIPSTA Fire & Technical Rescue", shortName: "NIPSTA", sourceUrl: "https://nipsta.org/175/Fire-Technical-Rescue-Training", checked: "", courses: [] },
};
type AlertSegment = { frequencies: readonly number[]; duration: number; waveform?: OscillatorType; sweepTo?: number };
const alertTones = [
  { id: "minitor-two-tone", label: "Minitor Two-Tone Page", segments: [{ frequencies: [600], duration: 1, waveform: "sine" }, { frequencies: [900], duration: 3, waveform: "sine" }] },
  { id: "quick-call", label: "Quick-Call Two-Tone", segments: [{ frequencies: [1006], duration: 1, waveform: "sine" }, { frequencies: [1180], duration: 3, waveform: "sine" }] },
  { id: "plectron", label: "Plectron Tone-Out", segments: [{ frequencies: [1082], duration: 1, waveform: "sine" }, { frequencies: [701], duration: 3, waveform: "sine" }] },
  { id: "station-hi-lo", label: "Station Hi-Lo Alert", segments: [580, 760, 580, 760, 580, 760, 580, 760].map((frequency) => ({ frequencies: [frequency], duration: .32, waveform: "triangle" as OscillatorType })) },
  { id: "station-klaxon", label: "Station Klaxon", segments: [1, 0, 1, 0, 1].map((on) => ({ frequencies: on ? [440, 466] : [], duration: on ? .55 : .18, waveform: "sawtooth" as OscillatorType })) },
  { id: "siren-burst", label: "Electronic Siren Burst", segments: [{ frequencies: [320], sweepTo: 960, duration: 1.2, waveform: "sawtooth" }, { frequencies: [960], sweepTo: 360, duration: 1.2, waveform: "sawtooth" }] },
  { id: "air-horn", label: "Dual Air-Horn Alert", segments: [{ frequencies: [370, 493], duration: .85, waveform: "sawtooth" }, { frequencies: [], duration: .25 }, { frequencies: [370, 493], duration: .85, waveform: "sawtooth" }] },
  { id: "house-bell", label: "Firehouse Bell", segments: [1, 0, 1, 0, 1, 0, 1].map((on) => ({ frequencies: on ? [784, 1568] : [], duration: on ? .22 : .18, waveform: "sine" as OscillatorType })) },
  { id: "dispatch-warble", label: "Dispatch Warble", segments: [720, 980, 720, 980, 720, 980, 720, 980, 720, 980].map((frequency) => ({ frequencies: [frequency], duration: .16, waveform: "triangle" as OscillatorType })) },
  { id: "three-chime", label: "Three-Chime Station Alert", segments: [{ frequencies: [523, 659, 784], duration: .7, waveform: "sine" }, { frequencies: [], duration: .18 }, { frequencies: [659, 784, 988], duration: .7, waveform: "sine" }, { frequencies: [], duration: .18 }, { frequencies: [784, 988, 1175], duration: 1.1, waveform: "sine" }] },
] as const satisfies readonly { id: string; label: string; segments: readonly AlertSegment[] }[];
type AlertTone = typeof alertTones[number]["id"];
const alertToneIds = new Set<string>(alertTones.map((tone) => tone.id));
const displayName = formatEmployeeName;
const shiftLabel = (value: string) => value === "morning" ? "6:00 AM – Noon" : value === "afternoon" ? "Noon – 6:00 PM" : "6:00 PM – 6:00 AM";

function TrainingCourses({ provider, today }: { provider: TrainingProvider; today: string }) {
  const upcoming = provider.courses.filter(course => course.startDate > today);
  return <div className="training-board">
    <div className="training-provider"><span>Upcoming training</span><strong>{provider.name}</strong><small>{provider.error || (provider.checked ? `Official schedule checked ${provider.checked}` : "Loading official schedule…")}</small></div>
    <div className={`training-cards-list ${trainingStyles.list}`}>{upcoming.length ? <TrainingClassCards courses={upcoming} today={today}/> : <p className="board-empty">{provider.checked ? "No future classes remain in the saved schedule. Check the official site for changes." : "Classes have not been imported yet. An administrator can select + Manage classes to test and save the official schedule."}</p>}</div>
    <p className="training-disclaimer">Dates and availability can change. Confirm with the training provider before registering.</p>
  </div>;
}

export default function OperationsBoard({ device, deviceWarning, onScreenHealth, stationBoard = false, canManageRespondDevices = false, tvMode: stationTvMode = false, onTvModeChange, onNewActiveCall }: { device?:Program; deviceWarning?:string; onScreenHealth?:(delayed:boolean,sound:boolean)=>void; stationBoard?: boolean; canManageRespondDevices?: boolean; tvMode?: boolean; onTvModeChange?: (enabled: boolean) => void; onNewActiveCall?: (call: BoardData["activeCalls"][number]) => void }) {
  const [details, setDetails] = useState(false);
  const [tvPreview,setTvPreview]=useState<Program|null>(null);
  const [audioReady,setAudioReady]=useState(false);
  const tvUnit=device?.screen?.unit||'';
  const tvTone=device?.screen?.tone;
  const [bulletins, setBulletins] = useState<StationBulletins | null>(null);
  const [schedule, setSchedule] = useState<SchedulePayload | null>(null);
  const [readiness, setReadiness] = useState<OperationsReadiness|null>(null);
  const [checkSources, setCheckSources] = useState({ daily: false, weekly: false });
  const [managerOpen, setManagerOpen] = useState(false);
  const [configuration, setConfiguration] = useState(defaultBoardConfiguration);
  const [configurationConfirmed, setConfigurationConfirmed] = useState(false);
  const [announcementPreviewStart, setAnnouncementPreviewStart] = useState<number>();
  const [recognitionPreviewStart, setRecognitionPreviewStart] = useState<number>();
  const [previewConfiguration, setPreviewConfiguration] = useState<BoardConfiguration | null>(null);
  const [manageNotesRequest, setManageNotesRequest] = useState(0);
  const activeConfiguration = previewConfiguration ?? configuration;
  const tvMode = stationTvMode || Boolean(previewConfiguration);
  const stationView = stationBoard;
  const detailsVisible = stationBoard && details && !tvMode;
  const [detailGroup, setDetailGroup] = useState<"slide" | "notes" | "staffing" | "apparatus">("slide");
  const detailsButton = useRef<HTMLButtonElement>(null);
  const detailPicker = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!detailsVisible) return;
    const frame = requestAnimationFrame(() => {
      detailPicker.current?.focus({preventScroll:true});
      detailPicker.current?.closest("section")?.scrollIntoView({block:"nearest"});
    });
    return () => cancelAnimationFrame(frame);
  }, [detailsVisible]);
  function closeDetails() {
    setDetails(false);
    detailsButton.current?.focus();
  }
  const receiveConfiguration = useCallback((signal: BoardConfigurationSignal) => {
    setConfigurationConfirmed(signal.confirmed);
    if (signal.confirmed && !signal.canEdit) { setTvPreview(null); setManagerOpen(false); setPreviewConfiguration(null); }
    if (signal.denied) { setConfiguration(defaultBoardConfiguration()); setTvPreview(null); setManagerOpen(false); setPreviewConfiguration(null); }
    else if (signal.saved) setConfiguration(signal.saved.configuration);
  }, []);
  const packetReader = useRef(createConditionalJsonReader());
  const confirmedBundle = useRef<BoardBundle>({});
  const reloadRequested = useRef(false);
  const reloadTimer = useRef<number | null>(null);
  const [nextChangeAt, setNextChangeAt] = useState(0);
  const [boardLinks, setBoardLinks] = useState(() => ({ settings: defaultBoardLinks(), canEdit: false, confirmed: false }));
  const [linkEditor, setLinkEditor] = useState<BoardLinkSectionId | null>(null);
  const [trainingEditor, setTrainingEditor] = useState<TrainingSourceId | null>(null);
  const [linkMessage, setLinkMessage] = useState('');
  const receiveBoardLinks = useCallback((signal: BoardLinksSignal) => {
    if (signal.confirmed) trainingFeedsChanged(signal.settings?.trainingRevision);
    setBoardLinks(current => signal.denied ? { settings: defaultBoardLinks(), canEdit: false, confirmed: false } : {
      settings: signal.settings ?? current.settings, canEdit: signal.canEdit && signal.confirmed, confirmed: signal.confirmed,
    });
  }, []);
  const informational = useBoardFeeds(tvMode);
  const news = (informational.feeds.close_calls?.data?.items as CloseCallReport[] | undefined) ?? [];
  const displayedNews = tvMode ? news.slice(0, activeConfiguration.closeCalls === '3' ? 3 : 4) : news;
  const fatalities = informational.feeds.usfa?.data as UsfaData | null | undefined;
  const weather = informational.feeds.weather?.data as WeatherData | null | undefined;
  const trainingProviders = { ...initialTrainingProviders };
  for (const id of ["romeoville", "ifsi", "nipsta"] as const) {
    const snapshot = informational.feeds[`training_${id}`];
    const provider = snapshot?.data as SavedTrainingProvider | null | undefined;
    trainingProviders[id] = {
      ...initialTrainingProviders[id],
      sourceUrl: trainingSources[id].sourceUrl,
      checked: provider?.checkedAt ?? "",
      error: savedFeedLabel(snapshot, informational.unconfirmed.bulletins),
      courses: (provider?.upcoming ?? []).map(course => ({ ...course, dates: new Date(`${course.startDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }) })),
    };
  }
  const [data, setData] = useState<BoardData | null>(null), [currentDuty, setCurrentDuty] = useState<CurrentDuty | null>(null), [dailyFleetChecks, setDailyFleetChecks] = useState<DailyFleetCheck[]>([]), [error, setError] = useState(""), [clock, setClock] = useState(new Date()), [rotation, setRotation] = useState<Rotation>("equipment"), [headerRotation, setHeaderRotation] = useState<HeaderRotation>("title");
  const [alertEnabled, setAlertEnabled] = useState(false), [alertTone, setAlertTone] = useState<AlertTone>("minitor-two-tone"), [alertPanelOpen, setAlertPanelOpen] = useState(false);
  const [rotationPaused,setRotationPaused]=useState(false),[lastRefresh,setLastRefresh]=useState<Date|null>(null);
  const [tvExitVisible, setTvExitVisible] = useState(false);
  useEffect(() => {
    if (!tvMode) return;
    const visibility = createTvExitVisibility(setTvExitVisible, (callback, delay) => window.setTimeout(callback, delay), (id) => window.clearTimeout(id));
    const reveal = () => visibility.reveal();
    window.addEventListener("pointermove", reveal, { passive: true });
    window.addEventListener("pointerdown", reveal, { passive: true });
    window.addEventListener("keydown", reveal);
    return () => {
      visibility.dispose();
      window.removeEventListener("pointermove", reveal);
      window.removeEventListener("pointerdown", reveal);
      window.removeEventListener("keydown", reveal);
    };
  }, [tvMode]);
  const alertEnabledRef = useRef(false), alertToneRef = useRef<AlertTone>("minitor-two-tone"), seenCallIdsRef = useRef<Set<string> | null>(null), audioContextRef = useRef<AudioContext | null>(null), onNewActiveCallRef = useRef(onNewActiveCall);
  const loadInProgressRef = useRef(false), wakeLockRef = useRef<WakeLockHandle | null>(null);
  const loadControllerRef = useRef<AbortController | null>(null);
  const boardStartedAtRef = useRef(clock.getTime()), recoveryReloadRef = useRef(false);
  const playAlert = useCallback(async (toneId = alertToneRef.current) => {
    const AudioContextClass = window.AudioContext;
    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    if (context.state === "suspended") await context.resume();
    setAudioReady(context.state==='running');
    const tone = alertTones.find((item) => item.id === toneId) ?? alertTones[0];
    let segmentStart = context.currentTime + .04;
    tone.segments.forEach((segment: AlertSegment) => {
      if (!segment.frequencies.length) {
        segmentStart += segment.duration;
        return;
      }
      segment.frequencies.forEach((frequency) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const filter = context.createBiquadFilter();
        oscillator.type = segment.waveform ?? "sine";
        oscillator.frequency.setValueAtTime(frequency, segmentStart);
        if (segment.sweepTo) oscillator.frequency.exponentialRampToValueAtTime(segment.sweepTo, segmentStart + segment.duration);
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(2400, segmentStart);
        gain.gain.setValueAtTime(.0001, segmentStart);
        gain.gain.exponentialRampToValueAtTime(.15 / Math.sqrt(segment.frequencies.length), segmentStart + .035);
        gain.gain.setValueAtTime(.15 / Math.sqrt(segment.frequencies.length), Math.max(segmentStart + .04, segmentStart + segment.duration - .06));
        gain.gain.exponentialRampToValueAtTime(.0001, segmentStart + segment.duration);
        oscillator.connect(filter).connect(gain).connect(context.destination);
        oscillator.start(segmentStart);
        oscillator.stop(segmentStart + segment.duration + .02);
      });
      segmentStart += segment.duration;
    });
  }, []);
  const load = useCallback(async function loadSnapshot(sections?: readonly OperationalSection[], callsOnly = false): Promise<void> {
    if (loadInProgressRef.current) { reloadRequested.current = true; return; }
    loadInProgressRef.current = true;
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const parts = sections?.filter(section => ['dashboard', 'duties', 'fleet'].includes(section));
      const narrow = callsOnly && confirmedBundle.current.dashboard?.ok;
      const query = narrow ? "?parts=dashboard&calls=1" : parts?.length && confirmedBundle.current.dashboard?.ok ? `?parts=${parts.toSorted().join(',')}` : '';
      const response = await packetReader.current.read(`/api/live-operations${query}`, { signal: controller.signal });
      const received = await response.json() as BoardBundle;
      if (narrow && received.dashboard?.ok) {
        const patch = received.dashboard.payload;
        const current = confirmedBundle.current.dashboard?.payload;
        if (!current || !Array.isArray(patch?.activeCalls)) throw Error('Call status unavailable');
        received.dashboard = { ...received.dashboard, payload: { ...current, activeCalls: patch.activeCalls, nextChangeAt: patch.nextChangeAt } };
      }
      const bundle = response.ok ? { ...confirmedBundle.current, ...received } : received;
      const failed = { ok: false, status: response.status, payload: null };
      const dashboard = bundle.dashboard ?? { ...failed, payload: { error: bundle.error } as BoardData };
      const dutiesResult = bundle.duties ?? failed;
      const fleetResult = bundle.fleet ?? failed;
      if (controller.signal.aborted) return;
      if ([dashboard, dutiesResult, fleetResult].some(result => [401, 403, 423].includes(result.status))) {
        confirmedBundle.current = {};
        setData(null); setCheckSources({daily:false,weekly:false}); setCurrentDuty(null); setDailyFleetChecks([]); setLastRefresh(null);
        setError("Live Operations access could not be confirmed. Rechecking your permissions.");
        void refreshPermissions();
        return;
      }
      const result = dashboard.payload;
      if (!dashboard.ok || !result) {
        setError(result?.error || "Unable to load live operations");
        return;
      }
      confirmedBundle.current = bundle;
      setNextChangeAt(bundle.dashboard?.payload?.nextChangeAt ?? 0);
      const incomingIds = new Set(result.activeCalls.map((call) => call.reportNumber).filter(Boolean));
      if (seenCallIdsRef.current) {
        const newCalls = result.activeCalls.filter((call) => call.reportNumber && !seenCallIdsRef.current?.has(call.reportNumber));
        if (newCalls.some(c=>respondingUnitsIncludeUnit(c.respondingUnits,tvUnit)) && alertEnabledRef.current) void playAlert().catch(()=>setAudioReady(false));
        // Offer every new call so an apparatus filter can select its eligible
        // one. Newest comes last and receives the full configured takeover.
        for (const newCall of [...newCalls].reverse()) onNewActiveCallRef.current?.(newCall);
        incomingIds.forEach((id) => seenCallIdsRef.current?.add(id));
      } else {
        seenCallIdsRef.current = incomingIds;
      }
      const committed = new Set(result.activeCalls.flatMap((call) => String(call.respondingUnits || "").toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean)).filter(Boolean));
      const fleetStatuses = (fleetResult.payload?.apparatus ?? []).map((unit) => ({
        unit: unit.unitNumber || unit.name,
        outOfService: unit.status.toLowerCase().replaceAll(/[\s_-]/g, "") === "outofservice",
        status: committed.has(normalizeFleetApparatusName(unit.unitNumber)) ? "Committed to call" : unit.status.toLowerCase().replaceAll(/[\s_-]/g, "") === "inservice" ? "Available" : operationalStatusLabel(unit.status),
      }));
      setData({ ...result, apparatus: fleetStatuses.length || stationBoard ? fleetStatuses : result.apparatus, fleetConfirmed: fleetResult.ok && Array.isArray(fleetResult.payload?.apparatus) });
      setLastRefresh(new Date());
      setError([dashboard, dutiesResult, fleetResult].every(part => part.ok) ? '' : 'Some board information could not refresh. Retrying the last confirmed information.');
      setCheckSources({ daily: dutiesResult.ok && dutiesResult.payload?.dailyConfirmed === true, weekly: dutiesResult.ok && dutiesResult.payload?.weeklyConfirmed === true });
      if (dutiesResult.ok && dutiesResult.payload) {
        setCurrentDuty(dutiesResult.payload.currentDuty ?? null);
        setDailyFleetChecks(dutiesResult.payload.dailyFleetChecks ?? []);
      }
    } catch {
      controller.abort();
      setError("Live updates are temporarily delayed. The last confirmed board remains on screen.");
    } finally {
      window.clearTimeout(timeout);
      loadInProgressRef.current = false;
      if (loadControllerRef.current === controller) loadControllerRef.current = null;
      if (reloadRequested.current && !controller.signal.aborted) { reloadRequested.current = false; reloadTimer.current = window.setTimeout(() => void loadSnapshot(), 0); }
    }
  }, [playAlert, stationBoard, tvUnit]);
  const liveConnected = useOperationalUpdates({ scope: 'board', sections: ['dashboard', 'duties', 'fleet'], refresh: load, fallbackMs: 30_000, nextChangeAt, readFailed: Boolean(error) || !data });
  useEffect(() => { onNewActiveCallRef.current = onNewActiveCall; }, [onNewActiveCall]);
  useEffect(() => {
    const refresh = () => { void load(['dashboard']); };
    window.addEventListener("firehouse:check-repair",refresh);
    return () => window.removeEventListener("firehouse:check-repair",refresh);
  },[load]);
  useEffect(() => onOperationalPush(() => void load(['dashboard'])), [load]);
  useEffect(() => { const timer = window.setTimeout(() => { if(tvTone){alertEnabledRef.current=tvTone!=='silent';if(tvTone!=='silent')alertToneRef.current=tvTone;setAlertEnabled(alertEnabledRef.current);return;} const storedTone = window.localStorage.getItem("stickney-call-alert-tone") || ""; const selectedTone = alertToneIds.has(storedTone) ? storedTone as AlertTone : "minitor-two-tone"; const enabled = window.localStorage.getItem("stickney-call-alert-enabled") === "true"; setAlertTone(selectedTone); setAlertEnabled(enabled); alertToneRef.current = selectedTone; alertEnabledRef.current = enabled; }, 0); return () => window.clearTimeout(timer); }, [tvTone]);
  useEffect(() => {
    const ticker = window.setInterval(() => setClock(new Date()), 1000);
    return () => { window.clearInterval(ticker); reloadRequested.current = false; if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current); loadControllerRef.current?.abort(); };
  }, [load]);
  useEffect(() => {
    if (detailsVisible || rotationPaused || linkEditor || trainingEditor || (managerOpen && !previewConfiguration)) return;
    const sync = () => {
      setRotation(boardSlideAt(Date.now(), activeConfiguration));
      setHeaderRotation(headerRotationOrder[synchronizedSlide(Date.now(), 8000, headerRotationOrder.length)]);
    };
    const initial = window.setTimeout(sync, 0);
    const timer = window.setInterval(sync, 1000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [detailsVisible, rotationPaused, linkEditor, trainingEditor, managerOpen, previewConfiguration, activeConfiguration]);
  useEffect(() => {
    if (!stationTvMode) return;
    let disposed = false;
    const requestWakeLock = async () => {
      const wakeLockManager = (window.navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockHandle> } }).wakeLock;
      if (!wakeLockManager || document.visibilityState !== "visible" || wakeLockRef.current) return;
      try {
        const lock = await wakeLockManager.request("screen");
        if (disposed) {
          await lock.release();
          return;
        }
        wakeLockRef.current = lock;
        lock.addEventListener("release", () => {
          wakeLockRef.current = null;
          if (!disposed) window.setTimeout(() => void requestWakeLock(), 1000);
        });
      } catch {
        // The board remains usable on TV browsers without the Screen Wake Lock API.
      }
    };
    const recover = () => {
      if (document.visibilityState === "visible") {
        void requestWakeLock();
        void load();
      }
    };
    window.localStorage.setItem("stickney-operations-tv-mode", "true");
    document.title = "Live Operations Board · 24/7 Station Display";
    void requestWakeLock();
    document.addEventListener("visibilitychange", recover);
    window.addEventListener("online", recover);
    window.addEventListener("pageshow", recover);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", recover);
      window.removeEventListener("online", recover);
      window.removeEventListener("pageshow", recover);
      const lock = wakeLockRef.current;
      wakeLockRef.current = null;
      if (lock) void lock.release();
    };
  }, [load, stationTvMode]);
  useEffect(() => {
    if (!stationTvMode || recoveryReloadRef.current || !window.navigator.onLine) return;
    const lastConfirmedAt = lastRefresh?.getTime() ?? boardStartedAtRef.current;
    if (clock.getTime() - lastConfirmedAt < 10 * 60 * 1000) return;
    const previousRecovery = Number(window.localStorage.getItem("stickney-operations-tv-recovery") || 0);
    if (Date.now() - previousRecovery < 30 * 60 * 1000) return;
    recoveryReloadRef.current = true;
    window.localStorage.setItem("stickney-operations-tv-recovery", String(Date.now()));
    window.location.reload();
  }, [clock, lastRefresh, stationTvMode]);
  const next = useMemo(() => nextOperationsShiftChange(clock), [clock]);
  const today = clock.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const tomorrowDate = new Date(Date.parse(today+'T12:00Z')+86400000).toISOString().slice(0,10);
  const wantedWeatherDate = headerRotation === "today" ? today : tomorrowDate;
  const headerWeather = headerRotation === "today" || headerRotation === "tomorrow"
    ? weather?.days.find(day => day.date === wantedWeatherDate) ?? weather?.days[headerRotation === "today" ? 0 : 1] : null;
  const forecastPlace = weather?.location?.split(',')[0] || 'Local';
  const weatherTitle = headerWeather && headerWeather.date !== wantedWeatherDate ? `Saved weather · ${headerWeather.date}`
    : headerRotation === "today" ? `Today’s ${forecastPlace} weather` : `Tomorrow’s ${forecastPlace} weather`;
  const chicagoTimeParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(clock);
  const chicagoMinutes = Number(chicagoTimeParts.find((part) => part.type === "hour")?.value || 0) * 60 + Number(chicagoTimeParts.find((part) => part.type === "minute")?.value || 0);
  const timeMinutes = (time: string) => { const [hours, minutes] = time.split(":").map(Number); return hours * 60 + minutes; };
  const earliestStart = dailyFleetChecks.length ? Math.min(...dailyFleetChecks.map((check) => timeMinutes(check.startTime))) : 0;
  const earliestDue = dailyFleetChecks.length ? Math.min(...dailyFleetChecks.map((check) => timeMinutes(check.endTime))) : 0;
  // The log's overnight duties belong to the preceding operational day.
  const dutyMinutes = chicagoMinutes < 360 ? chicagoMinutes + 1440 : chicagoMinutes;
  const dailyCheckUrgency = !dailyFleetChecks.length || dutyMinutes < earliestStart ? "scheduled" : dutyMinutes < earliestDue ? "due_soon" : "overdue";
  const dailyChecksNeedAttention = dailyFleetChecks.length > 0 && dailyCheckUrgency !== "scheduled";
  const scheduledWeeklyChecks = currentDuty?.fleetChecks ?? [];
  const weeklyChecksCompleted = scheduledWeeklyChecks.length > 0 && scheduledWeeklyChecks.every((check) => ["completed", "not_needed"].includes(check.status));
  const feedDegraded=Boolean(error)||!lastRefresh||(!liveConnected&&clock.getTime()-lastRefresh.getTime()>75000);
  useEffect(()=>{onScreenHealth?.(feedDegraded||!checkSources.daily||!checkSources.weekly||!bulletins?.confirmed,audioReady&&alertEnabled);},[onScreenHealth,feedDegraded,checkSources,bulletins,audioReady,alertEnabled]);
  async function enterTvMode() {
    onTvModeChange?.(true);
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      // Some TV browsers do not expose the Fullscreen API. The distraction-free
      // layout still works and the device browser can be placed in full screen.
    }
  }
  async function exitTvMode() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // Always restore the portal layout even when a TV browser controls its
      // own full-screen window outside the standard Fullscreen API.
    } finally {
      onTvModeChange?.(false);
    }
  }
  async function toggleCallAlerts() {
    const enabled = !alertEnabledRef.current;
    alertEnabledRef.current = enabled;
    setAlertEnabled(enabled);
    window.localStorage.setItem("stickney-call-alert-enabled", String(enabled));
    if (enabled) await playAlert();
  }
  function selectAlertTone(value: string) {
    if (!alertToneIds.has(value)) return;
    const selected = value as AlertTone;
    alertToneRef.current = selected;
    setAlertTone(selected);
    window.localStorage.setItem("stickney-call-alert-tone", selected);
  }
  // Keep the shared data providers mounted during section changes and TV mode.
  const panels = <>
    {linkMessage && !tvMode && <p role="status">{linkMessage}</p>}
    <div className="board-grid redesigned"><ChiefBoardPanel onBoardLinks={receiveBoardLinks} onStation={stationBoard ? setBulletins : undefined} welcomeMembers={stationBoard ? data?.newMembers : undefined} onBoardConfiguration={receiveConfiguration} tvMode={tvMode} manageRequest={manageNotesRequest}/>
      <StaffingRotation onStationSchedule={stationBoard ? setSchedule : undefined} mode="board" onDuty={data?.onDuty ?? []} newMembers={data?.newMembers ?? []} tvMode={tvMode} />
      <section className={`board-panel equipment rotating-panel ${linkStyles.panel} ${rotation}${rotation === "duty" && dailyChecksNeedAttention ? " daily-check-alert" : ""}`} aria-live="polite">
        <header>
          <h2>{rotation === "equipment" ? activeConfiguration.template === "readiness" ? "Operations readiness" : "Equipment issues" : rotation === "duty" ? dailyFleetChecks.length ? "Scheduled apparatus checks" : "Current daily duty" : boardLinks.settings.sections[rotation].title}</h2>
          <div className={linkStyles.headerActions}>
          <span>{rotation === "equipment" ? data ? `${data.equipmentIssues.length} reported` : "Not confirmed" : rotation === "duty" ? dailyFleetChecks.length ? dailyCheckUrgency === "overdue" ? `OVERDUE · Earliest due ${dailyFleetChecks[0]?.endTime}` : dailyCheckUrgency === "due_soon" ? `DUE NOW · Earliest due ${dailyFleetChecks[0]?.endTime}` : `Scheduled · Begins ${dailyFleetChecks[0]?.startTime}` : `${clock.toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long" })} · ${shiftLabel(currentDuty?.shiftKey ?? data?.currentShift ?? "night")}` : rotation === "news" ? savedFeedLabel(informational.feeds.close_calls, informational.unconfirmed.bulletins) : rotation === "fatalities" ? savedFeedLabel(informational.feeds.usfa, informational.unconfirmed.bulletins) : "Upcoming classes · official links"}</span>
          {!tvMode && boardLinks.canEdit && isBoardLinkSection(rotation) && <button type="button" className={linkStyles.editButton} onClick={() => isTrainingSource(rotation) ? setTrainingEditor(rotation) : setLinkEditor(rotation)} aria-label={`${isTrainingSource(rotation) ? 'Manage classes' : 'Edit links'} for ${boardLinks.settings.sections[rotation].title}`}><b aria-hidden="true">+</b> {isTrainingSource(rotation) ? 'Manage classes' : 'Edit links'}</button>}
          </div>
        </header>
        {!stationBoard && !tvMode && <label className={linkStyles.picker}>Show section<select value={rotation} onChange={event => { setRotation(event.target.value as Rotation); setRotationPaused(true); }}><option value="equipment">Equipment issues</option><option value="duty">Apparatus checks & daily duty</option>{boardLinkSections.map(section => <option key={section.id} value={section.id}>{boardLinks.settings.sections[section.id].title}</option>)}</select></label>}
        <div className="rotation-content">
          <div className="rotation-slide" hidden={rotation !== "equipment"}>{activeConfiguration.template === "readiness" ? <StationReadiness readOnly={tvMode} onSummary={stationBoard ? setReadiness : undefined} issues={data?.equipmentIssues || []} reportsDelayed={feedDegraded} /> : data?.equipmentIssues.length ? data.equipmentIssues.map((issue) => <article key={issue.id || issue.item}><b>{issue.item}</b> <strong>{operationalStatusLabel(issue.status)}</strong><p>{issue.detail || "No details entered"}</p><CheckAlertActions issue={issue} compact readOnly={tvMode}/></article>) : tvMode || !data ? <BoardEquipmentSummary apparatus={data?.apparatus} confirmedAt={lastRefresh?.toISOString() ?? null} delayed={feedDegraded}/> : <p className="board-empty clear">✓ No equipment issues reported</p>}</div>
          <div className="rotation-slide" hidden={rotation !== "duty"}>{dailyFleetChecks.length || currentDuty ? <article className={`current-duty-card${dailyChecksNeedAttention ? " daily-check-alert" : ""}`}><span>{dailyFleetChecks.length ? dailyCheckUrgency === "overdue" ? "OVERDUE" : dailyCheckUrgency === "due_soon" ? "DUE NOW" : "SCHEDULED CHECKS" : "NOW"}</span><b>{dailyFleetChecks.length ? "Required apparatus and inventory checks" : `${currentDuty?.shiftKey[0].toUpperCase()}${currentDuty?.shiftKey.slice(1)} duty`}</b>{currentDuty?.duty ? <p>{currentDuty.duty}</p> : dailyFleetChecks.length ? <p>Complete each scheduled check in its administrator-set window. Finished checks clear automatically.</p> : null}{dailyFleetChecks.length ? <div className="board-duty-checks daily">{dailyFleetChecks.map((check) => <a key={`${check.apparatusId}-${check.checkType}`} href={`/inventory?apparatus=${encodeURIComponent(check.apparatusId)}&check=${encodeURIComponent(check.checkType)}`}><b>{check.unit} · {(check.checkType === "drug" ? "drug inventory" : check.checkType.replaceAll("_", " ") )}{check.meterStatus && " · " + check.meterStatus}</b><span>{check.status === "in_progress" ? "↻ Resume check" : "Start check"} · {check.startTime}–{check.endTime}</span></a>)}</div> : null}{weeklyChecksCompleted ? <p className="board-duty-complete">✓ Today&apos;s scheduled checks are completed or not needed.</p> : null}</article> : <p className="board-empty">No duty is entered for the current shift.</p>}</div>
          <div className="rotation-slide" hidden={rotation !== "news"}>{displayedNews.length ? <div className="close-call-list">{displayedNews.map((report) => <a href={report.url} target="_blank" rel="noreferrer" key={report.url} aria-label={`${report.title}. Open the full Firefighter Close Calls report.`}><time><span>Posted</span>{new Date(report.publishedAt).toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" })}</time><div><span className="close-call-kicker">Incident report</span><strong>{report.title}</strong>{report.excerpt && <p>{report.excerpt}</p>}<small>Read the complete report <b aria-hidden="true">↗</b></small></div></a>)}</div> : <p className="board-empty">Latest reports are temporarily unavailable.</p>}</div>
          <div className="rotation-slide" hidden={rotation !== "fatalities"}><BoardFatalities data={fatalities} tvMode={tvMode} active={rotation === "fatalities"} updatedLabel={savedFeedLabel(informational.feeds.usfa, informational.unconfirmed.bulletins)}/></div>
          {(["romeoville", "ifsi", "nipsta"] as const).map((providerId) => <div className="rotation-slide" hidden={rotation !== providerId} key={providerId}><TrainingCourses provider={trainingProviders[providerId]} today={today} /></div>)}
          {!tvMode && isBoardLinkSection(rotation) && <BoardSectionLinks section={boardLinks.settings.sections[rotation]} confirmed={boardLinks.confirmed}/>}
        </div>
      </section></div>
    <section className="board-panel apparatus apparatus-wide"><header><h2>Apparatus status</h2><span className={dailyChecksNeedAttention || Boolean(data?.equipmentIssues.length) ? "board-attention" : ""}>{feedDegraded ? "Last confirmed information · update delayed" : `${data?.equipmentIssues.length ?? 0} equipment issues · ${dailyFleetChecks.length} pending checks${dailyCheckUrgency === "overdue" ? " · OVERDUE" : ""}`}</span></header><div>{data?.apparatus.map((unit) => <article className={unit.status === "Committed to call" ? "committed" : unit.status === "Available" ? "available" : "unknown"} key={unit.unit}><b>Unit {unit.unit}</b><span>{unit.status}</span></article>)}</div><p className="board-source-note">Fleet status with active CAD commitment shown in red.</p></section>
  </>;
  const detailPanel = <section className="st-details" id="station-details" hidden={!detailsVisible}
    data-panel={detailGroup} aria-label="Board details and links">
    <div className="st-detail-bar">
      <label>View details
        <select ref={detailPicker} value={detailGroup === "slide" ? rotation : detailGroup} onChange={event => {
          const value = event.target.value;
          if (value === "notes" || value === "staffing" || value === "apparatus") setDetailGroup(value);
          else { setDetailGroup("slide"); setRotation(value as Rotation); }
        }}>
          <option value="equipment">Equipment issues</option>
          <option value="duty">Apparatus checks &amp; daily duty</option>
          <option value="apparatus">Apparatus status</option>
          <option value="staffing">Staffing</option>
          <option value="notes">Chief Board</option>
          {boardLinkSections.map(section => <option key={section.id} value={section.id}>{boardLinks.settings.sections[section.id].title}</option>)}
        </select>
      </label>
      <button type="button" onClick={closeDetails}>Close details</button>
    </div>
    {panels}
  </section>;
  return <section className={`operations-board${stationView ? " station-view" : ""}${!data ? " board-loading" : ""}${tvMode ? " tv-display" : ""}${previewConfiguration ? ' board-configuration-preview' : ''}${announcementIsActive(activeConfiguration, clock.getTime()) ? ' has-board-announcement' : ''}`}>
    {device&&tvExitVisible&&<div className="tv-kiosk-tools"><button onClick={()=>{if(document.fullscreenElement)void document.exitFullscreen();else void document.documentElement.requestFullscreen?.().catch(()=>{});}}>Toggle full screen</button><button onClick={()=>onTvModeChange?.(false)}>Sign out</button></div>}
    {device&&alertEnabled&&!audioReady&&<button className="tv-device-button" onClick={async()=>{const audio=audioContextRef.current??new AudioContext();audioContextRef.current=audio;try{await audio.resume();setAudioReady(audio.state==='running');}catch{setAudioReady(false);}}}>Enable sound</button>}
    {tvMode && !device && <button type="button" className={`board-exit-tv${tvExitVisible ? " is-visible" : ""}`} onClick={() => void exitTvMode()} aria-label="Exit full-screen TV mode and return to the portal"><span aria-hidden="true">×</span> Exit full screen</button>}
    {stationView && <StationBoard program={tvPreview??device} deviceWarning={deviceWarning}
      readiness={readiness} urgency={dailyChecksNeedAttention ? dailyCheckUrgency === 'overdue' ? 'Overdue' : 'Due now' : ''}
      data={data} duty={currentDuty} daily={dailyFleetChecks} sources={checkSources}
      schedule={schedule} bulletins={bulletins} config={activeConfiguration} confirmed={configurationConfirmed || Boolean(previewConfiguration)}
      weather={weather} news={displayedNews} providers={trainingProviders} memorial={fatalities}
      weatherLabel={savedFeedLabel(informational.feeds.weather, informational.unconfirmed.weather)}
      memorialLabel={savedFeedLabel(informational.feeds.usfa, informational.unconfirmed.bulletins)}
      newsLabel={savedFeedLabel(informational.feeds.close_calls, informational.unconfirmed.bulletins)}
      clock={clock} today={today} next={next} delayed={feedDegraded} connected={liveConnected} lastRefresh={lastRefresh}
      retry={() => void load()} error={error} paused={rotationPaused} togglePause={() => setRotationPaused(value => !value)}
      tv={tvMode} preview={!!previewConfiguration} recognitionPreviewStart={recognitionPreviewStart} announcementPreviewStart={announcementPreviewStart} detailsOpen={detailsVisible} detailsPanel={detailPanel}
      onDetails={target => {
        detailsButton.current = target;
        if (detailsVisible) { closeDetails(); return; }
        setAlertPanelOpen(false);
        setDetailGroup("slide");
        setRotation("equipment");
        setDetails(true);
      }}
      enter={() => void enterTvMode()} manage={boardLinks.canEdit ? () => setManagerOpen(true) : undefined}
      sound={() => setAlertPanelOpen(value => !value)} alertEnabled={alertEnabled}
    />}
    <div className="board-display-controls">
        {boardLinks.canEdit && !tvMode && <button type="button" className={linkStyles.editButton} onClick={() => setManagerOpen(true)}>Manage Live Ops Board</button>}
      {alertPanelOpen && <div className="call-alert-settings"><strong>New-call sound</strong><label><span>Alert tone</span><select value={alertTone} onChange={(event) => selectAlertTone(event.target.value)}>{alertTones.map((tone) => <option value={tone.id} key={tone.id}>{tone.label}</option>)}</select></label><div><button type="button" onClick={() => void playAlert(alertTone)}>Preview</button><button type="button" className={alertEnabled ? "enabled" : ""} onClick={() => void toggleCallAlerts()}>{alertEnabled ? "Disable alerts" : "Enable call alerts"}</button></div><small>Saved on this TV. Sounds only for newly received call numbers.</small></div>}
      <div className="board-control-buttons"><span className={`board-heartbeat ${feedDegraded?"degraded":""}`}><i/>{feedDegraded?"Feed delayed · reconnecting":liveConnected?'Live · updates on changes':`Backup updates · checked ${lastRefresh?.toLocaleTimeString([],{hour:"numeric",minute:"2-digit",second:"2-digit"})}`}</span><button type="button" onClick={()=>setRotationPaused((current)=>!current)}>{rotationPaused?"Resume rotation":"Pause rotation"}</button><button type="button" onClick={() => setAlertPanelOpen((open) => !open)} aria-expanded={alertPanelOpen}>Call sound: {alertEnabled ? "On" : "Off"}</button>{tvMode
        ? <span className="board-station-mode"><i/>24/7 station mode</span>
        : <button type="button" onClick={() => void enterTvMode()} aria-label="Open the Live Operations Board in full-screen TV mode">TV full screen</button>}</div>
    </div>
    <header className="board-header"><div className="board-header-rotation" aria-live="polite"><p>Stickney Fire Department</p>{headerRotation === "title" ? <div className="board-title-slide"><h1>Live Operations Board</h1><span>{data ? shiftLabel(data.currentShift) : "Loading current shift…"}</span></div> : headerRotation === "hourly" && weather?.hours?.length ? <div className="board-hourly-slide"><span className="weather-day">{forecastPlace} hourly outlook · {savedFeedLabel(informational.feeds.weather, informational.unconfirmed.weather)}</span><h1>{weather.hours.some(hour => Date.parse(hour.time) > clock.getTime()) ? "Next 4 hours" : "Saved hourly outlook"}</h1><div className="board-hourly-grid">{weather.hours.slice(0, 4).map((hour) => <article key={hour.time}><time>{new Date(hour.time).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric" })}</time><strong>{hour.temperature}°</strong><span>{hour.condition}</span><small>{hour.precipitationChance == null ? 'Precip. —' : hour.precipitationChance+'% precip.'} · {hour.windSpeed == null ? 'Wind —' : hour.windSpeed+' mph'}</small></article>)}</div></div> : headerWeather ? <div className="board-weather-slide"><span className="weather-day">{weatherTitle} · {savedFeedLabel(informational.feeds.weather, informational.unconfirmed.weather)}</span><h1>{headerWeather.condition}</h1><div><strong>{headerWeather.high == null ? '—' : headerWeather.high+'°'}</strong><span>High</span><b>{headerWeather.low == null ? '—' : headerWeather.low+'°'}</b><span>Low</span><small>{headerWeather.precipitationChance == null ? 'Precip. —' : headerWeather.precipitationChance+'% precip.'} · Wind {headerWeather.windGust == null ? '—' : headerWeather.windGust+' mph'}</small></div>{weather?.detailUrl && <a href={weather.detailUrl} target="_blank" rel="noreferrer">Full {forecastPlace} forecast ↗</a>}</div> : <div className="board-title-slide"><h1>Live Operations Board</h1><span>Weather forecast temporarily unavailable</span></div>}</div><div className="board-clock"><strong>{clock.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit", second: "2-digit" })}</strong><span>{clock.toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric" })}</span><small className={feedDegraded ? "board-attention" : ""}><i/> {feedDegraded ? "Data delayed · last confirmed " + (lastRefresh?.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) ?? "not yet") : liveConnected ? 'Live · updates on changes' : 'Backup updates · every 30 seconds'}</small></div></header>
    {error && <div className="board-alert">{error}<button onClick={() => void load()}>Retry</button></div>}
    {Boolean(data?.roadClosures?.length)&&<section className="board-road-closures" aria-label="Active road closures"><header><span>ROAD OUT OF SERVICE</span><strong>{data!.roadClosures.length} active</strong></header><div>{data!.roadClosures.map((closure)=>{const detourUrl=boardDetourUrl(closure);return <article key={closure.id}><div><h2>{closure.roadName}</h2><p>{closure.reason||"Department road closure"}</p><small>Expected clear: {boardClosureTime(closure.expectedClearAt)}</small></div>{detourUrl?<a href={detourUrl} target="_blank" rel="noreferrer">OPEN DETOUR ↗</a>:<small>No bypass provided</small>}</article>;})}</div></section>}
    <div className="board-summary"><article className={data?.staffing.complete ? "clear" : "warning"}><span>Staffing</span><strong>{data?.staffing.filled ?? "—"} / {data?.staffing.required ?? "—"}</strong><small>{!data ? "Staffing not confirmed" : data.staffing.complete ? "Crew and officer sign-in recorded" : data.staffing.filled >= data.staffing.required ? "Officer sign-in not confirmed" : "Crew coverage needs attention"}</small></article><article className={data?.officerInCharge ? "clear" : "warning"}><span>Officer in charge</span><strong>{!data ? "Not confirmed" : data.officerInCharge ? displayName(data.officerInCharge) : "Not signed in"}</strong><small>Current shift command</small></article><BoardActiveCalls calls={data?.activeCalls ?? []} tvMode={tvMode} now={clock.getTime()} confirmed={Boolean(data)} /><article><span>Next shift change</span><strong>{next.label}</strong><small>In {next.remaining}</small></article></div>
    {!stationBoard && panels}
    {linkEditor && <BoardLinksEditor initialSection={linkEditor} canEdit={boardLinks.canEdit} onClose={() => setLinkEditor(null)} onSaved={(signal, section) => { receiveBoardLinks(signal); setDetailGroup("slide"); setDetails(true); setRotation(section); if (!stationBoard) setRotationPaused(true); setLinkMessage('Links saved. This board shows the saved section; other boards receive it on their next board refresh.'); }}/>}
    {trainingEditor && <TrainingSourceEditor initial={trainingEditor} canEdit={boardLinks.canEdit} onClose={() => setTrainingEditor(null)} onEditLinks={id => { setTrainingEditor(null); setLinkEditor(id); }} onSaved={(signal, id) => { receiveBoardLinks(signal); setDetailGroup("slide"); setDetails(true); setRotation(id); if (!stationBoard) setRotationPaused(true); setLinkMessage('Classes saved. Other boards receive the update on their existing refresh.'); }}/>}
    {announcementIsActive(activeConfiguration, clock.getTime()) && <aside className="board-announcement" aria-label="Department announcement"><strong>{activeConfiguration.announcement.title}</strong><p>{activeConfiguration.announcement.body}</p>{!configurationConfirmed && !previewConfiguration && <small>Last saved announcement · settings update unconfirmed</small>}</aside>}
    {managerOpen && <BoardManager onTvPreview={setTvPreview} units={data?.fleetConfirmed?data.apparatus.map(u=>normalizeFleetApparatusName(u.unit)):[]} sources={[
      ...Object.values(trainingProviders).map(p=>p.shortName+' · '+p.courses.filter(c=>c.startDate>today).length+' future classes · '+p.error),
      'USFA · '+(fatalities?.total??'—')+' · '+savedFeedLabel(informational.feeds.usfa,informational.unconfirmed.bulletins),
      'Forecast · '+savedFeedLabel(informational.feeds.weather,informational.unconfirmed.weather),
      'Close Calls · '+savedFeedLabel(informational.feeds.close_calls,informational.unconfirmed.bulletins),
      'Live Operations · '+(feedDegraded?'Update delayed':lastRefresh?.toLocaleTimeString()),
      'Station messages · '+(bulletins?.confirmed?'Connected':'Unconfirmed')
    ]} alertSeconds={stationBoard ? STICKNEY_BOARD_SECONDS : RESPOND_ALERT_DURATION_SECONDS} stationBoard={stationBoard} canManageRespondDevices={canManageRespondDevices}
      previewing={Boolean(previewConfiguration)}
      onPreview={(draft, startWithRecognition, startWithAnnouncement) => {
        setAnnouncementPreviewStart(startWithAnnouncement ? clock.getTime() : undefined);
        setRecognitionPreviewStart(startWithRecognition ? clock.getTime() : undefined);
        setPreviewConfiguration(draft);
        setRotationPaused(false);
      }}
      onClose={() => setManagerOpen(false)}
      onPublished={saved => { setConfiguration(saved.configuration); setConfigurationConfirmed(true); }}
      onContent={kind => {
        setManagerOpen(false);
        if (kind === 'notes') { setDetailGroup('notes'); setDetails(true); setManageNotesRequest(value => value + 1); }
        else if (kind === 'classes') setTrainingEditor('romeoville');
        else setLinkEditor('news');
      }}
    />}
  </section>;
}
