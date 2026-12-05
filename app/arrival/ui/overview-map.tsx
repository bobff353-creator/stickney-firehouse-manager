'use client';
import {useEffect,useRef,useState} from 'react';
import type * as Leaflet from 'leaflet';
import {mapGroups,type MapItem,type MapView,type Basemap} from '../lib/overview';
import {Maximize2} from 'lucide-react';
import {HYDRANT_MARKER_SVG,hydrantColor} from '../lib/map-icons';
import {satelliteTileUrl} from '../lib/map-basemap';
import {request} from '../lib/client';
import GoogleOverviewMap from './overview-google-map';

export type OverviewMapProps={basemap:Basemap;onBasemapChange:(v:Basemap)=>void;fitKey:string;items:MapItem[];selected:string|null;onSelect:(id:string)=>void;view?:MapView;onViewChange:(v:MapView)=>void};

export default function OverviewMap({signedIn, ...props}:OverviewMapProps & {signedIn:boolean}){
 const [provider,setProvider]=useState<{apiKey:string}| 'backup' | null>(null);
 const [backupChosen,setBackupChosen]=useState(false);
 useEffect(()=>{
  if(!signedIn)return;
  let active=true;
  request<{configured:boolean;apiKey?:string}>('/api/maps-config',{signal:AbortSignal.timeout(5000)})
   .then(result=>{if(active)setProvider(result.configured&&result.apiKey?{apiKey:result.apiKey}:'backup');})
   .catch(()=>{if(active)setProvider('backup');});
  return ()=>{active=false;};
 },[signedIn]);
 if(!signedIn||backupChosen||provider==='backup')return <>
  {signedIn&&<p className="map-provider-message" role="status">Backup map · {props.basemap==='street'?'OpenStreetMap':'Cook County aerials'}</p>}
  <LeafletOverviewMap {...props}/>
 </>;
 const useBackup=()=>setBackupChosen(true);
 return <>
  <div className="map-provider-message"><span role="status">{provider?'Google Maps':'Checking Google Maps availability…'}</span><button type="button" className="btn small" onClick={useBackup}>Use backup map</button></div>
  {provider?<GoogleOverviewMap {...props} apiKey={provider.apiKey} onUnavailable={useBackup}/>:<div className="overview-map map-loading" role="status">Loading map…</div>}
 </>;
}

