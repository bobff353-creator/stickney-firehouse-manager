export const boardSlides = [
  { id: 'equipment', label: 'Equipment & apparatus' },
  { id: 'duty', label: 'Checks & daily duty' },
  { id: 'news', label: 'Close Calls' },
  { id: 'fatalities', label: 'Line-of-duty deaths' },
  { id: 'romeoville', label: 'Romeoville training' },
  { id: 'ifsi', label: 'IFSI training' },
  { id: 'nipsta', label: 'NIPSTA training' },
] as const;
export type BoardSlideId = typeof boardSlides[number]['id'];
export type Recognition = {
  kind: 'birthday' | 'service';
  name: string;
  day: string;
  interval: number;
  approved: boolean;
  employeeId?: string;
  photoVersion?: string;
  timing?: 'date' | 'month' | 'range';
  before?: number;
  after?: number;
};

function validRange({before,after}: Recognition) {
  return typeof before === 'number' && typeof after === 'number' && Number.isInteger(before) && Number.isInteger(after)
    && before >= 0 && after >= 0 && before + after <= 364;
}

// Use calendar arithmetic on the supplied Chicago day, independent of DST.
function greetingWindow(entry: Recognition, year: number) {
  const date = year + '-' + entry.day.slice(-5);
  const time = Date.parse(date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== date) return;
  const years = year - Number(entry.day.slice(0,4));
  if (entry.kind === 'service' && (years < 1 || years % entry.interval)) return;
  const shift = (days: number) => new Date(time + days * 86400000).toISOString().slice(0,10);
  const whole = entry.timing === 'month';
  const range = entry.timing === 'range';
  const start = whole ? date.slice(0,8) + '01' : shift(range ? -(entry.before ?? 0) : 0);
  const end = whole ? new Date(Date.UTC(year, Number(date.slice(5,7)), 0)).toISOString().slice(0,10) : shift(range ? entry.after ?? 0 : 0);
  return { start, end, date, years };
}
const dayLabel = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
export function greetingDates(entry: Recognition, today: string) {
  if (!/^\d\d-\d\d$/.test(entry.day.slice(-5)) || (entry.kind === 'service' && entry.day.length !== 10)) return '';
  if (entry.timing === 'range' && !validRange(entry)) return 'Use whole days totaling 364 or fewer before and after.';
  const year = Number(today.slice(0,4));
  // Include the previous anniversary for ranges that run into January.
  for (let y = year-1; y <= year+200; y++) {
    const span = greetingWindow(entry,y);
    if (!span || span.end < today) continue;
    const format = (date: string) => dayLabel.format(new Date(date)) + ', ' + date.slice(0,4);
    return format(span.start) + (span.end === span.start ? '' : ' – ' + format(span.end));
  }
  return '';
}

export function recognitionDetails(entry: Recognition, today: string) {
  if (!entry.approved) return;
  const year = Number(today.slice(0,4));
  for (const y of [year,year-1,year+1]) {
    const span = greetingWindow(entry,y);
    if (!span || today < span.start || today > span.end) continue;
    const date = dayLabel.format(new Date(span.date));
    const suffix = span.date === today ? '' : ' · ' + date;
    const birthday = entry.kind === 'birthday';
    const milestone = birthday ? 'Happy birthday!' : span.years + (span.years === 1 ? ' year' : ' years') + ' of service';
    const title = (birthday ? 'Happy birthday, ' + entry.name + '!' : entry.name + ' · ' + milestone) + suffix;
    return { title, date: span.date === today ? 'Today · ' + date : date, milestone };
  }
}
export function recognitionText(entry: Recognition, today: string) {
  return recognitionDetails(entry,today)?.title ?? '';
}
function validateRecognition(items: Recognition[]) {
  if (!Array.isArray(items) || items.length > 48) throw Error('Keep up to 48 recognition entries.');
  return items.map(entry => {
    if (!entry || !['birthday','service'].includes(entry.kind) || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 40 || typeof entry.day !== 'string') throw Error('Enter a display name and date for each greeting.');
    if (entry.approved !== true) throw Error('Confirm that each greeting is approved for the station.');
    const day = entry.kind === 'birthday' ? '2000-' + entry.day : entry.day;
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day) throw Error('Check the greeting date. Choose a month and day for birthdays.');
    if (![1,2,3,5,10,15,20,25].includes(entry.interval)) throw Error('Choose a milestone interval.');
    if (entry.timing !== undefined && !['date','month','range'].includes(entry.timing)) throw Error('Choose when to show the greeting.');
    if (entry.timing === 'range' && !validRange(entry)) throw Error('Use whole days totaling 364 or fewer before and after.');
    if (entry.employeeId !== undefined && (typeof entry.employeeId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.employeeId))) throw Error('Choose an employee from the list.');
    if (entry.photoVersion !== undefined && (!entry.employeeId || typeof entry.photoVersion !== 'string' || !entry.photoVersion || entry.photoVersion.length > 64)) throw Error('Select an employee photo.');
    return { kind: entry.kind, name: entry.name.trim(), day: entry.day, interval: entry.interval, approved: true,
      ...(entry.employeeId ? {employeeId:entry.employeeId} : {}),
      ...(entry.photoVersion ? {photoVersion:entry.photoVersion} : {}),
      ...(entry.timing === 'month' ? {timing:entry.timing} : {}),
      ...(entry.timing === 'range' ? {timing:entry.timing,before:entry.before,after:entry.after} : {}),
    };
  });
}
export const recognitionSeconds = [5, 8, 10, 12, 15, 20, 25, 30];
export const repeatMinutes = [1, 2, 3, 5, 10, 15, 20, 30, 60];
export const recognitionMinutes = repeatMinutes;
export const defaultAnnouncementTiming = {seconds: 12, minutes: 5};
export const defaultRecognitionTiming = {seconds: 12, minutes: 5};

