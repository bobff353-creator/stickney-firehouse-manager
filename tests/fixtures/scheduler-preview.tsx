import React from "react";
import { createRoot } from "react-dom/client";
import StationScheduler from "../../app/station-scheduler";
import { distributionConsent } from '../../app/station-distribution';
import { WorkspaceViewMemory } from "../../app/workspace-view-state";
import { useWorkspaceTaskNavigation } from "../../app/workspace-task-navigation";
import "../../app/globals.css";

const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const member = { id: "fixture-member", name: "Preview Member", rank: "Firefighter", roles: '["FF/Attendant"]' };
const other = { ...member, id: "fixture-other", name: "Preview Partner" };
const shift = { id: "fixture-shift", name: "Evening crew", startTime: "18:00", endTime: "06:00", anchorDate: today, repeatEveryDays: 1, color: "gold", active: 1, sortOrder: 0 };
const slot = { id: "fixture-own", employeeId: member.id, employeeName: member.name, status: "filled", entryDate: today, startTime: "18:00", endTime: "06:00", entryId: "fixture-entry", role: "FF/Attendant", sortOrder: 0, hasTimeOverride: 0, isExtra: 0, shiftTypeId: shift.id };
const data = {
  today, viewer: { employeeId: member.id, name: member.name, rank: member.rank, roles: ["FF/Attendant"], isAdmin: true, canSetup: true, actingOfficerEligible: false },
  employees: [member, other, {...member,id:"fixture-extra",name:"Preview Extra Only",roles:"[]"}], roles: ["FF/Attendant"], dayPositionRoles: ["FF/Attendant", "Extra member"], shiftTypes: [shift], shiftTypeRoles: [], entries: [{ id: slot.entryId, entryDate: today, shiftTypeId: shift.id }],
  slots: [slot, { ...slot, id: "fixture-other-filled", employeeId: other.id, employeeName: other.name, startTime: "12:00", endTime: "18:00" }, { ...slot, id: "fixture-open", employeeId: null, employeeName: "", status: "open", startTime: "06:00", endTime: "12:00" }],
  standingAssignments: [], trades: [
    { id: "fixture-trade-ready", slotId: slot.id, returnSlotId: null, role: slot.role, fromEmployeeId: member.id, fromEmployeeName: member.name, targetEmployeeId: null, acceptedByEmployeeId: other.id, note: "Fictional accepted giveaway", status: "pending", createdAt: today, entryDate: today },
    { id: "fixture-trade-waiting", slotId: slot.id, returnSlotId: null, role: slot.role, fromEmployeeId: member.id, fromEmployeeName: member.name, targetEmployeeId: null, acceptedByEmployeeId: null, note: "Fictional waiting offer", status: "awaiting_acceptance", createdAt: today, entryDate: today },
  ], claims: [{ id: "fixture-claim-review", slotId: "fixture-open", employeeId: other.id, employeeName: other.name, role: slot.role, entryDate: today, status: "pending", note: "Fictional request", createdAt: today }] as object[], timeOff: [], timeOffDates: [], availability: [], reminderRules: [],
  otSettings: null, otTiming: { awardDaysOut: 7, completeByDaysOut: 2 }, distributionWeights: { seniorityWeight: 1, hoursWeight: 1, customWeight: 0, customLabel: "Other" },
  otInterest: [], otOffers: [], awardBySlot: {}, otStandings: {}, notice: { openShifts: 1, overdueShifts: 0, pendingTrades: 0, pendingClaims: 0, pendingTimeOff: 0 },
};
const previewOptions = new URLSearchParams(window.location.search);
const saveDelay = Math.min(15000, Math.max(0, Number(previewOptions.get("saveDelay")) || 0));
if (previewOptions.has('setup-flow')) {
  const future = new Date(today + 'T12:00:00Z'); future.setUTCDate(future.getUTCDate() + 1);
  const date = future.toISOString().slice(0, 10);
  Object.assign(data, {
    entries: [{ id: slot.entryId, entryDate: date, shiftTypeId: shift.id }],
    slots: [
      { ...slot, entryDate: date },
      { ...slot, id: 'fixture-open-am', entryDate: date, employeeId: null, employeeName: '', status: 'open', startTime: '06:00', endTime: '12:00' },
      { ...slot, id: 'fixture-open-pm', entryDate: date, employeeId: null, employeeName: '', status: 'open', startTime: '12:00', endTime: '18:00' },
    ],
    standingAssignments: [{ id: 'fixture-standing', employeeId: member.id, employeeName: member.name, shiftTypeId: shift.id, role: slot.role, active: 1 }],
    availability: [{ id: 'fixture-availability', employeeId: other.id, employeeName: other.name, availabilityDate: date, status: 'available', allDay: 0, startTime: '06:00', endTime: '12:00', note: '', updatedAt: '' }],
  });
}
if (previewOptions.has("availability-layout")) {
  Object.assign(shift, { name: "Preview day crew", startTime: "06:00", endTime: "12:00" });
  Object.assign(data, { availability: [
    { id: "fixture-available", employeeId: member.id, availabilityDate: today, status: "available", allDay: 0, startTime: "12:00", endTime: "18:00", note: "" },
    ...(previewOptions.has("mixed") ? [
      { id: "fixture-unavailable", employeeId: other.id, availabilityDate: today, status: "unavailable", allDay: 1, startTime: "00:00", endTime: "00:00", note: "" },
    ] : []),
  ] });
}
let failNextAssignment = true;
let writes = 0;
window.fetch = async (input, init) => {
  if (String(input) !== "/api/station-scheduler") throw new Error("Fixture blocks all other API requests");
  if (init?.method === "POST") {
    const body = JSON.parse(String(init.body));
    if (saveDelay) await new Promise(resolve => window.setTimeout(resolve, saveDelay));
    if (body.action === 'runAutoDistribution' && previewOptions.has('setup-flow')) {
      writes++;
      document.getElementById('fixture-status')!.textContent = `Fictional test only · assignment attempts: ${writes}`;
      if (failNextAssignment) { failNextAssignment = false; return Response.json({ error: 'Simulated distribution failure. Nothing saved. Retry the reviewed dates.' }, { status: 503 }); }
      const open = data.slots.filter(s => s.status === 'open' && !s.employeeId && s.entryDate >= body.fromDate && s.entryDate <= body.endDate);
      let assigned = 0;
      for (const position of open) {
        const eligible = data.employees.find(e => JSON.parse(e.roles).includes(position.role) && distributionConsent({ ...position, shiftActive: 1 }, e.id, data.availability, []));
        if (eligible) { position.employeeId = eligible.id; position.employeeName = eligible.name; position.status = 'filled'; assigned++; }
      }
      return Response.json({ ok: true, assigned, unfilled: open.length - assigned });
    }
    if (["assignSlot", "clearSlot"].includes(body.action)) {
      writes++;
      document.getElementById("fixture-status")!.textContent = `Fictional test only · assignment attempts: ${writes}`;
      if (failNextAssignment) { failNextAssignment = false; return Response.json({ error: "Simulated save failure. Your selection should remain available to retry." }, { status: 503 }); }
      const target = data.slots.find((row) => row.id === body.slotId)!;
      target.employeeId = body.employeeId ?? null;
      target.status = body.employeeId ? "filled" : "open";
      return Response.json({ ok: true });
    }
    if (body.action !== "submitClaim") return Response.json({ error: "Preview only: this action is not persisted." }, { status: 409 });
    data.claims.push({ id: "fixture-claim", slotId: body.slotId, role: "FF/Attendant", employeeId: member.id, employeeName: member.name, note: "", status: "pending", createdAt: today, entryDate: today });
    return Response.json({ ok: true });
  }
  return Response.json(data);
};
function FixtureBack() {
  const navigation = useWorkspaceTaskNavigation("Scheduling");
  return navigation ? <button disabled={navigation.disabled} onClick={navigation.onBack}>← Back to {navigation.label}</button> : null;
}
createRoot(document.getElementById("root")!).render(<WorkspaceViewMemory><main style={{ maxWidth: 1000, margin: "auto", padding: 12 }}><p id="fixture-status">Fictional test only · assignment attempts: 0</p><FixtureBack /><StationScheduler /></main></WorkspaceViewMemory>);
