"use client";
import { useState } from "react";
import { parseCisCadPayload } from "./cis-cad";
import { cadFields, reduceCisEvent, validateCadFields, type CisSettings, type CisState } from "./cis-cad-routing";
import styles from "./cis-routing.module.css";

const steps = ["New call", "Update", "Clear"];
const types = ["new", "update", "close"];
const example = [
  { incidentId:"SAMPLE-1", eventId:"m1", status:"new", sequence:1, agency:"DEMO", dispatchedAt:"2026-09-01T09:30:00-05:00", callType:"Practice", address:"Example address", respondingUnits:["DEMO1"] },
  { incidentId:"SAMPLE-1", eventId:"m2", status:"update", sequence:2, narrative:"Example update" },
  { incidentId:"SAMPLE-1", eventId:"m3", status:"closed", sequence:3, eventAt:"2026-09-01T10:00:00-05:00" },
];

function preview(samples: string[], format: string, draft: CisSettings) {
  const fields = validateCadFields(draft.fields);
  let previous: CisState | null = null;
  const events = new Set<string>();
  return samples.map((sample,index)=>{
    if (!sample.trim()) return null;
    if (new TextEncoder().encode(sample).length > 65536) return { error: "Message exceeds 64 KB." };
    const result = parseCisCadPayload(sample,format,fields);
    if (!result.ok) return {error:result.error};
    const event = result.incident;
    const problem = event.eventType !== types[index] ? "Read as " + event.eventType + ". Check the status field."
      : index && !previous ? "Preview a valid new call first."
      : previous && event.incidentId !== previous.incidentId ? "The incident ID changed."
      : event.eventId && events.has(event.eventId) ? "Repeated message ID. This would be a duplicate."
      : "";
    const decision = reduceCisEvent(previous,event,draft);
    if (event.eventId) events.add(event.eventId);
    if (!problem && decision.status === "applied") previous=decision.state;
    const row = !problem && decision.status === "applied" ? decision.state : event;
    const units = !problem && decision.status==="applied" ? decision.state.mappedUnits.join(", ") : "";
    const unknown = !problem && decision.status==="applied" ? decision.state.unmappedUnits.join(", ") : "";
    return {error:problem || (decision.status !== "applied" ? decision.reason : unknown ? "Unmapped units: " + unknown : ""),
      details: { "Incident ID":row.incidentId, "Message ID":event.eventId, Agency:row.agency, Status:event.eventType,
        "Call type":row.callType, Address:row.address, City:row.city, "Dispatch time":row.dispatchedAt, "CAD units":row.respondingUnits,
        "Fleet apparatus":units, Notes:row.narrative, "Update time":event.eventAt, Sequence:event.sequence, "Return time":row.timeIn,
        Latitude:row.latitude, Longitude:row.longitude }};
  });
}

export default function FieldMapping({draft,change,busy}:{draft:CisSettings;change:(d:CisSettings)=>void;busy:boolean}) {
  const [samples,setSamples]=useState(["","",""]);
  const [format,setFormat]=useState("text/plain");
  const [snapshot,setSnapshot]=useState("");
  const input=JSON.stringify([samples,format,draft]);
  let results: ReturnType<typeof preview> = [];
  let warning="";
  if (snapshot && input===snapshot) {
    try { results=preview(samples,format,draft); }
    catch(error) { warning=error instanceof Error?error.message:"Check the example and field names."; }
  }
  return <details className={styles.box}>
    <summary><strong>CAD field mapping &amp; preview</strong></summary>
    <p>Stickney recognizes common labels like Call Number, Nature and Assigned Units. Leave these settings blank unless dispatch uses other names. They apply to this entire CIS feed.</p>
    <details>
      <summary>Match dispatch field names</summary>
      <p>Enter the label from dispatch, such as RunNo for Incident ID. Enter names only. Save changes with live delivery off.</p>
      <div className={styles.grid}>
        {(Object.keys(cadFields) as (keyof typeof cadFields)[]).map(target=>
          <label key={target}>{cadFields[target]}<input disabled={busy || draft.mode==="live"} maxLength={60}
            placeholder={"Auto · "+target} value={draft.fields?.[target] || ""}
            onChange={e=>change({...draft,fields:{...draft.fields,[target]:e.target.value}})}/></label>)}
      </div>
    </details>
    <details>
      <summary>Example format for dispatch</summary>
      <p>Use one incident ID throughout. Give each message a new event ID and increase the sequence number. Include the time zone and the approved agency code. Send the full list of assigned units when it changes. Clearing one unit does not close a call.</p>
      {example.map((packet,i)=><pre className={styles.token} key={i}>{JSON.stringify(packet,null,2)}</pre>)}
    </details>
    <p>Paste examples with private details removed. Preview runs here with your current entries. It cannot create a call or notify crews.</p>
    <label>Message format<select value={format} onChange={e=>setFormat(e.target.value)}>
      <option value="text/plain">Automatic · JSON, XML or labeled text</option>
      <option value="application/x-www-form-urlencoded">Form data</option>
    </select></label>
    <div className={styles.grid}>{steps.map((label,i)=><label key={i}>{label} sample{i>0?" (optional)":""}
      <textarea rows={5} spellCheck={false} autoComplete="off" value={samples[i]} onChange={e=>setSamples(samples.map((s,n)=>n===i?e.target.value:s))}/>
    </label>)}</div>
    <div className={styles.row}>
      <button className="quiet-button" disabled={!samples[0].trim()} onClick={()=>setSnapshot(input)}>Preview translation</button>
      <button className="quiet-button" disabled={!samples.some(Boolean)} onClick={()=>{setSamples(["","",""]);setSnapshot("");}}>Clear samples</button>
    </div>
    {warning && <p role="alert">{warning}</p>}
    <div className={styles.grid} aria-live="polite">{results.map((r,i)=>r && <div key={i} className={styles.box}>
      <strong>{steps[i]} · {r.error ? "Needs review" : "Preview only"}</strong>
      {r.error && <p role="alert">{r.error}</p>}
      {r.details && <dl>{Object.entries(r.details).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value==="" || value==null?"—":value}</dd></div>)}</dl>}
    </div>)}</div>
  </details>;
}
