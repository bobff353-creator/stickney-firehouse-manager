"use client";
import "./schedule.css";
import { useUnsavedWork } from "../../use-unsaved-work";
import { Archive } from "./archive";
import type { Viewer } from "../access";
import {
  MonthSetup,
  RuleEditor,
  NewShifts,
  Tags,
  Counts,
  ScheduleSummary,
  firstNext,
} from "./planner";
import { Approvals, ApprovalEditor } from "./approvals";
import {
  canReviewOffer,
  groupFor,
  approvalNames,
} from "../lib/approval-policy";
import {
  AvailabilityList,
  AvailabilityOverview,
  ConflictList,
  UpcomingList,
} from "./schedule-review";
import { releaseCount } from "../lib/schedule-review";
import {
  studioApply as apply,
  workingBoard,
  staffingEdit,
  suggestions,
  type StudioCmd as Cmd,
} from "../lib/studio";
import { Dashboard, MemberHome, DraftReview, Receipts } from "./front";
import { LeaveOptions } from "./leave-options";
import { PatternWorkers } from "./pattern-workers";
import { defaultPlan, planText } from "../lib/planning";
import { Fragment, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Users,
  Inbox,
  Settings2,
  CalendarCheck,
  Sun,
  Moon,
  Sunrise,
  Printer,
  X,
  Search,
  Check,
  GripVertical,
  History,
  RefreshCw,
  AlertTriangle,
  ArrowLeftRight,
  ShieldCheck,
  Flame,
  ListFilter,
  Pencil,
  Download,
  UserRound,
  Menu,
} from "lucide-react";
import { requestDeadline } from "../lib/request-dates";
import { enabledFor, immediateKinds, immediateRules, type InboxItem } from "../lib/immediate";
import { emailMode } from "../lib/shift-email";
import { ShiftEmailSettings } from "./shift-email";
import { RequestAlertEditor } from "./request-alerts";
import { AlertCenter, AlertEditor, ReminderList } from "./alerts";
import {
  textOptIn,
  tradeRecipients,
  openingKinds,
  openingChoices,
  openingLabels,
  smartEnabled,
  smartCount,
  smartCoverage,
  moveText,
  directRecipients,
  canSeeTrade,
  isOffer,
  returnOptions,
  award,
  between,
  flags,
  future,
  label,
  leaveOptions,
  leaveReviewers,
  monthStart,
  monthEnd,
  pending,
  plus,
  qualified,
  ranked,
  reason,
  roles,
  shift,
  sums,
  title,
  todayTime,
  DIRECT_CONFIRMATION_SOURCE,
  type Board,
  type Crew,
  type PatternInput,
  type Person,
  type Seat,
} from "../lib/board";
import { staffingRoles } from "../lib/staffing-eligibility";
import { scheduleTimeBlocks } from "../lib/schedule-time";
import { OT_CRITERIA } from "../lib/station-scheduler-logic";
import { expandAvailabilityDates } from "../lib/availability-repeat";

type State = {
  inbox?: InboxItem[];
  emailConfigured?: boolean;
  viewer: Viewer;
  stamp: string;
  board: Board;
  version: number;
  receipt?: number;
  now: string;
  nonce?: string;
  log: { version: number; saved: string; summary: string }[];
};
function requestTitle(b: Board) {
  return leaveOptions(b).reasons.some((r) => r.enabled)
    ? "Time off, trade or giveaway"
    : "Trade or giveaway";
}
const MEMBER_DRAG_TYPE = "application/x-stickney-schedule-member";
const pages = [
  "Home",
  "Shift board",
  "My schedule",
  "Requests",
  "Schedule roster",
  "Setup",
] as const;
type Page = (typeof pages)[number] | "Review draft";
const icons = [Users, CalendarDays, CalendarCheck, Inbox, Users, Settings2];
const sections = [
  "Build dates",
  "Fill rules",
  "Fill openings",
  "Shift Builder",
  "Availability",
  "Conflicts",
  "Rules",
  "Reminders",
  "Acknowledgment",
  "Approvals",
  "Opening options",
  "Smart trades & giveaways",
  "Leave options",
  "Hours",
  "History",
] as const;
type Section = (typeof sections)[number];
type Editor = {
  kind:
    | "month"
    | "plan"
    | "patterns"
    | "position"
    | "person"
    | "crew"
    | "pattern"
    | "availability"
    | "request"
    | "rules"
    | "preferences"
    | "dates"
    | "call"
    | "hours"
    | "revision"
    | "requestAlerts"
    | "alert"
    | "approvals"
    | "leaveOptions"
    | "notice";
  id?: string;
  member?: string;
  date?: string;
  request?: "Pickup" | "Trade" | "Leave" | "Interest";
  fill?: boolean;
};
type Review = ReturnType<typeof apply> & { cmd: Cmd; nonce: string };
function fmt(
  d: string,
  opts: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
  },
) {
  return new Date(d + "T12:00Z").toLocaleDateString("en-US", {
    ...opts,
    timeZone: "UTC",
  });
}
const monthLabel = (d: string) => fmt(d, { month: "long", year: "numeric" });
const days = (d: string, n: number) =>
  Array.from({ length: n }, (_, i) => plus(d, i));
const monthDays = (d: string) =>
  days(monthStart(d), Number(monthEnd(d).slice(-2)));
const changeMonth = (d: string, n: number) =>
  monthStart(plus(monthStart(d), n > 0 ? 32 : -1));
const alphabetical = (a: Person, b: Person) => a.name.localeCompare(b.name);
const chronological = (s: Seat, u: Seat) =>
  s.date.localeCompare(u.date) ||
  s.startTime.localeCompare(u.startTime) ||
  roles.indexOf(s.role) - roles.indexOf(u.role);
function hoursText(s: { startTime: string; endTime: string }) {
  return (
    s.startTime + " – " + s.endTime + (s.endTime <= s.startTime ? " +1" : "")
  );
}
function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden className={"avatar tone" + (name.charCodeAt(0) % 5)}>
      {name
        .split(" ")
        .map((s) => s[0])
        .slice(0, 2)
        .join("")}
    </span>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
