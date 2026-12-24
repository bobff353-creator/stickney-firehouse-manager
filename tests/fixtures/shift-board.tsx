import "../../app/globals.css";
import "../../app/mobile-usability.css";
import "../../app/portal-usability.css";
import "../../app/admin-usability.css";
import "../../app/workflow-usability.css";
import "../../app/home-bento.css";
import "../../app/operations-bento.css";
import "../../app/respond-bento.css";
import "../../app/daily-log-bento.css";
import "../../app/scheduler-bento.css";
import "../../app/preplans/bento.css";
import "../../app/road-closures-bento.css";
import "../../app/remaining-bento.css";
import "../../app/portal-contrast.css";
import "../../app/payroll-administration.css";
import "../../app/portal-search.css";
import "../../app/connected-work.css";
import "../../app/daily-log-contrast.css";
import "../../app/operational-programs.css";
import "../../app/portal-layout.css";
import "../../app/readability.css";
import React from "react";
import { createRoot } from "react-dom/client";
import ShiftBoard from "../../app/scheduling/ui/workspace";
import {
  emptyBoard,
  plus,
  todayTime,
  roles,
} from "../../app/scheduling/lib/board";
import { blankAlert } from "../../app/scheduling/lib/alerts";
import { inbox, shiftEvents } from "../../app/scheduling/shift-events";
import { studioApply } from "../../app/scheduling/lib/studio";
import { defaultPlan } from "../../app/scheduling/lib/planning";
const now = todayTime(),
  date = plus(now.slice(0, 10), 1);
const admin = !location.search.includes("member");
let board = emptyBoard();
board.requirePush = location.search.includes("required");
board.patterns = [
  {
    id: "night",
    name: "Gold 2",
    anchor: date,
    startTime: "18:00",
    endTime: "06:00",
    every: 6,
    counts: [1, 1, 1, 1],
    active: true,
  },
];
board.people = Array.from({ length: 50 }, (_, i) => ({
  id: "test" + i,
  name: "Example Crew " + i,
  rank: "Lieutenant",
  driverStatus: "Cleared",
  actingOfficerEligible: true,
  active: true,
  start: "2015-01-01",
  ot: 0,
  mandatory: 0,
  email: false,
  push: false,
  sms: false,
}));
if (new URLSearchParams(location.search).has("withEndDates")) {
  board.people[48].active = false;
  board.people[49].lastDay = date;
}
if (new URLSearchParams(location.search).has("withCrew")) {
  board.crews = [{
    id: "example-repeat", member: "test0", pattern: "night", role: roles[0],
    linked: true, from: date, to: "2100-12-31", every: 6,
  }];
}
if (new URLSearchParams(location.search).has("closedRange")) {
  board.alerts = [{
    ...blankAlert("shift_request"),
    requestDates: [{
      first: plus(date, -2), time: "17:00", repeat: "once",
      block: { from: date, to: date },
    }],
  }];
}
board.seats = Array.from({ length: 4200 }, (_, i) => ({
  id: "seat" + i,
  date: plus(date, Math.floor(i / 12) - 150),
  rig: "",
  pattern: "night",
  role: roles[i % 4],
  member: i % 4 === 1 ? "" : "test" + (i % 50),
  startTime: ["06:00", "12:00", "18:00"][Math.floor((i % 12) / 4)],
  endTime: ["12:00", "18:00", "06:00"][Math.floor((i % 12) / 4)],
  extra: false,
  note: "",
}));
board.availability = board.people.map((p) => ({
  employeeId: p.id,
  availabilityDate: date,
  status: "available",
  allDay: 1,
  startTime: "00:00",
  endTime: "00:00",
  note: "",
}));
if (new URLSearchParams(location.search).has("calendarDay")) {
  const fourth = plus(now.slice(0, 8) + "01", 32).slice(0, 8) + "04";
  board.seats = [0, 4, 8, 9].map((i, n) => ({
    ...board.seats[i], date: fourth, member: ["test0", "test0", "test1", ""][n],
  }));
  board.availability = [{ ...board.availability[0], availabilityDate: fourth }];
}
if (new URLSearchParams(location.search).has("withAck")) {
  board.notice = { ...board.notice, enabled: true, confirmed: { test0: now } };
}
if (new URLSearchParams(location.search).has("endedSeat")) {
  board.employmentEnds = { test2: plus(date, -2) };
  board.people[2].active = false;
  board.seats = [{ ...board.seats[2], date, member: "test2" }];
}
if (new URLSearchParams(location.search).has("openingChoices")) {
  board.openingOptions = { Interest: false };
  board.availability = [];
  board.seats = [{ ...board.seats[1], date }];
}
if (new URLSearchParams(location.search).has("manualConfirmation")) {
  board.people = board.people.slice(0, 6);
  board.people[3] = { ...board.people[3], rank: "Firefighter", driverStatus: "Not cleared", actingOfficerEligible: false };
  board.seats = [
    { ...board.seats[0], id: "manual-officer", date, member: "", role: "Officer/AO", startTime: "06:00", endTime: "12:00" },
    { ...board.seats[1], id: "manual-driver", date, member: "", role: "Engine Driver", startTime: "06:00", endTime: "12:00" },
    { ...board.seats[2], id: "manual-occupied", date, member: "test4", role: "FF/Attendant", startTime: "06:00", endTime: "12:00" },
  ];
  board.availability = [
    { ...board.availability[1], status: "unavailable" },
    board.availability[2],
  ];
  board.plan = { ...structuredClone(defaultPlan), requestedOnly: true };
}
if (new URLSearchParams(location.search).has("smartOffer")) {
  board.smartOffers = { Giveaway: true };
  board.seats = board.seats.slice(0, 4).map((row, i) => ({
    ...row, date, member: "test" + (i + 1),
  }));
  for (const [i, p] of board.people.entries()) {
    if (i === 1) continue;
    p.rank = "Firefighter";
    p.actingOfficerEligible = i === 2;
    p.driverStatus = i === 3 ? "Cleared" : i === 4 ? "Ambulance only" : "Not cleared";
  }
  board.immediate = { enabled: true, reopen: true };
  const before = board;
  board = studioApply(board, {
    action: "request", kind: "Giveaway", member: "test1", seat: "seat0",
    dates: [], other: "", partner: "", note: "", type: "Giveaway",
  }, now).board;
  board.shiftEvents = shiftEvents(before,board,now,1);
}
let version = 0;
let choices = { push: [], text: [] };
window.fetch = async (url, init) => {
  if (!String(url).startsWith("/api/shift-board"))
    return new Response(null, { status: 404 });
  const data = JSON.parse(String(init?.body || "{}"));
  if (String(url) === "/api/shift-board/request-alerts") {
    if (data.options) choices = data.options;
    return Response.json({
      options: choices,
      pushConfigured: true,
      devices: 1,
      consent: true,
      mobile: true,
      textConfigured: false,
      version: "",
    });
  }
  if (data.cmd) {
    try {
      const result = studioApply(board, data.cmd, now);
      if (!data.preview) return Response.json(result);
      board = result.board;
      version++;
    } catch (e) {
      return Response.json({ error: String(e) }, { status: 422 });
    }
  }
  return Response.json({
    board,
    now,
    inbox: inbox(board,"test0",admin,now),
    viewer: { id: "test0", admin, setup: admin },
    log: [],
    nonce: data.nonce,
    stamp: "test",
    version,
  });
};
createRoot(document.getElementById("root")!).render(
  <main className="app-shell sidebar-collapsed">
    <section className="workspace">
      <ShiftBoard />
    </section>
  </main>,
);