export type BoardConfiguration = {
  recognitionTiming?: {seconds: number; minutes: number};
  recognition?: Recognition[];
  recognitionPerPage?: 2 | 3; // Omitted for the original footer rotation.
  automatic?: {birthday:boolean;service:boolean;photos:boolean;approved:boolean};
  template?: "standard" | "readiness";
  slides: Array<{ id: BoardSlideId; enabled: boolean; seconds: number }>;
  closeCalls: 'auto' | '3';
  announcement: { fullPage?: {seconds:number; minutes:number}; title: string; body: string; startsAt: string; endsAt: string; enabled: boolean };
};
export type GreetingEmployee = { id:string; name:string; birthday:string|null; startDate:string|null; photoVersion:string|null };
export function greetingName(name:string) {
  const [last,...first] = name.split(',');
  return first.length ? first.join(' ').trim() + ' ' + last.trim() : name.trim();
}

export function displayGreetings(config:BoardConfiguration, people:GreetingEmployee[], today:string) {
  const manual = (config.recognition ?? []).filter(entry => !entry.employeeId || people.some(p=>p.id===entry.employeeId));
  const entries = manual.map(entry=>{
    if (!entry.photoVersion || people.some(p=>p.id===entry.employeeId && p.photoVersion===entry.photoVersion)) return entry;
    return {...entry,photoVersion:undefined};
  });
  const auto = config.automatic;
  if (auto?.approved) for (const person of people) {
    const name = greetingName(person.name);
    for (const kind of ['birthday','service'] as const) {
      const day = kind === 'birthday' ? person.birthday : person.startDate;
      if (!auto[kind] || !day || !name) continue;
      // Custom entries take priority, including a shorter window or milestone-only service.
      if (manual.some(row=>row.kind===kind && (row.employeeId===person.id ||
        (!row.employeeId && greetingName(row.name).toLowerCase()===name.toLowerCase() && row.day===day)))) continue;
      entries.push({kind,name,day,approved:true,interval:1,timing:'range',before:10,after:10,
        ...(auto.photos && person.photoVersion ? {employeeId:person.id,photoVersion:person.photoVersion} : {})});
    }
  }
  return entries.filter(entry=>recognitionText(entry,today));
}

