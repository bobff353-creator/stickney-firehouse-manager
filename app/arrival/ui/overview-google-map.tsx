'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {Maximize2} from 'lucide-react';
import {loadGoogleMaps,subscribeGoogleMapFailure} from '../../google-field-map';
import {HYDRANT_MARKER_SVG,hydrantColor} from '../lib/map-icons';
import {mapGroups,type MapItem} from '../lib/overview';
import type {OverviewMapProps} from './overview-map';

type Maps = Awaited<ReturnType<typeof loadGoogleMaps>>['maps'];
type MapInstance = InstanceType<Maps['Map']>;
type LatLng = NonNullable<MapItem['position']>;
const toPoint = ([lat,lng]: LatLng) => ({lat,lng});
const buildingSymbol = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 21V3h12v18M3 21h18M9 7h1m4 0h1M9 11h1m4 0h1M9 15h1m4 0h1M11 21v-3h2v3"/></svg>';
const buildingColor = (status:string) => status==='Published'?'#24577e':status==='For review'?'#75529a':'#a62c34';
const defaultCenter = {lat:41.818,lng:-87.777};

function mapPixel([lat,lng]:LatLng, zoom:number) {
 const size=256*2**zoom;
 const sin=Math.max(-0.996,Math.min(0.996,Math.sin(lat*Math.PI/180)));
 return {x:size*(lng+180)/360,y:size*(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))};
}

function markerImage(item:MapItem, selected:boolean) {
 const building=item.kind==='building';
 const color=building?buildingColor(item.status):hydrantColor(item.hydrant?.reportedFlow??null,item.status);
 const symbol=building?buildingSymbol:HYDRANT_MARKER_SVG;
 const path=symbol.slice(symbol.indexOf('>')+1,symbol.lastIndexOf('</svg>'));
 const shape=building?'<rect x="2" y="2" width="30" height="32" rx="6"/>':'<ellipse cx="17" cy="18" rx="15" ry="16"/>';
 const stroke=selected?'#efb84d':'#fff';
 const viewBox=building?'0 0 24 24':'0 0 36 48';
 const glyph=item.status==='Out of service'?'<path d="M10 11l14 14m0-14L10 25" stroke="#1b3142" stroke-width="3"/>':`<svg x="6" y="6" width="22" height="24" viewBox="${viewBox}" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
 const image=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 36"><g fill="${color}" stroke="${stroke}" stroke-width="2">${shape}</g>${glyph}</svg>`;
 return 'data:image/svg+xml,'+encodeURIComponent(image);
}