function LeafletOverviewMap({items,selected,onSelect,view,onViewChange,fitKey,basemap,onBasemapChange}:OverviewMapProps){
 const host=useRef<HTMLDivElement>(null),map=useRef<Leaflet.Map|null>(null),layers=useRef<Leaflet.LayerGroup|null>(null),baseLayer=useRef<Leaflet.TileLayer|null>(null),api=useRef<typeof Leaflet|null>(null),initialView=useRef(view),select=useRef(onSelect),saveView=useRef(onViewChange),previousFitKey=useRef(fitKey),previousFitSignature=useRef(""),[zoom,setZoom]=useState(view?.zoom||14),[ready,setReady]=useState(false),[error,setError]=useState(''),[tilesFailed,setTilesFailed]=useState(false);
 useEffect(()=>{select.current=onSelect;saveView.current=onViewChange;},[onSelect,onViewChange]);
 useEffect(()=>{let cancelled=false;let resize:ResizeObserver|undefined;
  import('leaflet').then(L=>{if(cancelled||!host.current)return;api.current=L;const v=initialView.current;const m=L.map(host.current,{center:v?[v.lat,v.lng]:[41.818,-87.777],zoom:v?.zoom||14,minZoom:3,maxZoom:20,scrollWheelZoom:false});map.current=m;
   L.control.scale({imperial:true,metric:false,position:'bottomleft'}).addTo(m);layers.current=L.layerGroup().addTo(m);m.on('zoomend',()=>setZoom(m.getZoom()));m.on('moveend',()=>{const c=m.getCenter();saveView.current({lat:c.lat,lng:c.lng,zoom:m.getZoom()});});resize=new ResizeObserver(()=>m.invalidateSize());resize.observe(host.current);setReady(true);
  }).catch(()=>{if(!cancelled)setError('Map could not load. Use List to open your records.');});
  return()=>{cancelled=true;resize?.disconnect();map.current?.remove();map.current=null;};
 },[]);
 useEffect(()=>{const L=api.current,m=map.current;if(!ready||!L||!m)return;setTilesFailed(false);
  const tiles=basemap==='satellite'?L.tileLayer('',{maxNativeZoom:20,maxZoom:20,noWrap:true,bounds:[[41.4,-88.5],[42.3,-87.4]],className:'satellite-tile',attribution:'&copy; <a href="https://datacatalog.cookcountyil.gov/" target="_blank" rel="noreferrer">Cook County GIS</a> · 2025 aerials'}):L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxNativeZoom:19,maxZoom:20,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',referrerPolicy:'strict-origin-when-cross-origin'});
  if(basemap==='satellite')tiles.getTileUrl=satelliteTileUrl;
  baseLayer.current=tiles;const fail=()=>{if(baseLayer.current===tiles)setTilesFailed(true);};tiles.on('tileerror',fail).addTo(m);
  return()=>{tiles.off('tileerror',fail);if(m.hasLayer(tiles))m.removeLayer(tiles);if(baseLayer.current===tiles)baseLayer.current=null;};
 },[ready,basemap]);
 useEffect(()=>{const L=api.current,m=map.current,group=layers.current;if(!ready||!L||!m||!group)return;group.clearLayers();
  for(const item of items){const rings=(item.plan?.published||item.plan?.working)?.footprint?.rings;if(!rings)continue;const active=item.id===selected;const color=basemap==='satellite'?(item.status==='Published'?'#9ed2ff':item.status==='For review'?'#d7b8ff':'#ffb06b'):(item.status==='Published'?'#24577e':item.status==='For review'?'#75529a':'#a62c34');const points=rings.map(r=>r.map(([lng,lat])=>[lat,lng] as [number,number]));if(basemap==='satellite')L.polygon(points,{color:'#17291f',weight:active?6:4,fill:false,interactive:false}).addTo(group);L.polygon(points,{color,weight:active?3:2,fillOpacity:active?0.2:basemap==='satellite'?0.06:0.12,interactive:false}).addTo(group);}
  for(const members of mapGroups(items,p=>m.project(p,m.getZoom()),m.getZoom(),selected)){if(members.length>1){const points=members.map(i=>i.position!);const center=L.latLngBounds(points).getCenter(),buildings=members.filter(i=>i.kind==='building').length,hydrants=members.length-buildings;const label=members.length+' records · '+buildings+' buildings · '+hydrants+' hydrants · Zoom in';const icon=L.divIcon({className:'arrival-map-cluster',html:'<span>'+members.length+'</span>',iconSize:[40,40],iconAnchor:[20,20]});const marker=L.marker(center,{icon,title:label,alt:label,keyboard:true,zIndexOffset:400}).on('click',()=>m.fitBounds(L.latLngBounds(points).pad(.3),{maxZoom:Math.min(18,m.getZoom()+3),animate:false})).addTo(group);marker.getElement()?.setAttribute('aria-label',label);const text=document.createElement('span');text.textContent=label;marker.bindTooltip(text);continue;}const item=members[0];if(!item.position)continue;const active=item.id===selected;const building=item.kind==='building';const out=item.status==='Out of service';const color=building?(item.status==='Published'?'#24577e':item.status==='For review'?'#75529a':'#a62c34'):hydrantColor(item.hydrant?.reportedFlow??null,item.status);
   const icon=L.divIcon({className:'arrival-map-marker '+(building?'building-marker':'hydrant-marker')+(out?' out-marker':'')+(active?' selected-marker':''),html:building?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V3h12v18M3 21h18M9 7h1m4 0h1M9 11h1m4 0h1M9 15h1m4 0h1M11 21v-3h2v3"/></svg>':HYDRANT_MARKER_SVG,iconSize:building?[30,34]:[34,44],iconAnchor:building?[15,30]:[17,41]});
   const marker=L.marker(item.position,{icon,title:item.name+' · '+item.status,alt:item.name+' · '+item.status,keyboard:true,zIndexOffset:active?1000:building?500:0}).on('click',()=>select.current(item.id)).addTo(group);marker.getElement()?.setAttribute('aria-label',item.name+' · '+item.status);const text=document.createElement('span');text.textContent=item.name+' · '+item.status;marker.bindTooltip(text,{direction:'top'});
   marker.on('add',()=>marker.getElement()?.style.setProperty('--marker-color',color));marker.getElement()?.style.setProperty('--marker-color',color);
  }
  
 },[ready,items,selected,zoom,basemap]);
 const selectedPoint=items.find(i=>i.id===selected)?.position,selectedLat=selectedPoint?.[0],selectedLng=selectedPoint?.[1];
 useEffect(()=>{const m=map.current;if(ready&&selectedLat!==undefined&&selectedLng!==undefined&&m){m.setView([selectedLat,selectedLng],Math.max(17,m.getZoom()),{animate:false});}},[ready,selected,selectedLat,selectedLng]);
 useEffect(()=>{const L=api.current,m=map.current;if(!ready||!L||!m)return;if(previousFitKey.current!==fitKey){initialView.current=undefined;previousFitKey.current=fitKey;}const signature=fitKey+'|'+items.map(i=>i.id+':'+i.position?.join(',')).join('|');if(signature===previousFitSignature.current)return;previousFitSignature.current=signature;const points=items.flatMap(i=>i.position?[i.position]:[]);if(!initialView.current&&points.length)m.fitBounds(L.latLngBounds(points).pad(.12),{maxZoom:17,animate:false});},[ready,items,fitKey]);
 function fit(){const L=api.current,m=map.current,points=items.flatMap(i=>i.position?[i.position]:[]);if(L&&m&&points.length)m.fitBounds(L.latLngBounds(points).pad(.12),{maxZoom:17,animate:false});}
 return <div className="overview-map-wrap"><div ref={host} className="overview-map" role="region" aria-label="Buildings and hydrants map"/>{!ready&&!error&&<div className="map-loading" role="status">Loading map…</div>}{error&&<div className="map-loading" role="alert">{error}</div>}<div className="map-basemap-switch" role="group" aria-label="Map background"><button aria-pressed={basemap==='street'} disabled={!ready} onClick={()=>onBasemapChange('street')}>Street</button><button aria-pressed={basemap==='satellite'} disabled={!ready} onClick={()=>onBasemapChange('satellite')}>Satellite</button></div><button className="map-fit btn small" onClick={fit} disabled={!ready||!items.some(i=>i.position)}><Maximize2 size={16}/>Fit results</button>{tilesFailed&&<p className="map-tile-warning" role="status">Some map tiles are unavailable. Saved building and hydrant locations remain visible. <button onClick={()=>{setTilesFailed(false);baseLayer.current?.redraw();}}>Retry map</button></p>}</div>;
}
