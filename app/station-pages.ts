import type { DepartmentScheduleWindowItem } from './department-schedule';
import type { BoardConfiguration, BoardSlideId } from './board-configuration';

export type StationSlide = { id: BoardSlideId | 'recognition' | 'notices' | 'schedule' | 'messages' | 'radar' | 'gaps' | 'briefing'; page: number; pages: number; duration: number };

export function stationSlides(config: BoardConfiguration, counts: Partial<Record<StationSlide['id'], number>>, seconds=12, noticeSeconds:Array<number|undefined>=[]) {
  const result: StationSlide[] = [];
  function add(id:StationSlide['id'], pages:number, seconds:number) {
    for (let page=0; page<pages; page++) result.push({id,page,pages,duration:seconds*1000});
  }
  add('messages',counts.messages??0,seconds);
  const notices=counts.notices??0;
  for(let page=0;page<notices;page++){
    const duration=noticeSeconds[page]??seconds;
    result.push({id:'notices',page,pages:notices,duration:duration*1000});
  }
  add('recognition',counts.recognition??0,config.recognitionTiming?.seconds ?? seconds);
  add('briefing', counts.briefing??0, seconds);
  add('gaps',counts.gaps??0,seconds);
  add('radar',counts.radar??0,seconds);
  for (const slide of config.slides) {
    if (!slide.enabled) continue;
    const pages = Math.max(1,counts[slide.id] ?? 1);
    add(slide.id,pages,slide.seconds);
  }
  add('schedule',counts.schedule ?? 0,seconds);
  if(result.every(slide=>slide.id==='recognition'))add('notices',1,seconds);
  return result;
}

// Fixed Recognition slots use the same clock on all boards. Pause the ordinary
// rotation during each slot so even long notices keep their allotted screen time.
export function stationPageAt(slides:StationSlide[], now:number, minutes?:number, previewStart?:number) {
  const first = slides.findIndex(s=>s.id==='recognition');
  if (first < 0) return currentStationPage(slides,now);
  const elapsed = previewStart === undefined ? undefined : Math.max(0,now-previewStart);
  if (!minutes) {
    const offset = slides.slice(0,first).reduce((sum,s)=>sum+s.duration,0);
    return currentStationPage(slides,elapsed === undefined ? now : offset+elapsed);
  }
  const {duration,pages} = slides[first];
  const interval = minutes*60_000;
  // Start halfway through the minute, clear of the shift brief at :00.
  const clock = elapsed ?? now-30_000;
  const slot = Math.floor(clock/interval);
  const phase = clock-slot*interval;
  if (phase < duration) return first+((slot%pages)+pages)%pages;
  const ordinary = slides.filter(s=>s.id!=='recognition');
  const at = currentStationPage(ordinary,slot*(interval-duration)+phase-duration);
  return at < first ? at : at+pages;
}

export function currentStationPage(slides:StationSlide[], now:number) {
  const duration=slides.reduce((sum,s)=>sum+s.duration,0);
  let offset=now%duration;
  for (const [i,slide] of slides.entries()) {
    if(offset<slide.duration)return i;
    offset-=slide.duration;
  }
  return 0;
}

export function classPages<T extends {startDate:string}>(courses:T[], today:string) {
  const next = courses.filter(c=>c.startDate>today).sort((a,b)=>a.startDate.localeCompare(b.startDate)).slice(0,6);
  return chunks(next,2);
}

export function chunks<T>(items:T[],size:number) {
  return Array.from({length:Math.ceil(items.length/size)},(_,i)=>items.slice(i*size,i*size+size));
}

// Break long messages into readable consecutive pages without losing the end.
export function messagePages(value:string, size=140) {
  const pieces:string[]=[];
  let rest=value.trim();
  while(rest.length>size){
    const at=rest.lastIndexOf(' ',size);
    const end=at>=size/2?at:size;
    pieces.push(rest.slice(0,end));
    rest=rest.slice(end).trimStart();
  }
  if(rest||!pieces.length)pieces.push(rest);
  return pieces;
}

const chicago = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});
export function eventDay(stamp:string) {
  if (!stamp.includes('T') || !Number.isFinite(Date.parse(stamp))) return stamp;
  return chicago.format(new Date(stamp));
}

// The Daily Log owns the roster. A scheduled apparatus is supplemental and
// only meaningful during a matching assignment, including across midnight.
export function scheduledRig(items:DepartmentScheduleWindowItem[],employeeId:string,date:string,minutes:number) {
  if (!employeeId) return '';
  const now=date+'T'+String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  const active=items.filter(row=>row.employeeId===employeeId&&row.status==='assigned'&&
    row.workDate+'T'+row.startTime<=now&&row.endDate+'T'+row.endTime>now);
  const units=new Set(active.map(row=>row.unit?.trim()||''));
  if(units.size>1) return 'Review rig assignments';
  const unit=active[0]?.unit?.trim();
  return unit?'Scheduled '+unit:'';
}