export default function GoogleOverviewMap({apiKey,items,selected,onSelect,view,onViewChange,fitKey,basemap,onBasemapChange,onUnavailable}:OverviewMapProps & {apiKey:string;onUnavailable:()=>void}){
 const host=useRef<HTMLDivElement>(null);
 const initial=useRef({view,fitKey,basemap});
 const current=useRef<{maps:Maps;map:MapInstance}|null>(null);
 const handlers=useRef({onViewChange,onUnavailable,onSelect});
 const lastFit=useRef('');
 const fitZoomLimit=useRef<number|null>(null);
 const previousBasemap=useRef(basemap);
 const imageryTimer=useRef<number|null>(null);
 const [ready,setReady]=useState(false);
 const [zoom,setZoom]=useState(view?.zoom??14);

 useEffect(()=>{handlers.current={onViewChange,onUnavailable,onSelect};},[onViewChange,onUnavailable,onSelect]);
 useEffect(()=>{
  let active=true;
  const listeners:{remove:()=>void}[]=[];
  const element=host.current;
  const unavailable=()=>{if(active){active=false;handlers.current.onUnavailable();}};
  const unsubscribe=subscribeGoogleMapFailure(unavailable);
  const timer=window.setTimeout(unavailable,14000);
  const offline=()=>unavailable();
  window.addEventListener('offline',offline);
  void loadGoogleMaps(apiKey).then(({maps})=>{
   if(!active||!element)return;
   const first=initial.current;
   const map=new maps.Map(element,{
    center:first.view?{lat:first.view.lat,lng:first.view.lng}:defaultCenter,zoom:first.view?.zoom??14,
    mapTypeId:first.basemap==='satellite'?'satellite':'roadmap',minZoom:3,maxZoom:20,
    mapTypeControl:false,fullscreenControl:false,streetViewControl:false,clickableIcons:false,
    scaleControl:true,gestureHandling:'cooperative',
   });
   current.current={maps,map};
   listeners.push(map.addListener('tilesloaded',()=>{
    if(!active)return;
    window.clearTimeout(timer);
    if(imageryTimer.current!==null)window.clearTimeout(imageryTimer.current);
    imageryTimer.current=null;
    setReady(true);
   }));
   listeners.push(map.addListener('idle',()=>{
    if(!active)return;
    const nextZoom=map.getZoom(),center=map.getCenter();
    if(nextZoom==null||!center)return;
    if(fitZoomLimit.current!==null&&nextZoom>fitZoomLimit.current){
     const limit=fitZoomLimit.current;
     fitZoomLimit.current=null;
     map.setZoom(limit);
     return;
    }
    fitZoomLimit.current=null;
    setZoom(nextZoom);
    handlers.current.onViewChange({lat:center.lat(),lng:center.lng(),zoom:nextZoom});
   }));
  }).catch(unavailable);
  return ()=>{
   active=false;
   window.clearTimeout(timer);
   if(imageryTimer.current!==null)window.clearTimeout(imageryTimer.current);
   window.removeEventListener('offline',offline);
   unsubscribe();
   listeners.forEach(listener=>listener.remove());
   current.current=null;
  };
 },[apiKey]);

 useEffect(()=>{
  if(!ready||!current.current||previousBasemap.current===basemap)return;
  previousBasemap.current=basemap;
  if(imageryTimer.current!==null)window.clearTimeout(imageryTimer.current);
  imageryTimer.current=window.setTimeout(()=>handlers.current.onUnavailable(),12000);
  current.current.map.setMapTypeId(basemap==='satellite'?'satellite':'roadmap');
 },[basemap,ready]);

 const fit=useCallback((points:LatLng[],maxZoom:number)=>{
  if(!current.current||!points.length)return;
  const {maps,map}=current.current;
  const bounds=new maps.LatLngBounds();
  for(const point of points)bounds.extend(toPoint(point));
  fitZoomLimit.current=maxZoom;
  map.fitBounds(bounds,36);
 },[]);

 useEffect(()=>{
  if(!ready||!current.current)return;
  const {maps,map}=current.current;
  const layers:{setMap(map:null):void}[]=[];
  const listeners:{remove():void}[]=[];
  for(const item of items){
   const rings=(item.plan?.published||item.plan?.working)?.footprint?.rings;
   if(!rings)continue;
   const active=item.id===selected;
   const color=basemap==='satellite'?(item.status==='Published'?'#9ed2ff':item.status==='For review'?'#d7b8ff':'#ffb06b'):buildingColor(item.status);
   const paths=rings.map(ring=>ring.map(([lng,lat])=>({lat,lng})));
   if(basemap==='satellite')layers.push(new maps.Polygon({map,paths,clickable:false,fillOpacity:0,strokeColor:'#17291f',strokeWeight:active?6:4}));
   layers.push(new maps.Polygon({map,paths,clickable:false,strokeColor:color,strokeWeight:active?3:2,fillColor:color,fillOpacity:active ? 0.2 : basemap==='satellite' ? 0.06 : 0.12}));
  }
  for(const group of mapGroups(items,point=>mapPixel(point,zoom),zoom,selected)){
   const item=group[0];
   if(!item.position)continue;
   const cluster=group.length>1;
   const points=group.flatMap(member=>member.position?[member.position]:[]);
   const buildings=group.filter(member=>member.kind==='building').length;
   const title=cluster?`${group.length} records · ${buildings} buildings · ${group.length-buildings} hydrants · Zoom in`:`${item.name} · ${item.status}`;
   const position=cluster?{lat:points.reduce((total,p)=>total+p[0],0)/points.length,lng:points.reduce((total,p)=>total+p[1],0)/points.length}:toPoint(item.position);
   const clusterImage='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#1b4266" stroke="white" stroke-width="2"/></svg>';
   const icon=cluster?{url:'data:image/svg+xml,'+encodeURIComponent(clusterImage),scaledSize:new maps.Size(40,40),anchor:new maps.Point(20,20),labelOrigin:new maps.Point(20,20)}:{url:markerImage(item,item.id===selected),scaledSize:new maps.Size(34,36),anchor:new maps.Point(17,34)};
   const marker=new maps.Marker({map,position,title,icon,optimized:false,clickable:true,zIndex:item.id===selected?1000:cluster?400:item.kind==='building'?500:0,...(cluster?{label:{text:String(group.length),color:'#fff',fontWeight:'700'}}:{})});
   listeners.push(marker.addListener('click',()=>{
    if(cluster)fit(points,Math.min(18,zoom+3));
    else handlers.current.onSelect(item.id);
   }));
   layers.push(marker);
  }
  return ()=>{listeners.forEach(listener=>listener.remove());layers.forEach(layer=>layer.setMap(null));};
 },[ready,items,selected,zoom,basemap,fit]);

 const selectedPoint=items.find(item=>item.id===selected)?.position;
 const selectedLat=selectedPoint?.[0],selectedLng=selectedPoint?.[1];
 useEffect(()=>{
  const map=current.current?.map;
  if(!ready||!map||selectedLat===undefined||selectedLng===undefined)return;
  map.setCenter({lat:selectedLat,lng:selectedLng});
  map.setZoom(Math.max(17,map.getZoom()??14));
 },[ready,selectedLat,selectedLng]);
 useEffect(()=>{
  if(!ready||selected)return;
  const signature=fitKey+'|'+items.map(item=>item.id+':'+item.position?.join(',')).join('|');
  if(lastFit.current===signature)return;
  const retainView=!lastFit.current&&initial.current.view&&initial.current.fitKey===fitKey;
  lastFit.current=signature;
  if(!retainView)fit(items.flatMap(item=>item.position?[item.position]:[]),17);
 },[ready,items,fitKey,selected,fit]);

 return <div className="overview-map-wrap">
  <div ref={host} className="overview-map" role="region" aria-label="Buildings and hydrants map"/>
  {!ready&&<div className="map-loading" role="status">Loading Google Maps…</div>}
  <div className="map-basemap-switch" role="group" aria-label="Map background">
   <button aria-pressed={basemap==='street'} disabled={!ready} onClick={()=>onBasemapChange('street')}>Street</button>
   <button aria-pressed={basemap==='satellite'} disabled={!ready} onClick={()=>onBasemapChange('satellite')}>Satellite</button>
  </div>
  <button className="map-fit btn small" disabled={!ready||!items.some(item=>item.position)} onClick={()=>fit(items.flatMap(item=>item.position?[item.position]:[]),17)}><Maximize2 size={16}/>Fit results</button>
 </div>;
}
