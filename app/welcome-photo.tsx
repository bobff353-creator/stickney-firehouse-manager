'use client';
/* eslint-disable @next/next/no-img-element -- private preview uses a local object URL. */
import {useEffect, useRef, useState} from 'react';
import type {NewMember} from './staffing-rotation';

export function WelcomePhoto({members, file, choose, assign, disabled, loading}:{
  members:NewMember[]; file?:File; choose:(file?:File)=>void; assign:(name:string)=>void; disabled:boolean; loading:(busy:boolean)=>void;
}) {
  const [id,setId]=useState('');
  const [preview,setPreview]=useState('');
  const [error,setError]=useState('');
  const member=members.find(m=>m.id===id);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{ pending.current?.abort(); loading(false); },[loading]);
  useEffect(()=>{
    const url=file?URL.createObjectURL(file):'';
    const timer=window.setTimeout(()=>setPreview(url),0);
    return ()=>{window.clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
  },[file]);

  async function select(upload?:File){
    const controller=new AbortController();
    pending.current=controller;
    loading(true);setError('');
    try{
      let photo=upload;
      if(!photo&&member?.photoUpdatedAt){
        const res=await fetch('/api/employee-photo/'+encodeURIComponent(member.id)+'?v='+encodeURIComponent(member.photoUpdatedAt),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),cache:'no-store'});
        if(!res.ok)throw Error();
        const blob=await res.blob();
        photo=new File([blob],'welcome.'+(blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]),{type:blob.type});
      }
      if(!photo||!['image/jpeg','image/png','image/webp'].includes(photo.type)||!photo.size||photo.size>3145728)throw Error();
      const image=await createImageBitmap(photo);image.close();
      if(!controller.signal.aborted)choose(photo);
    }catch{
      if(!controller.signal.aborted)setError('Photo unavailable. Try another JPG, PNG or WebP up to 3 MB.');
    }finally{
      if(!controller.signal.aborted)loading(false);
    }
  }

  return <fieldset disabled={disabled} className="welcome-photo">
    <legend>New member photo</legend>
    <label>New members from the last 30 days
      <select value={id} onChange={e=>{const next=e.target.value;setId(next);choose();setError('');assign(members.find(m=>m.id===next)?.name||'');}}>
        <option value="">Enter a name in the headline</option>
        {members.map(m=><option value={m.id} key={m.id}>{m.name} · {m.rank}</option>)}
      </select>
    </label>
    <button type="button" disabled={!member?.photoUpdatedAt} onClick={()=>void select()}>Use photo on file</button>
    {member&&!member.photoUpdatedAt&&<small>No photo on file for this member.</small>}
    <label>Add a welcome photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const item=e.target.files?.[0];if(item)void select(item);e.target.value='';}}/></label>
    <small>JPG, PNG or WebP up to 3 MB. The board saves a separate copy. The employee profile stays unchanged.</small>
    {file&&preview&&<div><img src={preview} alt="Welcome post preview" width="112" height="112" style={{objectFit:'cover',borderRadius:12}}/><button type="button" onClick={()=>choose()}>Remove photo</button></div>}
    {error&&<p role="alert">{error}</p>}
    <label key={id+preview}><input type="checkbox" required/> Approved for crew display</label>
  </fieldset>;
}
