import React from 'react';
import { createRoot } from 'react-dom/client';
import StationDisplay from '../../app/station-display';
import OperationsBoard from '../../app/operations-board';
import SmartAlerts from '../../app/smart-alerts';
import '../../app/globals.css';
import '../../app/mobile-usability.css';
import '../../app/portal-usability.css';
import '../../app/operations-bento.css';
import '../../app/portal-layout.css';
import '../../app/readability.css';
type Audit = { checkState?: 'submitted'|'returned'|'unconfirmed'; requests: string[]; errors: string[]; unchanged: number; incoming: boolean; alerts: number; holdFeeds: boolean };
declare global { interface Window { boardFeedAudit: Audit } }
const parameters = new URLSearchParams(location.search);
const count = parameters.get('count') === '2' ? 2 : 1;
const tv = parameters.has('tv');
const audit: Audit = { requests: [], errors: [], unchanged: 0, incoming: false, alerts: 0, holdFeeds: parameters.has('slow') };
window.boardFeedAudit = audit;
window.addEventListener('error', event => audit.errors.push(event.message));
window.addEventListener('unhandledrejection', event => audit.errors.push(String(event.reason)));
if (!parameters.has('reuse')) for (const group of ['weather','bulletins']) localStorage.removeItem(`stickney-public-board-feeds-v1:${group}`);
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
  if (url.origin !== location.origin) throw new Error('External browser request blocked in local test');
  audit.requests.push(url.pathname + url.search);
  if(url.pathname==='/api/station-tv')return nativeFetch(input,init);
  if(url.pathname==='/api/station-weather')return url.searchParams.has('radar')?new Response(null,{status:503}):Response.json({at:Date.now(),items:[]});
  if(parameters.has('configuration') && (url.pathname === '/api/board-configuration' || url.pathname.startsWith('/__configuration-') || url.pathname.startsWith('/__links-'))) return nativeFetch(input, { ...init, headers: { ...init?.headers, 'x-fixture-role': parameters.has('member') ? 'member' : 'admin' } });
  if(parameters.has('configuration') && url.pathname === '/api/permissions') return Response.json({ viewerPermissions: ['operations_board.view', ...(parameters.has('member') ? [] : ['settings.manage'])], revision:'fixture', identity:'fixture@example.invalid' });
  if(parameters.has('station') && url.pathname==='/api/employee-photo/test0')return nativeFetch('/stickney-fd-patch.png');
  if(parameters.has('configuration') && url.pathname === '/api/chief-board') {
    if(parameters.has('station') && init?.method==='POST') {
      const form=init.body as FormData;
      const file=form.get('attachments');
      if(form.get('itemType')!=='note'||!(file instanceof File)||!file.size) return Response.json({error:'Invalid isolated note'},{status:400});
      return Response.json({error:'Isolated save failure. No message sent.'},{status:503});
    }
    const boardConfiguration = await nativeFetch('/__configuration-state').then(r => r.json());
    if(url.searchParams.get('configuration-revision') === boardConfiguration.saved.revision) delete boardConfiguration.saved;
    const boardLinks = await nativeFetch('/__links-state').then(r => r.json());
    boardLinks.canEdit = !parameters.has('member'); boardConfiguration.canEdit = boardLinks.canEdit;
    return Response.json({ items: [], officers: parameters.has('station')?[{id:'off1',name:'Fixture Officer',rank:'Lieutenant'}]:[], canEdit: boardLinks.canEdit, boardLinks, boardConfiguration });
  }
  if(parameters.has('links') && url.pathname.startsWith('/__links-')) return nativeFetch(input, init);
  if(parameters.has('training') && (url.pathname === '/api/training-import' || url.pathname.startsWith('/__training-'))) return nativeFetch(input, { ...init, headers: { ...init?.headers, 'x-fixture-role': parameters.has('member') ? 'member' : 'admin' } });
  if(parameters.has('links') && url.pathname === '/api/board-links') return nativeFetch(input, { ...init, headers: { ...init?.headers, 'x-fixture-role': parameters.has('member') ? 'member' : 'admin' } });
  if(parameters.has('links') && url.pathname === '/api/chief-board') {
    const response = await nativeFetch('/__links-state');
    const boardLinks = await response.json();
    if(parameters.has('member')) boardLinks.canEdit = false;
    if(url.searchParams.get('links-revision') === boardLinks.settings.revision) delete boardLinks.settings;
    return Response.json({ items: [], officers: [], canEdit: false, boardLinks });
  }
  if (url.pathname === '/api/board-feeds') {
    if (audit.holdFeeds) await new Promise((resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
    if (parameters.has('dense')) {
      // Long-content layout cases only; never modify the real feed or cache.
      const response = await nativeFetch(input, init), result = await response.json();
      if (result.feeds.usfa) result.feeds.usfa.data = {year:2026,total:6,items:Array.from({length:6},(_,i)=>({id:i,name:`Fictional memorial ${i+1} — layout test`,department:'Fictional department — local preview only',location:'Not an actual fatality report',deathDate:'2026-09-01',url:'https://example.invalid/'}))};
      for (const id of ['romeoville','ifsi','nipsta']) {
        const saved = result.feeds[`training_${id}`]?.data;
        if (saved?.upcoming?.[0]) saved.upcoming = Array.from({length:5},(_,i)=>({...saved.upcoming[0],title:`Fictional training ${i+1} — longer class title for layout checks`,detail:'Local test description. This verifies that the existing saved class information fits on a larger television without using additional feed requests.'}));
      }
      return Response.json(result);
    }
    return nativeFetch(input, init);
  }
  const now = new Date().toISOString();
  const payloads: Record<string, unknown> = {
    '/api/dashboard': { asOf: now, currentShift: 'morning', onDuty: [], newMembers: [], officerInCharge: null, staffing: { filled: 0, required: 0, complete: true }, equipmentIssues: [], activeCalls: audit.incoming ? [{ reportNumber: 'FICTIONAL-CALL', timeOut: '1200', respondingUnits: 'FIXTURE', address: 'LOCAL TEST ONLY', callType: 'SIMULATED CALL' }] : [], apparatus: [], roadClosures: [] },
    '/api/daily-duties': { currentDuty: null, dailyFleetChecks: [] },
    '/api/suite-context': { apparatus: [{ id: 'fixture', unitNumber: 'FIXTURE', name: 'Preview unit', status: 'In Service' }] },
    '/api/chief-board': { items: [], officers: [], canEdit: false },
    '/api/river-gauge': { gaugeId: 'fixture', name: 'Preview gauge', level: 10, unit: 'ft', category: 'normal', validTime: now, retrievedAt: now, inService: true, majorStage: 20, sourceUrl: '#', hydrographUrl: '#' },
    '/api/department-schedule': { items: [], upcomingShifts: [] },
    '/api/alerts': { alerts: [{id:'fixture-alert',severity:'info',category:'LOCAL TEST',title:'Fixture attention item',detail:'Not an operational alert',page:'Daily Log'}] },
    '/api/push/subscriptions': {configured:false,publicKey:''},
  };
  if(parameters.has('station')){
    const rosterSize=Math.min(24,Math.max(1,Number(parameters.get('crew'))||(parameters.has('busy')?9:4)));
    const crew=Array.from({length:rosterSize},(_,i)=>({employeeId:'test'+i,name:parameters.has('longcrew')&&i%3===0?'Fixture-Longsurname, Member '+i:'Fixture member '+i,rank:'Firefighter / EMT',timeIn:'0600',timeOut:'1200',actingOfficer:0}));
    Object.assign(payloads['/api/dashboard'] as object,{onDuty:crew,staffingSource:'daily_log',officerInCharge:crew[0].name,staffing:{required:4,complete:true,filled:crew.length},fleetIssuesAvailable:true,newMembers:[{id:'test0',name:'Fixture Member',rank:'Firefighter',startDate:'2026-12-10',photoUpdatedAt:'fixture'}],roadClosures:parameters.has('busy')?[{id:'fixture-road',roadName:'Fixture Road',reason:'Local test',path:[]}]:[]});
    Object.assign(payloads['/api/suite-context'] as object,{apparatus:crew.map((x,i)=>({id:x.employeeId,unitNumber:'T'+i,name:'Test',status:'In Service'}))});
    Object.assign(payloads['/api/daily-duties'] as object,{dailyConfirmed:true,weeklyConfirmed:true,currentDuty:{shiftKey:'morning',duty:'Fixture station duty'},dailyFleetChecks:crew.map((x,i)=>({apparatusId:x.employeeId,unit:'Test '+i,checkType:'daily',startTime:'0600',endTime:'0900',status:'pending'}))});
  }
  if (parameters.has('check-cycle')) {
    const type=parameters.get('check-cycle');
    const check={apparatusId:'sample',unit:'Sample',checkType:type,startTime:'0600',endTime:'1200'};
    const open={...check,status:audit.checkState==='returned'?'pending':'in_progress'};
    const submitted=audit.checkState==='submitted';
    const fleetChecks=[submitted?{...check,status:'completed'}:open,{...check,unit:'Exempt',apparatusId:'exempt',checkType:'weekly',status:'not_needed'}];
    payloads['/api/daily-duties']={dailyConfirmed:true,weeklyConfirmed:audit.checkState!=='unconfirmed',
      currentDuty:{shiftKey:'morning',duty:'Fixture station duty',fleetChecks},dailyFleetChecks:submitted?[]:[open]};
    Object.assign(payloads['/api/dashboard'] as object,{equipmentIssues:[{id:'repair',item:'Fixture repair',status:'open',detail:'Test only'}]});
  }
  if (url.pathname === '/api/live-operations') {
    const result = Object.fromEntries([['dashboard','/api/dashboard'],['duties','/api/daily-duties'],['fleet','/api/suite-context']].map(([key,path]) => [key,{ok:true,status:200,payload:payloads[path]}]));
    // The actual route's hash/delta behavior is covered by live-economy tests.
    const revision = audit.checkState || (audit.incoming ? 'fixture-incoming' : 'fixture-idle');
    if (new Headers(init?.headers).get('x-content-revision') === revision) { audit.unchanged++; return new Response(null,{status:204,headers:{'x-content-revision':revision}}); }
    return Response.json(result,{headers:{'x-content-revision':revision}});
  }
  if (!(url.pathname in payloads)) throw new Error('Unexpected fixture API '+url.pathname);
  return Response.json(payloads[url.pathname]);
};
function PreviewBoard() {
  const [tvMode, setTvMode] = React.useState(tv);
  const [fixtureMessage, setFixtureMessage] = React.useState('');
  if(parameters.has('paired'))return <><style>{`#root > p,#root > aside{display:none}`}</style><StationDisplay signOut={async()=>{}}/></>;
  if(parameters.has('configuration')) return <>{tvMode && <style>{`#root > p, #root > aside { display:none } body { padding:0!important; margin:0!important; max-width:none!important }`}</style>}{!tvMode && <><p>FICTIONAL LOCAL TEST · no production data</p><button onClick={() => void nativeFetch('/__links-fail-next').then(() => setFixtureMessage('Next database save will fail'))}>Simulate failed save</button><span role="status">{fixtureMessage}</span></>}<main className={tvMode ? 'tv-shell' : ''}><OperationsBoard stationBoard={parameters.has('station')} tvMode={tvMode} onTvModeChange={setTvMode}/></main></>;
  return <><button style={{position:'fixed',bottom:2,right:2,zIndex:2147483647}} onClick={() => setTvMode(value => !value)}>Toggle local TV layout</button><main className={tvMode ? 'tv-shell' : ''}><section className="workspace">{parameters.has('alerts') && !tvMode && <SmartAlerts icon={<span>Notifications</span>} onNavigate={() => {}}/>}<OperationsBoard stationBoard={parameters.has('station')} tvMode={tvMode} onTvModeChange={setTvMode} onNewActiveCall={() => { audit.alerts++; }} /></section></main></>;
}
function AuditControls() {
  const [stats,setStats]=React.useState('');
  return <aside style={{position:'fixed',bottom:2,left:2,zIndex:2147483647,background:'#fff7d6',color:'#442e00',padding:4,fontSize:12}}>
    <button onClick={() => { audit.incoming=true; window.dispatchEvent(new Event('online')); }}>Simulate incoming call</button>
    <button onClick={() => setStats(JSON.stringify({reads:audit.requests.reduce<Record<string,number>>((counts,url)=>{counts[url]=(counts[url]||0)+1;return counts;},{}),unchanged:audit.unchanged,alerts:audit.alerts,errors:audit.errors}))}>Show test traffic</button>
    {stats && <output aria-label="Local test traffic">{stats}</output>}
  </aside>;
}
createRoot(document.getElementById('root')!).render(<>
  <p style={{ margin: 0, background: '#fff7d6', color: '#442e00', padding: 4 }}>LOCAL TEST — fictional source data; no operational records.</p>
  <AuditControls/>
  {Array.from({ length: count }, (_, index) => <PreviewBoard key={index}/>)}
</>);
