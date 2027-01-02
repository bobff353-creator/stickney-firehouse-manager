'use client';
import PreplanImage from "./preplan-image";
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Building2,List,Map as MapIcon,Search,X,ArrowRight,MessageSquarePlus,TriangleAlert} from 'lucide-react';
import {filterOverview,initialOverview,overviewItems,type OverviewState,type MapView,type MapItem} from '../lib/overview';
import type {PlanRecord} from '../lib/preplan';
import type {HydrantRecord} from '../lib/hydrant-activity';
import HydrantActions from './hydrant-actions';
import {request} from '../lib/client';
import {useArrivalAccess} from '../access';
import HydrantIcon from './hydrant-icon';
import {hydrantNotes} from '../lib/hydrant-display';
import {footprintMetrics} from '../lib/footprint';
const OverviewMap=lazy(()=>import('./overview-map'));
export default function Overview({records,loading,signedIn,ownerId,state,onChange,onOpen,onObserve,workList,onToggleWorkList}:{records:PlanRecord[];loading:boolean;signedIn:boolean;ownerId:string;state:OverviewState;onChange:(s:OverviewState|((prev:OverviewState)=>OverviewState))=>void;onOpen:(r:PlanRecord)=>void;onObserve:(r:PlanRecord)=>void;workList?:readonly string[];onToggleWorkList?:(id:string)=>void}){
 const [hydrants,setHydrants]=useState<HydrantRecord[]>([]),[error,setError]=useState(''),[hydrantLoading,setHydrantLoading]=useState(signedIn),[limited,setLimited]=useState(false);
 const searchInput=useRef<HTMLInputElement>(null);
 const load=useCallback(()=>{if(!signedIn)return;setHydrantLoading(true);setError('');request<{hydrants:HydrantRecord[];limited:boolean}>('/api/arrival/hydrants').then(r=>{setHydrants(r.hydrants);setLimited(r.limited);}).catch(e=>setError(e.message)).finally(()=>setHydrantLoading(false));},[signedIn]);
 useEffect(load,[load]);
 const {query,filter,buildings,hydrants:showHydrants}=state;
 const items=useMemo(()=>filterOverview(overviewItems(records,hydrants),{query,filter,buildings,hydrants:showHydrants}),[records,hydrants,query,filter,buildings,showHydrants]);
 const selected=items.find(i=>i.id===state.selected),mapped=items.filter(i=>i.position),unmapped=items.length-mapped.length;
 const select=useCallback((id:string)=>onChange(s=>({...s,selected:id})),[onChange]);
 const changeView=useCallback((view:MapView)=>onChange(s=>({...s,view})),[onChange]);
 const patch=(v:Partial<OverviewState>)=>onChange(s=>({...s,...v}));
 function search(query:string){
  const startPhoneSearch=!state.query.trim()&&!!query.trim()&&window.matchMedia('(max-width: 700px)').matches;
  patch({query,selected:null,...(startPhoneSearch?{mode:'list'}:{})});
 }
 const filtered=Boolean(query.trim()||filter!=='all'||!buildings||!showHydrants);
 const noMatches=!items.length&&!loading&&!hydrantLoading;
 function clearFilters(){
  const {query,filter,buildings,hydrants,selected}=initialOverview;
  patch({query,filter,buildings,hydrants,selected});
  searchInput.current?.focus();
 }
 return <section className="overview-workspace">
  <div className="map-toolbar"><label className="map-search"><Search size={18}/><input ref={searchInput} type="search" aria-label="Search map and list" placeholder="Building, address or hydrant" value={state.query} onChange={e=>search(e.target.value)}/>{state.query&&<button aria-label="Clear map search" onClick={()=>patch({query:'',selected:null})}><X size={16}/></button>}</label><div className="view-switch" aria-label="Overview view"><button aria-pressed={state.mode==='map'} onClick={()=>patch({mode:'map'})}><MapIcon size={17}/>Map</button><button aria-pressed={state.mode==='list'} onClick={()=>patch({mode:'list'})}><List size={17}/>List</button></div></div>
  <div className="map-filters"><label><input type="checkbox" checked={state.buildings} onChange={e=>patch({buildings:e.target.checked,selected:null})}/><Building2 size={16}/>Buildings</label><label><input type="checkbox" checked={state.hydrants} onChange={e=>patch({hydrants:e.target.checked,selected:null})}/><HydrantIcon size={16}/>Hydrants</label><select aria-label="Filter map and list" value={state.filter} onChange={e=>patch({filter:e.target.value as OverviewState['filter'],selected:null})}><option value="all">All records</option><option value="published">Published plans</option><option value="draft">Draft plans</option><option value="review">Plans for review</option><option value="out">Out-of-service hydrants</option></select><span className="map-result-count" role="status">{loading||hydrantLoading?'Loading…':`${items.filter(i=>i.kind==='building').length} buildings · ${items.filter(i=>i.kind==='hydrant').length} hydrants`}</span></div>
  {error&&<div className="form-error" role="alert">Hydrants could not load. {error} <button onClick={load}>Retry hydrants</button></div>}{limited&&<p role="alert">First 2,000 hydrants loaded.</p>}
  {noMatches&&<div className="map-empty-actions"><p role="status">{filtered?'No matching records.':error||limited?'No records in the results loaded so far.':'No building or hydrant records to show.'}</p>{filtered&&<button type="button" className="btn small" onClick={clearFilters}>Clear filters</button>}</div>}
  <div className={'overview-content '+(selected?'has-selection':'')}>
   <div className="overview-results">{state.mode==='map'?<><Suspense fallback={<div className="overview-map map-loading" role="status">Loading map…</div>}><OverviewMap signedIn={signedIn} basemap={state.basemap} onBasemapChange={basemap=>patch({basemap})} fitKey={[state.query,state.filter,state.buildings,state.hydrants].join("|")} items={items} selected={selected?.id||null} onSelect={select} view={state.view} onViewChange={changeView}/></Suspense><div className="map-legend"><span>Counts: tap to zoom</span><span><i className="legend-building"/>Published</span><span><i className="legend-draft"/>Draft</span><span><i className="legend-review"/>For review</span><span><HydrantIcon size={15}/>Hydrant</span><span><i className="legend-out">×</i>Out of service</span></div><details className="hydrant-color-legend"><summary>Hydrant colors</summary><div><span>Recorded GPM:</span><span><i style={{background:'#d95e4d'}}/>Under 500</span><span><i style={{background:'#ed9a36'}}/>500–999</span><span><i style={{background:'#5aaa5c'}}/>1,000–1,499</span><span><i style={{background:'#3b9ddb'}}/>1,500+</span><span><i style={{background:'#e3bc35'}}/>Unknown</span></div></details>{unmapped>0&&<button className="map-unmapped" onClick={()=>patch({mode:'list'})}>{unmapped} {unmapped===1?'record needs':'records need'} a map location · View list <ArrowRight size={14}/></button>}</>:<div className="overview-list">{items.map(i=><button key={i.id} className={'overview-list-row '+(selected?.id===i.id?'selected':'')} aria-pressed={selected?.id===i.id} onClick={()=>select(i.id)}><span className={'list-kind '+(i.status==='Out of service'?'out':'')}>{i.kind==='building'?<Building2 size={19}/>:<HydrantIcon size={19}/>}</span><span><b>{i.name}</b><small>{i.address||'Address not recorded'}</small></span><span className="list-row-status">{i.status}{(i.plan?.published||i.plan?.working)?.footprint&&<small>~{Math.round(footprintMetrics((i.plan?.published||i.plan?.working)!.footprint!.rings).areaSqFt).toLocaleString()} sq ft footprint</small>}{!i.position&&<small>Location needed</small>}</span><ArrowRight size={17}/></button>)}</div>}</div>
   {selected&&<Selection key={selected.id} ownerId={ownerId} onHydrantUpdate={h=>setHydrants(items=>items.map(old=>old.recordId===h.recordId?h:old))} item={selected} onClose={()=>patch({selected:null})} onOpen={onOpen} onObserve={onObserve} workList={workList} onToggleWorkList={onToggleWorkList}/>}
  </div>
 </section>;
}
export function HydrantWorkListButton({id,workList,onToggle}:{id:string;workList?:readonly string[];onToggle?:(id:string)=>void}) {
  if (!onToggle) return null;
  return <button type="button" className="btn small" onClick={()=>onToggle(id)}>{workList?.includes(id) ? "Remove from my list" : "Add to my service list"}</button>;
}
function Selection({item,onClose,onOpen,onObserve,ownerId,onHydrantUpdate,workList,onToggleWorkList}:{ownerId:string;onHydrantUpdate:(h:HydrantRecord)=>void;item:MapItem;onClose:()=>void;onOpen:(r:PlanRecord)=>void;onObserve:(r:PlanRecord)=>void;workList?:readonly string[];onToggleWorkList?:(id:string)=>void}){
 const canObserve=useArrivalAccess().has('field_preplans.edit');
 const r=item.plan,p=r?.published||r?.working,h=item.hydrant,photo=p?.photos.find(x=>x.side==='A')||p?.photos.find(x=>x.side==='Overview');
 return (
  <aside className={p&&r?'map-selection map-building-selection':'map-selection'} aria-label="Selected record">
   <div className="map-selection-title">
    <span className={'map-record-status '+(item.status==='Out of service'?'out':'')}>{item.status}</span>
    <button className="icon-button" aria-label="Close selected record" onClick={onClose}><X size={18}/></button>
   </div>
   <h2>{item.name}</h2>
   <p className="map-selection-address">{item.address||'Address not recorded'}</p>
   {p&&r&&<>
    {!r.published&&<p className="map-draft-notice">Working draft · not an approved preplan</p>}
    <button className="btn primary map-open" onClick={()=>onOpen(r)}>Open preplan<ArrowRight size={17}/></button>
    {p.hazardNotes&&<div className="map-hazard"><TriangleAlert size={17}/><span>{p.hazardNotes}</span></div>}
    {photo&&<PreplanImage width={350} height={145} className="map-preview-photo" src={'/api/arrival/files/'+photo.id} alt={photo.caption||item.name} loading="lazy"/>}
    <dl className="map-brief-facts">
     <div><dt>Occupancy</dt><dd>{p.occupancy||'Not recorded'}</dd></div>
     <div><dt>Access</dt><dd>{p.access||'Not recorded'}</dd></div>
     <div><dt>Water</dt><dd>{p.hydrant||'Not recorded'}</dd></div>
    </dl>
    {canObserve&&<button className="btn map-open" onClick={()=>onObserve(r)}><MessageSquarePlus size={17}/>Add observation</button>}
   </>}
   {h&&<>
    <div className={'map-hydrant-service '+(h.status==='Out of service'?'out':'')}><HydrantIcon size={20}/><b>{h.status}</b></div>
    <dl className="map-brief-facts"><div><dt>Reported flow</dt><dd>{h.reportedFlow===null?'Not recorded':h.reportedFlow.toLocaleString()+' GPM'}</dd></div></dl>
    <HydrantWorkListButton id={h.recordId} workList={workList} onToggle={onToggleWorkList}/>
    <HydrantActions key={h.recordId} hydrant={h} ownerId={ownerId} onUpdate={onHydrantUpdate}/>
    {hydrantNotes(h.notes)&&<details><summary>Notes</summary><p className="map-source-notes">{hydrantNotes(h.notes)}</p></details>}
   </>}
  </aside>
 );
}
