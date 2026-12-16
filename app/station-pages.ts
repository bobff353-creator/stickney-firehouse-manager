import type { BoardConfiguration, BoardSlideId } from './board-configuration';

export type StationSlide = { id: BoardSlideId | 'notices' | 'schedule' | 'messages' | 'radar' | 'gaps' | 'briefing'; page: number; pages: number; duration: number };

export function stationSlides(config: BoardConfiguration, counts: Partial<Record<StationSlide['id'], number>>, seconds=12) {
  const result: StationSlide[] = [];
  function add(id:StationSlide['id'], pages:number, seconds:number) {
    for (let page=0; page<pages; page++) result.push({id,page,pages,duration:seconds*1000});
  }
  add('messages',counts.messages??0,seconds);
  add('notices', counts.notices ?? 0, seconds);
  add('briefing', counts.briefing??0, seconds);
  add('gaps',counts.gaps??0,seconds);
  add('radar',counts.radar??0,seconds);
  for (const slide of config.slides) {
    if (!slide.enabled) continue;
    const pages = Math.max(1,counts[slide.id] ?? 1);
    add(slide.id,pages,slide.seconds);
  }
  add('schedule',counts.schedule ?? 0,seconds);
  if(!result.length)add('notices',1,seconds);
  return result;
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
