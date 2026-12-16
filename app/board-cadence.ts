// Input is the existing Chicago wall clock. Avoid a second timer at midnight.
const staffingMinutes = [345, 600, 705, 900, 1065, 1260];
export function staffingSlot(date: string, minute: number) {
  const day = Date.parse(date + 'T00:00:00Z') / 60000;
  return day + (staffingMinutes.findLast(value => value <= minute) ?? (1260 - 1440));
}

export function boardReadDue(key: string, elapsed: number, callsElapsed: number, fullElapsed: number,
  healthy: boolean, failed: boolean, fallback: number, boundary: boolean, scheduled: boolean, deadline: boolean, recentlyHealthy = healthy) {
  if (failed && elapsed >= fallback) return 'full';
  if (key === 'chief' || key === 'staffing') {
    // Saved changes come through revision signals. Also cover actual activation
    // and expiration times, and recover independently when live updates fail.
    if (deadline || (key === 'staffing' && (scheduled || boundary))) return 'full';
    return !recentlyHealthy && elapsed >= 600_000 ? 'full' : 'none';
  }
  if (key === 'dashboard,duties,fleet') {
    if (boundary || (!recentlyHealthy && fullElapsed >= 600_000)) return 'full';
    if (deadline || callsElapsed >= (healthy ? 300_000 : fallback)) return failed ? 'full' : 'calls';
    return 'none';
  }
  return deadline || boundary || elapsed >= (healthy && !failed ? 300_000 : fallback) ? 'full' : 'none';
}
