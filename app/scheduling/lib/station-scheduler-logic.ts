// Station Scheduler — pure business logic.
//
// No database or framework imports so this stays unit-testable in isolation.
// The API route (app/api/station-scheduler/route.ts) is responsible for loading
// rows, translating them into the plain shapes below, and persisting results.

export type OtCriterion =
  | "leastOT"
  | "leastMandatory"
  | "mostSeniority"
  | "leastSeniority";

export const OT_CRITERIA: { id: OtCriterion; label: string }[] = [
  { id: "leastOT", label: "Least overtime worked" },
  { id: "leastMandatory", label: "Least mandatory time" },
  { id: "mostSeniority", label: "Most seniority" },
  { id: "leastSeniority", label: "Least seniority" },
];

export type OtMode = "voluntary" | "mandatory";

export type OtEmployee = {
  employeeId: string;
  name: string;
  otHours: number;
  mandatoryHours: number;
  // Comparable seniority: larger = more senior. Derive from hire date via
  // `seniorityFromStartDate` so an earlier start date sorts as more senior.
  seniority: number;
  // Pool context flags (all optional; treated as false/absent when omitted):
  offDuty?: boolean; // off duty / on approved leave that day
  alreadyScheduled?: boolean; // already working that day
  declined?: boolean; // already declined this specific vacancy
  lastMandated?: string; // YYYY-MM-DD of most recent mandate ("" = never)
  consecutiveMandatory?: number; // consecutive mandatory shifts
};

export type OtSettings = {
  exemptOffDuty: boolean;
  exemptAlreadyScheduled: boolean;
  exemptDeclined: boolean; // voluntary only
  exemptRecentlyMandated: boolean; // mandatory only
  recentDays: number; // mandatory only
  exemptMaxConsecutive: boolean; // mandatory only
  maxConsecutive: number; // mandatory only
  priorityOrder: OtCriterion[];
};

