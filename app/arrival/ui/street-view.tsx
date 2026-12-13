"use client";
import {useState} from "react";
import {Camera} from "lucide-react";
export default function StreetView({address}:{address:string}){
 const [shown,setShown]=useState(false),[failed,setFailed]=useState(false);
 if(!address.trim())return null;
 return <section className="panel sfm-street-view"><h2>Street view</h2><p>Google reference imagery for building recognition.</p>{!shown?<button className="btn" onClick={()=>setShown(true)}><Camera size={18}/>Show street view</button>:failed?<p role="status">Street View is unavailable for this address. Saved preplan photos remain available.</p>:<img src={"/api/arrival/map/street-view?location="+encodeURIComponent(address)} alt={"Google Street View reference for "+address} onError={()=>setFailed(true)} style={{display:"block",width:"100%",maxWidth:640,borderRadius:10}}/>}</section>;
}
