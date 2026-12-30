'use client';
/* eslint-disable @next/next/no-img-element -- private station photos require the current browser session. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { UsersRound, ClipboardCheck, CalendarDays, Truck, TriangleAlert, Radio, TrafficCone, Wrench, GraduationCap, Megaphone, Shield, Clock3, ChevronRight, ChevronLeft, Play, Pause, Maximize, Settings2, CloudSun, CircleDashed, Siren } from 'lucide-react';
import type { BoardData, CloseCallReport, CurrentDuty, DailyFleetCheck, TrainingProvider, WeatherData } from './operations-board';
import type { StationBulletins } from './chief-board-panel';
import type { SchedulePayload } from './staffing-rotation';
import type { UsfaData } from './board-fatalities';
import { isMarkedUsfaTestRecord } from './lib/usfa-records';
import type { OperationsReadiness } from './operations-readiness';
import { recognitionDetails, announcementIsActive, type BoardConfiguration } from './board-configuration';
import { operationalStatusLabel } from './workflow-status';
import { formatEmployeeName } from './employee-names';
import { groupStaffingAssignments } from './staffing-display';
import { formatMilitaryTime } from './military-time';
import { classPages, eventDay, scheduledRig, chunks, stationPageAt, messagePages, stationSlides, type StationSlide } from './station-pages';
import { briefingTime, featured, night, tvConfig, type Program, type Topic } from './tv-model';
import { Scan, TvMessage, useStationUpdates } from './tv-content';
import './station-board.css';

type School = 'romeoville'|'nipsta'|'ifsi';
type Props = {
  program?:Program; deviceWarning?:string;
  urgency:string; readiness:OperationsReadiness|null;
  data:BoardData|null; duty:CurrentDuty|null; daily:DailyFleetCheck[]; sources:{daily:boolean;weekly:boolean};
  schedule:SchedulePayload|null; bulletins:StationBulletins|null; config:BoardConfiguration; confirmed:boolean;
  weather:WeatherData|null|undefined; news:CloseCallReport[]; providers:Record<School,TrainingProvider>;
  memorial:UsfaData|null|undefined; weatherLabel:string; memorialLabel:string; newsLabel:string;
  clock:Date; today:string; next:{label:string;remaining:string}; delayed:boolean; connected:boolean; lastRefresh:Date|null;
  retry:()=>void; error:string; paused:boolean; togglePause:()=>void; tv:boolean; preview:boolean; recognitionPreviewStart?:number; announcementPreviewStart?:number;
  detailsPanel:ReactNode; detailsOpen:boolean;
  onDetails:(target:HTMLButtonElement)=>void; enter:()=>void; manage?:(()=>void); sound:()=>void; alertEnabled:boolean;
};
const tz='America/Chicago';
const time=(d:Date)=>d.toLocaleTimeString('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit'});
const date=(day:string)=>day && Number.isFinite(Date.parse(day)) ? new Date(day.slice(0,10)+'T12:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'}):'Date unavailable';
const clockLabel=(v:string)=>v?formatMilitaryTime(v.replace(/^(\d{1,2}:\d\d):\d\d$/, '$1')):'';
const host={romeoville:'Romeoville Fire Academy',ifsi:'IFSI',nipsta:'NIPSTA'};
const tabs={radar:'Radar',messages:'Messages',briefing:'Briefing',gaps:'Open seats',notices:'Notices',announcements:'Announcements',recognition:'Recognition',schedule:'Next crew',news:'Close Calls',equipment:'Equipment',duty:'Shift brief',fatalities:'In memory',romeoville:'Classes',nipsta:'Classes',ifsi:'Classes'};
const classKey=(id:StationSlide['id']):id is School=>id==='ifsi'||id==='nipsta'||id==='romeoville';
function Panel({icon,title,extra,children}:{icon:ReactNode;title:string;extra:string;children:ReactNode}) {
  return <section className="st-panel"><div className="st-heading">{icon}<strong>{title}</strong><span>{extra}</span></div>{children}</section>;
}
function card(title:string, body:string, label:string, url?:string) {
  const content=<><small>{label}</small><b>{title}</b><span>{body}</span></>;
  return url&&/^https:\/\//i.test(url)?<a className="st-card" href={url} target="_blank" rel="noopener noreferrer">{content}</a>:<div className="st-card">{content}</div>;
}
function useStationFit(tv:boolean){
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node||!tv)return;
    const fit=()=>{
      const width=node.clientWidth,height=node.clientHeight;
      if(!height||!width)return;
      let low=5,high=Math.min(width/63,height/30);
      for(let i=0;i<8;i++){
        const size=(low+high)/2;
        node.style.fontSize=size+'px';
        if(node.scrollHeight>height||node.scrollWidth>width) high=size;
        else low=size;
      }
      node.style.fontSize=(Math.floor(low*10)/10)+'px';
    };
    fit();
    const resize=new ResizeObserver(fit);
    resize.observe(node);
    const changes=new MutationObserver(fit);
    changes.observe(node,{subtree:true,childList:true,characterData:true});
    return ()=>{changes.disconnect();resize.disconnect();node.style.removeProperty('font-size');};
  },[tv]);
  return ref;
}
export default function StationBoard(p:Props){
  const {clock,today,bulletins,schedule,memorial,tv}=p;
  const screen=p.program?.screen;
  const show=(key:Topic)=>screen?screen.features.includes(key):key!=='gaps';
  const config=screen?tvConfig(p.config,screen):p.config;
  const ref=useStationFit(tv);
  const now=clock.getTime(),data=p.data;
  const [manual,setManual]=useState<{index:number;until:number;previewConfig?:BoardConfiguration}|null>(null);
  const [frozen,setFrozen]=useState<number|null>(null);
  const indexTime=p.paused&&frozen!==null?frozen:now;
  const tick=Math.floor(indexTime/((screen?.seconds??12)*1000));
  const {memos,alert,unconfirmed,radar,late}=useStationUpdates(p.program,show('radar'),now,bulletins?.items);
  const gaps=chunks(schedule?.openings||[],2);
  const localMinutes=Number(clock.toLocaleTimeString('en-GB',{timeZone:tz,hour:'2-digit',hourCycle:'h23'}))*60+clock.getUTCMinutes();
  const crew=(data?.onDuty||[]).map(person=>({...person,rig:scheduledRig(schedule?.items||[],person.employeeId,today,localMinutes)}));
  const calls=data?.activeCalls||[],units=data?.fleetConfirmed?data.apparatus:[];
  const issues=data?.equipmentIssues||[],roads=data?.roadClosures||[];
  const call=calls[Math.floor(now/10000)%Math.max(1,calls.length)];
  const road=roads[Math.floor(now/10000)%Math.max(1,roads.length)];
  const rigPages=chunks(units,6);
  const crewLayout=crew.length>6?'st-roster-grid':crew.length>4?'st-roster-compact':'';
  type Notice={title:string;body:string;author:string;photo?:string;placement?:'footer'|'full';seconds?:number};
  const notices:Notice[]=[];
  const timed:Array<{minutes:number;seconds:number;pages:number;items:Notice[]}>=[];
  function addNotice(note:Notice,minutes?:number){
    const items=messagePages(note.body).map(body=>({...note,body}));
    if(minutes && note.placement==='full')timed.push({items,minutes,seconds:note.seconds??12,pages:items.length});
    else notices.push(...items);
  }
  const announcement=announcementIsActive(config,now)?config.announcement:undefined;
  if(announcement)addNotice({title:announcement.title,body:announcement.body,author:'Department announcement',
    placement:announcement.fullPage?'full':'footer',seconds:announcement.fullPage?.seconds},announcement.fullPage?.minutes);
  for(const n of show('notes')?bulletins?.items||[]:[]){
    if(n.itemType!=='note'||(n.expiresAt&&!(Date.parse(n.expiresAt)>now)))continue;
    addNotice({title:n.title,body:n.body,placement:n.placement,seconds:n.seconds??10,author:n.officerName||'Chief’s message',
      photo:n.attachments?.find(file=>file.contentType.startsWith('image/'))?.url},n.repeatMinutes);
  }
  const greetings=(show('recognition')?config.recognition||[]:[]).flatMap(entry=>{
    const details=recognitionDetails(entry,today);
    if(!details)return [];
    const birthday=entry.kind==='birthday';
    return [{...details,name:entry.name,body:birthday?'Best wishes from the crew!':'Thank you for your service!',
      author:birthday?'Birthday':'Service anniversary',
      photo:entry.employeeId && entry.photoVersion ? '/api/employee-photo/'+encodeURIComponent(entry.employeeId)+'?v='+encodeURIComponent(entry.photoVersion) : undefined}];
  }).reverse();
  const greetingPages=config.recognitionPerPage?chunks(greetings,config.recognitionPerPage):[];
  if(!config.recognitionPerPage)notices.unshift(...greetings);
  const newMembers=show('members')?data?.newMembers||[]:[];
  const events=(bulletins?.items||[]).filter(i=>i.itemType==='event'&&(!i.endsAt||Date.parse(i.endsAt)>now))
    .map(i=>({stamp:i.startsAt||i.eventDate,title:i.title,link:i.body?.match(/https:\/\/[^\s]+/)?.[0],info:i.body?.replace(/https:\/\/[^\s]+/,'')}));
  const eventRows=events.sort((a,b)=>a.stamp.localeCompare(b.stamp)).flatMap(e=>messagePages(e.info,65).map(info=>({...e,info})));
  const eventPages=chunks(eventRows,3);
  const shiftPages=(schedule?.upcomingShifts||[]).flatMap(s=>{
    const rows=groupStaffingAssignments(s.items);
    return (rows.length?chunks(rows,2):[[]]).map(items=>({shift:s,items}));
  });
  // Daily Duties includes history. Only open work belongs in the station rotation.
  const checkRows=[...p.daily,...(p.duty?.fleetChecks||[]).filter(c=>!p.daily.some(d=>d.apparatusId===c.apparatusId&&d.checkType===c.checkType&&d.startTime===c.startTime&&d.endTime===c.endTime))];
  const due=checkRows.filter(c=>c.status!=='completed'&&c.status!=='not_needed');
  const underway=due.filter(c=>c.status==='in_progress').length;
  const checksConfirmed=p.sources.daily&&p.sources.weekly;
  const checkHeading=checksConfirmed?p.urgency||(due.length?due.length+' outstanding':''):'Review';
  const checkSummary=due.length?(due.length-underway)+' pending · '+underway+' in progress':'No outstanding checks';
  const tasks=due.map(c=>({title:[c.unit,c.checkType.replaceAll('_',' '),'check'].filter(Boolean).join(' '),status:operationalStatusLabel(c.status),detail:[[clockLabel(c.startTime),clockLabel(c.endTime)].filter(Boolean).join(' – '),c.meterStatus].filter(Boolean).join(' · ')}));
  const dutyText=p.duty?.duty?.trim()||'';
  const housePages=dutyText?messagePages(dutyText,66):[];
  const taskPages=chunks(tasks,housePages.length?3:4);
  const visibleTasks=taskPages[tick%Math.max(taskPages.length,1)]||[];
  const houseDuty=housePages[tick%Math.max(housePages.length,1)];
  const training={romeoville:classPages(p.providers.romeoville.courses,today),nipsta:classPages(p.providers.nipsta.courses,today),ifsi:classPages(p.providers.ifsi.courses,today)};
  const reports=chunks((memorial?.items||[]).filter(item=>!isMarkedUsfaTestRecord(item)),2);
  const articles=chunks(p.news,2);
  const repairs=chunks(issues.flatMap(i=>messagePages((i.detail||'')+(i.recheck?' · Recheck or send to Repairs':''),96).map(detail=>({...i,detail}))),2);
  const slides=stationSlides(config,{
    recognition:greetingPages.length,
    notices:Math.max(notices.length,newMembers.length,show('notes')?1:0),schedule:show('schedule')?shiftPages.length:0,
    radar:show('radar')?1:0,gaps:show('gaps')?Math.max(gaps.length,1):0,messages:memos.length,briefing:show('briefing')?1:0,
    fatalities:reports.length,news:articles.length,equipment:repairs.length+(config.template==='readiness'?1:0),
    romeoville:training.romeoville.length,nipsta:training.nipsta.length,ifsi:training.ifsi.length,
  },screen?.seconds,notices.map(n=>n.seconds),timed);
  // Begin a Recognition preview at its first page, leaving live screen clocks untouched.
  const previewStart=p.recognitionPreviewStart;
  const firstGreeting=slides.findIndex(slide=>slide.id==='recognition');
  const previewConfig=p.preview?p.config:undefined;
  const firstTimed=slides.findIndex(s=>s.id==='announcements');
  const previewPage=p.announcementPreviewStart!==undefined && announcement?.fullPage
    ? Math.floor(Math.max(0,indexTime-p.announcementPreviewStart)/(announcement.fullPage.seconds*1000)) : -1;
  const index=manual&&manual.previewConfig===previewConfig&&(p.paused||manual.until>now)
    ? manual.index%slides.length
    : previewPage>=0 && firstTimed>=0 && previewPage<timed[0].pages ? firstTimed+previewPage
    : stationPageAt(slides,indexTime,config.recognitionTiming?.minutes,previewStart);
  const {id,page,pages}=slides[index];
  const go=(i:number)=>{const at=(i+slides.length)%slides.length;setManual({index:at,until:now+slides[at].duration,previewConfig});};
  const returnToBoard=()=>{
    const regular=slides.findIndex(s=>s.id!=='announcements'&&s.id!=='recognition'&&s.id!=='notices');
    const at=regular>=0?regular:slides.findIndex(s=>s.id==='notices');
    if(at>=0)setManual({index:at,until:now+Math.max(slides[at].duration,slides[index].duration*(id==='announcements'?pages-page:1)),previewConfig});
  };
  const activeNote=id==='announcements'?timed.flatMap(n=>n.items)[index-firstTimed]:id==='notices'?notices[page]:undefined;
  const allowFull=!calls.length && !alert && !p.delayed && !p.detailsOpen && bulletins?.confirmed && !p.deviceWarning && !late;
  const fullNotice=activeNote?.placement==='full' && !p.paused && allowFull ? activeNote : null;
  const group=id==='recognition'?greetingPages[page]:undefined;
  const river=bulletins?.river;
  const nextShift=shiftPages[page];
  const weather=p.weather?.days?.find(d=>d.date===today);
  const hour=p.weather?.hours?.find(h=>Date.parse(h.time)>now);
  const stationTime=time(clock);
  const dark=Math.floor(localMinutes/60);
  const isDark=screen?night(dark,screen):dark>=18||dark<6;
  const mins=clock.getUTCMinutes();
  const shiftBrief=show('briefing')&&briefingTime(dark,mins)&&clock.getSeconds()<15&&mins%2===0;
  const spotlight=tv&&!calls.length?featured(memos,now):undefined;
  const interrupt=tv&&alert&&!calls.length&&(clock.getSeconds()<15||id==='radar');
  const radarView=tv&&((id==='radar'&&radar&&!calls.length&&!spotlight)||interrupt);
  const noIssues=data?.fleetIssuesAvailable?'No equipment issues reported':'Fleet issues unconfirmed';
  function showStrip(){
    if(id==='messages'&&memos[page])return <TvMessage item={memos[page]}/>;
    if(id==='radar')return <><div className="st-host"><CloudSun/><strong>Chicago radar</strong></div>
      {radar?<img className="st-map" src={radar.src} alt="NWS Chicago radar"/>:card('Radar unavailable','Check NWS','KLOT')}
      {card(alert?.title||'National Weather Service',radar?'Updated '+time(new Date(radar.at)):'','Chicago')}</>;
    if(id==='gaps')return <><div className="st-host"><UsersRound/><div><strong>Open seats</strong><span>Next 24 hours</span></div></div>
      {gaps[page]?.map((r,i)=><div key={i}>{card(r.role||'Open position',clockLabel(r.startTime)+' – '+clockLabel(r.endTime),date(r.workDate))}</div>)??card(schedule?.openings?'No upcoming open regular seats':'Open seats unconfirmed','Review scheduling','Published shifts')}</>;
    if(id==='briefing')return <><div className="st-host"><ClipboardCheck/><strong>Shift briefing</strong></div>
      {card(data?.officerInCharge?formatEmployeeName(data.officerInCharge):'Officer unconfirmed',crew.length+' assigned','Crew')}
      {card(checksConfirmed?due.length+' outstanding checks':'Checks unconfirmed',notices[0]?.title||p.next.label,'Review')}</>;
    if(classKey(id)){
      const provider=p.providers[id],rows=training[id][page];
      return <><div className="st-host"><GraduationCap/><div><small>Hosted by</small><strong>{host[id]}</strong><span>{provider.error}</span></div></div>
        {rows?.map((r,i)=><div key={i} className="st-course"><Scan href={r.url||provider.sourceUrl} label="Class"/>{card(r.title,r.location?.includes('see official class')?'Check location with provider':r.location||'Location unlisted',date(r.startDate)+(r.endDate&&r.endDate!==r.startDate?' – '+date(r.endDate):'')+' · '+(r.endDate||r.startDate).slice(0,4),r.url)}</div>)??card(provider.checked?'No upcoming classes in saved schedule':'Waiting for schedule','Check dates and availability with the provider','Training',provider.sourceUrl)}</>;
    }
    if(id==='fatalities')return <><div className="st-host"><strong className="st-count">{memorial?.total??'—'}</strong><div><b>{memorial?.year} U.S. on-duty firefighter deaths</b><span>USFA · {p.memorialLabel} · Provisional</span></div></div>
      {reports[page]?.map(r=><div key={r.id}>{card(r.name||'Name unavailable',[r.department,r.location].filter(Boolean).join(' · '),date(r.deathDate),r.url)}</div>)??card('Recent reports unavailable','','In memory','https://apps.usfa.fema.gov/firefighter-fatalities/')}</>;
    if(id==='news')return <><div className="st-host"><Shield/><div><strong>Firefighter Close Calls</strong><span>{p.newsLabel}</span></div></div>
      {articles[page]?.map(r=><div key={r.url}>{card(r.title,'',date(r.publishedAt),r.url)}</div>)??card('Reports unavailable','','Close Calls')}</>;
    if(id==='schedule'&&nextShift){
      const s=nextShift.shift;
      return <><div className="st-host"><UsersRound/><div><strong>Upcoming crew</strong><span>{date(s.workDate)} · {clockLabel(s.startTime)} – {clockLabel(s.endTime)}</span></div></div>
        {nextShift.items.length?nextShift.items.map(r=><div key={r.id}>{card(formatEmployeeName(r.employeeName||'Name unavailable'),[r.roles.join(' / '),r.assignmentCount===1?r.unit:'',r.assignmentCount>1?'Review assignments':''].filter(Boolean).join(' · '),clockLabel(r.startTime)+' – '+clockLabel(r.endTime))}</div>):card('No assignments saved','','Schedule')}</>;
    }
    if(id==='equipment'&&config.template==='readiness'&&page===0){
      const r=p.readiness;
      return <><div className="st-host"><Wrench/><div><strong>Operations readiness</strong><span>{r?'Saved operations records':'Update unconfirmed'}</span></div></div>
        {r?<>{card(r.openRepairs+' open work orders',r.assetAttention+' assets need attention · '+r.inProgressChecks+' checks underway','Maintenance')}
          {card(r.lowStock+' at reorder level',r.expiredStock+' expired lots · '+(r.assetUnknown+r.unknownStock)+' dates to verify','Inventory')}</>:card('Readiness unavailable','Open Operations to check records','Review')}</>;
    }
    if(id==='equipment')return <><div className="st-host"><Wrench/><div><strong>Equipment</strong><span>{issues.length?issues.length+' reported':noIssues}</span></div></div>
      {repairs[page-(config.template==='readiness'?1:0)]?.map((item,i)=><div key={i}>{card(item.item,item.detail,operationalStatusLabel(item.status))}</div>)??card(units.length?units.length+' fleet units listed':'Awaiting fleet update',p.delayed?'Check source before relying on status':'See apparatus status above','Fleet')}</>;
    if(id==='duty')return <><div className="st-host"><Clock3/><div><strong>Shift brief</strong><span>Change in {p.next.remaining}</span></div></div>
      {card(data?.officerInCharge?formatEmployeeName(data.officerInCharge):'Sign-in unconfirmed',data?.staffing.complete?'Staffing complete':'Review staffing','Officer in charge')}
      {card(river&&!bulletins?.riverError?river.level+' '+river.unit+' · '+river.category.replaceAll('_',' '):'Reading unavailable',river?river.name+' · '+date(river.validTime)+' '+time(new Date(river.validTime)):'Check NOAA','River gauge',river?.sourceUrl)}</>;
    if(group)return <><div className="st-host"><Shield/><strong>Recognition</strong></div>
      {card(group.map(g=>g.name).join(' · '),'','Birthdays & service anniversaries')}</>;
    const note=activeNote??notices[page%Math.max(1,notices.length)],person=newMembers[page%Math.max(1,newMembers.length)];
    return <><div className="st-host"><Megaphone/><div><strong>Station notices</strong><span>{bulletins?.confirmed?'Chief Board':'Update unconfirmed'}</span></div></div>
      {note?<div className="st-person">{note.photo&&<img key={note.photo} src={note.photo} alt="Board photo" onError={event=>{event.currentTarget.hidden=true;}}/>}{card(note.title,note.body,note.author)}</div>:card(bulletins?.confirmed?'No current notes':'Waiting for update','','Chief Board')}
      {person?<div className="st-person">{person.photoUpdatedAt&&<img key={person.id+person.photoUpdatedAt} src={'/api/employee-photo/'+encodeURIComponent(person.id)+'?v='+encodeURIComponent(person.photoUpdatedAt)} alt={person.name} onError={event=>{event.currentTarget.hidden=true;}}/>}{card('Welcome, '+formatEmployeeName(person.name),person.rank,'New member')}</div>:card(p.next.label,p.next.remaining+' remaining','Next shift change')}</>;
  }

  const tabList=slides.map(s=>tabs[s.id]);
  const caption=(n:number)=>n>1?' · '+(tick%n+1)+'/'+n:'';
  const countOf=(n:number,label:string)=>n?n+' '+label+(n===1?'':'s'):'No '+label+'s';
  return <div ref={ref} className={'st-live'+(tv?' st-tv':'')+(isDark?' st-night':'')} style={isDark&&screen?{filter:'brightness('+screen.brightness+'%)'}:undefined}>
    {!tv&&<div className="st-actions">
      <button type="button" aria-controls="station-details" aria-expanded={p.detailsOpen} onClick={event=>p.onDetails(event.currentTarget)}>Details &amp; links</button>
      <button onClick={p.sound}>Call sound · {p.alertEnabled?'On':'Off'}</button>
      {p.manage&&<button onClick={p.manage}><Settings2/> Board Studio</button>}
      <button className="st-primary" onClick={p.enter}><Maximize/> TV full screen</button>
    </div>}
    <div className="st-mast">
      <div className="st-brand"><div className="st-badge" role="img" aria-label="Stickney Fire Department patch"/>
        <div><small>Stickney Fire Department</small><strong>{screen?.name||'Live Operations'}</strong></div>
        {show('weather')&&<div className="st-weather"><CloudSun/><div><b>{hour?time(new Date(hour.time))+' · '+hour.temperature+'°F':weather?[weather.high!=null?'High '+weather.high+'°':'',weather.low!=null?'Low '+weather.low+'°':''].filter(Boolean).join(' · ')||'Weather pending':'Weather pending'}</b><span>{p.weather?.location?.split(',')[0]} · {hour?.condition||weather?.condition} · {p.weatherLabel}</span></div></div>}
        <div className="st-clock"><strong>{stationTime} <em>CT</em></strong><span>{clock.toLocaleDateString('en-US',{timeZone:tz,weekday:'long',month:'short',day:'numeric'})}</span></div>
      </div>
      <div className="st-rigs">
        {(rigPages[tick%rigPages.length]||[]).map((unit,i)=>{
          const out = unit.outOfService || unit.status === 'Out of service';
          const committed = unit.status === 'Committed to call';
          return <div key={i} className={out?'st-rig-oos':undefined}>
            {out?<TriangleAlert aria-hidden="true"/>:<Truck aria-hidden="true"/>}
            <div>
              <b>{unit.unit}</b>
              <span className={unit.status==='Available'?'st-available':committed?'st-out':''}>
                {p.delayed?'Last · ':''}{out?'Out of service':unit.status||'Unknown'}
                {out && committed && ' · Committed to call'}
              </span>
            </div>
          </div>;
        })}
        {!units.length&&<span>{data?.fleetConfirmed?'No fleet units listed':'Fleet status unconfirmed'}</span>}
        {rigPages.length>1&&<span>{tick%rigPages.length+1}/{rigPages.length}</span>}
      </div>
    </div>
    <div className="st-conditions">
      <span className={calls.length?'st-danger':''}><Radio/>{!data?'Calls unconfirmed':calls.length?countOf(calls.length,'active call'):'No open calls in saved records'}</span>
      <span className={roads.length?'st-danger':''}><TrafficCone/>{!data?'Roads unconfirmed':countOf(roads.length,'road closure')}</span>
      <span className={issues.length?'st-danger':''}><Wrench/>{issues.length?countOf(issues.length,'equipment issue')+(!data?.fleetIssuesAvailable?' · Fleet unconfirmed':''):noIssues}</span>
      <span><Clock3/>Next shift · {p.next.label}</span>
    </div>
    {(p.delayed||!p.confirmed||!bulletins?.confirmed||!p.sources.daily||!p.sources.weekly||schedule?.error)&&<div className="st-warning" role="status">
      {p.delayed&&<span>{p.error||'Live updates unconfirmed'} · {p.lastRefresh?'Last checked '+time(p.lastRefresh):'Awaiting first update'} <button onClick={p.retry}>Retry</button></span>}
      {!p.confirmed&&<span>Board settings unconfirmed</span>}{!bulletins?.confirmed&&<span>Chief Board unconfirmed</span>}
      {(!p.sources.daily||!p.sources.weekly)&&<span>{[!p.sources.daily?'Daily':'',!p.sources.weekly?'Weekly':''].filter(Boolean).join(' & ')} checks unconfirmed</span>}
      {schedule?.error&&<span>Schedule unavailable</span>}
    </div>}
    {(p.deviceWarning||late||unconfirmed)&&<div className="st-warning" role="status">{p.deviceWarning&&<span>TV check-in delayed</span>}{late&&<span>Screen messages unconfirmed</span>}{unconfirmed&&<span>NWS alerts unconfirmed</span>}</div>}
    {alert&&<div className="st-call"><CloudSun/><b>NWS · {alert.title}</b><span>Until {time(new Date(alert.ends))} CT</span></div>}
    {call&&<div className="st-call"><Siren/><b>{calls.length>1?(calls.indexOf(call)+1)+'/'+calls.length+' · ':''}{call.callType||'Open call'} · {call.address||'Address pending'}</b><span>{call.respondingUnits||'Units pending'} · {clockLabel(call.timeOut)} · #{call.reportNumber}</span></div>}
    {road&&<div className="st-warning"><TrafficCone/><b>{roads.length>1?(roads.indexOf(road)+1)+'/'+roads.length+' · ':''}{road.roadName}</b><span>{road.reason} · {road.expectedClearAt?'Expected clear '+date(road.expectedClearAt)+' '+time(new Date(road.expectedClearAt)):'Until reopened'}</span></div>}
    {announcement&&!announcement.fullPage&&<div className="st-warning"><Megaphone/><b>{config.announcement.title}</b><span>{config.announcement.body}</span></div>}
    {p.detailsPanel}
    {radarView?<div className="st-radar">
      {radar&&<img src={radar.src} alt="Chicago KLOT radar"/>}
      <div><small>NATIONAL WEATHER SERVICE · CHICAGO</small><strong>{alert?.title||'Chicago radar'}</strong>
        <p>{radar?'KLOT · Updated '+time(new Date(radar.at))+' CT':'Radar unavailable · Check NWS'}</p>
        <Scan href="https://radar.weather.gov/station/KLOT/standard" label="Open radar"/></div>
    </div>:spotlight?<TvMessage item={spotlight} full/>:fullNotice && !shiftBrief ? (
      <section className="st-message st-full st-notice-full" aria-label="Station notice">
        {fullNotice.photo&&<img key={fullNotice.photo} src={fullNotice.photo} alt="Notice attachment" onError={e=>{e.currentTarget.hidden=true;}}/>}
        <div>
          <small>{fullNotice.author}{id==='announcements' && pages>1 && ' · Page '+(page+1)+' of '+pages}</small>
          <strong>{fullNotice.title}</strong>
          <p>{fullNotice.body}</p>
          <button type="button" onClick={returnToBoard}>Back to board</button>
        </div>
      </section>
    ):group && allowFull && data && p.confirmed && !shiftBrief ? (
      <section className="st-honors" aria-label="Crew recognition">
        <div className="st-honors-bar">
          <strong><Shield/>Crew recognition</strong>
          {pages>1 && <span>Page {page+1} of {pages}</span>}
          <button type="button" onClick={()=>go(slides.findIndex(slide=>slide.id!=='recognition'))}>Back to board</button>
          {pages>1 && <button type="button" onClick={()=>go(firstGreeting+(page+1)%pages)}>Next page<ChevronRight/></button>}
        </div>
        <div className="st-honors-grid">
          {group.map((g,i)=><article key={i} className="st-honoree">
            <small>{g.author}</small>
            <div className="st-portrait" aria-hidden="true">
              {g.name.split(/[ ,]+/).slice(0,2).map(s=>s[0]).join('')}
              {g.photo&&<img key={g.photo} src={g.photo} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}
            </div>
            <strong>{g.name}</strong>
            <b>{g.milestone}</b>
            <span>{g.date}</span>
          </article>)}
        </div>
      </section>
    ):<>
    {shiftBrief&&<div className="st-warning"><ClipboardCheck/>Shift briefing · {data?.officerInCharge||'Officer unconfirmed'} · {checksConfirmed?due.length+' outstanding checks':'Checks unconfirmed'} · {notices[0]?.title||'Review today’s duties'}</div>}
    <div className={'st-columns lead-'+(screen?.priority||'crew')+(show('events')?'':' st-two')+(crew.length>6?' st-wide-crew':'')}>
      <Panel icon={<UsersRound/>} title={data?.staffingSource==='department_schedule'?'Scheduled crew':'On duty'} extra={data?countOf(crew.length,'member')+' · Target '+data.staffing.required:'Pending'}>
        {crew.length>0&&<div className={'st-roster '+crewLayout} role="list" aria-label="Shift crew">
          {crew.map((person,i)=><div className="st-line" role="listitem" key={person.employeeId+'-'+i}>
            <span className="st-initial" aria-hidden="true">{person.name.split(/[ ,]+/).slice(0,2).map(s=>s[0]).join('')}</span>
            <div><b>{formatEmployeeName(person.name)}</b><span>{[person.rank,person.actingOfficer?'Acting officer':'',person.rig].filter(Boolean).join(' · ')}</span></div>
            <small>{clockLabel(person.timeIn)}<br/>{clockLabel(person.timeOut)}</small>
          </div>)}
        </div>}
        {!crew.length&&<p>{data?'No current crew entries':'Staffing unconfirmed'}</p>}
        <div className={'st-footnote'+(!data?.staffing.complete?' st-review':'')}>{data?.officerInCharge?'Officer · '+formatEmployeeName(data.officerInCharge):'Officer sign-in unconfirmed'}{data&&!data.staffing.complete?' · Review coverage':''}</div>
      </Panel>
      <Panel icon={<ClipboardCheck/>} title="Duties & checks" extra={checkHeading+caption(taskPages.length)}>
        {houseDuty&&<div className="st-line"><ClipboardCheck/><div><b>{houseDuty}</b><span>House duty{caption(housePages.length)}</span></div></div>}
        {visibleTasks.map((row,i)=><div className="st-line" key={i}><CircleDashed/><div><b>{row.title}</b><span>{row.detail}</span></div><small className="st-pending">{row.status}</small></div>)}
        {!houseDuty&&!tasks.length&&<p>{checksConfirmed?'No duty listed':'Waiting for confirmed checks'}</p>}
        <div className="st-footnote">{checksConfirmed?checkSummary:'Check records unconfirmed'}</div>
      </Panel>
      {show('events')&&<Panel icon={<CalendarDays/>} title="Coming up" extra={(bulletins?.confirmed?events.length+' events':'Pending')+caption(eventPages.length)}>
        {(eventPages[tick%eventPages.length]||[]).map((e,i)=><div key={i} className="st-line"><small>{date(eventDay(e.stamp))}<br/>{e.stamp?.includes('T')?time(new Date(e.stamp)):''}</small><div><b>{e.title}</b><span>{e.info}</span></div>{e.link&&<Scan href={e.link} label="Event"/>}</div>)}
        {!events.length&&<p>{bulletins?.confirmed?'No upcoming events posted':'Events unconfirmed'}</p>}
        <div className="st-footnote">Shift change in {p.next.remaining}</div>
      </Panel>}
    </div>
    <section className={'st-strip st-'+id} aria-label={tabs[id]}>{showStrip()}
      <button aria-label="Next bulletin" onClick={()=>go(index+1)}><ChevronRight/>{pages>1&&<span>{page+1} / {pages}</span>}</button>
    </section></>}
    <div className="st-controls"><span>{p.delayed?'Feed delayed':p.connected?'Live updates':'Backup updates'} · {p.lastRefresh?time(p.lastRefresh):'Waiting'}</span>
      <div>{Array.from(new Set(tabList)).map(label=><button key={label} aria-pressed={label===tabs[id]} onClick={()=>go(tabList.indexOf(label))}>{label}</button>)}</div>
      <div><button aria-label="Previous bulletin" onClick={()=>go(index-1)}><ChevronLeft/></button>
      <button aria-label={p.paused?'Resume rotation':'Pause rotation'} onClick={()=>{setFrozen(p.paused?null:now);p.togglePause();}}>{p.paused?<Play/>:<Pause/>}</button></div>
    </div>
  </div>;
}
