import { ensureDatabase } from '../../../db/bootstrap';
import { hasPermission } from '../../server-permissions';
import { stickneyBoard } from '../../respond-device';
import { getPortalDepartment } from '../../department-portal';
import type { AlertInfo } from '../../tv-model';

const headers={'Cache-Control':'private, no-store'};
const agent={'User-Agent':'Stickney Station Display (stickney-firehouse-manager.vercel.app)'};
let alerts:{at:number;items:AlertInfo[]}|undefined;
let radar:{at:number;image:ArrayBuffer;updated:number}|undefined;

export async function GET(request:Request){
  try{
    const dept=await getPortalDepartment();
    if(dept.isolated||!stickneyBoard(dept.id)||!await hasPermission(request,await ensureDatabase(),'operations_board.view'))return new Response(null,{status:403,headers});
    const now=Date.now();
    const options={headers:agent,signal:AbortSignal.timeout(8000)};
    if(new URL(request.url).searchParams.has('radar')){
      if(!radar||now-radar.at>=240000){
        const r=await fetch('https://radar.weather.gov/ridge/standard/KLOT_loop.gif',{...options,next:{revalidate:300}});
        const updated=Date.parse(r.headers.get('last-modified')||'');
        if(!r.ok||!r.headers.get('content-type')?.startsWith('image/gif')||!Number.isFinite(updated)||now-updated>1200000)throw Error();
        radar={at:now,image:await r.arrayBuffer(),updated};
      }
      return new Response(radar.image,{headers:{...headers,'Content-Type':'image/gif','Last-Modified':new Date(radar.updated).toUTCString()}});
    }
    if(!alerts||now-alerts.at>=60000){
      // Same center point as the department Respond and road closure maps.
      const r=await fetch('https://api.weather.gov/alerts/active?point=41.8189,-87.7734',{...options,next:{revalidate:60}});
      if(!r.ok)throw Error();
      const packet=await r.json();
      if(!Array.isArray(packet.features))throw Error();
      const items:AlertInfo[]=[];
      for(const {properties:p} of packet.features){
        if(p.status!=='Actual'||!['Severe','Extreme'].includes(p.severity)||p.messageType==='Cancel')continue;
        const ends=Date.parse(p.ends||p.expires);
        if(ends>now&&p.event)items.push({title:String(p.event).slice(0,100),ends});
      }
      const observed=Date.parse(r.headers.get('date')||'');
      alerts={at:Number.isFinite(observed)?Math.min(now,observed):now,items};
    }
    return Response.json(alerts,{headers});
  }catch{return Response.json({error:'NWS update unavailable'},{status:503,headers});}
}
