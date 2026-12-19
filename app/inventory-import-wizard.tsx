"use client";

import {useRef, useState} from "react";
import {csvTemplate, importTemplates, serviceTypes, type ImportKind, type Review} from "./inventory-import";
import {equipmentGroups} from "./inventory-equipment-groups";
import {useUnsavedWork} from "./use-unsaved-work";

export default function InventoryImportWizard({repairs,onOpen}:{repairs:boolean;onOpen:(area:"equipment"|"air"|"maintenance",rig?:string|null)=>void}) {
  const [kind,setKind]=useState<ImportKind>("equipment");
  const [file,setFile]=useState<File|null>(null);
  const [rows,setRows]=useState<Review[]>([]);
  const [added,setAdded]=useState<number|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const result=useRef<HTMLDivElement>(null);
  const template=importTemplates[kind];
  const ready=rows.filter(row=>row.status==="ready").length;
  const firstAdded=rows.find(row=>row.status==="ready");
  const errors=rows.filter(row=>row.status==="error").length;
  const skipped=rows.length-ready-errors;
  useUnsavedWork(false,busy);

  function reset(){
    setFile(null);setRows([]);setAdded(null);setError("");
    if(input.current)input.current.value="";
  }
  async function review(confirm=false){
    if(!file||busy)return;
    setBusy(true);setError("");
    try{
      if(file.size>500000||!file.name.toLowerCase().endsWith(".csv"))throw Error("Choose a CSV file up to 500 KB.");
      const response=await fetch("/api/operations/import",{
        method:"POST",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(45000),
        body:JSON.stringify({action:confirm?"confirm":"preview",kind,csv:await file.text(),review:confirm?rows:undefined}),
      });
      const data=await response.json();
      if(!response.ok)throw Error(data.error||"Preview the file again.");
      if(confirm && data.added===ready)setAdded(ready);
      else if(!confirm && Array.isArray(data.rows)&&data.rows.length)setRows(data.rows);
      else throw Error("Result unconfirmed. Preview the same file again.");
    }catch(e){
      setRows([]);
      setError(e instanceof Error && e.name==="Error"?e.message:"Could not confirm the result. Preview the same file again before importing.");
    }finally{
      setBusy(false);
      requestAnimationFrame(()=>{result.current?.focus({preventScroll:true});result.current?.scrollIntoView({block:"start"});});
    }
  }

  return <section className="import-wizard ops-card" aria-label="Import records">
    <h2>Import records</h2>
    {added!==null?<div role="status" ref={result} tabIndex={-1}>
      <h3>{added} {added===1?"record":"records"} added</h3>
      <p>{file?.name} · {skipped} already on file. Existing records were left unchanged.</p>
      {firstAdded&&<p>Open {firstAdded.rig} to see new records. Switch rigs to review other locations.</p>}
      <div className="import-actions">
        <button type="button" className="import-main" onClick={()=>onOpen(kind==="maintenance"?"maintenance":kind==="air"?"air":"equipment",firstAdded?.rigId)}>View {kind==="maintenance"?"maintenance history":kind==="air"?"air packs & bottles":"equipment & kits"}</button>
        <button type="button" onClick={reset}>Import another file</button>
      </div>
    </div>:<>
      <h3>1. Choose a template</h3>
      <div className="import-actions">
        <label>Record type<select disabled={busy} value={kind} onChange={event=>{reset();setKind(event.target.value as ImportKind);}}>
          {(Object.keys(importTemplates) as ImportKind[]).filter(key=>repairs||key!=="maintenance").map(key=><option value={key} key={key}>{importTemplates[key].title}</option>)}
        </select></label>
        <a download={"Stickney-"+kind+".csv"} href={"data:text/csv;charset=utf-8,"+encodeURIComponent(csvTemplate(kind))}>Download CSV template</a>
      </div>
      <p>Open the template in Excel. Keep the first row and enter one record per line. Use the exact names saved in Apparatus &amp; locations. Format IDs and barcodes as text to keep leading zeros.</p>
      <div className="import-guide">
        <strong>Required columns</strong>
        <p>{template.required.join(" · ")}</p>
        <p>{template.help}</p>
        <details><summary>Optional columns and accepted values</summary>
          <p>{template.optional.join(" · ")}</p>
          {kind==="equipment"&&<p>Use these group names · {equipmentGroups.map(([,name])=>name).join(" · ")}</p>}
          {kind==="maintenance"&&<p>Service types · {serviceTypes.join(" · ")}. The default is repair. Use numbers without currency symbols.</p>}
          <p>Enter complete dates as YYYY-MM-DD or M/D/YYYY. Leave unknown optional fields blank. Use whole numbers for quantities.</p>
        </details>
      </div>
      <h3>2. Upload the completed CSV</h3>
      <p>Save as CSV UTF-8. Limit each file to 250 rows and 500 KB. Previewing makes no changes.</p>
      <div className="import-actions">
        <label>Completed file<input type="file" ref={input} accept=".csv,text/csv" disabled={busy}
          onChange={event=>{setFile(event.target.files?.[0]??null);setRows([]);setError("");}} /></label>
        {!rows.length&&
          <button type="button" className="import-main" disabled={!file||busy} onClick={()=>void review()}>{busy?"Checking…":"Preview file"}</button>}
      </div>
      <div ref={result} tabIndex={-1}>
        {error&&<p role="alert">{error}</p>}
        {rows.length>0&&<>
          <h3>3. Review before adding</h3>
          <p role="status">{ready} ready · {skipped} already saved · {errors} to fix</p>
          <p>{errors?"Correct the flagged rows and choose the revised file. No records have been added.":ready?"Only ready rows will be added. Existing records will be skipped.":"All rows are already on file. Nothing to add."}</p>
          <ol className="import-rows" aria-label="File review">
            {rows.map(row=><li key={row.line} data-status={row.status}>
              <strong>Row {row.line} · {row.name}</strong>
              <span>{[row.rig,row.location].filter(Boolean).join(" · ")}</span>
              <b>{row.status==="ready"?"Ready":row.status==="skip"?"Skip":"Fix"}</b>
              {row.reason&&<small>{row.reason}</small>}
              <details>
                <summary>Review values</summary>
                <dl>{[...template.required,...template.optional].map(label=>{
                  const key=label.toLowerCase().replaceAll(" ","_");
                  if(["rig","compartment","container","name","summary"].includes(key))return null;
                  const value=row.fields[key];
                  return value?<div key={key}><dt>{label}</dt><dd>{key==="group"?equipmentGroups.find(([id])=>id===value)?.[1]??value:value}</dd></div>:null;
                })}</dl>
              </details>
            </li>)}
          </ol>
          <div className="import-actions">
            {!!ready&&!errors&&<button type="button" disabled={busy} className="import-main" onClick={()=>void review(true)}>{busy?"Adding…":"Confirm and add "+ready+(ready===1?" record":" records")}</button>}
            <button type="button" disabled={busy} onClick={reset}>Cancel import</button>
          </div>
        </>}
      </div>
    </>}
  </section>;
}
