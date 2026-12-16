import type { BoardConfiguration, BoardSlideId } from './board-configuration';

export const topics = {
  events:'Station calendar', notes:'Officer notes', recognition:'Birthdays & service', members:'New members',
  schedule:'Next crew', gaps:'Staffing gaps', briefing:'Shift briefing', radar:'Chicago radar', weather:'Forecast',
  equipment:'Equipment details', duty:'Shift details', news:'Close Calls', fatalities:'In memory',
  romeoville:'Romeoville', ifsi:'IFSI', nipsta:'NIPSTA'
};
export type Topic = keyof typeof topics;
export const rotation = ['equipment','duty','news','fatalities','romeoville','ifsi','nipsta'] as const;
export const rooms = ['Day room','Apparatus bay','Officer’s office'] as const;
export const tones = {'minitor-two-tone':'Two-tone','station-hi-lo':'Hi-lo','house-bell':'House bell','three-chime':'Three chimes',silent:'Off'};
export type Profile = {
  name:string; room:typeof rooms[number]; features:Topic[]; order:BoardSlideId[];
  seconds:number; respondSeconds:number; tone:keyof typeof tones; unit:string;
  nightStart:number; nightEnd:number; brightness:number; priority:'crew'|'checks'|'calendar';
};
export type Screen = Profile & {id:string; reload:string; revised:string};
export type Memo = {
  id:string; title:string; body:string; type:'routine'|'important'|'urgent'|'override';
  targets:string[]; start:number; end:number; link:string; media:string; format:'logo'|'photo'|'pdf';
};
export type Pulse = {when:number; version:string; applied:string; reload:string; delayed:boolean; sound:boolean};
export type Listing = {revision:string; screens:Screen[]; memos:Memo[]; health:Record<string,Pulse>; version:string};
export type Program = {screen:Screen|null; memos:Memo[]};
export type AlertInfo = {title:string; ends:number};
export const defaultProgram:Program={screen:null,memos:[]};
export function preset(room:Profile['room']):Profile {
  const bay=room===rooms[1], office=room===rooms[2];
  const features=(Object.keys(topics) as Topic[]).filter(key=>bay?
    ['equipment','duty','notes','briefing','weather','radar'].includes(key):key!=='gaps'||office);
  return {name:room,room,features,order:[...rotation],seconds:12,respondSeconds:45,tone:'silent',unit:'',
    nightStart:18,nightEnd:6,brightness:85,priority:bay?'checks':office?'calendar':'crew'};
}
export function validateProfile(raw:Profile):Profile {
  if(!raw||typeof raw.name!=='string'||!raw.name.trim()||raw.name.length>40||!rooms.includes(raw.room))throw Error('Give the TV a name and choose a room.');
  const {room,features,order,seconds,respondSeconds,tone,unit,nightStart,nightEnd,brightness,priority}=raw;
  if(!Array.isArray(features)||new Set(features).size!==features.length||features.some(k=>typeof k!=='string'||!Object.hasOwn(topics,k))||
    !order||!Array.isArray(order)||order.length!==rotation.length||!rotation.every(k=>order.includes(k)))throw Error('Check the screen sections and their order.');
  if(![8,12,15,20,30,45,60].includes(seconds)||![30,45,60,90].includes(respondSeconds)||!Object.hasOwn(tones,tone)||
    typeof tone!=='string'||typeof unit!=='string'||!/^[A-Z0-9-]{0,20}$/.test(unit))throw Error('Check the timing, tone and apparatus.');
  if(![nightStart,nightEnd].every(n=>Number.isInteger(n)&&n>=0&&n<24)||![65,75,85,100].includes(brightness)||
    !['crew','checks','calendar'].includes(priority)||(priority==='calendar'&&!features.includes('events')))throw Error('Check the layout and night schedule.');
  return {name:raw.name.trim(),room,features,order,seconds,respondSeconds,tone,unit,nightStart,nightEnd,brightness,priority};
}
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export function validateMemo(raw:Memo, screens:Screen[],now:number):Memo {
  if(!raw||typeof raw.title!=='string'||!raw.title.trim()||raw.title.length>74||typeof raw.body!=='string'||!raw.body.trim()||raw.body.length>210)
    throw Error('Use a headline up to 74 characters and a message up to 210.');
  const {id,type,targets,start,end,link,media,format}=raw;
  if(!uuid(id)||!['routine','important','urgent','override'].includes(type)||!Array.isArray(targets)||
    targets.some(t=>!screens.some(s=>s.id===t))||new Set(targets).size!==targets.length||
    (type==='override'&&targets.length))throw Error('Check the message and target screens.');
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end<=now||start<=0||end>8640000000000000||
      (type==='override'&&end-start>3600000))throw Error('Choose a future end after the start. Overrides last up to one hour.');
  if(typeof link!=='string'||link.length>220||(link&&(!/^https:\/\//i.test(link)||!URL.canParse(link)||new URL(link).username||new URL(link).password)))throw Error('Use a public HTTPS link without credentials.');
  if(!['logo','photo','pdf'].includes(format)||(format==='logo'?media!=='':!uuid(media)))throw Error('Choose a logo or upload the attachment.');
  return {id,type,targets,start,end,link,media,format,title:raw.title.trim(),body:raw.body.trim()};
}
export function audience(m:Memo,id:string,now:number){
  return m.start<=now&&now<m.end&&(!m.targets.length||m.targets.includes(id));
}
export function night(hour:number,p:Profile){
  return p.nightStart>p.nightEnd?hour>=p.nightStart||hour<p.nightEnd:hour>=p.nightStart&&hour<p.nightEnd;
}
export function tvConfig(config:BoardConfiguration,p:Profile):BoardConfiguration{
  return {...config,slides:p.order.map(id=>({id,enabled:p.features.includes(id),seconds:p.seconds}))};
}
export function featured(memos:Memo[],now:number){
  const visible=memos.filter(m=>now>=m.start&&now<m.end);
  const station=visible.find(m=>m.type==='override');
  if(station)return station;
  for(const type of ['urgent','important'] as const){
    const every=type==='urgent'?120000:300000,span=type==='urgent'?20000:15000;
    const items=visible.filter(m=>m.type===type);
    if(!items.length)continue;
    const elapsed=now-Math.min(...items.map(m=>m.start));
    if(elapsed%every<span)return items[Math.floor(elapsed/every)%items.length];
  }
}
export function pulseStatus(pulse:Pulse|undefined,now:number,version:string,screen:Screen){
  if(!pulse)return 'Awaiting first check-in';
  if(now-pulse.when>95000)return 'Check-in overdue';
  if(pulse.version!==version)return 'Update available';
  if(pulse.reload!==screen.reload||pulse.applied!==screen.revised)return 'Update pending';
  return pulse.delayed?'Data delayed':'Connected';
}
export function briefingTime(hour:number,minute:number){
  return [6,12,18].includes(hour)&&minute<10;
}
