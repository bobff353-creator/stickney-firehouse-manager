export type AddressMatch={address:string;lng:number;lat:number};
type Result={matches:AddressMatch[];source:string};
const point=(lat:unknown,lng:unknown)=>typeof lat==="number"&&typeof lng==="number"&&Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=85&&Math.abs(lng)<=180;
export async function geocodeAddress(address:string,key:string,fetcher:typeof fetch=fetch):Promise<Result>{
 if(key){
  try{
   const url=new URL("https://maps.googleapis.com/maps/api/geocode/json");url.search=new URLSearchParams({address,key,components:"country:US",bounds:"41.4,-88.5|42.3,-87.4"}).toString();
   const response=await fetcher(url,{cache:"no-store",signal:AbortSignal.timeout(8000)});
   const data=await response.json() as {status?:string;results?:{formatted_address:string;geometry?:{location?:{lat:number;lng:number}}}[]};
   if(response.ok&&data.status==="OK"){
    const matches=(data.results||[]).flatMap(r=>{const p=r.geometry?.location;return p&&point(p.lat,p.lng)?[{address:r.formatted_address,lng:p.lng,lat:p.lat}]:[];}).slice(0,8);
    if(matches.length)return {matches,source:"Google Maps geocoder — confirm the building location before saving"};
   }
  }catch{/* Keep address search available if the configured provider cannot respond. */}
 }
 const url=new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");url.search=new URLSearchParams({address,benchmark:"Public_AR_Current",format:"json"}).toString();
 const response=await fetcher(url,{signal:AbortSignal.timeout(12000)});if(!response.ok)throw Error("Address search unavailable");
 const data=await response.json() as {result?:{addressMatches?:{matchedAddress:string;coordinates:{x:number;y:number}}[]}};
 return {matches:(data.result?.addressMatches||[]).filter(r=>point(r.coordinates?.y,r.coordinates?.x)).slice(0,8).map(r=>({address:r.matchedAddress,lng:r.coordinates.x,lat:r.coordinates.y})),source:"U.S. Census address-range geocoder — approximate position, not a verified building location"};
}
