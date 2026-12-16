import { createHash } from 'node:crypto';

export const tvCookie='__Host-station-tv';
export const hashToken=(token:string,user:string,department:string)=>createHash('sha256').update([token,user,department].join(':')).digest('hex');
export function tvRoute(url:URL,method:string){
  const path=url.pathname;
  if(['/api/auth/pin','/api/auth/context','/api/station-tv'].includes(path))return 'session';
  if(method!=='GET')return 'blocked';
  if(path==='/api/permissions'&&url.searchParams.get('scope')==='viewer')return 'display';
  if(['/api/live-operations','/api/station-weather','/api/chief-board','/api/department-schedule','/api/operations/summary',
     '/api/respond','/api/respond/street-view','/api/apparatus-locations','/api/maps-config','/api/field-hydrants',
     '/api/field-preplans/operational','/api/road-closures'].includes(path))return 'display';
  if(/^\/api\/(employee-photo|chief-board\/attachments|field-preplans\/assets)\/[^/]+$/.test(path))return 'display';
  return 'blocked';
}
export function boundDisplay(value:string,token:string,user:string,department:string){
  const state=JSON.parse(Buffer.from(value,'base64').toString('utf8')) as {bindings:Record<string,{hash:string}>};
  const hash=hashToken(token,user,department);
  return Object.values(state.bindings).some(b=>b.hash===hash);
}
