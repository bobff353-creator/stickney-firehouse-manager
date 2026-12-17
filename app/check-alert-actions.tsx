import {useContext} from "react";
import {CheckRepairContext} from "./check-repair-dialog";
import type { Recheck } from "./lib/fleet-projections";
import styles from "./check-alerts.module.css";

type Issue = {item:string; status:string; detail:string; recheck?:Recheck};
const labels:Record<string,string>={daily:"Daily inspection",weekly:"Weekly mechanical inspection",air_pack:"Air pack check",drug:"Drug inventory",inventory:"Inventory check"};

export function recheckHref(r:Recheck) {
  const query=new URLSearchParams({view:"check",apparatus:r.apparatus,recheck:r.type,target:r.equipment||r.row});
  if (r.open) { query.set("check",r.type); query.set("resume",r.check); }
  return "/inventory?"+query.toString();
}

export function CheckAlertActions({issue, compact=false, readOnly=false, quick=false}:{issue:Issue; compact?:boolean;readOnly?:boolean;quick?:boolean}) {
  const send=useContext(CheckRepairContext);
  const r=issue.recheck;
  if(!r || !Object.hasOwn(labels,r.type))return null;
  const label=labels[r.type];
  const stamp=new Date(r.at);
  const reported=Number.isFinite(stamp.getTime()) ? stamp.toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"}) : "";
  if(r.transferred)return <div className={styles.links}><span>Sent to Repairs</span>{!readOnly&&<a href={"/inventory?workOrder="+encodeURIComponent(r.transferred)} target="_blank" rel="noopener">Open repair →</a>}</div>;
  if(readOnly)return <small>Recheck or send to Repairs · {label}</small>;
  const sendButton=send&&<button type="button" className={styles.send} onClick={()=>send({...issue,recheck:r})}>
    {/Broken|damaged/i.test(issue.detail+" "+issue.status)?"Still broken":"Still a problem"} · Send to Repairs
  </button>;
  const actions=<div className={styles.links}>
    {sendButton}
    <a href={recheckHref(r)} target="_blank" rel="noopener">Fixed · Recheck</a>
  </div>;
  const guide=<div className={styles.guide}>
    <strong>Recheck or send to Repairs{reported && " · "+reported}</strong>
    {r.pressure!=null && <span>Alert below {r.pressure} PSI. Recheck the equipment and enter the actual pressure.</span>}
    {r.fill && <span>Alert when fill is {r.fill}. Verify the level and record the new reading.</span>}
    {/Expired/.test(issue.detail) && <span>After replacement, verify the count and each expiration date.</span>}
    {/Missing|Short/.test(issue.detail) && <span>Locate or replace the missing items and verify the actual quantity.</span>}
    {/Broken|Failed check/.test(issue.detail) && <span>Verify the fix before recording a passing result.</span>}
    <span>{r.open?"Resume the open check.":"The original check is complete. Resume or start the same checklist."} Save a new result for this item. The alert clears on refresh when no trigger remains.</span>
    <strong>Signing out or changing shifts does not clear it.</strong>
    {(r.finding || r.repair) && <span>A separate repair finding stays open until resolved in Repairs.</span>}
    <div className={styles.links}>
      {!quick&&sendButton}
      {(!quick||!send)&&<a href={recheckHref(r)} target="_blank" rel="noopener">Fixed · {r.open?"Resume":"Choose"} {label} →</a>}
      {(r.finding || r.repair) && <a href={r.repair?"/inventory?workOrder="+encodeURIComponent(r.repair):"/inventory?view=service&apparatus="+encodeURIComponent(r.apparatus)} target="_blank" rel="noopener">Open repair →</a>}
    </div>
  </div>;
  return compact ? <>{quick&&send&&actions}<details className={styles.fix}><summary>How to clear · Recheck or write up</summary>{guide}</details></> : guide;
}
