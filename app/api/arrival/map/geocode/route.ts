import {handle,identity,json,HttpError} from "@/app/arrival/lib/server";
import {geocodeAddress} from "@/app/arrival/lib/geocoding";
export const dynamic="force-dynamic";
export async function GET(request:Request){return handle(async()=>{
 await identity(request);
 const address=new URL(request.url).searchParams.get("address")?.trim()||"";
 if(!address||address.length>500)throw new HttpError(422,"Enter a street address, city and state.");
 try{return json(await geocodeAddress(address,process.env.GOOGLE_MAPS_GEOCODING_KEY?.trim()||""));}
 catch{throw new HttpError(503,"Address search is unavailable. Enter verified coordinates instead, or try again later.");}
});}
