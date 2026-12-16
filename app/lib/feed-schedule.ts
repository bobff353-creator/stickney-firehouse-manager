export const feedSources = ['weather', 'close_calls', 'usfa', 'training_romeoville', 'training_ifsi', 'training_nipsta'] as const;
export type FeedSource = typeof feedSources[number];
export type FeedGroup = 'weather' | 'bulletins';
export const feedGroups: Record<FeedGroup, readonly FeedSource[]> = {
  weather: ['weather'],
  bulletins: ['close_calls', 'usfa', 'training_romeoville', 'training_ifsi', 'training_nipsta'],
};
const chicagoHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' });
const minutes = { close_calls: [360, 705, 1065], usfa: [360, 720, 1080], training: [480] };
function matchesSlot(source: FeedSource, slot: number) {
  if (source === 'weather') return true;
  const schedule = source === 'close_calls' || source === 'usfa' ? minutes[source] : minutes.training;
  return schedule.includes(Number(chicagoHour.format(slot)) * 60 + new Date(slot).getUTCMinutes());
}

const quarter = 900_000;
export function nextFeedSlot(source: FeedSource, now = Date.now()): number {
  // Enumerate absolute quarter-hours and compare Chicago wall time across DST.
  for (let slot = (Math.floor(now / quarter) + 1) * quarter; slot <= now + 27 * 3_600_000; slot += quarter) {
    if (matchesSlot(source, slot)) return slot;
  }
  throw new Error('Unable to calculate feed schedule');
}
export function isFeedDue(source: FeedSource, now = Date.now()): boolean {
  return matchesSlot(source, Math.floor(now / quarter) * quarter);
}
