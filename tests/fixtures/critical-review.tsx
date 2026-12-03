import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import PhoneNumbers from '../../app/phone-numbers';
import EmsDocuments from '../../app/ems-documents';
import CadIntegrationSettings from '../../app/cad-integration-settings';
import {confirmLeavingWork} from '../../app/use-unsaved-work';
import '../../app/globals.css';
import '../../app/portal-usability.css';
import '../../app/remaining-bento.css';
import '../../app/suite-theme.css';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('Local fixtures only');
type Contact={id:string;name:string;category:string;emergencyNumber:string;nonEmergencyNumber:string;notes:string;sortOrder:number;revision?:string};
let contacts:Contact[]=[{id:'fixture-contact',name:'Fictional contact',category:'misc',emergencyNumber:'',nonEmergencyNumber:'555-0100',notes:'Fixture only',sortOrder:1,revision:'1'}];
let revision=1,loseNext=false;const docs:{name:string;title:string;href:string}[]=[];
window.fetch=async(input,init)=>{
 const path=new URL(String(input),location.href).pathname,method=init?.method||'GET';
 if(path==='/api/phone-numbers'){
  if(method==='GET')return Response.json({numbers:contacts,canEdit:true});
  const body=JSON.parse(String(init?.body));
  const current=contacts.find(c=>c.id===body.id);
  if(current&&current.revision!==body.revision)return Response.json({error:'This contact changed. Your edits are kept. Refresh and review it.'},{status:409});
  if(body.action==='delete')contacts=contacts.filter(c=>c.id!==body.id);
  else contacts=[...contacts.filter(c=>c.id!==body.id),{...body,revision:String(++revision)}];
  if(loseNext){loseNext=false;throw Error('Simulated lost response after commit');}
  return Response.json({ok:true,id:body.id});
 }
 if(path==='/api/ems-documents'){
  if(method==='GET')return Response.json({items:docs,deleted:[],canAdd:true});
  if(method!=='POST')return Response.json({error:'Fixture does not implement deletion'},{status:409});
  const form=init?.body as FormData,title=String(form.get('title'));
  const item=docs.find(d=>d.title===title)||{name:'11111111-1111-1111-1111-111111111111--'+title+'.pdf',title,href:'/fixture-pdf'};
  if(!docs.some(d=>d.name===item.name))docs.push(item);
  if(loseNext){loseNext=false;throw Error('Simulated lost response after stored PDF');}
  return Response.json({item}, {status:201});
 }
 return Response.json({error:'External and production traffic blocked by fixture'},{status:503});
};
function Fixture(){
 const [screen,setScreen]=useState('phone'),[status,setStatus]=useState('');
 return <main style={{padding:16}}><aside style={{background:'#fff4be',color:'#122d43',padding:12}}><strong>FICTIONAL LOCAL TEST ONLY · no production requests</strong><nav aria-label="Fixture screens">{['phone','ems','cis'].map(s=><button key={s} onClick={()=>{if(confirmLeavingWork())setScreen(s);}}>{s==='phone'?'Phone fixture':s==='ems'?'EMS fixture':'CIS fixture'}</button>)}</nav><button onClick={()=>{loseNext=true;setStatus('Next response will be lost after saving');}}>Lose next save response</button><button onClick={()=>{contacts=contacts.map(c=>({...c,notes:'Concurrent saved fixture notes',revision:String(++revision)}));setStatus('Concurrent change saved in fixture');}}>Simulate another administrator</button><output>{status}</output><button onClick={()=>setStatus(`Fixture saved contacts: ${contacts.length}; PDFs: ${docs.length}`)}>Inspect fixture totals</button></aside>{screen==='phone'?<PhoneNumbers/>:screen==='ems'?<EmsDocuments/>:<CadIntegrationSettings/>}</main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