/** Days between two YYYY-MM-DD dates (b - a), using a noon anchor to dodge DST. */
export function daysBetween(a: string, b: string): number {
  const start = Date.parse(`${a}T12:00:00Z`);
  const end = Date.parse(`${b}T12:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return Number.NaN;
  return Math.round((end - start) / 86_400_000);
}

/**
 * Return every occurrence of a repeating shift inside an inclusive window.
 * Dates are handled at noon UTC so daylight-saving changes cannot move a
 * shift to the prior or following calendar day.
 */
export function recurringShiftDates(
  anchorDate: string,
  repeatEveryDays: number,
  throughDate: string,
  fromDate = anchorDate,
): string[] {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(anchorDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(throughDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
    !Number.isInteger(repeatEveryDays) ||
    repeatEveryDays < 1 ||
    repeatEveryDays > 365
  )
    return [];
  const throughOffset = daysBetween(anchorDate, throughDate);
  if (Number.isNaN(throughOffset) || throughOffset < 0) return [];
  const fromOffset = Math.max(0, daysBetween(anchorDate, fromDate));
  if (Number.isNaN(fromOffset)) return [];
  const firstOffset = Math.ceil(fromOffset / repeatEveryDays) * repeatEveryDays;
  const dates: string[] = [];
  const anchor = new Date(`${anchorDate}T12:00:00Z`);
  for (
    let offset = firstOffset;
    offset <= throughOffset && dates.length < 500;
    offset += repeatEveryDays
  ) {
    const date = new Date(anchor);
    date.setUTCDate(date.getUTCDate() + offset);
    dates.push(date.toISOString().slice(0, 10));
  }
  return dates;
}

/** True when two repeating definitions produce the same set of calendar days. */
export function sameRecurringPattern(
  anchorDateA: string,
  repeatEveryDaysA: number,
  anchorDateB: string,
  repeatEveryDaysB: number,
): boolean {
  if (
    !Number.isInteger(repeatEveryDaysA) ||
    repeatEveryDaysA < 1 ||
    repeatEveryDaysA !== repeatEveryDaysB
  )
    return false;
  const offset = daysBetween(anchorDateA, anchorDateB);
  return !Number.isNaN(offset) && Math.abs(offset) % repeatEveryDaysA === 0;
}

/** True when a repeating shift is scheduled to occur on a specific date. */
export function recurringShiftOccursOnDate(
  anchorDate: string,
  repeatEveryDays: number,
  date: string,
): boolean {
  if (
    !Number.isInteger(repeatEveryDays) ||
    repeatEveryDays < 1 ||
    repeatEveryDays > 365
  )
    return false;
  const offset = daysBetween(anchorDate, date);
  return !Number.isNaN(offset) && offset >= 0 && offset % repeatEveryDays === 0;
}

/**
 * A seniority score where larger = more senior. Earlier start dates yield a
 * larger number. Falls back to 0 when the date is missing/invalid so those
 * employees sort as least senior.
 */
export function seniorityFromStartDate(
  startDate: string | null | undefined,
  today: string,
): number {
  if (!startDate) return 0;
  const days = daysBetween(startDate, today);
  return Number.isNaN(days) ? 0 : days; // more days of service = more senior
}

const comparators: Record<
  OtCriterion,
  (a: OtEmployee, b: OtEmployee) => number
> = {
  leastOT: (a, b) => a.otHours - b.otHours,
  leastMandatory: (a, b) => a.mandatoryHours - b.mandatoryHours,
  mostSeniority: (a, b) => b.seniority - a.seniority,
  leastSeniority: (a, b) => a.seniority - b.seniority,
};

/**
 * Rank eligible employees by an ordered list of criteria. The first criterion
 * is the primary sort key; each later one only breaks ties from the previous.
 * Name is the final deterministic tie-breaker. Returns a new array; the input
 * is not mutated.
 */
export function rankByCriteria(
  employees: OtEmployee[],
  priorityOrder: OtCriterion[],
): OtEmployee[] {
  const order = priorityOrder.filter((id) => id in comparators);
  return [...employees].sort((a, b) => {
    for (const id of order) {
      const result = comparators[id](a, b);
      if (result !== 0) return result;
    }
    return a.name.localeCompare(b.name);
  });
}

/**
 * Filter out employees who must never be asked (and never charged hours) for a
 * vacancy, per the active mode's exemption settings. `slotDate` and `today` are
 * YYYY-MM-DD; `recentDays` is measured against `slotDate`.
 */
export function filterOtPool(
  employees: OtEmployee[],
  mode: OtMode,
  settings: OtSettings,
  slotDate: string,
): OtEmployee[] {
  return employees.filter((emp) => {
    if (settings.exemptOffDuty && emp.offDuty) return false;
    if (settings.exemptAlreadyScheduled && emp.alreadyScheduled) return false;
    if (mode === "voluntary") {
      if (settings.exemptDeclined && emp.declined) return false;
    } else {
      if (settings.exemptRecentlyMandated && emp.lastMandated) {
        const since = daysBetween(emp.lastMandated, slotDate);
        if (!Number.isNaN(since) && since >= 0 && since <= settings.recentDays)
          return false;
      }
      if (
        settings.exemptMaxConsecutive &&
        (emp.consecutiveMandatory ?? 0) >= settings.maxConsecutive
      )
        return false;
    }
    return true;
  });
}

/** Build the ranked call list for a vacancy: exempt the pool, then rank it. */
export function buildCallList(
  employees: OtEmployee[],
  mode: OtMode,
  settings: OtSettings,
  slotDate: string,
): OtEmployee[] {
  return rankByCriteria(
    filterOtPool(employees, mode, settings, slotDate),
    settings.priorityOrder,
  );
}

export type AwardWindow = "early" | "award" | "overdue";

export type OtTiming = { awardDaysOut: number; completeByDaysOut: number };

/**
 * Classify where an open slot sits relative to its shift date.
 *  - early:   more than awardDaysOut away — interest is informational only
 *  - award:   within the award window — admin may build the call list / mandate
 *  - overdue: at/inside completeByDaysOut and still open — urgent, escalate
 */
export function classifyAward(
  daysUntil: number,
  timing: OtTiming,
): AwardWindow {
  if (daysUntil > timing.awardDaysOut) return "early";
  if (daysUntil > timing.completeByDaysOut) return "award";
  return "overdue";
}

// --- Auto-distribution (shift-fill, distinct from OT) -----------------------

export type DistributionWeights = {
  seniorityWeight: number;
  hoursWeight: number;
  customWeight: number;
  customLabel: string;
};

export type DistributionEmployee = {
  employeeId: string;
  name: string;
  seniority: number; // larger = more senior
  rank?: string;
  hours: number; // saved scheduled hours in the selected date range
  crossTrained: boolean; // legacy metadata; never overrides role eligibility
};

export type OpenSlot = {
  slotId: string;
  date: string;
  role: string;
  hours: number;
  startTime: string;
  endTime: string;
};

export type DistributionBooking = {
  employeeId: string;
  date: string;
  startTime: string;
  endTime: string;
};

/** Count actual scheduled time once, even when duplicate roles overlap. */
export function scheduledDistributionHours(
  bookings: DistributionBooking[],
  fromDate: string,
  endDate: string,
): Map<string, number> {
  const windows = new Map<string, Array<[number, number]>>();
  for (const booking of bookings) {
    if (booking.date < fromDate || booking.date > endDate) continue;
    const base = Date.parse(`${booking.date}T00:00:00Z`) / 60000;
    if (
      !Number.isFinite(base) ||
      ![booking.startTime, booking.endTime].every((time) =>
        /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),
      )
    )
      throw new Error(
        "A saved shift has an invalid time. Correct it before Auto-Distribution.",
      );
    const minute = (time: string) =>
      Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const start = base + minute(booking.startTime);
    let end = base + minute(booking.endTime);
    if (end <= start) end += 1440;
    const own = windows.get(booking.employeeId) ?? [];
    own.push([start, end]);
    windows.set(booking.employeeId, own);
  }
  return new Map(
    [...windows].map(([id, own]) => {
      let hours = 0,
        covered = -Infinity;
      for (const [start, end] of own.sort((a, b) => a[0] - b[0])) {
        hours += Math.max(0, end - Math.max(start, covered)) / 60;
        covered = Math.max(covered, end);
      }
      return [id, hours];
    }),
  );
}

export function distributionRankPriority(rank = ""): number {
  const label = rank.trim().toLowerCase();
  if (/\bchief\b/.test(label))
    return /\b(deputy|assistant|battalion|division)\b/.test(label) ? 1 : 0;
  if (/\bcaptain\b/.test(label)) return 2;
  if (/\blieutenant\b/.test(label)) return 3;
  return 4;
}

/** Within the same priority tier, compare hours, rank, then start-date seniority. */
export function compareDistributionCandidates(
  a: DistributionEmployee,
  b: DistributionEmployee,
) {
  return (
    a.hours - b.hours ||
    distributionRankPriority(a.rank) - distributionRankPriority(b.rank) ||
    b.seniority - a.seniority ||
    a.name.localeCompare(b.name) ||
    a.employeeId.localeCompare(b.employeeId)
  );
}

function officerPositionPriority(rank = "") {
  return /^(lieutenant|captain|deputy\s+chief)$/i.test(rank.trim()) ? 0 : 1;
}

function distributionRolePriority(role: string) {
  const order = [
    "Officer/AO",
    "Engine Driver",
    "Ambulance Driver",
    "FF/Attendant",
  ];
  const index = order.indexOf(role);
  return index < 0 ? order.length : index;
}
function distributionWindow(slot: {
  date: string;
  startTime: string;
  endTime: string;
}): [number, number] {
  const base = Date.parse(`${slot.date}T00:00:00Z`) / 60000;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(slot.date) ||
    !Number.isFinite(base) ||
    new Date(base * 60000).toISOString().slice(0, 10) !== slot.date ||
    ![slot.startTime, slot.endTime].every((time) =>
      /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),
    )
  ) {
    throw new Error(
      "A saved shift has an invalid time. Correct it before Auto-Distribution.",
    );
  }
  const minute = (time: string) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const start = base + minute(slot.startTime);
  let end = base + minute(slot.endTime);
  if (end <= start) end += 1440;
  return [start, end];
}

export function distributionOverlaps(
  a: { date: string; startTime: string; endTime: string },
  b: { date: string; startTime: string; endTime: string },
) {
  const [startA, endA] = distributionWindow(a),
    [startB, endB] = distributionWindow(b);
  return startA < endB && startB < endA;
}

export type DistributionAssignment = {
  slotId: string;
  employeeId: string;
  score: number;
  hours: number;
};

/**
 * Legacy scoring utility, retained for compatibility only. Auto-Distribution
 * uses compareDistributionCandidates instead and never calls this function.
 * Score = seniority/maxSeniority*seniorityWeight
 *       + (1 - hours/maxHours)*hoursWeight
 *       + (crossTrained ? customWeight : 0)
 * Normalizers use the current candidate set; guard against divide-by-zero.
 */
export function scoreCandidate(
  emp: DistributionEmployee,
  maxSeniority: number,
  maxHours: number,
  weights: DistributionWeights,
): number {
  const seniorityTerm =
    maxSeniority > 0
      ? (emp.seniority / maxSeniority) * weights.seniorityWeight
      : 0;
  const hoursTerm =
    maxHours > 0
      ? (1 - emp.hours / maxHours) * weights.hoursWeight
      : weights.hoursWeight;
  const crossTerm = emp.crossTrained ? weights.customWeight : 0;
  return seniorityTerm + hoursTerm + crossTerm;
}

/**
 * Fill Officer/AO, Engine Driver, Ambulance Driver, then FF/Attendant within
 * each shift. For Officer/AO, eligible Lieutenants, Captains and Deputy Chiefs
 * take priority. Within each tier prefer fewer scheduled hours, then rank
 * and earlier start-date seniority. Old numeric weights cannot override this.
 * Only overlapping work excludes a member, across existing bookings and slots
 * filled earlier in this run. Adjoining shifts do not overlap. Hours accrue so later
 * slots see updated load. `eligibility[slotId]` lists eligible employee ids for
 * that slot's role; existing bookings include the prior and following day so
 * overnight conflicts are checked without blocking the entire calendar date.
 *
 * Deterministic: process dates/times first; final ties break by name then ID.
 * Returns only the slots that could be filled.
 */
export function autoDistribute(
  openSlots: OpenSlot[],
  employees: DistributionEmployee[],
  _weights: DistributionWeights,
  eligibility: Record<string, string[]>,
  existingBookings: DistributionBooking[] = [],
  config?: {
    order: string[];
    budget?: {
      allows: (id: string, s: OpenSlot) => boolean;
      add: (id: string, s: OpenSlot) => void;
    };
    compare: (
      role: string,
      a: DistributionEmployee,
      b: DistributionEmployee,
    ) => number;
  },
): DistributionAssignment[] {
  const roleOrder = (role: string) =>
    config ? config.order.indexOf(role) : distributionRolePriority(role);
  const byId = new Map(employees.map((e) => [e.employeeId, { ...e }]));

  const assignments: DistributionAssignment[] = [];
  const bookings = [...existingBookings];
  // Missing or malformed bounds cannot silently remove overlap protection.
  for (const booking of bookings) distributionWindow(booking);
  for (const slot of openSlots) distributionWindow(slot);
  const byDay = new Map<string, DistributionBooking[]>();
  function indexBooking(row: DistributionBooking) {
    const key = row.employeeId + "|" + row.date;
    const group = byDay.get(key) || [];
    group.push(row);
    byDay.set(key, group);
  }
  for (const booking of bookings) indexBooking(booking);
  const orderedSlots = [...openSlots].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      roleOrder(a.role) - roleOrder(b.role) ||
      a.slotId.localeCompare(b.slotId),
  );
  for (const slot of orderedSlots) {
    if (config && !config.order.includes(slot.role)) continue;
    const eligibleIds = new Set(eligibility[slot.slotId] ?? []);
    const dates = [-1, 0, 1].map((n) =>
      new Date(Date.parse(slot.date + "T12:00Z") + n * 86400000)
        .toISOString()
        .slice(0, 10),
    );
    const candidates = employees
      .map((e) => byId.get(e.employeeId)!)
      .filter(
        (e) =>
          eligibleIds.has(e.employeeId) &&
          !dates.some((d) =>
            byDay
              .get(e.employeeId + "|" + d)
              ?.some((booking) => distributionOverlaps(slot, booking)),
          ) &&
          (!config?.budget || config.budget.allows(e.employeeId, slot)),
      );
    if (!candidates.length) continue;
    const best = candidates.sort((a, b) => {
      if (config) return config.compare(slot.role, a, b);
      const priority =
        slot.role === "Officer/AO"
          ? officerPositionPriority(a.rank) - officerPositionPriority(b.rank)
          : 0;
      return priority || compareDistributionCandidates(a, b);
    })[0];
    if (!best) continue;
    config?.budget?.add(best.employeeId, slot);
    assignments.push({
      slotId: slot.slotId,
      employeeId: best.employeeId,
      score: -best.hours,
      hours: slot.hours,
    });
    indexBooking({
      employeeId: best.employeeId,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
    });
    const record = byId.get(best.employeeId)!;
    record.hours += slot.hours;
  }
  return assignments;
}