function Tag({
  children,
  warn = false,
}: {
  children: ReactNode;
  warn?: boolean;
}) {
  return <span className={warn ? "tag warn" : "tag"}>{children}</span>;
}
function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{name}</span>
      {children}
    </label>
  );
}
function DownloadRows({
  rows,
  name,
}: {
  rows: (string | number)[][];
  name: string;
}) {
  function save() {
    const text = rows
      .map((r) =>
        r
          .map(
            (v) =>
              '"' +
              String(v)
                .replace(/^([\s]*[=+@-])/, "'$1")
                .replaceAll('"', '""') +
              '"',
          )
          .join(","),
      )
      .join("\r\n");
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Stickney-" + name + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <button onClick={save}>
      <Download /> CSV
    </button>
  );
}
async function load(path = "/api/shift-board", body?: unknown): Promise<State> {
  const res = await fetch(path, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const payload = (await res.json().catch(() => null)) as State & {
    error?: string;
  };
  if (!res.ok || !payload?.board)
    throw Error(
      payload?.error ||
        "Could not verify the schedule. Check your connection and retry.",
    );
  return payload;
}
export default function Page() {
  return (
    <div className="stickney-planner">
      <BoardScreen />
    </div>
  );
}
function BoardScreen() {
  const [state, set] = useState<State>(),
    [issue, err] = useState(""),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    load()
      .then((x) => {
        if (alive) set(x);
      })
      .catch((e) => {
        if (alive) err(e.message);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  if (!state)
    return (
      <div className="loading">
        <Flame />
        <h2>Stickney Schedule</h2>
        {issue ? (
          <>
            <p>{issue}</p>
            <button
              onClick={() => {
                err("");
                retry(attempt + 1);
              }}
            >
              Retry
            </button>
          </>
        ) : (
          <p>Loading the department schedule…</p>
        )}
      </div>
    );
  return <Workspace initial={state} />;
}
function Workspace({ initial }: { initial: State }) {
  const params = new URLSearchParams(
    typeof window === "undefined" ? "" : window.location.search,
  );
  const preferredDate = params.get("scheduleDate") || "";
  const hasDate =
    /^\d{4}-\d{2}-\d{2}$/.test(preferredDate) &&
    Number.isFinite(Date.parse(preferredDate)) &&
    plus(preferredDate, 0) === preferredDate;
  const task = params.get("adminTask") || "";
  const personalLink = task === "myRequests" || task === "myAwards";
  const target: Record<string, Section> = {
    patterns: "Shift Builder",
    shiftTypes: "Shift Builder",
    roster: "Shift Builder",
    alerts: "Reminders",
    reminders: "Reminders",
    setup: "Build dates",
    setupRules: "Rules",
    confirmation: "Acknowledgment",
    availability: "Availability",
  };
  const destination =
    initial.viewer.setup && Object.hasOwn(target, task)
      ? target[task]
      : undefined;
  const [state, set] = useState(initial),
    [now, tick] = useState(initial.now),
    [day, pick] = useState(hasDate ? preferredDate : initial.now.slice(0, 10)),
    [page, show] = useState<Page>(
      !initial.viewer.admin || personalLink
        ? "My schedule"
        : destination
          ? "Setup"
          : ["requests", "trades", "approvals"].includes(task)
            ? "Requests"
            : hasDate || ["calendar", "openAdmin", "staffing"].includes(task)
              ? "Shift board"
              : "Home",
    ),
    [section, select] = useState<Section>(destination || "Build dates"),
    [crewsOpen, setCrewsOpen] = useState(destination === "Shift Builder" && task === "roster");
  function openBuilder(showCrews: boolean) {
    setCrewsOpen(showCrews);
    select("Shift Builder");
  }
  const [view, viewAs] = useState("Day"),
    [filter, narrow] = useState(""),
    [tour, filterTour] = useState(""),
    [search, query] = useState(""),
    member = state.viewer.id,
    [list, group] = useState(task === "myRequests" ? "All" : "Pending"),
    [focusTicket, focusRequest] = useState(params.get("shiftRequest") || ""),
    [admin, manage] = useState(initial.viewer.admin && !personalLink);
  const [dark, theme] = useState<boolean>(),
    [edit, setEdit] = useState<Editor>(),
    [review, preview] = useState<Review>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [stale, block] = useState(false),
    [notice, tell] = useState(""),
    [dirty, mark] = useState(false),
    [menu, toggle] = useState(false);
  const [range, rangeSet] = useState(14),
    [role, roleSet] = useState(""),
    [end, endSet] = useState(plus(day, 13)),
    [begin, startSet] = useState(day),
    [cycle, rotate] = useState(false);
  const guard = useRef(false),
    dialog = useRef<HTMLDialogElement>(null);
  const b =
      admin && ["Shift board", "Home", "Setup", "Review draft"].includes(page)
        ? workingBoard(state.board)
        : state.board,
    today = now.slice(0, 10),
    people = b.people.filter((p) => p.active).sort(alphabetical),
    me = people.find((p) => p.id === member),
    mine = me?.id || "";
  const seats = [...b.seats].sort(chronological),
    thisMonth = seats.filter((s) => s.date.startsWith(day.slice(0, 7))),
    daily = (d: string) => seats.filter((s) => s.date === d);
  const active = b.patterns.filter((t) => t.active);
  const modal = !!(edit || review);
  useEffect(() => {
    const timer = setInterval(() => tick(todayTime()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!cycle) return;
    const timer = setInterval(
      () =>
        filterTour(
          (t) =>
            active[(active.findIndex((a) => a.id === t) + 1) % active.length]
              ?.id || "",
        ),
      6000,
    );
    return () => clearInterval(timer);
  }, [cycle, b.patterns]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    if (review || error) dialog.current?.scrollTo({ top: 0 });
  }, [review, error]);
  // Update idle screens only. An editor must retain the revision it opened on.
  useEffect(() => {
    if (modal || dirty || busy || stale || error || !state.board.immediate?.enabled) return;
    let disposed = false, checking = false;
    async function refreshAlerts() {
      if (document.hidden || checking || guard.current) return;
      checking = true;
      try {
        const response = await fetch("/api/shift-board?checkVersion", { cache: "no-store" });
        if (!response.ok || disposed || (await response.json()).version <= state.version) return;
        const latest = await load();
        if (disposed || guard.current || latest.viewer.id !== state.viewer.id ||
            latest.viewer.admin !== state.viewer.admin || latest.viewer.setup !== state.viewer.setup) return;
        set(current => current === state && latest.version > current.version ? latest : current);
      } catch {
        // A temporary connection failure leaves the last saved view intact.
      } finally { checking = false; }
    }
    function wake(e: MessageEvent) {
      if (e.data?.type === "firehouse:records-changed") void refreshAlerts();
    }
    const timer = setInterval(refreshAlerts, 20000);
    document.addEventListener("visibilitychange", refreshAlerts);
    navigator.serviceWorker?.addEventListener("message", wake);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshAlerts);
      navigator.serviceWorker?.removeEventListener("message", wake);
    };
  }, [state, modal, dirty, busy, stale, error]);
  useUnsavedWork(dirty || !!review, busy);
  function go(p: Page, s?: Section) {
    focusRequest("");
    roleSet("");
    show(p);
    if (p === "My schedule") tab("Home");
    if (s) select(s);
    if (p === "Setup" && !state.viewer.setup && !s) select("Availability");
    toggle(false);
    query("");
    narrow("");
    filterTour("");
    rotate(false);
    tell("");
    group("Pending");
    window.scrollTo(0, 0);
  }
  function board(d: string) {
    pick(d);
    go("Shift board");
    viewAs("Day");
  }
  function open(e: Editor) {
    setEdit(e);
    fail("");
    tell("");
    mark(false);
    rotate(false);
  }
  function close() {
    if (busy) return;
    if (review && edit && !stale) {
      dialog.current?.scrollTo({ top: 0 });
      preview(undefined);
      fail("");
      return;
    }
    if ((dirty || stale) && !window.confirm("Discard this draft?")) return;
    setEdit(undefined);
    preview(undefined);
    mark(false);
    fail("");
  }
  async function reviewCommand(data: State, cmd: Cmd) {
    const nonce = crypto.randomUUID();
    const res = await fetch("/api/shift-board", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cmd,
        nonce,
        stamp: data.stamp,
        version: data.version,
        baseDate: data.now.slice(0, 10),
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.changes)
      throw Error(
        json.error || "Could not verify the change. Refresh and retry.",
      );
    return { ...json, cmd, nonce } as Review;
  }
  async function stage(cmd: Cmd) {
    if (busy) return;
    wait(true);
    fail("");
    rotate(false);
    try {
      preview(await reviewCommand(state, cmd));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function sync(save = false) {
    if (guard.current || busy) return;
    guard.current = true;
    wait(true);
    fail("");
    tell("");
    try {
      const digest =
        save && review
          ? Array.from(
              new Uint8Array(
                await crypto.subtle.digest(
                  "SHA-256",
                  new TextEncoder().encode(
                    JSON.stringify([review.changes, review.warnings]),
                  ),
                ),
              ),
              (x) => x.toString(16).padStart(2, "0"),
            ).join("")
          : "";
      const res = await load(
        !save && review
          ? "/api/shift-board?receipt=" + review.nonce
          : "/api/shift-board",
        save && review
          ? {
              cmd: review.cmd,
              baseDate: state.now.slice(0, 10),
              nonce: review.nonce,
              version: state.version,
              stamp: state.stamp,
              preview: digest,
            }
          : undefined,
      );
      if (
        state.viewer.id !== res.viewer.id ||
        state.viewer.admin !== res.viewer.admin ||
        state.viewer.setup !== res.viewer.setup
      ) {
        window.location.reload();
        return;
      }
      set(res);
      if (!!state.board.requirePush !== !!res.board.requirePush)
        window.dispatchEvent(new Event("firehouse:push-policy-change"));
      tick(res.now);
      block(false);
      if (review && (res.nonce === review.nonce || res.receipt)) {
        preview(undefined);
        mark(false);
        setEdit(undefined);
        tell(
          "Changes saved · Revision " +
            (res.receipt || res.version) +
            (res.receipt && res.receipt < res.version
              ? " · Newer edits loaded"
              : ""),
        );
        if (
          review.cmd.action === "publish" ||
          (review.cmd.action === "discard" && !res.board.draft)
        )
          show("Home");
        if (review.cmd.action === "publish")
          tell("Schedule published · Revision " + res.version);
        if (staffingEdit(review.cmd.action))
          tell(
            res.board.draft
              ? "Draft saved · Member schedules are unchanged"
              : "No outstanding position changes.",
          );
        if (review.cmd.action === "month") {
          pick(review.cmd.from);
          show(res.board.draft ? "Review draft" : "Shift board");
          viewAs("Month");
          filterTour("");
          roleSet("");
          rotate(false);
          narrow("");
        }
        if (review.cmd.action === "patterns") {
          show("Setup");
          select("Build dates");
          pick(review.cmd.values.map((t) => t.anchor).sort()[0]);
        }
        if (review.cmd.action === "availability" && review.cmd.dates.length)
          pick([...review.cmd.dates].sort()[0]);
      } else if (
        review &&
        (state.version !== res.version ||
          state.stamp !== res.stamp ||
          (!res.version && state.now.slice(0, 10) !== res.now.slice(0, 10)))
      ) {
        preview({
          ...review,
          changes: [],
          warnings: [
            "This draft is from an older board. Copy any details you need, then close it and reopen the latest schedule.",
            ...review.changes,
          ],
        });
        setEdit(undefined);
        mark(false);
        fail("Newer work protected. This draft cannot replace it.");
      } else if (review) {
        preview(undefined);
        try {
          const r = await reviewCommand(res, review.cmd);
          preview({ ...review, ...r, nonce: crypto.randomUUID() });
          fail("Latest board loaded. Check the revised changes before saving.");
        } catch (e) {
          fail((e as Error).message);
        }
      } else tell("Latest schedule loaded.");
    } catch (e) {
      fail((e as Error).message + " Refresh before saving again.");
      block(true);
    } finally {
      guard.current = false;
      wait(false);
    }
  }
  const waiting = b.tickets.filter((t) => pending(t) && t.kind !== "Interest");
  const issues =
    admin && ["Home", "Setup", "Shift board"].includes(page)
      ? flags(b, monthStart(day), monthEnd(day))
      : [];
  const dateSeats = daily(day),
    gaps = dateSeats.filter((s) => !s.member),
    needs = gaps.filter((s) => !s.extra);
  const slot = (s: Seat, m?: string) =>
    open({ kind: "position", id: s.id, member: m });
  const add = (d = day) => open({ kind: "position", date: d });
  const [expandedDay, expandDay] = useState(hasDate ? preferredDate : "");
  const selectedCell = useRef<HTMLButtonElement>(null);
  const detailHeading = useRef<HTMLDivElement>(null);
  const selectDate = (date: string) => {
    pick(date);
    if (page === "My schedule") expandDay(date);
  };
  const nav = (n: number) => {
    expandDay("");
    pick(
      view === "Month" || page !== "Shift board"
        ? changeMonth(day, n)
        : plus(day, n * (view === "Week" ? 7 : view === "3 days" ? 3 : 1)),
    );
  };
  const dates = (
    <div className="row dates">
      <button aria-label="Previous" onClick={() => nav(-1)}>
        <ChevronLeft />
      </button>
      <button onClick={() => selectDate(today)}>Today</button>
      <button aria-label="Next" onClick={() => nav(1)}>
        <ChevronRight />
      </button>
      <label className="jump">
        <CalendarDays />
        {monthLabel(day)}
        <input
          type="date"
          aria-label="Jump to date"
          value={day}
          onChange={(e) => e.target.value && selectDate(e.target.value)}
        />
      </label>
    </div>
  );
  const [wholeCrew, showCrew] = useState(false);
  const [responseGroup, changeGroup] = useState<
    "all" | "submitted" | "missing"
  >("all");
  const [byRig, rigView] = useState(false);
  const openingActions = openingChoices(b);
  function card(s: Seat, personal = false) {
    const acceptsMemberDrag = (e: DragEvent<HTMLButtonElement>) =>
      admin && !personal && e.dataTransfer.types.includes(MEMBER_DRAG_TYPE);
    const acceptMemberDrag = (e: DragEvent<HTMLButtonElement>) => {
      if (!acceptsMemberDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    };
    const name = label(b, s.member),
      openSeat = !s.member,
      deadline = openSeat ? requestDeadline(b, s) : "",
      closed = !!deadline && now >= deadline,
      hasIssue = issues.some((i) => i.slotIds.includes(s.id));
    if (personal && !openSeat && s.member !== mine)
      return (
        <div className="position crewRead" key={s.id}>
          <span className="role">
            {s.role}
            <small>
              {s.rig || "Float"} · {title(b, s.pattern)}
            </small>
          </span>
          <span className="who">
            <Avatar name={name} />
            {name}
          </span>
          <span className="timing">{hoursText(s)}</span>
        </div>
      );
    return (
      <button
        className={
          "position " +
          (personal ? "personalRow " : "") +
          (openSeat ? "vacant" : "")
        }
        key={s.id}
        onDragEnter={acceptMemberDrag}
        onDragOver={acceptMemberDrag}
        onDrop={(e) => {
          if (!acceptsMemberDrag(e)) return;
          e.preventDefault();
          const id = e.dataTransfer.getData(MEMBER_DRAG_TYPE);
          if (people.some((p) => p.id === id)) slot(s, id);
        }}
        onClick={() =>
          personal
            ? open({
                kind: "request",
                id: s.id,
                request: openSeat ? "Pickup" : "Trade",
              })
            : slot(s)
        }
        disabled={personal && (closed || !future(s, now) || (openSeat && !openingActions.length))}
      >
        <span className="role">
          {s.role}
          <small>
            {s.rig || "Float"}
            {byRig || personal ? " · " + title(b, s.pattern) : ""}
          </small>
          {s.extra && <small>Extra</small>}
        </span>
        <span className="who">
          {openSeat ? (
            <>
              <span className="avatar">
                <Plus />
              </span>
              {!personal ? "Fill opening"
                : closed ? "Requests closed"
                : !openingActions.length ? "View only"
                : openingActions.length === 1 ? openingLabels[openingActions[0]]
                : "Request"}
            </>
          ) : (
            <>
              <Avatar name={name} />
              {name}
            </>
          )}
        </span>
        <span className="timing">
          {hoursText(s)}
          {s.note && <small>{s.note}</small>}
          {deadline && <small>{closed ? "Closed" : "Due"} {deadline.replace("T", " ")} CT</small>}
          {hasIssue && <small className="danger">Check conflict</small>}
          {personal &&
            b.updates?.some(
              (u) => !u.read && u.member === mine && u.slots.includes(s.id),
            ) && <small className="fit">Updated</small>}
        </span>
        {personal ? <span>{openSeat ? "" : "Trade"}</span> : <Pencil />}
      </button>
    );
  }
  function personalDay() {
    const shifts = dateSeats.filter((s) => wholeCrew || s.member === mine);
    const entry = b.availability.find(
      (a) => a.employeeId === mine && a.availabilityDate === day,
    );
    return (
      <section className="calendarDay stack" id="my-calendar-day" aria-labelledby="my-day-title">
        <div className="row between" ref={detailHeading}>
          <h3 id="my-day-title">{fmt(day, { weekday: "long", month: "long", day: "numeric" })}</h3>
          <button
            onClick={() => {
              selectedCell.current?.focus();
              expandDay("");
            }}
          >
            <X /> Close day
          </button>
        </div>
        {shifts.length ? (
          <div className="panel">{shifts.map((s) => card(s, true))}</div>
        ) : (
          <p>{wholeCrew ? "No shifts start this day." : "No personal shifts starting this day."}</p>
        )}
        {(entry || day >= today) && (
          <button
            className="between"
            onClick={() => open({ kind: "availability", member: mine, date: day })}
          >
            {entry ? (
              <>
                <span>
                  {entry.status === "available" ? "Available" : "Unavailable"} ·{" "}
                  {entry.allDay ? "All day" : hoursText(entry)} {entry.note}
                  {entry.series && (
                    <small>Every {entry.every} days through {entry.through} · Edit or cancel</small>
                  )}
                </span>
                <Pencil />
              </>
            ) : (
              <>Add availability for {fmt(day)} <Plus /></>
            )}
          </button>
        )}
      </section>
    );
  }

  function calendar(personal = false) {
    const dates = monthDays(day),
      offset = new Date(dates[0] + "T12:00Z").getUTCDay();
    const selectedIndex = dates.indexOf(day);
    const weekEnd = Math.min(
      selectedIndex + 6 - ((offset + selectedIndex) % 7),
      dates.length - 1,
    );
    return (
      <div className="calendar panel">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => (
          <b key={x}>{x}</b>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span key={i} />
        ))}
        {dates.map((d, index) => {
          const expanded = personal && day === expandedDay && d === day;
          const all = daily(d).filter(
              (s) => personal || !tour || s.pattern === tour,
            ),
            own = all.filter((s) => s.member === mine),
            gap = all.filter((s) => !s.member && !s.extra).length,
            a = b.availability.find(
              (a) => a.employeeId === mine && a.availabilityDate === d,
            );
          const cell = (
            <button
              ref={expanded ? selectedCell : undefined}
              className={d === day ? "picked" : ""}
              aria-expanded={personal ? expanded : undefined}
              aria-controls={expanded ? "my-calendar-day" : undefined}
              aria-current={d === today ? "date" : undefined}
              onClick={() => {
                if (!personal) return board(d);
                if (expanded) expandDay("");
                else selectDate(d);
              }}
            >
              <strong>{Number(d.slice(-2))}</strong>
              {!personal &&
                [
                  ...new Set(
                    all
                      .filter(
                        (s) =>
                          !["t0", "t1", "t2"].includes(s.pattern) && s.pattern,
                      )
                      .map((s) => title(b, s.pattern)),
                  ),
                ].map((name) => (
                  <small className="tourName" key={name}>
                    {name}
                  </small>
                ))}
              {personal && !wholeCrew ? (
                <>
                  {own.length > 0 && (
                    <Tag>
                      {own.length} shift{own.length > 1 ? "s" : ""}
                    </Tag>
                  )}
                  {a && (
                    <small>{a.status === "available" ? "Avail." : "Off"}</small>
                  )}
                </>
              ) : all.length ? (
                <>
                  <Tag warn={!!gap}>
                    {gap
                      ? gap + " open"
                      : all.filter((s) => s.member).length + " filled"}
                  </Tag>
                  <small>
                    {personal && own.length
                      ? "You · " + own.length
                      : all.filter((s) => s.member).length +
                        "/" +
                        all.length +
                        " staff"}
                  </small>
                </>
              ) : (
                <small>Unbuilt</small>
              )}
            </button>
          );
          return (
            <Fragment key={d}>
              {cell}
              {personal && day === expandedDay && index === weekEnd && personalDay()}
            </Fragment>
          );
        })}
      </div>
    );
  }
  function dayBoard(d: string) {
    const slots = daily(d),
      filtered = slots.filter(
        (s) =>
          (!tour || s.pattern === tour) &&
          (!filter ||
            (filter === "Open" && !s.member) ||
            (filter === "Required" && !s.extra) ||
            (filter === "Extra" && s.extra)) &&
          (!role || s.role === role),
      );
    return (
      <div key={d} className="stack">
        {view !== "Day" && (
          <div className="row between">
            <h2>{fmt(d)}</h2>
            <button onClick={() => board(d)}>Open day</button>
          </div>
        )}
        {!filtered.length && (
          <div className="panel pad">
            {slots.length
              ? "No positions match the filters."
              : "No shifts built for this date."}{" "}
            {!slots.length && (
              <button onClick={() => open({ kind: "dates", date: d })}>
                Build dates
              </button>
            )}
          </div>
        )}
        {[...new Set(filtered.map((s) => (byRig ? s.rig : s.pattern)))].map(
          (id) => {
            const rows = filtered.filter(
                (s) => (byRig ? s.rig : s.pattern) === id,
              ),
              Icon =
                rows[0].startTime < "12:00"
                  ? Sunrise
                  : rows[0].startTime < "18:00"
                    ? Sun
                    : Moon;
            return (
              <section className="panel tour" key={id}>
                <div className="row between panelhead">
                  <div className="row">
                    <Icon />
                    <h3>{byRig ? id || "Float" : title(b, id)}</h3>
                    <small>
                      {rows.filter((s) => s.member).length} of {rows.length}{" "}
                      filled
                    </small>
                  </div>
                  <button
                    className="link"
                    onClick={() =>
                      open({
                        kind: "position",
                        date: d,
                        id: byRig ? "rig:" + id : "new:" + id,
                      })
                    }
                  >
                    <Plus /> Position
                  </button>
                </div>
                {rows.map((s) => card(s))}
              </section>
            );
          },
        )}
      </div>
    );
  }
  function requests(personal: boolean) {
    const items = b.tickets
      .filter(
        (t) =>
          !personal ||
          t.member === mine ||
          t.partner === mine ||
          canReviewOffer(b, t, mine) ||
          canSeeTrade(b, t, mine, now),
      )
      .filter(
        (t) =>
          list === "All" ||
          (list === "Pending"
            ? pending(t)
            : list === "History"
              ? !pending(t)
              : list === t.kind),
      )
      .reverse();
    const index = items.findIndex(t => t.id === focusTicket);
    if (index > 0) items.unshift(...items.splice(index, 1));
    return (
      <div className="stack">
        <div className="row">
          <select
            aria-label="Request filter"
            value={list}
            onChange={(e) => group(e.target.value)}
          >
            {[
              "Pending",
              "Pickup",
              "Trade",
              "Giveaway",
              "Leave",
              "Interest",
              "Call",
              "History",
              "All",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <small>{items.length} requests</small>
        </div>
        {items.length === 0 && <Empty>No matching requests.</Empty>}
        {items.map((t) => {
          function respond(
            decision: Extract<Cmd, { action: "respond" }>["decision"],
          ) {
            stage({
              action: "respond",
              id: t.id,
              as: personal ? mine : "admin",
              decision,
            });
          }
          const current = b.seats.find((x) => x.id === t.seat);
          const propose = t.kind === "Trade" && !t.other && current;
          const possible =
            propose && personal && mine !== t.member
              ? returnOptions(b, propose, mine, now, t.direct, t)
              : [];
          const moves = t.moves || (personal && current && me && t.state === "Offered" &&
            smartEnabled(b, t) && mine !== t.member
              ? b.smartViews?.[t.id]?.moves || smartCoverage(b, current, me, true, "", t.id)
              : undefined);
          const canApprove =
            !personal && mine && ([t.member, t.partner].includes(mine) || t.moves?.some((m) => m.after === mine))
              ? false
              : isOffer(t.kind)
                ? canReviewOffer(b, t, personal ? mine : "admin")
                : !personal || (t.kind === "Leave" && t.partner === mine);
          return (
            <section className="panel pad stack" key={t.id}>
              <div className="row between">
                <strong>
                  {t.mode || t.kind} · {label(b, t.member)}
                  {t.partner ? " / " + label(b, t.partner) : ""}
                </strong>
                <Tag warn={pending(t)}>{t.state}</Tag>
              </div>
              <div>{t.description}</div>
              {moves && (
                <div className="offerMoves">
                  <strong>{t.state === "Approved" ? "Approved positions" : "Proposed positions"}</strong>
                  {moves.map((m) => (
                    <small key={m.seat}>
                      {m.after === mine && <b>Your position · </b>}
                      {moveText(b, m)}
                    </small>
                  ))}
                  {pending(t) && !smartEnabled(b, t) && (
                    <p className="alert">Smart coverage is off. Withdraw this plan or re-enable it before approval.</p>
                  )}
                </div>
              )}
              {isOffer(t.kind) && pending(t) && (
                <>
                  {t.state === "Pending" ? (
                    <small>
                      Waiting for review · {approvalNames(b, t.kind, t)}
                    </small>
                  ) : (
                    <small>
                      {groupFor(b, t.kind).automatic
                        ? "Auto-approval after final acceptance if all checks pass."
                        : "Manual approval after acceptance."}
                    </small>
                  )}
                  {t.reviewNote && <p className="alert">{t.reviewNote}</p>}
                </>
              )}
              {t.approval?.mode === "automatic" && (
                <strong>Auto-approved after both members agreed</strong>
              )}
              {t.state === "Awaiting return shift" && (
                <small>
                  Yes received. {label(b, t.partner)} still needs to propose a
                  return shift.
                </small>
              )}
              {t.direct && t.state === "Offered" && (
                <small>
                  {t.partner === mine
                    ? "You were asked directly. Yes applies only to this request. Your availability stays the same."
                    : "Waiting for " + label(b, t.partner) + " to respond."}
                </small>
              )}
              {isOffer(t.kind) && !t.partner && t.state === "Offered" && (
                <small>Open to anyone available and cleared</small>
              )}
              {t.note && <div>{t.note}</div>}
              <small>
                {t.created.replace("T", " ")}{" "}
                {t.by && " · " + t.by + " · " + t.decided?.replace("T", " ")}
              </small>
              {pending(t) && (
                <div className="row">
                  {personal && t.member === mine && t.kind !== "Call" && (
                    <button onClick={() => respond("Withdraw")}>
                      Withdraw
                    </button>
                  )}
                  {personal &&
                    t.state === "Return proposed" &&
                    mine === t.member && (
                      <>
                        <button
                          className="primary"
                          onClick={() => respond("Accept")}
                        >
                          Accept return shift
                        </button>
                        <button onClick={() => respond("Pass")}>
                          Decline return shift
                        </button>
                      </>
                    )}
                  {personal &&
                    (t.state === "Offered" ||
                      t.state === "Awaiting return shift") &&
                    mine !== t.member &&
                    propose &&
                    (possible.length ? (
                      <form
                        className="stack"
                        onSubmit={(ev) => {
                          ev.preventDefault();
                          stage({
                            action: "respond",
                            id: t.id,
                            as: mine,
                            decision: "Accept",
                            returnSeat: String(
                              new FormData(ev.currentTarget).get("returnSeat"),
                            ),
                          });
                        }}
                      >
                        <Field name="Offer your return shift">
                          <select required name="returnSeat">
                            <option value="">Choose your shift</option>
                            {possible.map((x) => (
                              <option key={x.id} value={x.id}>
                                {shift(x)}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <button className="primary" type="submit">
                          {t.direct && t.state === "Offered"
                            ? "Yes, propose return shift"
                            : "Propose return shift"}
                        </button>
                      </form>
                    ) : (
                      <p>No matching return shifts available.</p>
                    ))}
                  {personal &&
                    propose &&
                    t.direct &&
                    t.partner === mine &&
                    (t.state === "Offered" ||
                      t.state === "Awaiting return shift") && (
                      <>
                        {t.state === "Offered" && (
                          <button onClick={() => respond("Accept")}>
                            Yes, propose later
                          </button>
                        )}
                        <button onClick={() => respond("Pass")}>No</button>
                      </>
                    )}
                  {personal &&
                    !propose &&
                    t.state === "Offered" &&
                    (t.kind === "Call"
                      ? t.member === mine
                      : t.member !== mine) && (
                      <>
                        <button
                          className="primary"
                          onClick={() => respond("Accept")}
                        >
                          {t.direct ? "Yes" : "Accept"}
                        </button>
                        {(t.partner || t.kind === "Call") && (
                          <button onClick={() => respond("Pass")}>
                            {t.direct ? "No" : "Pass"}
                          </button>
                        )}
                      </>
                    )}
                  {canApprove && t.kind !== "Interest" && (
                    <>
                      {t.state === "Pending" && (
                        <button
                          className="primary"
                          onClick={() => respond("Approve")}
                        >
                          {t.kind === "Call" ? "Award" : "Approve"}
                        </button>
                      )}
                      <button onClick={() => respond("Deny")}>Deny</button>
                    </>
                  )}
                  {!personal && t.seat && (
                    <button onClick={() => board(t.dates[0])}>View day</button>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  }
  const summary = (xs: Seat[]) =>
    xs.filter((s) => s.member).length +
    " filled · " +
    xs.filter((s) => !s.member && !s.extra).length +
    " required open · " +
    xs.filter((s) => !s.member && s.extra).length +
    " extra open";
  const openList = seats.filter(
    (s) =>
      !s.member &&
      future(s, now) &&
      between(s.date, begin, end) &&
      (!role || s.role === role) &&
      (!tour || s.pattern === tour),
  );
  const filters = (
    <>
      <select
        aria-label="Position"
        value={role}
        onChange={(e) => roleSet(e.target.value)}
      >
        <option value="">All positions</option>
        {roles.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <select
        aria-label="Shift"
        value={tour}
        onChange={(e) => {
          rotate(false);
          filterTour(e.target.value);
        }}
      >
        <option value="">All shifts</option>
        {b.patterns.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </>
  );
  const openings = (
    <div className="stack">
      <div className="row">
        <Field name="From">
          <input
            type="date"
            value={begin}
            onChange={(e) => startSet(e.target.value)}
          />
        </Field>
        <Field name="Through">
          <input
            type="date"
            value={end}
            onChange={(e) => endSet(e.target.value)}
          />
        </Field>
        {[1, 7, 14].map((n) => (
          <button
            key={n}
            onClick={() => {
              rangeSet(n);
              startSet(today);
              endSet(plus(today, n - 1));
            }}
            className={range === n ? "active" : ""}
          >
            {n === 1 ? "Today" : n + " days"}
          </button>
        ))}
      </div>
      <div className="row">
        {filters}
        <small>{openList.length} openings</small>
      </div>
      {begin > end ? (
        <Empty>Check your date range.</Empty>
      ) : !openList.length ? (
        <Empty>No matching openings in the saved schedule.</Empty>
      ) : (
        openList.map((s) => (
          <div key={s.id} className="panel">
            <div className="row between panelhead">
              <strong>
                {fmt(s.date)} · {title(b, s.pattern)}
              </strong>
              <Tag warn={award(b, s, today) === "overdue"}>
                {award(b, s, today) === "early"
                  ? "Early interest"
                  : award(b, s, today) === "award"
                    ? "Award window"
                    : "Urgent"}
              </Tag>
            </div>
            {card(s, page === "My schedule")}
          </div>
        ))
      )}
    </div>
  );

  const [personalTab, tab] = useState(task === "myRequests" ? "Requests" :
    task === "myAwards" ? "Upcoming" : hasDate ? "Calendar" : "Home");
  useEffect(() => {
    if (page === "My schedule" && personalTab === "Calendar" && day === expandedDay)
      detailHeading.current?.scrollIntoView({ block: "nearest" });
  }, [page, personalTab, day, expandedDay]);
  const roster = people.filter((p) => !p.lastDay);
  const datedMembers = people.filter((p) => p.lastDay);
  const matches = (p: Person) =>
    (p.name + " " + p.rank + " " + staffingRoles(p).join(" "))
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  const searchBox = (
    <label className="search">
      <Search />
      <input
        placeholder="Find a name or role"
        aria-label="Search crew"
        value={search}
        onChange={(e) => query(e.target.value)}
      />
    </label>
  );
  const monthHours = sums(b, monthStart(day), monthEnd(day));
  const weekStart = plus(day, -new Date(day + "T12:00Z").getUTCDay());
  const crewOptions = (page === "Shift board" ? people : [])
    .filter(matches)
    .map((p) => ({ p, count: gaps.filter((s) => !reason(b, p, s, false)).length }))
    .sort((a, c) => c.count - a.count);
  const printButton = (
    <button onClick={() => window.print()}>
      <Printer /> Print
    </button>
  );
  const monthCSV = (
    <DownloadRows
      name={day.slice(0, 7)}
      rows={[
        [
          "Date",
          "Shift",
          "Rig",
          "Position",
          "Name",
          "Start",
          "End",
          "Extra",
          "Note",
        ],
        ...thisMonth.map((s) => [
          s.date,
          title(b, s.pattern),
          s.rig || "Float",
          s.role,
          label(b, s.member),
          s.startTime,
          s.endTime,
          s.extra ? "Yes" : "No",
          s.note,
        ]),
      ]}
    />
  );
  function setupSwitch(
    name: string,
    cmd: Extract<Cmd, { action: "smartOffers" | "openingOptions" | "immediate" }>,
    description: string,
  ) {
    return (
      <div className="offerSetting" key={cmd.kind}>
        <div>
          <strong>{name}</strong>
          <small>{description}</small>
        </div>
        <button
          role="switch"
          aria-label={name}
          aria-checked={!cmd.enabled}
          className={cmd.enabled ? "" : "primary"}
          disabled={busy}
          onClick={() => stage(cmd)}
        >
          {cmd.enabled ? "Off" : "On"}
        </button>
      </div>
    );
  }
  function setup() {
    return (
      <div className="admin">
        <nav className="panel">
          {sections
            .filter(
              (s) =>
                state.viewer.setup ||
                [
                  "Conflicts",
                  "Availability",
                  "History",
                  "Hours",
                  "Fill openings",
                ].includes(s),
            )
            .map((s) => (
              <button
                key={s}
                className={s === section ? "active" : ""}
                onClick={() => {
                  select(s);
                  changeGroup("all");
                  query("");
                }}
              >
                {s === "Build dates" ? "Month setup" : s}
                {s === "Conflicts" ? " (" + issues.length + " this month)" : ""}
              </button>
            ))}
        </nav>
        <div className="stack">
          <div className="row between">
            <h2>{section === "Build dates" ? "Month setup" : section}</h2>
            {dates}
          </div>
          {(section === "Build dates" || section === "Fill openings") && (
            <section className="panel pad stack">
              <h3>{monthLabel(day)}</h3>
              <p>
                {thisMonth.length
                  ? summary(thisMonth)
                  : "No scheduled positions this month."}
              </p>
              <AvailabilityOverview
                b={b}
                day={day}
                choose={(g) => {
                  changeGroup(g);
                  select("Availability");
                  query("");
                }}
              />
              {section === "Build dates" ? (
                <>
                  <button
                    className="primary"
                    onClick={() =>
                      open({ kind: "month", date: firstNext(today) })
                    }
                  >
                    Set up {monthLabel(firstNext(today))}
                  </button>
                  <button
                    onClick={() =>
                      open({ kind: "patterns", date: firstNext(today) })
                    }
                  >
                    Set up Black, Gold and Red shifts
                  </button>
                  <button onClick={() => open({ kind: "plan" })}>
                    Edit fill rules
                  </button>
                  <p>
                    Choose shift times and required seats, set recurring crews,
                    then build the dates you need. Existing assignments stay in
                    place.
                  </p>
                  <div className="row">
                    <button onClick={() => openBuilder(false)}>
                      {active.length} shift patterns
                    </button>
                    <button onClick={() => openBuilder(true)}>
                      {b.crews.length} recurring assignments
                    </button>
                  </div>
                  <button
                    className="primary"
                    onClick={() => open({ kind: "month" })}
                  >
                    Choose another range
                  </button>
                  <button onClick={() => select("Fill openings")}>
                    Next · Fill openings
                  </button>
                </>
              ) : (
                <>
                  <p>
                    Auto-distribution uses saved availability for every hour,
                    qualifications and approved leave. It skips overlaps and
                    filled positions. {planText(b.plan || defaultPlan)}
                  </p>
                  <button
                    onClick={() => {
                      changeGroup("all");
                      select("Availability");
                    }}
                  >
                    Check availability
                  </button>
                  <button
                    className="primary"
                    onClick={() => open({ kind: "dates", fill: true })}
                  >
                    Preview auto-distribution
                  </button>
                  <button
                    onClick={() => {
                      board(day);
                      viewAs("Month");
                    }}
                  >
                    Review calendar
                  </button>
                </>
              )}
            </section>
          )}
          {section === "Fill rules" && (
            <section className="panel pad stack">
              <h3>Auto-fill priority</h3>
              <p>{(b.plan || defaultPlan).order.join(" → ")}</p>
              <p>{planText(b.plan || defaultPlan)}</p>
              <button
                className="primary"
                onClick={() => open({ kind: "plan" })}
              >
                Edit fill rules
              </button>
              <button onClick={() => open({ kind: "month" })}>
                Set up a month
              </button>
            </section>
          )}
          {section === "Shift Builder" && (
            <>
              <button
                className="primary"
                onClick={() => open({ kind: "pattern" })}
              >
                <Plus /> Add shift pattern
              </button>
              <button
                onClick={() =>
                  open({ kind: "patterns", date: firstNext(today) })
                }
              >
                Set up Black, Gold and Red shifts
              </button>
              <details
                className="panel pad"
                open={crewsOpen}
                onToggle={(event) => setCrewsOpen(event.currentTarget.open)}
              >
                <summary>Recurring assignments ({b.crews.length})</summary>
                <div className="stack">
                  <p>Review workers across all shifts. To set up a crew for one shift, open its shift pattern.</p>
                  <button
                    className="primary"
                    onClick={() => open({ kind: "crew" })}
                  >
                    <Plus /> Add recurring assignment
                  </button>
                  {!b.crews.length && <Empty>No recurring assignments.</Empty>}
                  {b.crews.map((u) => (
                    <button
                      key={u.id}
                      className="panel pad between"
                      onClick={() => open({ kind: "crew", id: u.id })}
                    >
                      <span>
                        {label(b, u.member)} · {u.role}
                        <small>
                          {title(b, u.pattern)} every {u.every} days · {u.from} to{" "}
                          {u.linked && u.to === "2100-12-31"
                            ? "end of pattern"
                            : u.to}
                        </small>
                      </span>
                      <Pencil />
                    </button>
                  ))}
                </div>
              </details>
              {b.patterns.map((t) => (
                <button
                  key={t.id}
                  className="panel pad between"
                  onClick={() => open({ kind: "pattern", id: t.id })}
                >
                  <span>
                    {t.name} · {hoursText(t)}
                    <small>
                      {t.active
                        ? "Every " +
                          t.every +
                          " days from " +
                          t.anchor +
                          (t.until ? " to " + t.until : "")
                        : "Retired"}{" "}
                      · {t.counts.reduce((x, y) => x + y, 0)} positions
                      {" · "}
                      {
                        b.crews.filter(
                          (u) => u.pattern === t.id && u.to >= today,
                        ).length
                      }{" "}
                      recurring workers
                    </small>
                  </span>
                  <Pencil />
                </button>
              ))}
            </>
          )}
          {section === "Availability" && (
            <AvailabilityList
              key={day.slice(0, 7)}
              b={b}
              day={day}
              today={today}
              initial={responseGroup}
              edit={(member, date) =>
                open({ kind: "availability", member, date })
              }
            />
          )}
          {section === "Rules" && (
            <>
              <div className="panel pad stack">
                <h3>Scheduling limits</h3>
                <p>
                  Minimum rest and maximum continuous hours are advisory.
                  Qualifications, time off and overlaps are always checked.
                </p>
                <p>
                  Start awards {b.rules.awardDaysOut} days out · Urgent at{" "}
                  {b.rules.completeByDaysOut} days
                </p>
                <button
                  className="primary"
                  onClick={() => open({ kind: "rules" })}
                >
                  Edit scheduling rules
                </button>
              </div>
              <div className="panel pad stack">
                <button onClick={() => select("Approvals")}>
                  Trade & giveaway approvals
                </button>
                <button onClick={() => select("Reminders")}>
                  Reminders & alerts
                </button>
                <button onClick={() => select("Acknowledgment")}>
                  Schedule acknowledgment
                </button>
              </div>
            </>
          )}
          {section === "Reminders" && (
            <section className="panel pad stack">
              <h2>Who gets notified</h2>
              {setupSwitch("Immediate shift alerts",
                { action: "immediate", kind: "enabled", enabled: !b.immediate?.enabled },
                "Show alerts in Schedule and send push to registered devices with permission. Shift email follows the rules below. Turning this off stops all new shift alerts.")}
              {b.immediate?.enabled && (
                <>
                  <p>Acceptance alone does not change who works. Approval makes the change. Automatic approvals skip the waiting and review alerts.</p>
                  {["Open shifts", "Giveaways", "Trades"].map(group => {
                    const kinds = immediateKinds.filter(kind => group === (
                      kind.startsWith("trade") ? "Trades" : kind.startsWith("giveaway") ? "Giveaways" : "Open shifts"
                    ));
                    const on = kinds.filter(kind => enabledFor(b.immediate, kind)).length;
                    return (
                      <section key={group} className="limitRow" aria-label={group + " alerts"}>
                        <div className="row between">
                          <h3>{group}</h3>
                          <Tag warn={on < kinds.length}>{on} of {kinds.length} on</Tag>
                        </div>
                        {kinds.map(kind => setupSwitch(immediateRules[kind][0],
                          { action: "immediate", kind, enabled: !enabledFor(b.immediate, kind) },
                          immediateRules[kind][1]))}
                      </section>
                    );
                  })}
                  <small>Choose who reviews trades and giveaways in Setup → Approvals.</small>
                  <button onClick={() => select("Approvals")}>Review approval rules</button>
                </>
              )}
              <h3>Giveaway rule after a denial</h3>
              {setupSwitch("Keep public giveaways open",
                { action: "immediate", kind: "reopen", enabled: !b.immediate?.reopen },
                "Offer the shift to other eligible members until nobody remains. The denied member can’t accept again. Private offers always close. This rule works even when alerts are off.")}
            </section>
          )}
          {section === "Reminders" && (
            <ShiftEmailSettings b={b} stage={stage} busy={busy} configured={state.emailConfigured} />
          )}
          {section === "Reminders" && (
            <button
              className="action"
              onClick={() => open({ kind: "requestAlerts" })}
            >
              <span>
                My request alerts
                <small>
                  Personal admin alerts for other requests and approaching shifts. Trade and giveaway alerts are managed above.
                </small>
              </span>
              <ChevronRight />
            </button>
          )}
          {section === "Reminders" && (
            <AlertCenter
              b={b}
              now={now}
              edit={(id) => open({ kind: "alert", id })}
              notice={() => select("Acknowledgment")}
              changePolicy={(required) =>
                stage({ action: "pushPolicy", required })
              }
            />
          )}
          {section === "Approvals" && (
            <Approvals b={b} open={() => open({ kind: "approvals" })} />
          )}
          {section === "Opening options" && (
            <section className="panel pad stack">
              <h3>Member choices for open shifts</h3>
              <p>Choose what members can do when they open an available position.</p>
              {openingKinds.map((kind) => setupSwitch(
                openingLabels[kind],
                { action: "openingOptions", kind, enabled: !openingActions.includes(kind) },
                kind === "Pickup" ? "Request this position for approval."
                  : kind === "Interest" ? "Show interest without requesting an assignment."
                  : "Save the shift hours as availability without requesting the position.",
              ))}
              <small>
                Turning a choice off keeps saved requests and availability.
                Members can still edit their calendar in My schedule.
              </small>
            </section>
          )}
          {section === "Smart trades & giveaways" && (
            <section className="panel pad stack">
              <h3>Open offers</h3>
              <p>
                Let a member take a different position when the crew can cover
                the opening. Named invitations still require the exact position.
              </p>
              {(["Trade", "Giveaway"] as const).map((kind) => setupSwitch(
                "Smart " + kind,
                { action: "smartOffers", kind, enabled: !b.smartOffers?.[kind] },
                kind === "Trade"
                  ? "Check both crews. Both members must agree to the return shift."
                  : "Check the offered shift only. No return shift is needed.",
              ))}
              <h3>How positions are filled</h3>
              <strong>Officer → Acting officer → Engine Driver → Ambulance Driver → FF/Attendant</strong>
              <p>
                Each move must match the member’s qualifications and cover the same hours.
                The incoming member needs full availability. The request shows the proposed
                positions before approval.
              </p>
              <small>
                Turn on for new open offers. Turning off stops crew moves on outstanding
                offers. Existing approval settings still apply.
              </small>
              <button onClick={() => select("Approvals")}>Review approval settings</button>
            </section>
          )}
          {section === "Leave options" && (
            <section className="panel pad stack">
              <h3>Reviewing officers</h3>
              <p>
                {leaveOptions(b).reviewers?.length === 0
                  ? "None selected"
                  : leaveOptions(b).reviewers
                    ? "Selected officers"
                    : "All eligible officers"}
              </p>
              <small>
                {leaveReviewers(b)
                  .map((p) => p.name)
                  .join(", ") ||
                  (leaveOptions(b).reviewers?.length !== 0 &&
                    "No eligible officers")}
              </small>
              <h3>Leave reasons</h3>
              <p>
                {leaveOptions(b)
                  .reasons.filter((r) => r.enabled)
                  .map((r) => r.name)
                  .join(" · ") ||
                  "Time off requests are off. Members can still trade or give away shifts."}
              </p>
              <button
                className="primary"
                onClick={() => open({ kind: "leaveOptions" })}
              >
                Edit leave options
              </button>
            </section>
          )}
          {section === "Acknowledgment" && (
            <div className="panel pad stack">
              <h3>Before members can view the schedule</h3>
              <p>
                Require members to acknowledge a message. Changing the message
                requires a new acknowledgment.
              </p>
              <h3>{b.notice.title}</h3>
              <p className="message">{b.notice.message || "No message set."}</p>
              <small>
                {b.notice.enabled
                  ? "Required to view My schedule"
                  : "Confirmation off"}
              </small>
              <button onClick={() => open({ kind: "notice" })}>
                Edit message
              </button>
              <button
                onClick={() => open({ kind: "alert", id: "acknowledgment" })}
              >
                Set acknowledgment reminders
              </button>
              {b.notice.enabled &&
                people.map((p) => (
                  <div className="action" key={p.id}>
                    {p.name}
                    <Tag warn={!b.notice.confirmed[p.id]}>
                      {b.notice.confirmed[p.id]?.replace("T", " ") || "Waiting"}
                    </Tag>
                  </div>
                ))}
            </div>
          )}
          {section === "Conflicts" && (
            <ConflictList
              b={b}
              now={now}
              reopen={state.viewer.setup && !busy && !state.board.draft
                ? (from, to) => stage({ action: "clearEnded", from, to })
                : undefined}
              day={day}
              key={day.slice(0, 7)}
              open={(s) => slot(s)}
            />
          )}
          {section === "Hours" && (
            <>
              <div className="row">
                {monthCSV}
                <DownloadRows
                  name="hours"
                  rows={[
                    [
                      "Name",
                      "Scheduled hours",
                      "OT balance",
                      "Mandatory balance",
                    ],
                    ...b.people.map((p) => [
                      p.name,
                      monthHours.get(p.id) || 0,
                      p.ot,
                      p.mandatory,
                    ]),
                  ]}
                />
                {printButton}
              </div>
              <p>
                Scheduled hours by start date. OT and mandatory balances include
                scheduled awards. No payroll is processed.
              </p>
              {b.people.map((p) => (
                <details className="panel pad" key={p.id}>
                  <summary>
                    {p.name} · {+(monthHours.get(p.id) || 0).toFixed(2)} h · OT{" "}
                    {p.ot} · Mandatory {p.mandatory}
                  </summary>
                  {thisMonth
                    .filter((s) => s.member === p.id)
                    .map((s) => (
                      <p key={s.id}>{shift(s)}</p>
                    ))}
                </details>
              ))}
            </>
          )}
          {section === "History" && (
            <>
              <Archive day={day} />
              {state.version > 0 && (
                <button onClick={() => open({ kind: "revision", id: "0" })}>
                  Schedule before the first change
                </button>
              )}
              <p>
                Last 100 schedule revisions. Open a saved version to compare it
                with the current board.
              </p>
              {!state.log.length && <Empty>No changes saved yet.</Empty>}
              {state.log.map((r) => (
                <button
                  className="panel pad between"
                  key={r.version}
                  onClick={() =>
                    open({ kind: "revision", id: String(r.version) })
                  }
                >
                  <span>
                    #{r.version} · {r.saved.replace("T", " ")}
                    <small>{r.summary}</small>
                  </span>
                  <History />
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    );
  }
  const info = (
    <div className="row between muted small">
      <span>Department schedule · Central time</span>
      <span>
        {state.version ? "Revision " + state.version : "Published schedule"} ·
        In-app updates
      </span>
    </div>
  );
  return (
    <div
      className="scheduleApp"
      data-mode={dark === undefined ? "auto" : dark ? "dark" : "light"}
    >
      <header>
        <div className="top">
          <div className="brand">
            {/* eslint-disable-next-line @next/next/no-img-element -- Use the same static patch as the portal header. */}
            <img
              src="/stickney-fd-patch.png?v=3"
              alt=""
              width={44}
              height={44}
            />
            <span>
              Stickney<small>FIRE DEPARTMENT</small>
            </span>
          </div>
          <nav className={menu ? "show" : ""}>
            {pages.map((p, i) => {
              const Icon = icons[i];
              return (!admin && p !== "My schedule") ||
                (!state.viewer.setup && p === "Schedule roster") ? null : (
                <button
                  key={p}
                  onClick={() => {
                    go(p);
                    roleSet("");
                  }}
                  className={page === p ? "here" : ""}
                >
                  <Icon />
                  {p}
                  {p === "Requests" && waiting.length > 0 && (
                    <span className="count">{waiting.length}</span>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="row tools">
            <button
              aria-label="Switch theme"
              onClick={() =>
                theme(
                  !(dark ?? matchMedia("(prefers-color-scheme: dark)").matches),
                )
              }
            >
              <Sun />
            </button>
            {state.viewer.admin && (
              <button
                className="mode"
                onClick={() => {
                  manage(!admin);
                  go(admin ? "My schedule" : "Home");
                  tab("Home");
                }}
              >
                {admin ? <ShieldCheck /> : <UserRound />}
                {admin ? "Admin" : "Member"}
              </button>
            )}
            {admin && (
              <button
                aria-label="Navigation"
                className="mobile"
                onClick={() => toggle(!menu)}
              >
                <Menu />
              </button>
            )}
          </div>
        </div>
      </header>
      <main>
        {info}
        <div className="row between heading">
          <h1>{page === "Home" ? "Schedule overview" : page}</h1>
          <div className="row">
            <button
              aria-label="Refresh schedule"
              disabled={busy}
              onClick={() => sync()}
            >
              <RefreshCw />
            </button>
            {page === "Home" && dates}
            {page === "Shift board" && (
              <>
                {printButton}
                {state.viewer.setup && (
                  <button
                    onClick={() =>
                      open({ kind: "month", date: firstNext(today) })
                    }
                  >
                    <CalendarDays /> Set up next month
                  </button>
                )}
                <button className="primary" onClick={() => add()}>
                  <Plus /> Add position
                </button>
              </>
            )}
            {page === "Schedule roster" && (
              <small>Add members and change clearance in Employees.</small>
            )}
            {page === "My schedule" && me && <strong>{me.name}</strong>}
          </div>
        </div>
        {notice && (
          <div role="status" className="ok">
            {notice}
          </div>
        )}
        {!!state.inbox?.length && (
          <details className="panel pad" key={page + personalTab + admin}>
            <summary aria-live="polite">Shift alerts ({state.inbox.length}) · {state.inbox[0].title}</summary>
            <div className="stack">
              {state.inbox.map(item => (
                <button key={item.id} className="action" disabled={busy || dirty}
                  onClick={() => {
                    manage(item.admin);
                    go(item.admin ? "Requests" : "My schedule");
                    if (!item.admin) tab(item.kind === "award" || item.kind === "assignmentChanged" ? "Upcoming" : "Requests");
                    group(item.admin ? "Pending" : "All");
                    focusRequest(item.ticket || "");
                    if (item.ticket) requestAnimationFrame(() => document.querySelector('[aria-label="Request filter"]')?.scrollIntoView({block:"center"}));
                  }}>
                  <span>{item.title}<small>{item.detail}</small></span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </details>
        )}
        {busy && <p role="status">Checking the saved schedule…</p>}
        {!modal && (error || stale) && (
          <div role="alert" className="alert">
            {error || "Refresh required."}{" "}
            <button onClick={() => sync()}>Refresh</button>
          </div>
        )}
        {admin &&
          ["Home", "Shift board", "Setup"].includes(page) &&
          state.board.draft && (
            <div className="row between draftStrip">
              <strong>
                Private draft · {state.board.draft.rows.length}{" "}
                {state.board.draft.rows.length === 1 ? "change" : "changes"}{" "}
                across all dates
              </strong>
              <button className="primary" onClick={() => go("Review draft")}>
                Review & publish
              </button>
            </div>
          )}
        {admin && !state.board.draft && page === "Shift board" && (
          <small>
            Published schedule · Staffing edits are saved to a private draft
            first.
          </small>
        )}
        {admin &&
          state.board.draft &&
          ["Schedule roster", "Requests"].includes(page) && (
            <p className="draftStrip">
              Published schedule · Draft changes are excluded here.
            </p>
          )}
        {page === "Review draft" && state.board.draft && (
          <DraftReview
            b={state.board}
            stage={stage}
            back={() => go("Shift board")}
            edit={slot}
          />
        )}
        {page === "Review draft" && !state.board.draft && (
          <button onClick={() => go("Home")}>Return to overview</button>
        )}
        {page === "Home" && (
          <>
            <Dashboard
              b={b}
              day={day}
              now={now}
              requests={
                state.board.tickets.filter(
                  (x) => pending(x) && x.kind !== "Interest",
                ).length
              }
              issues={issues.length}
              setup={
                state.viewer.setup
                  ? () => go("Setup", "Build dates")
                  : undefined
              }
              build={
                state.viewer.setup
                  ? () => open({ kind: "month", date: day })
                  : undefined
              }
              navigate={(v) => {
                if (v === "pending") go("Requests");
                if (v === "acknowledgment" && state.viewer.setup) go("Setup", "Acknowledgment");
                if (v === "missing") {
                  changeGroup("missing");
                  go("Setup", "Availability");
                }
                if (v === "conflicts") go("Setup", "Conflicts");
                if (v === "filled" || v === "open") {
                  go("Shift board");
                  viewAs(v === "open" ? "Openings" : "Month");
                  startSet(monthStart(day));
                  endSet(monthEnd(day));
                  rangeSet(0);
                }
              }}
            />
            <Receipts b={state.board} />
          </>
        )}
        {page === "Shift board" && (
          <>
            <div className="row between bar">
              {dates}
              <div className="switch">
                {["Day", "3 days", "Week", "Month", "Openings"].map((x) => (
                  <button
                    key={x}
                    className={x === view ? "selected" : ""}
                    onClick={() => {
                      viewAs(x);
                      rotate(false);
                      filterTour("");
                      narrow("");
                      roleSet("");
                      if (x === "Openings") {
                        startSet(day);
                        endSet(plus(day, 13));
                      }
                    }}
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
            {view === "Day" && (
              <div className="week">
                {days(weekStart, 7).map((d) => {
                  const all = daily(d),
                    n = all.filter((s) => !s.member && !s.extra).length;
                  return (
                    <button
                      key={d}
                      className={d === day ? "chosen" : ""}
                      onClick={() => pick(d)}
                    >
                      <span>{fmt(d, { weekday: "short" })}</span>
                      <strong>{Number(d.slice(-2))}</strong>
                      <small className={n ? "hot" : ""}>
                        {all.length ? (n ? n + " open" : "Filled") : "Unbuilt"}
                      </small>
                    </button>
                  );
                })}
              </div>
            )}
            {view === "Month" ? (
              <>
                <div className="row bar">
                  {monthCSV}
                  {summary(thisMonth)}
                </div>
                {calendar()}
              </>
            ) : view === "Openings" ? (
              openings
            ) : (
              <div className="board">
                <div className="stack">
                  <div className="row between">
                    <div>
                      <h2>
                        {view === "Day"
                          ? fmt(day, {
                              weekday: "long",
                              month: "long",
                              day: "numeric",
                            })
                          : "Coverage"}
                      </h2>
                      <small>
                        {view === "Day"
                          ? dateSeats.length
                            ? summary(dateSeats)
                            : "No saved positions"
                          : "All scheduled positions"}
                      </small>
                    </div>
                    <button onClick={() => rigView(!byRig)}>
                      {byRig ? "Group by shift" : "Group by rig"}
                    </button>
                    <details className="filters">
                      <summary>
                        <ListFilter /> Filters
                        {tour || filter || role ? " •" : ""}
                      </summary>
                      <div className="row panel pad">
                        {filters}
                        <select
                          aria-label="Coverage"
                          value={filter}
                          onChange={(e) => narrow(e.target.value)}
                        >
                          <option value="">All coverage</option>
                          {["Open", "Required", "Extra"].map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                        <button onClick={() => rotate(!cycle)}>
                          {cycle ? "Stop cycling" : "Cycle shifts"}
                        </button>
                        <button
                          onClick={() => {
                            rotate(false);
                            narrow("");
                            filterTour("");
                            roleSet("");
                          }}
                        >
                          Clear
                        </button>
                      </div>
                    </details>
                  </div>
                  {days(
                    view === "Week" ? weekStart : day,
                    view === "Week" ? 7 : view === "3 days" ? 3 : 1,
                  ).map(dayBoard)}
                </div>
                <aside className="stack">
                  <section className="panel pad stack needsAttention">
                    <h3>Needs attention</h3>
                    <button
                      className="action"
                      onClick={() => {
                        narrow("Open");
                        filterTour("");
                        roleSet("");
                        rotate(false);
                      }}
                    >
                      <span>
                        <AlertTriangle />
                        Required openings
                      </span>
                      <Tag warn={!!needs.length}>
                        {dateSeats.length ? needs.length : "Unbuilt"}
                      </Tag>
                    </button>
                    <button className="action" onClick={() => go("Requests")}>
                      <span>
                        <Inbox />
                        Requests
                      </span>
                      <Tag>{waiting.length}</Tag>
                    </button>
                    <button
                      className="action"
                      onClick={() => go("Setup", "Conflicts")}
                    >
                      <span>
                        <ShieldCheck />
                        Monthly conflicts
                      </span>
                      <Tag warn={!!issues.length}>{issues.length}</Tag>
                    </button>
                    <button
                      onClick={() =>
                        open({ kind: "dates", fill: true, date: day })
                      }
                    >
                      Fill openings for{" "}
                      {fmt(day, { month: "short", day: "numeric" })}
                    </button>
                  </section>
                  <section className="panel pad stack">
                    <h3>
                      Crew for {fmt(day, { month: "short", day: "numeric" })}
                    </h3>
                    {searchBox}
                    <small>
                      Drag a name onto a position or choose an opening below.
                      You can confirm hours agreed by phone.
                    </small>
                    <div className="roster">
                      {crewOptions.map(({ p, count }) => (
                        <details key={p.id}>
                          <summary
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = "move";
                              e.dataTransfer.setData(MEMBER_DRAG_TYPE, p.id);
                              e.dataTransfer.setData("text/plain", p.id);
                            }}
                          >
                            <GripVertical />
                            <Avatar name={p.name} />
                            <span>
                              {p.name}
                              <small>
                                {p.rank} ·{" "}
                                {(() => {
                                  const a = b.availability.find(
                                    (v) =>
                                      v.employeeId === p.id &&
                                      v.availabilityDate === day,
                                  );
                                  return a
                                    ? a.status === "unavailable"
                                      ? "Unavailable"
                                      : a.allDay
                                        ? "All day"
                                        : hoursText(a)
                                    : "No entry";
                                })()}
                              </small>
                            </span>
                            <span className="match">
                              {count ? count + " fit" : "—"}
                            </span>
                          </summary>
                          {gaps
                            .filter((s) => !reason(b, p, s, false))
                            .map((s) => (
                              <button key={s.id} onClick={() => slot(s, p.id)}>
                                {s.role} · {s.startTime}
                              </button>
                            ))}
                          <button
                            className="link"
                            onClick={() =>
                              open({
                                kind: "position",
                                member: p.id,
                                date: day,
                              })
                            }
                          >
                            Add one-time shift
                          </button>
                          <button
                            className="link"
                            onClick={() =>
                              open({
                                kind: "availability",
                                member: p.id,
                                date: day,
                              })
                            }
                          >
                            Availability
                          </button>
                          <button
                            className="link"
                            onClick={() => open({ kind: "person", id: p.id })}
                          >
                            View member
                          </button>
                        </details>
                      ))}
                    </div>
                  </section>
                </aside>
              </div>
            )}
          </>
        )}
        {page === "Schedule roster" && (
          <div className="stack">
            <div className="row">
              {searchBox}
              <small>{roster.length} active members</small>
              {datedMembers.length > 0 && (
                <details className="box">
                  <summary>Manage last working days</summary>
                  <div className="stack">
                    {datedMembers.map((p) => (
                      <button key={p.id} onClick={() => open({ kind: "person", id: p.id })}>
                        {p.name} · {p.lastDay}
                      </button>
                    ))}
                  </div>
                </details>
              )}
            </div>
            {!roster.some(matches) && <Empty>No matching members.</Empty>}
            <div className="people">
              {roster
                .filter(matches)
                .map((p) => (
                  <button
                    key={p.id}
                    className="panel pad"
                    onClick={() => open({ kind: "person", id: p.id })}
                  >
                    <Avatar name={p.name} />
                    <span>
                      {p.name}
                      <small>
                        {p.rank} · {p.driverStatus}
                        {!p.start && " · Start date missing"}
                      </small>
                      <small>
                        {staffingRoles(p).join(", ") || "Extra positions only"}
                      </small>
                    </span>
                    <Pencil />
                  </button>
                ))}
            </div>
          </div>
        )}
        {admin && page === "Requests" && (
          <div className="row">
            <button onClick={() => open({ kind: "requestAlerts" })}>
              My request alerts
            </button>
          </div>
        )}
        {page === "Requests" && requests(false)}
        {page === "Setup" && setup()}
        {page === "My schedule" &&
          (!me ? (
            <Empty>
              Your login is not linked to an active employee. Contact an
              administrator.
            </Empty>
          ) : b.notice.enabled && !b.notice.confirmed[mine] ? (
            <section className="panel pad stack">
              <h2>{b.notice.title}</h2>
              <p className="message">{b.notice.message}</p>
              <button
                className="primary"
                onClick={() =>
                  stage({
                    action: "confirm",
                    member: mine,
                    revision: b.notice.revision,
                  })
                }
              >
                I acknowledge this message · {me.name}
              </button>
              <button
                onClick={() => open({ kind: "preferences", member: mine })}
              >
                Edit reminder preferences
              </button>
            </section>
          ) : (
            <div className="stack">
              {personalTab !== "Home" && (
                <div className="row between">
                  <button onClick={() => tab("Home")}>Member home</button>
                  <div className="switch memberTabs">
                    {[
                      "Calendar",
                      "Upcoming",
                      "Openings",
                      "Availability",
                      "Requests",
                      "Reminders",
                    ].map((x) => (
                      <button
                        key={x}
                        className={personalTab === x ? "selected" : ""}
                        onClick={() => {
                          tab(x);
                          group("Pending");
                          roleSet("");
                          filterTour("");
                        }}
                      >
                        {x}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => open({ kind: "request", request: "Leave" })}
                  >
                    <ArrowLeftRight />
                    {requestTitle(b)}
                  </button>
                </div>
              )}
              {personalTab !== "Requests" &&
                b.tickets.some(
                  (t) =>
                    t.direct &&
                    ((t.partner === mine &&
                      (t.state === "Offered" ||
                        t.state === "Awaiting return shift")) ||
                      (t.member === mine && t.state === "Return proposed")),
                ) && (
                  <button
                    className="panel pad between"
                    onClick={() => {
                      tab("Requests");
                      group("Pending");
                    }}
                  >
                    Shift offer waiting for your reply <ArrowLeftRight />
                  </button>
                )}
              {personalTab !== "Requests" &&
                b.tickets.some((t) => canReviewOffer(b, t, mine)) && (
                  <button
                    className="panel pad between"
                    onClick={() => {
                      tab("Requests");
                      group("Pending");
                    }}
                  >
                    Waiting for your review ·{" "}
                    {b.tickets.filter((t) => canReviewOffer(b, t, mine)).length}{" "}
                    <ArrowLeftRight />
                  </button>
                )}
              {personalTab === "Home" ? (
                <MemberHome
                  b={b}
                  mine={mine}
                  now={now}
                  stage={stage}
                  go={(s) => {
                    tab(s);
                    group("Pending");
                    filterTour("");
                    roleSet("");
                    pick(today);
                    expandDay("");
                    startSet(today);
                    endSet(plus(today, 13));
                    rangeSet(14);
                  }}
                  request={() => open({ kind: "request", request: "Trade" })}
                />
              ) : personalTab === "Upcoming" ? (
                <UpcomingList
                  key={mine}
                  seats={seats}
                  member={mine}
                  now={now}
                  card={(s) => <div className="panel">{card(s, true)}</div>}
                  show={(d) => {
                    selectDate(d);
                    tab("Calendar");
                    showCrew(false);
                  }}
                />
              ) : personalTab === "Requests" ? (
                requests(true)
              ) : personalTab === "Openings" ? (
                openings
              ) : personalTab === "Reminders" ? (
                <div className="panel pad stack">
                  <h3>My reminders</h3>
                  <p>
                    Shift email · {emailMode(b, mine) === "Member choice" ? (me.email ? "On" : "Off") : emailMode(b, mine)} · Text alerts {textOptIn(b, mine) ? "on" : "off"} · Push{" "}
                    {b.requirePush ? "required" : me.push ? "on" : "off"} ·
                    Availability due by day {b.rules.availabilityDay}
                  </p>
                  <p>
                    {b.rules.remindTrade
                      ? b.tickets.filter(
                          (t) =>
                            isOffer(t.kind) &&
                            t.state === "Offered" &&
                            t.member !== mine &&
                            canSeeTrade(b, t, mine, now),
                        ).length + " trade or giveaway offers"
                      : ""}{" "}
                    {b.rules.remindOpen
                      ? " · " +
                        seats.filter(
                          (s) =>
                            !s.member &&
                            future(s, now) &&
                            between(s.date, today, plus(today, 6)),
                        ).length +
                        " openings over 7 days"
                      : ""}
                  </p>
                  <button
                    onClick={() => open({ kind: "preferences", member: mine })}
                  >
                    Edit reminder preferences
                  </button>
                  <ReminderList key={mine} id={mine} b={b} now={now} />
                </div>
              ) : (
                <>
                  <div className="row between">
                    {personalTab === "Availability" ? (
                      <Field name="Show month">
                        <input
                          type="month"
                          value={day.slice(0, 7)}
                          onChange={(ev) =>
                            ev.target.value && pick(ev.target.value + "-01")
                          }
                        />
                      </Field>
                    ) : (
                      dates
                    )}
                    <button
                      className="primary"
                      onClick={() =>
                        open({ kind: "availability", member: mine })
                      }
                    >
                      <Plus /> Add availability
                    </button>
                  </div>
                  {personalTab === "Calendar" ? (
                    <>
                      <div className="panel pad">
                        <strong>Next shift</strong> ·{" "}
                        {seats.find((s) => s.member === mine && future(s, now))
                          ? shift(
                              seats.find(
                                (s) => s.member === mine && future(s, now),
                              )!,
                            )
                          : "None scheduled"}{" "}
                        · {+(monthHours.get(mine) || 0).toFixed(2)} h in{" "}
                        {monthLabel(day)}
                      </div>
                      <label className="box">
                        <input
                          type="checkbox"
                          checked={wholeCrew}
                          onChange={(ev) => showCrew(ev.target.checked)}
                        />
                        Show entire crew
                      </label>
                      {calendar(true)}
                    </>
                  ) : (
                    <AvailabilityList
                      key={mine + day.slice(0, 7)}
                      b={b}
                      day={day}
                      today={today}
                      member={mine}
                      edit={(member, date) =>
                        open({ kind: "availability", member, date })
                      }
                    />
                  )}
                </>
              )}
            </div>
          ))}
      </main>
      <dialog
        className={
          edit && ["plan", "patterns", "month"].includes(edit.kind)
            ? "wideEditor"
            : ""
        }
        aria-label="Schedule editor"
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="row between dialoghead">
          <h2>
            {review
              ? review.cmd.action === "cancelAvailability"
                ? "Confirm cancellation"
                : "Review changes"
              : edit
                ? {
                    month: "Set up a month",
                    plan: "Auto-fill rules",
                    patterns: "Set up separate shifts",
                    position: "Position",
                    person: "Crew member",
                    crew: "Recurring assignment",
                    pattern: "Shift pattern",
                    availability: "Availability",
                    request:
                      edit.request === "Trade" || edit.request === "Leave"
                        ? requestTitle(b)
                        : "Request",
                    approvals: "Approval settings",
                    leaveOptions: "Leave options",
                    requestAlerts: "My request alerts",
                    alert: "Reminder settings",
                    rules: "Scheduling rules",
                    preferences: "My reminders",
                    dates: edit.fill ? "Fill openings" : "Build dates",
                    call: "Call list",
                    hours: "Hours",
                    notice: "Schedule acknowledgment",
                    revision: "Saved revision",
                  }[edit.kind]
                : ""}
          </h2>
          <button aria-label="Close" disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        {(error || stale) && (
          <div className="alert" role="alert">
            {error || "Refresh before saving."}{" "}
            {stale && (
              <button disabled={busy} onClick={() => sync()}>
                Refresh & compare
              </button>
            )}
          </div>
        )}
        {busy && !review && <p role="status">Checking changes…</p>}
        <div inert={busy} hidden={!!review} onChange={() => mark(true)}>
          {edit && (
            <EditorForm
              key={edit.kind}
              {...{ edit, b, day, mine, now, stage, close, open, mark }}
            />
          )}
        </div>
        {review && (
          <div className="stack sheet">
            <strong>
              {review.changes.length}{" "}
              {review.changes.length === 1 ? "change" : "changes"} · Review
              before saving
            </strong>
            {review.cmd.action === "month" && (
              <ScheduleSummary
                b={workingBoard(review.board)}
                original={b}
                cmd={review.cmd}
              />
            )}
            {review.cmd.action === "clear" && (
              <p>
                This position will be open for this shift only. Other shifts and
                recurring assignments stay the same.
              </p>
            )}
            {review.cmd.action === "cancelAvailability" && (
              <div className="alert">
                <strong>
                  {review.cmd.scope === "series"
                    ? "Cancel all remaining dates in this series?"
                    : "Cancel just this one date?"}
                </strong>{" "}
                Scheduled assignments stay in place. Check each date below.
              </div>
            )}
            {!review.changes.length && (
              <details>
                <summary>Draft details</summary>
                <pre>{JSON.stringify(review.cmd, null, 2)}</pre>
              </details>
            )}
            {review.cmd.action === "publish" && (
              <p className="panel pad">
                {state.board.draft?.rows.length === 1
                  ? "This draft change"
                  : "All " +
                    state.board.draft?.rows.length +
                    " draft changes"}{" "}
                will be visible in member schedules.{" "}
                {review.cmd.requireAck
                  ? "Acknowledgment required."
                  : "Acknowledgment optional."}{" "}
                Admins can receive alerts for openings filled.
              </p>
            )}
            {review.warnings
              .filter((w) => !w.startsWith("Still open · "))
              .map((w, i) => (
                <div className="alert" key={i}>
                  {w}
                </div>
              ))}
            {review.warnings.some((w) => w.startsWith("Still open · ")) && (
              <details className="alert">
                <summary>
                  {
                    review.warnings.filter((w) => w.startsWith("Still open · "))
                      .length
                  }{" "}
                  positions still open
                </summary>
                {review.warnings
                  .filter((w) => w.startsWith("Still open · "))
                  .map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
              </details>
            )}
            {review.changes.length > 12 ? (
              <details>
                <summary>View all {review.changes.length} changes</summary>
                {review.changes.map((w, i) => (
                  <div className="change" key={i}>
                    {w}
                  </div>
                ))}
              </details>
            ) : (
              review.changes.map((w, i) => (
                <div className="change" key={i}>
                  {w}
                </div>
              ))
            )}
            <div className="row foot">
              <button disabled={busy} onClick={close}>
                Back
              </button>
              <button
                className="primary"
                disabled={busy || !review.changes.length || stale}
                onClick={() => sync(true)}
              >
                {busy
                  ? "Saving…"
                  : review.cmd.action === "cancelAvailability"
                    ? review.cmd.scope === "single"
                      ? "Confirm one date"
                      : "Confirm series cancellation"
                    : review.cmd.action === "publish"
                      ? "Publish schedule"
                      : review.cmd.action === "discard"
                        ? review.cmd.id
                          ? "Undo draft change"
                          : "Discard draft"
                        : staffingEdit(review.cmd.action)
                          ? "Save draft"
                          : "Save changes"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}

function EditorForm({
  edit: e,
  b,
  day,
  mine,
  now,
  stage,
  close,
  open,
  mark,
}: {
  edit: Editor;
  b: Board;
  day: string;
  mine: string;
  now: string;
  stage: (c: Cmd) => void;
  close: () => void;
  open: (e: Editor) => void;
  mark: (x: boolean) => void;
}) {
  const today = now.slice(0, 10),
    date = e.date || day,
    id = e.id || "",
    people = b.people.filter((p) => p.active).sort(alphabetical),
    active = b.patterns.filter((t) => t.active);
  const orig = b.seats.find((s) => s.id === id),
    pattern =
      b.patterns.find((t) => t.id === (orig?.pattern ?? id.split(":")[1])) ||
      active[0];
  const savedTime = b.availability.find(
    (x) =>
      x.employeeId === e.member &&
      x.availabilityDate === date &&
      x.status === "available" &&
      !x.allDay,
  );
  const [s, seat] = useState<Seat>({
    ...(orig || {
      id: "",
      rig: id.startsWith("rig:") ? id.slice(4) : "",
      pattern: e.member || !id ? "" : pattern?.id || "",
      date,
      role: "Extra member",
      extra: true,
      note: "",
      startTime: savedTime?.startTime || pattern?.startTime || "06:00",
      endTime: savedTime?.endTime || pattern?.endTime || "18:00",
      member: "",
    }),
    member: e.member || orig?.member || "",
  });
  const [confirmedTerms, confirmTerms] = useState("");
  const [splitRig, setSplitRig] = useState(s.rig),
    [keep, keepMember] = useState(false),
    [newRole, chooseRole] = useState(s.role),
    [target, moveTo] = useState("");
  const [p, person] = useState<Person>(
    b.people.find((p) => p.id === (e.member || id)) || {
      id: "",
      name: "",
      rank: "Firefighter",
      driverStatus: "Not cleared",
      active: true,
      actingOfficerEligible: false,
      start: today,
      ot: 0,
      mandatory: 0,
      email: false,
      sms: false,
      push: false,
    },
  );
  const [t, patternSet] = useState<PatternInput>(() => {
    const saved = b.patterns.find((t) => t.id === id);
    if (saved)
      return {
        ...saved,
        workers: b.crews.filter((x) => x.pattern === id && x.to >= today),
      };
    return {
      id: "",
      name: "",
      startTime: "06:00",
      endTime: "18:00",
      anchor: date,
      every: 1,
      active: true,
      counts: [1, 1, 1, 1],
    };
  });
  const [u, crew] = useState<Crew>(
    b.crews.find((u) => u.id === id) || {
      id: "",
      member: e.member || mine,
      pattern: active[0]?.id || "",
      from: date,
      to: plus(date, 90),
      role: roles[0],
      every: 3,
    },
  );
  const [notice, updateNotice] = useState(b.notice);
  const [r, rules] = useState(b.rules),
    [mode, setMode] = useState<"mandatory" | "voluntary">("voluntary");
  const recurringCutoff = orig && !orig.member && requestDeadline(b, { date: orig.date });
  const [cut, cutAt] = useState(orig?.deadline || ""),
    [split, splitAt] = useState(""),
    [from, start] = useState(e.date || monthStart(day)),
    [to, end] = useState(e.date || monthEnd(day)),
    [which, choose] = useState(""),
    [update, amend] = useState(false);
  const entry = b.availability.find(
    (a) => a.employeeId === p.id && a.availabilityDate === e.date,
  );
  const [pickMonth, setPickMonth] = useState(monthStart(date));
  const [showEligible, onlyEligible] = useState(false);
  const [a, avail] = useState<Extract<Cmd, { action: "availability" }>>({
    action: "availability",
    member: p.id,
    dates: e.date ? [date] : [],
    status: entry?.status === "unavailable" ? "unavailable" : "available",
    allDay: entry ? !!entry.allDay : false,
    startTime: entry?.startTime || "06:00",
    endTime: entry?.endTime || "06:00",
    every: 0,
    through: monthEnd(date),
    note: entry?.note || "",
  });
  const [openOffer, setOpenOffer] = useState(false);
  const [openingKind, setOpeningKind] = useState(() => openingChoices(b)[0]);
  const [q, request] = useState<Extract<Cmd, { action: "request" }>>({
    action: "request",
    member: mine,
    kind:
      e.request === "Leave" && !leaveOptions(b).reasons.some((r) => r.enabled)
        ? "Trade"
        : e.request || "Pickup",
    seat: id,
    partner: "",
    other: "",
    dates: [],
    type:
      leaveOptions(b).reasons.find((r) => r.enabled)?.name ?? "Trade request",
    note: "",
  });
  const [filter, search] = useState(""),
    [history, setHistory] = useState<State>(),
    [message, report] = useState("");
  useEffect(() => {
    if (e.kind === "revision")
      load("/api/shift-board?v=" + id)
        .then(setHistory)
        .catch((e) => report(e.message));
  }, [e.kind, id]);
  function field(
    name: string,
    val: string | number,
    on: (v: string) => void,
    type = "text",
    required = true,
  ) {
    return (
      <Field name={name}>
        <input
          type={type}
          value={val}
          required={required}
          onChange={(e) => on(e.target.value)}
          step={type === "number" ? "any" : undefined}
        />
      </Field>
    );
  }
  function box(name: string, val: boolean, on: (v: boolean) => void) {
    return (
      <label className="box">
        <input
          type="checkbox"
          checked={val}
          onChange={(e) => on(e.target.checked)}
        />
        {name}
      </label>
    );
  }
  function select<T extends string>(
    name: string,
    val: T,
    choices: readonly T[],
    on: (v: T) => void,
  ) {
    return (
      <Field name={name}>
        <select value={val} onChange={(e) => on(e.target.value as T)}>
          {choices.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </Field>
    );
  }
  function member(
    name: string,
    val: string,
    pool: Person[],
    on: (v: string) => void,
    empty = "Choose a member",
  ) {
    return (
      <Field name={name}>
        <select value={val} onChange={(e) => on(e.target.value)}>
          <option value="">{empty}</option>
          {pool.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  function times(
    value: { startTime: string; endTime: string },
    change: (v: { startTime: string; endTime: string }) => void,
  ) {
    return (
      <>
        <div className="row">
          {scheduleTimeBlocks.map((k) => (
            <button
              key={k.id}
              type="button"
              className={
                value.startTime === k.startTime && value.endTime === k.endTime
                  ? "active"
                  : ""
              }
              onClick={() => {
                mark(true);
                change({ startTime: k.startTime, endTime: k.endTime });
              }}
            >
              {k.label.split(" ·")[0]}
            </button>
          ))}
        </div>
        <div className="pair">
          {field(
            "Start",
            value.startTime,
            (v) => change({ startTime: v, endTime: value.endTime }),
            "time",
          )}
          {field(
            "End" + (value.endTime <= value.startTime ? " · next day" : ""),
            value.endTime,
            (v) => change({ startTime: value.startTime, endTime: v }),
            "time",
          )}
        </div>
      </>
    );
  }
  function shifts(val: string, on: (v: string) => void, empty = "All shifts") {
    return (
      <Field name="Shift">
        <select value={val} onChange={(ev) => on(ev.target.value)}>
          <option value="">{empty}</option>
          {b.patterns
            .filter((x) => x.active || x.id === val)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
        </select>
      </Field>
    );
  }
  function notifications() {
    return (
      <>
        <p>
          Shift alerts use the email address on your employee profile. Ask an administrator to update it.
        </p>
        <div className="row">
          {emailMode(b, p.id) === "Member choice"
            ? box("Email", p.email, (email) => person({ ...p, email }))
            : <label className="box">
                <input type="checkbox" checked={emailMode(b, p.id) === "Required"} disabled />
                Email · {emailMode(b, p.id) === "Required" ? "Required by department" : "Off by department"}
              </label>}
          {b.profileEmailReady?.[p.id] === false && <small>Missing or invalid profile email.</small>}
          {!b.immediate?.enabled && <small>Immediate shift alerts are off.</small>}
          {e.kind === "preferences" ? (
            <>
              {box("Receive text message alerts", p.sms, (sms) =>
                person({ ...p, sms }),
              )}
              {b.requirePush ? (
                <label className="box">
                  <input type="checkbox" checked disabled />
                  Receive push notifications · Required by department
                </label>
              ) : (
                box("Receive push notifications", p.push, (push) =>
                  person({ ...p, push }),
                )
              )}
              {b.requirePush && (
                <small>
                  Open the portal bell and choose Enable push on each device.
                  Allow notifications in your browser or phone settings.
                </small>
              )}
              <small>
                {p.sms && !textOptIn(b, p.id)
                  ? "Previous text preference is on. Save to confirm consent or switch off."
                  : "Text alerts are optional. You can turn them off at any time."}
              </small>
            </>
          ) : (
            <small>
              Member controls texts · Text {textOptIn(b, p.id) ? "on" : "off"} ·
              Push {b.requirePush ? "required" : p.push ? "on" : "off"}
            </small>
          )}
        </div>
      </>
    );
  }
  function form(cmd: Cmd, body: ReactNode, submit = "Review changes", blocked = false) {
    return (
      <form
        className="stack sheet"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) stage(cmd);
        }}
      >
        {body}
        <div className="row foot">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            type="submit"
            disabled={
              blocked || (cmd.action === "request" && isOffer(cmd.kind) && !cmd.seat)
            }
          >
            {submit}
          </button>
        </div>
      </form>
    );
  }
  const plannerProps = { b, day: date, now, mark, close, stage };
  if (e.kind === "approvals") return <ApprovalEditor {...plannerProps} />;
  if (e.kind === "leaveOptions") return <LeaveOptions {...plannerProps} />;
  if (e.kind === "requestAlerts")
    return <RequestAlertEditor routed={!!b.immediate} mark={mark} close={close} />;
  if (e.kind === "alert") return <AlertEditor {...plannerProps} id={id} />;
  if (e.kind === "month") return <MonthSetup {...plannerProps} />;
  if (e.kind === "plan") return <RuleEditor {...plannerProps} />;
  if (e.kind === "patterns") return <NewShifts {...plannerProps} />;
  if (e.kind === "position") {
    const balance = sums(
      b,
      monthStart(s.date || date),
      monthEnd(s.date || date),
    );
    const candidates = s.date && s.startTime && s.endTime
      ? suggestions(b, s, now, true) : [];
    const pool = candidates.filter((y) => y.x.name.toLowerCase().includes(filter.toLowerCase()));
    const top = pool.filter((y) => !y.why && !y.warning && !y.requiresConfirmation).slice(0, 3);
    const selected = candidates.find((y) => y.x.id === s.member);
    const saved =
      orig &&
      s.date === orig.date &&
      s.pattern === orig.pattern &&
      s.role === orig.role &&
      s.member === orig.member &&
      s.startTime === orig.startTime &&
      s.endTime === orig.endTime;
    const retainedConfirmation = saved && orig.source === DIRECT_CONFIRMATION_SOURCE;
    const terms = [s.member, s.date, s.pattern, s.role, s.startTime, s.endTime].join("|");
    const requiresConfirmation = !!selected && !selected.why && selected.requiresConfirmation && !retainedConfirmation;
    const directlyConfirmed = retainedConfirmation || confirmedTerms === terms;
    const unchanged = saved && s.note === orig.note && s.extra === orig.extra &&
      s.rig === orig.rig;
    return form(
      { action: "seat", value: s, availabilityConfirmed: !!directlyConfirmed },
      <>
        {orig && !orig.member && (
          <div className="stack">
            <h3>Suggested replacements</h3>
            {top.map(({ x, hours, pickup }) => (
              <button
                key={x.id}
                type="button"
                className={
                  "between optionPick " + (s.member === x.id ? "active" : "")
                }
                onClick={() => {
                  mark(true);
                  seat({ ...s, member: x.id });
                }}
              >
                <span>
                  {x.name}
                  <small>
                    {x.rank} · {Number(hours.toFixed(2))} h this month
                  </small>
                </span>
                <strong className="fit">
                  {pickup ? "Requested" : "Available"}
                </strong>
              </button>
            ))}
            {!top.length && (
              <small>
                No clear match. Check review flags and ineligible members below.
              </small>
            )}
            {b.plan?.requestedOnly && (
              <small>
                Choose a pickup request, or confirm the member agreed to this shift directly.
              </small>
            )}
          </div>
        )}
        {orig ? (
          <>
            <h3>
              {fmt(s.date)} · {title(b, s.pattern)}
            </h3>
            {orig.member && (
              <div className="panel pad stack">
                <div>
                  <strong>{label(b, orig.member)}</strong>
                  <small>{orig.role} · {orig.rig || "Float"} · {hoursText(orig)}</small>
                </div>
                {future(orig, now) ? (
                  <>
                    <button
                      type="button"
                      className="danger"
                      disabled={!unchanged}
                      onClick={() => stage({ action: "clear", id: orig.id })}
                    >
                      Remove from this shift
                    </button>
                    <small>
                      {unchanged
                        ? "Leaves this spot open for this date only. You’ll review before saving."
                        : "Review or undo your edits before removing this member."}
                    </small>
                  </>
                ) : (
                  <small>This shift has started. Use Daily Log for actual staffing.</small>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="pair">
            {field("Date", s.date, (date) => seat({ ...s, date }), "date")}
            {shifts(
              s.pattern,
              (v) => {
                const t = active.find((x) => x.id === v);
                seat({
                  ...s,
                  pattern: v,
                  startTime: t?.startTime || s.startTime,
                  endTime: t?.endTime || s.endTime,
                });
              },
              "One day",
            )}
          </div>
        )}
        <Field name="Rig · leave blank to float">
          <input
            list="rigs"
            value={s.rig}
            placeholder="Type or pick a rig"
            onChange={(e) => seat({ ...s, rig: e.target.value })}
          />
          <datalist id="rigs">
            {[...new Set([...b.seats.map((s) => s.rig).filter(Boolean)])].map(
              (r) => (
                <option key={r}>{r}</option>
              ),
            )}
          </datalist>
        </Field>
        <div className="row">
          {[...new Set(b.seats.map((s) => s.rig).filter(Boolean))]
            .slice(0, 4)
            .concat("Float")
            .map((x) => (
              <button
                key={x}
                type="button"
                className={(s.rig || "Float") === x ? "active" : ""}
                onClick={() => {
                  mark(true);
                  seat({ ...s, rig: x === "Float" ? "" : x });
                }}
              >
                {x}
              </button>
            ))}
        </div>
        {orig?.member && (
          <details>
            <summary>Move or swap for these hours</summary>
            <div className="stack">
              <Field name="Destination">
                <select
                  value={target}
                  onChange={(ev) => moveTo(ev.target.value)}
                >
                  <option value="">Choose another position</option>
                  {b.seats
                    .filter(
                      (x) =>
                        x.id !== id &&
                        x.date === orig.date &&
                        x.startTime === orig.startTime &&
                        x.endTime === orig.endTime,
                    )
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.rig || "Float"} · {x.role} · {label(b, x.member)}
                      </option>
                    ))}
                </select>
              </Field>
              <button
                type="button"
                disabled={!target}
                onClick={() => stage({ action: "move", id, target })}
              >
                Review move or swap
              </button>
            </div>
          </details>
        )}
        {select("Position", s.role, roles, (role) =>
          seat({ ...s, role, extra: roles.indexOf(role) > 3 }),
        )}
        {box("Extra coverage", s.extra, (extra) => seat({ ...s, extra }))}
        {times(s, (v) => seat({ ...s, ...v }))}
        <h3>Assigned to {s.member ? label(b, s.member) : "nobody"}</h3>
        {requiresConfirmation && (
          <div className="panel pad stack" role="group" aria-label="Direct availability confirmation">
            <strong>Confirm these hours with {label(b, s.member)}</strong>
            <small>{selected.confirmationReason}. {fmt(s.date)} · {hoursText(s)}.</small>
            {box("Member confirmed these hours by phone or directly", !!directlyConfirmed, (checked) => {
              mark(true);
              confirmTerms(checked ? terms : "");
            })}
            <small>This confirmation applies to this assignment only.</small>
          </div>
        )}
        {retainedConfirmation && <small>Direct confirmation is recorded for these hours.</small>}
        {!!selected?.why && !saved && <div className="alert" role="alert">Cannot assign this member · {selected.why}</div>}
        <details open={!orig || !!orig.member || !top.length}>
          <summary>All members & eligibility</summary>
          <div className="row">
            <input
              placeholder="Find a member"
              aria-label="Find a member"
              value={filter}
              onChange={(ev) => search(ev.target.value)}
            />
            <button
              type="button"
              onClick={() => {
                mark(true);
                seat({ ...s, member: "" });
              }}
            >
              Leave open
            </button>
          </div>
          {box(
            "Only show eligible members (" +
              pool.filter((y) => !y.why).length +
              ")",
            showEligible,
            onlyEligible,
          )}
          <div className="choices">
            {!pool.some((y) => !y.why) && (
              <div className="alert">
                No available match for these hours. Check qualifications and
                saved availability, or leave this position open.
              </div>
            )}
            {pool
              .filter((y) => !showEligible || !y.why)
              .map(({ x, why, warning, requiresConfirmation: needsConfirmation }) => (
                <button
                  type="button"
                  key={x.id}
                  disabled={!!why}
                  className={s.member === x.id ? "active" : ""}
                  onClick={() => {
                    mark(true);
                    seat({ ...s, member: x.id });
                  }}
                >
                  <Avatar name={x.name} />
                  <span>
                    {x.name}
                    <small>
                      {why ? (
                        <span className="blocked">Ineligible · {why}</span>
                      ) : needsConfirmation ? (
                        <span className="caution">Confirm agreed hours · {x.rank}{warning ? " · " + warning : ""}</span>
                      ) : warning ? (
                        <span className="caution">Review · {warning}</span>
                      ) : (
                        "Available · " +
                        x.rank +
                        " · " +
                        Number((balance.get(x.id) || 0).toFixed(2)) +
                        " h this month"
                      )}
                    </small>
                  </span>
                  {x.id === s.member && <Check />}
                </button>
              ))}
          </div>
        </details>
        {field(
          "Position note",
          s.note,
          (note) => seat({ ...s, note }),
          "text",
          false,
        )}
        {orig && (
          <details>
            <summary>
              {orig.member
                ? "Split shift or change rigs partway"
                : "Call list, deadline, split or remove"}
            </summary>
            <div className="stack">
              <p>
                {shift(orig)} · {label(b, orig.member)}
              </p>
              {orig.member ? null : (
                <>
                  {recurringCutoff && (
                    <small>Recurring cutoff · {recurringCutoff.replace("T", " ")} Central. The earlier cutoff applies.</small>
                  )}
                  {field(
                    "Request deadline · Central",
                    cut,
                    cutAt,
                    "datetime-local",
                    false,
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      stage({ action: "deadline", id, until: cut })
                    }
                  >
                    Review deadline
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        saved &&
                        s.note === orig.note &&
                        s.extra === orig.extra
                      )
                        open({ kind: "call", id });
                      else window.alert("Review your position changes first.");
                    }}
                  >
                    Overtime call list
                  </button>
                  <button
                    className="danger"
                    type="button"
                    onClick={() => stage({ action: "remove", id })}
                  >
                    Remove open position
                  </button>
                  {orig.pattern && (
                    <button
                      className="danger"
                      type="button"
                      onClick={() =>
                        stage({
                          action: "dropTour",
                          date: orig.date,
                          pattern: orig.pattern,
                        })
                      }
                    >
                      Remove entire open shift on this date
                    </button>
                  )}
                </>
              )}
              {field("Start second part at", split, splitAt, "time", false)}
              {orig.member &&
                box(
                  "Keep " + label(b, orig.member) + " on the second part",
                  keep,
                  keepMember,
                )}
              {field("Next rig", splitRig, setSplitRig, "text", false)}
              {select("Next position", newRole, roles, chooseRole)}
              <button
                type="button"
                onClick={() =>
                  stage({
                    action: "split",
                    id,
                    at: split,
                    keep,
                    role: newRole,
                    rig: splitRig,
                  })
                }
              >
                Review split
              </button>
              {pattern && (
                <button
                  type="button"
                  onClick={() => {
                    mark(true);
                    seat({
                      ...s,
                      startTime: pattern.startTime,
                      endTime: pattern.endTime,
                    });
                  }}
                >
                  Use pattern hours
                </button>
              )}
            </div>
          </details>
        )}
      </>,
      "Review changes",
      (!!selected?.why && !saved) || (requiresConfirmation && !directlyConfirmed),
    );
  }
  if (e.kind === "person")
    return form(
      { action: "person", value: p },
      <>
        <h3>
          {p.name} · {p.rank}
        </h3>
        <small>
          Employee record · {p.driverStatus} ·{" "}
          {p.actingOfficerEligible
            ? "Acting officer approved"
            : "No acting designation"}
          . Edit rank and clearance in Employees. The last day below applies to
          scheduling only.
        </small>
        {field(
          "Last working day (optional)",
          p.lastDay || "",
          (lastDay) => person({ ...p, lastDay }),
          "date",
          false,
        )}
        <small>
          Shifts starting on the last day stay assigned, including overnight
          shifts. Later openings and affected requests appear before you save.
        </small>
        {p.lastDay && (
          <div role="status" className="alert">
            Future positions to reopen · {releaseCount(b.seats, p, now)}.
            Recurring assignments stop after this date. Clearing the date later
            will not restore removed assignments.
          </div>
        )}
        <Tags
          b={b}
          p={p}
          change={(v) => {
            mark(true);
            person(v);
          }}
        />
        <div className="ok">
          Eligible for {staffingRoles(p).join(", ") || "extra positions only"}
        </div>
        {p.id && (
          <details>
            <summary>Scheduled positions</summary>
            {b.seats
              .filter((s) => s.member === p.id && future(s, now))
              .sort(chronological)
              .map((s) => (
                <p key={s.id}>{shift(s)}</p>
              ))}
          </details>
        )}
        <small>
          Overtime {p.ot} h · Mandatory {p.mandatory} h
        </small>
      </>,
    );
  if (e.kind === "preferences")
    return form(
      {
        action: "prefs",
        member: p.id,
        email: p.email,
        sms: p.sms,
        push: !!b.requirePush || p.push,
      },
      notifications(),
    );
  if (e.kind === "pattern")
    return form(
      { action: "pattern", value: t },
      <>
        {field("Shift name", t.name, (name) => patternSet({ ...t, name }))}
        {times(t, (v) => patternSet({ ...t, ...v }))}
        <div className="pair">
          {field(
            "First shift",
            t.anchor,
            (anchor) => patternSet({ ...t, anchor }),
            "date",
          )}
          {field(
            "Repeat every (days)",
            t.every,
            (v) => patternSet({ ...t, every: +v }),
            "number",
          )}
        </div>
        {field(
          "Last shift start date (optional)",
          t.until || "",
          (v) => patternSet({ ...t, until: v || undefined }),
          "date",
          false,
        )}
        <PatternWorkers
          b={b}
          t={t}
          today={today}
          save={(workers) => {
            mark(true);
            patternSet({ ...t, workers });
          }}
        />
        <h3>Positions on each shift</h3>
        <Counts
          value={t.counts}
          onChange={(counts) => patternSet({ ...t, counts })}
        />
        {box("Use for new dates", t.active, (active) =>
          patternSet({ ...t, active }),
        )}
      </>,
    );
  if (e.kind === "crew")
    return form(
      { action: "crew", value: u },
      <>
        {shifts(
          u.pattern,
          (pattern) => crew({ ...u, pattern }),
          "Choose a shift",
        )}
        {select("Position", u.role, [...roles], (role) =>
          crew({ ...u, role, member: "" }),
        )}
        {member(
          "Qualified member",
          u.member,
          people.filter((x) => qualified(x, u.role)),
          (member) => crew({ ...u, member }),
        )}
        {box("Every occurrence of this shift", !!u.linked, (linked) =>
          crew({
            ...u,
            linked,
            ...(!linked && u.to === "2100-12-31"
              ? { to: monthEnd(u.from > today ? u.from : today) }
              : {}),
          }),
        )}
        {!u.linked && (
          <>
            <div className="pair">
              {field(
                "First day",
                u.from,
                (from) => crew({ ...u, from }),
                "date",
              )}
              {field("Last day", u.to, (to) => crew({ ...u, to }), "date")}
            </div>
            {field(
              "Repeat every (days)",
              u.every,
              (v) => crew({ ...u, every: +v }),
              "number",
            )}
          </>
        )}
        <p>
          {b.plan?.requestedOnly
            ? "Recurring crews are paused while requested shifts only is on."
            : "Build dates after saving to apply this recurring assignment to matching open seats. Existing assignments stay in place."}
        </p>
        {id && (
          <button
            type="button"
            className="danger"
            onClick={() => stage({ action: "endCrew", id })}
          >
            Stop repeating
          </button>
        )}
      </>,
    );
  if (e.kind === "dates")
    return form(
      e.fill
        ? { action: "fill", from, to, pattern: which }
        : { action: "build", from, to, pattern: which, update },
      <>
        <div className="pair">
          {field("From", from, start, "date")}
          {field("Through", to, end, "date")}
        </div>
        <button
          type="button"
          onClick={() => {
            start(monthStart(day));
            end(monthEnd(day));
            mark(true);
          }}
        >
          Use all of {monthLabel(day)}
        </button>
        {shifts(which, choose)}
        {b.plan?.requestedOnly && (
          <p>
            Only requested shifts · Recurring crews paused. Saving a fill
            approves the selected Pickup requests.
          </p>
        )}
        {e.fill ? (
          <p>
            Only future openings with complete saved availability can be filled.
            Review every proposed assignment before saving.
          </p>
        ) : (
          <>
            {box("Update hours on existing open pattern seats", update, amend)}
            <p>
              {b.plan?.requestedOnly
                ? "Add missing seats."
                : "Add missing seats and apply recurring crews."}{" "}
              Filled and extra positions stay in place. Remove unneeded seats
              directly on the board.
            </p>
          </>
        )}
      </>,
      "Preview changes",
    );
  if (e.kind === "availability") {
    let displayDates: string[] = [],
      problem = "";
    try {
      displayDates = expandAvailabilityDates(a.dates, a.every, a.through);
    } catch (err) {
      problem = (err as Error).message;
    }
    const count = displayDates.length;
    const num = entry?.series
      ? b.availability.filter(
          (v) =>
            v.employeeId === p.id &&
            v.series === entry.series &&
            v.availabilityDate >= today,
        ).length
      : 0;
    return form(
      a,
      <>
        <h3>{p.name}</h3>
        {entry && (
          <section className="stack panel pad">
            <strong>
              {fmt(date)} · {entry.status} ·{" "}
              {entry.allDay ? "All day" : hoursText(entry)}
            </strong>
            {entry.series && (
              <small>
                Every {entry.every} days through {entry.through}. Editing this
                date separates it from the series.
              </small>
            )}
            {date >= today ? (
              <>
                <button
                  className="danger"
                  type="button"
                  onClick={() =>
                    stage({
                      action: "cancelAvailability",
                      date,
                      member: p.id,
                      scope: "single",
                      series: entry.series || "",
                    })
                  }
                >
                  Cancel this date
                </button>
                {entry.series && (
                  <button
                    className="danger"
                    type="button"
                    onClick={() =>
                      stage({
                        action: "cancelAvailability",
                        date,
                        member: p.id,
                        scope: "series",
                        series: entry.series!,
                      })
                    }
                  >
                    Cancel recurring series ({num} remaining)
                  </button>
                )}
              </>
            ) : (
              <small>Past dates cannot be cancelled.</small>
            )}
          </section>
        )}
        <Field name="Status">
          <select
            value={a.status}
            onChange={(e) =>
              avail({
                ...a,
                status: e.target.value as "available" | "unavailable",
              })
            }
          >
            <option value="available">Available</option>
            <option value="unavailable">Unavailable</option>
          </select>
        </Field>
        {e.date ? (
          <p>{fmt(date)} · This date only</p>
        ) : (
          <>
            <Field name="Availability month">
              <input
                type="month"
                value={pickMonth.slice(0, 7)}
                onChange={(ev) => {
                  if (ev.target.value) {
                    const d = ev.target.value + "-01";
                    setPickMonth(d);
                    if (!a.dates.length) avail({ ...a, through: monthEnd(d) });
                  }
                }}
              />
            </Field>
            <div className="row between">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => {
                  const d = changeMonth(pickMonth, -1);
                  setPickMonth(d);
                  if (!a.dates.length) avail({ ...a, through: monthEnd(d) });
                }}
              >
                <ChevronLeft />
              </button>
              <strong>{monthLabel(pickMonth)}</strong>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => {
                  const d = changeMonth(pickMonth, 1);
                  setPickMonth(d);
                  if (!a.dates.length) avail({ ...a, through: monthEnd(d) });
                }}
              >
                <ChevronRight />
              </button>
            </div>
            <small>
              Tap the first date for a repeat, or pick individual dates.
              Underlined days already have an entry. Selected dates stay
              selected when you change months.
            </small>
            <div className="pickdays">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((v) => (
                <b key={v}>{v}</b>
              ))}
              {monthDays(pickMonth).map((d, i) => {
                const selected = a.dates.includes(d);
                const saved = b.availability.find(
                  (v) => v.employeeId === p.id && v.availabilityDate === d,
                );
                return (
                  <button
                    key={d}
                    type="button"
                    aria-label={
                      fmt(d) + (saved ? " · Saved " + saved.status : "")
                    }
                    aria-pressed={selected}
                    className={saved ? "under" : ""}
                    style={
                      i === 0
                        ? {
                            gridColumnStart:
                              1 + new Date(d + "T12:00Z").getUTCDay(),
                          }
                        : undefined
                    }
                    onClick={() => {
                      mark(true);
                      avail({
                        ...a,
                        dates: selected
                          ? a.dates.filter((x) => x !== d)
                          : [...a.dates, d].sort(),
                      });
                    }}
                  >
                    {Number(d.slice(-2))}
                  </button>
                );
              })}
            </div>
            <div className="row between">
              <small>{a.dates.length} selected</small>
              <button
                className="link"
                type="button"
                onClick={() => {
                  mark(true);
                  avail({ ...a, dates: [] });
                }}
              >
                Clear selection
              </button>
            </div>
            <div className="row">
              {a.dates.map((d) => (
                <button
                  type="button"
                  key={d}
                  onClick={() => {
                    mark(true);
                    avail({ ...a, dates: a.dates.filter((x) => x !== d) });
                  }}
                >
                  {fmt(d)} <X />
                </button>
              ))}
            </div>
            <div className="pair">
              <Field name="Repeat">
                <select
                  value={a.every > 8 ? "custom" : String(a.every)}
                  onChange={(e) =>
                    avail({
                      ...a,
                      every: e.target.value === "custom" ? 9 : +e.target.value,
                    })
                  }
                >
                  <option value="0">Do not repeat</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option value={n} key={n}>
                      {n === 1 ? "Every day" : "Every " + n + " days"}
                    </option>
                  ))}
                  <option value="custom">Custom interval</option>
                </select>
              </Field>
              {!!a.every &&
                field(
                  "End date (inclusive)",
                  a.through,
                  (through) => avail({ ...a, through }),
                  "date",
                )}
            </div>
            {a.every > 8 &&
              field(
                "Repeat every (days)",
                a.every,
                (v) => avail({ ...a, every: +v }),
                "number",
              )}
            {problem ? (
              <div className="alert">{problem}</div>
            ) : count ? (
              <div className="ok">
                {count} {count === 1 ? "date" : "dates"} · {displayDates[0]}
                {count > 1 ? " through " + displayDates.at(-1) : ""} ·{" "}
                {a.allDay ? "All day" : hoursText(a)}
              </div>
            ) : (
              <small>Choose at least one date.</small>
            )}
          </>
        )}
        {a.status !== "remove" && (
          <>
            {box("All day · midnight to midnight", a.allDay, (allDay) =>
              avail({ ...a, allDay }),
            )}
            {!a.allDay && times(a, (v) => avail({ ...a, ...v }))}
            {field(
              "Note",
              a.note,
              (note) => avail({ ...a, note }),
              "text",
              false,
            )}
          </>
        )}
      </>,
    );
  }
  if (e.kind === "request") {
    const offered = b.seats.find((x) => x.id === q.seat);
    if (q.kind === "Interest" || q.kind === "Pickup") {
      if (!offered || !openingChoices(b).includes(openingKind))
        return <Empty>Opening options changed. Close and reopen this shift.</Empty>;
      const deadline = requestDeadline(b, offered);
      const adding = openingKind === "Availability";
      return form(
        openingKind === "Availability"
          ? { action: "openingAvailability", seat: offered.id, member: mine }
          : { ...q, kind: openingKind },
        <>
          <strong>{label(b, mine)} · {openingLabels[openingKind]}</strong>
          <p>{shift(offered)}</p>
          <Field name="Request type">
            <select
              value={openingKind}
              onChange={(ev) => setOpeningKind(ev.target.value as typeof openingKind)}
            >
              {openingChoices(b).map((kind) => (
                <option key={kind} value={kind}>{openingLabels[kind]}</option>
              ))}
            </select>
          </Field>
          <p>
            {adding
              ? "Save these hours for any position you qualify for. This does not request the shift."
              : openingKind === "Interest"
                ? "Show interest only. This does not reserve the position."
                : "Pickup requires approval."}
          </p>
          {deadline && <p>Requests {now >= deadline ? "closed" : "close"} {deadline.replace("T", " ")} Central.</p>}
          {b.plan?.requestedOnly && openingChoices(b).includes("Pickup") && (
            <p>Auto-fill requires a Pickup request and availability for the entire shift.</p>
          )}
          {!adding && field("Note", q.note, (note) => request({ ...q, note }), "text", false)}
        </>,
        adding ? "Review availability" : "Review changes",
      );
    }
    const choices = b.seats
      .filter(
        (x) =>
          x.member === mine &&
          future(x, now) &&
          !b.tickets.some(
            (t) =>
              pending(t) &&
              t.member === mine &&
              t.seat === x.id &&
              isOffer(t.kind),
          ),
      )
      .sort(chronological);
    const recipients =
      offered && isOffer(q.kind) ? directRecipients(b, offered) : [];
    const smart = isOffer(q.kind) && b.smartOffers?.[q.kind];
    const openCount =
      offered && openOffer && isOffer(q.kind)
        ? smart ? smartCount(b, offered) : tradeRecipients(b, offered).length
        : 0;
    const returns =
      offered && q.partner && q.kind === "Trade"
        ? returnOptions(b, offered, q.partner, now, true)
        : [];
    return form(
      q,
      <>
        <strong>
          {label(b, mine)} · {q.kind}
        </strong>
        {(q.kind === "Leave" || isOffer(q.kind)) && (
          <Field name="Reason">
            <select
              value={
                q.kind === "Trade"
                  ? "Trade request"
                  : q.kind === "Giveaway"
                    ? "Shift giveaway"
                    : q.type
              }
              onChange={(ev) => {
                const type = ev.target.value;
                setOpenOffer(false);
                request({
                  ...q,
                  kind:
                    type === "Trade request"
                      ? "Trade"
                      : type === "Shift giveaway"
                        ? "Giveaway"
                        : "Leave",
                  type,
                  seat:
                    type === "Trade request" || type === "Shift giveaway"
                      ? q.seat || id
                      : "",
                  partner: "",
                  other: "",
                  dates: [],
                });
              }}
            >
              <option>Trade request</option>
              <option>Shift giveaway</option>
              {leaveOptions(b)
                .reasons.filter((r) => r.enabled)
                .map((r) => (
                  <option key={r.name}>{r.name}</option>
                ))}
            </select>
          </Field>
        )}
        {q.kind === "Leave" ? (
          <>
            {!leaveReviewers(b, mine).length && (
              <p className="alert">
                No other reviewer is available. Ask an admin to check Leave
                options.
              </p>
            )}
            {member(
              "Reviewing officer",
              q.partner,
              leaveReviewers(b, mine),
              (partner) => request({ ...q, partner }),
            )}
            <p>
              Choose your scheduled dates. Approval reopens affected positions,
              including overlapping overnight shifts.
            </p>
            <div className="choices">
              {[
                ...new Set(
                  b.seats
                    .filter((s) => s.member === mine && future(s, now))
                    .map((s) => s.date),
                ),
              ]
                .sort()
                .map((d) => (
                  <div key={d}>
                    {box(fmt(d), q.dates.includes(d), (v) =>
                      request({
                        ...q,
                        dates: v
                          ? [...q.dates, d]
                          : q.dates.filter((x) => x !== d),
                      }),
                    )}
                  </div>
                ))}
            </div>
          </>
        ) : (
          <>
            {!choices.length && (
              <p className="alert">
                No upcoming shifts available to offer. Check Requests for
                existing offers.
              </p>
            )}
            <Field
              name={
                q.kind === "Trade"
                  ? "Your shift to trade"
                  : "Shift to give away"
              }
            >
              <select
                required
                value={q.seat}
                onChange={(ev) => {
                  setOpenOffer(false);
                  request({
                    ...q,
                    seat: ev.target.value,
                    partner: "",
                    other: "",
                  });
                }}
              >
                <option value="">Choose your shift</option>
                {choices.map((x) => (
                  <option key={x.id} value={x.id}>
                    {shift(x)}
                  </option>
                ))}
              </select>
            </Field>
            {offered && (
              <>
                <small className="offerDetails">{shift(offered)}</small>
                <Field name="Offer to">
                  <select
                    required
                    value={openOffer ? "*" : q.partner}
                    onChange={(ev) => {
                      const value = ev.target.value;
                      setOpenOffer(value === "*");
                      request({
                        ...q,
                        partner: value === "*" ? "" : value,
                        other: "",
                      });
                    }}
                  >
                    <option value="" disabled>
                      Choose a member or open offer
                    </option>
                    <option value="*">{smart ? "Anyone eligible with crew moves" : "Anyone available and cleared"}</option>
                    <optgroup
                      label={
                        "Cleared for " +
                        offered.role +
                        " (" +
                        recipients.length +
                        ")"
                      }
                    >
                      {recipients.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </Field>
                <small>
                  {openOffer
                    ? openCount +
                      (smart
                        ? " eligible now. Crew can change positions after approval. Full availability and clearance for the new seat are required."
                        : " eligible now. Open offers require full availability and clearance.")
                    : q.partner
                      ? "Only " +
                        label(b, q.partner) +
                        " can answer. The schedule stays unchanged until approval."
                      : recipients.length
                        ? recipients.length +
                          " cleared members. Ask one directly, even if they’re already scheduled or haven’t submitted availability."
                        : "No other active member is cleared for this position."}
                </small>
                {q.kind === "Trade" && q.partner && (
                  <Field name="Return shift">
                    <select
                      value={q.other}
                      onChange={(ev) =>
                        request({ ...q, other: ev.target.value })
                      }
                    >
                      <option value="">Let them propose a return shift</option>
                      {returns.map((x) => (
                        <option key={x.id} value={x.id}>
                          {shift(x)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {q.other &&
                  returns
                    .filter((r) => r.id === q.other)
                    .map((r) => (
                      <small key={r.id} className="offerDetails">
                        {shift(r)}
                      </small>
                    ))}
                <p>
                  {q.kind === "Giveaway"
                    ? "No return shift. You remain assigned until acceptance and approval."
                    : q.other
                      ? "Both shifts must pass clearance, conflict and hour checks before they can be exchanged."
                      : "A trade needs a return shift. You review their proposal before approval."}{" "}
                  {groupFor(b, q.kind).automatic
                    ? "Auto-approval applies only if all checks pass."
                    : "A reviewer must approve."}
                </p>
              </>
            )}
          </>
        )}
        {field(
          "Note",
          q.note,
          (note) => request({ ...q, note }),
          "text",
          false,
        )}
      </>,
    );
  }
  if (e.kind === "call")
    return form(
      { action: "call", id, mode },
      <>
        <strong>{shift(s)}</strong>
        {select("List", mode, ["voluntary", "mandatory"] as const, setMode)}
        <p>
          Voluntary offers go to the member for acceptance. Mandatory candidates
          go to admin review.
        </p>
        {ranked(b, s, mode, today).map((x, i) => (
          <div key={x.employeeId}>
            {i + 1}. {x.name} · OT {x.otHours} · Mandatory {x.mandatoryHours}
          </div>
        ))}
      </>,
      "Review list",
    );
  if (e.kind === "notice")
    return form(
      { action: "notice", ...notice },
      <>
        {box(
          "Require acknowledgment before viewing My schedule",
          notice.enabled,
          (enabled) => updateNotice({ ...notice, enabled }),
        )}
        {field("Title", notice.title, (title) =>
          updateNotice({ ...notice, title }),
        )}
        <Field name="Message">
          <textarea
            rows={7}
            maxLength={4000}
            value={notice.message}
            onChange={(ev) =>
              updateNotice({ ...notice, message: ev.target.value })
            }
          />
        </Field>
      </>,
    );
  if (e.kind === "rules") {
    const settings = r[mode],
      patch = (v: Partial<typeof settings>) =>
        rules({ ...r, [mode]: { ...settings, ...v } });
    return form(
      { action: "rules", value: r },
      <>
        <h3>Advisory limits</h3>
        <div className="pair">
          {field(
            "Min rest hours",
            r.minimumRestHours ?? "",
            (v) => rules({ ...r, minimumRestHours: v ? +v : null }),
            "number",
            false,
          )}
          {field(
            "Max continuous hours",
            r.maximumContinuousHours ?? "",
            (v) => rules({ ...r, maximumContinuousHours: v ? +v : null }),
            "number",
            false,
          )}
        </div>
        <small>Leave blank to disable. Use quarter hours.</small>
        <h3>Overtime</h3>
        <div className="pair">
          {field(
            "Award days out",
            r.awardDaysOut,
            (v) => rules({ ...r, awardDaysOut: +v }),
            "number",
          )}
          {field(
            "Urgent days out",
            r.completeByDaysOut,
            (v) => rules({ ...r, completeByDaysOut: +v }),
            "number",
          )}
        </div>
        {select(
          "Call list rules",
          mode,
          ["voluntary", "mandatory"] as const,
          setMode,
        )}
        {[0, 1, 2, 3].map((i) => (
          <Field key={i} name={"Priority " + (i + 1)}>
            <select
              value={settings.priorityOrder[i] || ""}
              onChange={(ev) => {
                const order = [...settings.priorityOrder];
                order[i] = ev.target.value as (typeof order)[number];
                patch({ priorityOrder: order.filter(Boolean) });
              }}
            >
              <option value="">Unused</option>
              {OT_CRITERIA.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        ))}
        {box(
          "Exclude already scheduled that day",
          settings.exemptAlreadyScheduled,
          (exemptAlreadyScheduled) => patch({ exemptAlreadyScheduled }),
        )}
        {mode === "voluntary" ? (
          box(
            "Exclude declined offers",
            settings.exemptDeclined,
            (exemptDeclined) => patch({ exemptDeclined }),
          )
        ) : (
          <>
            {box(
              "Skip recent mandates",
              settings.exemptRecentlyMandated,
              (exemptRecentlyMandated) => patch({ exemptRecentlyMandated }),
            )}
            {field(
              "Recent days",
              settings.recentDays,
              (v) => patch({ recentDays: +v }),
              "number",
            )}
            {box(
              "Limit consecutive mandates",
              settings.exemptMaxConsecutive,
              (exemptMaxConsecutive) => patch({ exemptMaxConsecutive }),
            )}
            {field(
              "Maximum consecutive",
              settings.maxConsecutive,
              (v) => patch({ maxConsecutive: +v }),
              "number",
            )}
          </>
        )}
        <h3>Member tools</h3>
        {field(
          "Availability due day",
          r.availabilityDay,
          (v) => rules({ ...r, availabilityDay: +v }),
          "number",
        )}
        {box("Show openings", r.remindOpen, (remindOpen) =>
          rules({ ...r, remindOpen }),
        )}
        {box("Show trade and giveaway offers", r.remindTrade, (remindTrade) =>
          rules({ ...r, remindTrade }),
        )}
      </>,
    );
  }
  return (
    <div className="sheet stack">
      {history ? (
        <>
          <h3>
            Revision {history.version} ·{" "}
            {history.log
              .find((r) => r.version === history.version)
              ?.saved.replace("T", " ")}
          </h3>
          <p>
            {history.board.people.length} members · {history.board.seats.length}{" "}
            positions
          </p>
          {history.board.seats
            .filter(
              (x) =>
                JSON.stringify(x) !==
                JSON.stringify(b.seats.find((u) => u.id === x.id)),
            )
            .map((x) => (
              <p key={x.id}>
                Then · {shift(x)} · {label(history.board, x.member)}
              </p>
            ))}
          <details>
            <summary>Saved schedule</summary>
            {history.board.seats
              .slice()
              .sort(chronological)
              .map((x) => (
                <p key={x.id}>
                  {shift(x)} · {label(history.board, x.member)}
                </p>
              ))}
          </details>
          <details>
            <summary>Saved people and qualifications</summary>
            {history.board.people.map((x) => (
              <p key={x.id}>
                {x.name} · {x.active ? x.rank : "Archived"} ·{" "}
                {staffingRoles(x).join(", ") || "Extra only"}
              </p>
            ))}
          </details>
          <details>
            <summary>Saved requests</summary>
            {history.board.tickets.map((x) => (
              <p key={x.id}>
                {x.description} · {label(history.board, x.member)} · {x.state}
              </p>
            ))}
          </details>
        </>
      ) : (
        message || "Loading revision…"
      )}
      <button onClick={close}>Close</button>
    </div>
  );
}