export type SavedBoardConfiguration = { revision: string; updatedAt: string; configuration: BoardConfiguration; previous: BoardConfiguration | null };
export type BoardConfigurationSignal = { saved?: SavedBoardConfiguration; confirmed: boolean; canEdit: boolean; denied?: boolean };
export function defaultBoardConfiguration(): BoardConfiguration {
  return { slides: boardSlides.map(({ id }) => ({ id, enabled: true, seconds: 12 })), closeCalls: 'auto', announcement: { title: '', body: '', startsAt: '', endsAt: '', enabled: false } };
}
export function emptyBoardConfiguration(): SavedBoardConfiguration {
  return { revision: '', updatedAt: '', configuration: defaultBoardConfiguration(), previous: null };
}
export function validateBoardConfiguration(input: unknown): BoardConfiguration {
  if (!input || typeof input !== 'object') throw Error('Choose board settings.');
  const value = input as BoardConfiguration;
  if (!Array.isArray(value.slides) || value.slides.length !== boardSlides.length) throw Error('Include each board section once.');
  const seen = new Set<string>();
  const slides = value.slides.map(slide => {
    if (!slide || !boardSlides.some(item => item.id === slide.id) || seen.has(slide.id)) throw Error('Include each board section once.');
    seen.add(slide.id);
    if (typeof slide.enabled !== 'boolean' || !Number.isInteger(slide.seconds) || slide.seconds < 8 || slide.seconds > 60) throw Error('Show each section for 8–60 seconds.');
    return { id: slide.id, enabled: slide.enabled, seconds: slide.seconds };
  });
  if (!slides.some(slide => slide.enabled)) throw Error('Keep at least one rotating section enabled.');
  if (!['auto', '3'].includes(value.closeCalls)) throw Error('Choose a Close Calls layout.');
  if (value.template !== undefined && !["standard", "readiness"].includes(value.template)) throw Error("Choose a station display template.");
  const a = value.announcement;
  if (!a || typeof a.enabled !== 'boolean' || typeof a.title !== 'string' || a.title.length > 80 || typeof a.body !== 'string' || a.body.length > 240 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(a.title + a.body)) throw Error('Use a headline up to 80 characters and a message up to 240 characters.');
  for (const date of [a.startsAt, a.endsAt]) if (typeof date !== 'string' || (date && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(date) || !Number.isFinite(Date.parse(date))))) throw Error('Choose valid announcement dates.');
  if (a.enabled && (!a.title.trim() || !a.body.trim() || !a.endsAt)) throw Error('An enabled announcement needs a headline, message, and end time.');
  if (a.startsAt && a.endsAt && Date.parse(a.endsAt) <= Date.parse(a.startsAt)) throw Error('The announcement must end after it starts.');
  const full = a.fullPage;
  if (full !== undefined && (!full || !Number.isInteger(full.seconds) || full.seconds < 5 || full.seconds > 60 ||
      !repeatMinutes.includes(full.minutes) || full.seconds >= full.minutes*60))
    throw Error('Choose 5–60 whole seconds and a repeat interval longer than the page time.');
  const { recognitionPerPage } = value;
  if (recognitionPerPage !== undefined && recognitionPerPage !== 2 && recognitionPerPage !== 3)
    throw Error('Choose two or three greetings per full page.');
  const timing = value.recognitionTiming;
  if (timing !== undefined && (!recognitionPerPage || !timing ||
      !recognitionSeconds.includes(timing.seconds) || !recognitionMinutes.includes(timing.minutes)))
    throw Error('Choose a valid full-page display time and repeat interval.');
  const auto = value.automatic;
  if (auto !== undefined && (!auto || auto.approved !== true || typeof auto.birthday !== 'boolean' ||
      typeof auto.service !== 'boolean' || typeof auto.photos !== 'boolean' || (!auto.birthday && !auto.service)))
    throw Error('Approve automatic greetings for the station before previewing.');
  return { ...(recognitionPerPage ? {recognitionPerPage} : {}),
    ...(timing ? {recognitionTiming:{seconds:timing.seconds,minutes:timing.minutes}} : {}),
    ...(auto ? {automatic:{birthday:auto.birthday,service:auto.service,photos:auto.photos,approved:true}} : {}), ...(value.recognition !== undefined ? { recognition: validateRecognition(value.recognition) } : {}), ...(value.template ? { template: value.template } : {}), slides, closeCalls: value.closeCalls, announcement: { ...(full ? {fullPage:{seconds:full.seconds,minutes:full.minutes}} : {}), title: a.title.trim(), body: a.body.trim(), startsAt: a.startsAt, endsAt: a.endsAt, enabled: a.enabled } };
}
export function boardSlideAt(now: number, config: BoardConfiguration): BoardSlideId {
  const enabled = config.slides.filter(slide => slide.enabled);
  const duration = enabled.reduce((sum, slide) => sum + slide.seconds * 1000, 0);
  let offset = ((now % duration) + duration) % duration;
  for (const slide of enabled) { if (offset < slide.seconds * 1000) return slide.id; offset -= slide.seconds * 1000; }
  return 'equipment';
}
export function announcementIsActive(config: BoardConfiguration, now: number) {
  const a = config.announcement;
  return a.enabled && (!a.startsAt || Date.parse(a.startsAt) <= now) && Date.parse(a.endsAt) > now;
}
