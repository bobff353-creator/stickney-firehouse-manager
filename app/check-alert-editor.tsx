"use client";
import {useEffect,useState} from "react";
import {checkAlertProblem,type CheckAlert} from "./inventory-drug-model";
import {useUnsavedWork} from "./use-unsaved-work";
import styles from "./check-alerts.module.css";

type Group={id:string;name:string;assigned:number;eligible:number;names:string[]|null};
type Entry={version:number;rule:CheckAlert|null};
type Setup={groups:Group[];defaults:Record<string,Entry>};
const empty:CheckAlert={targets:[],groupId:null,missing:false,broken:false,failed:false,expired:false,op:null,level:null};
const levels=["Empty","¼","½","¾","Full"];
const comparisons=[["lt","Less than"],["lte","At or below"],["eq","Equal to"],["gte","At or above"],["gt","Greater than"]];
const destinations=[
 ["duty","On duty","Current crew on Today"],
 ["signout","Officer sign-out","Daily Log review"],
 ["group","Group","My Account → Groups & work"],
 ["board","Live Ops board","Equipment issues"]
];
const triggers=[["missing","Missing or below required quantity"],["broken","Broken / damaged"],["failed","Other failed checks"],["expired","Expired at the time of the check"]] as const;

function useSetup(active:boolean) {
  const [data,setData]=useState<Setup>();
  const [error,setError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!active)return;
    let current=true;
    fetch("/api/check-alerts",{cache:"no-store",signal:AbortSignal.timeout(15000)}).then(async r=>{
      const result=await r.json();
      if(!r.ok||!Array.isArray(result.groups)||!result.groups.every((g:Group)=>Number.isInteger(g.assigned)&&Number.isInteger(g.eligible))||!result.defaults)throw Error();
      if(current){setData(result);setError(false);}
    }).catch(()=>{if(current)setError(true);});
    return ()=>{current=false;};
  },[active,attempt]);
  return {data,setData,retry:()=>{setError(false);setAttempt(n=>n+1);},error};
}

function Options({rule,change,setup,blanket=false,air=false}:{rule:CheckAlert|null;change:(r:CheckAlert|null)=>void;setup:ReturnType<typeof useSetup>;blanket?:boolean;air?:boolean}) {
  const selected=setup.data?.groups.find(g=>g.id===rule?.groupId);
  const group=rule?.targets.includes("group");
  return <div className={styles.editor}>
    <label className={styles.toggle}><input type="checkbox" checked={!!rule} onChange={e=>change(e.target.checked?{...empty,missing:blanket,broken:blanket}:null)}/>
      {blanket?"Notify for this checklist":"Notify for this item"}</label>
    {!rule&&<p>Off. {blanket?"Individual item rules still apply.":"Department checklist rules still apply."}</p>}
    {rule&&<>
      <div className={styles.columns}>
        <fieldset><legend>Who sees it?</legend>
          {destinations.map(([key,label,hint])=><label key={key}>
            <input type="checkbox" checked={rule.targets.includes(key)} onChange={e=>change({...rule,
              targets:e.target.checked?[...rule.targets,key]:rule.targets.filter(t=>t!==key),
              groupId:key==="group"?null:rule.groupId})}/>
            <span>{label}<small>{hint}</small></span></label>)}
          {group&&(setup.error?<p role="alert">Groups unavailable. <button type="button" onClick={setup.retry}>Retry</button></p>
            :!setup.data?<p>Loading groups…</p>:<>
            <label className={styles.stack}>Department group<small>Assigned members in Employees → Groups</small><select aria-label="Department group" value={rule.groupId||""} onChange={e=>change({...rule,groupId:e.target.value||null})}>
              <option value="">Choose group</option>
              {rule.groupId&&!selected&&<option value={rule.groupId}>Unavailable group</option>}
              {setup.data.groups.map(g=><option key={g.id} value={g.id}>{g.name} ({g.assigned})</option>)}
            </select></label>
            {selected&&<div aria-live="polite">
              {selected.assigned===0?<p role="alert">No members assigned. Add members in Employees → Groups.</p>:<>
                <p><strong>{selected.eligible} of {selected.assigned}</strong> can see in-app alerts.</p>
                {selected.names?.length?<p>{selected.names.join(", ")}</p>:null}
                {selected.eligible<selected.assigned&&<p role={selected.eligible===0?"alert":undefined}>Members need a verified sign-in and Inventory access.</p>}
              </>}
            </div>}
          </>)}
        </fieldset>
        <fieldset><legend>Notify when any apply</legend>
          {triggers.filter(([key])=>!air||key!=="expired").map(([key,label])=><label key={key}><input type="checkbox" checked={rule[key]} onChange={e=>change({...rule,[key]:e.target.checked})}/>{label}</label>)}
          <label><input type="checkbox" checked={rule.psiBelow!=null} onChange={e=>change({...rule,psiBelow:e.target.checked?0:null})}/>Pressure below</label>
          {rule.psiBelow!=null&&<label className={styles.stack}>Threshold (PSI)<input type="number" inputMode="numeric" min="1" max="6000" step="1" placeholder="Enter PSI" value={rule.psiBelow||""} onChange={e=>change({...rule,psiBelow:Number(e.target.value)})}/></label>}
          {!air&&<label><input type="checkbox" checked={!!rule.op} onChange={e=>change({...rule,op:e.target.checked?"lt":null,level:e.target.checked?3:null})}/>Fill level</label>}
          {rule.op&&<div className={styles.compare}>
            <select aria-label="Fill comparison" value={rule.op} onChange={e=>change({...rule,op:e.target.value})}>
              {comparisons.map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
            <select aria-label="Fill threshold" value={rule.level??3} onChange={e=>change({...rule,level:Number(e.target.value)})}>
              {levels.map((label,n)=><option key={n} value={n}>{label}</option>)}
            </select>
          </div>}
          {rule.op&&<p>Matches {levels.filter((_,i)=>({lt:i<rule.level!,lte:i<=rule.level!,eq:i===rule.level,gt:i>rule.level!,gte:i>=rule.level!})[rule.op!]).join(", ")||"no fill levels"}.</p>}
        </fieldset>
      </div>
      <p>In-app only. New saved results trigger alerts. A normal result for the same item and checklist clears them. Open repairs stay separate.</p>
    </>}
  </div>;
}

export function ItemAlerts({initial,active}:{initial:unknown;active:boolean}){
  const [rule,setRule]=useState<CheckAlert|null>((initial??null) as CheckAlert|null);
  const setup=useSetup(active);
  return <div hidden={!active} data-editor-section="alerts" className="inventory-editor-group">
    <input type="hidden" name="checkAlert" value={JSON.stringify(rule)}/>
    <Options rule={rule} change={setRule} setup={setup}/>
    {setup.data&&Object.entries(setup.data.defaults).some(([,e])=>e.rule)&&<p>Also active department-wide: {Object.entries(setup.data.defaults).filter(([,e])=>e.rule).map(([key])=>key==="equipment"?"Inventory + drugs + air packs":key.replace("_"," ")).join(", ")}. Review in Admin master settings.</p>}
  </div>;
}

export function ChecklistAlerts({types,onDirty}:{types:ReadonlyArray<readonly [string,string]>;onDirty:(dirty:boolean)=>void}){
  const setup=useSetup(true);
  const [scope,setScope]=useState("equipment");
  const [draft,setDraft]=useState<CheckAlert|null|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [saved,setSaved]=useState(false);
  const current=setup.data?.defaults[scope]??{version:0,rule:null};
  const rule=draft===undefined?current.rule:draft;
  const dirty=draft!==undefined;
  useUnsavedWork(false,busy);
  function discard(){
    if(dirty&&!window.confirm("Discard unsaved checklist notification changes?"))return false;
    setDraft(undefined);onDirty(false);setSaved(false);setError("");return true;
  }
  async function save(){
    const data=setup.data;
    if(!data||busy||!dirty)return;
    const problem=checkAlertProblem(rule,scope==="air_pack"?"psi":undefined);
    if(problem){setError(problem);return;}
    setBusy(true);setSaved(false);setError("");
    try {
      const response=await fetch("/api/check-alerts",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({scope,rule,version:current.version}),signal:AbortSignal.timeout(20000)});
      const result=await response.json();
      if(!response.ok||result.version!==current.version+1)throw Error(result.error||"Save not confirmed. Reload to compare.");
      setup.setData({...data,defaults:{...data.defaults,[scope]:{version:result.version,rule}}});
      setDraft(undefined);onDirty(false);setSaved(true);
    } catch(err){setError(err instanceof Error?err.message:"Save not confirmed. Reload to compare.");}
    finally{setBusy(false);}
  }
  return <section className="ops-card">
    <header><h3>Admin master settings</h3></header>
    <p>Set notifications for every item in the selected group across all rigs. New items are included automatically. Individual rules still apply. Matching alerts appear once per destination.</p>
    {setup.error?<p role="alert">Could not load notification settings. <button type="button" onClick={setup.retry}>Retry</button></p>
      :!setup.data?<p>Loading settings…</p>:<fieldset className={styles.frame} disabled={busy}>
      <label className={styles.scope}>Apply to<select value={scope} onChange={e=>{if(discard())setScope(e.target.value);}}>
        {[["equipment","Inventory + drugs + air packs"],["all","All checklists"],...types].map(([id,label])=><option key={id} value={id}>{label}{setup.data?.defaults[id]?.rule?" · On":""}</option>)}
      </select></label>
      <Options rule={rule} blanket air={scope==="air_pack"} setup={setup} change={value=>{setDraft(value);onDirty(true);setSaved(false);setError("");}}/>
      {error&&<p role="alert">{error}</p>}
      {saved&&<p role="status">Checklist notifications saved.</p>}
      <div className={styles.actions}>
        <button type="button" className="ops-primary" disabled={!dirty} onClick={()=>void save()}>{busy?"Saving…":"Save notifications"}</button>
        <button type="button" onClick={()=>{if(discard()){setup.setData(undefined);setup.retry();}}}>Reload saved settings</button>
      </div>
    </fieldset>}
  </section>;
}

export function AirItemAlerts({id,revision,initial,busy,onSave}:{id:string;revision:string;initial:unknown;busy:boolean;onSave:(name:string,payload:Record<string,unknown>)=>Promise<boolean>}){
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState<{rule:CheckAlert|null;revision:string}>();
  const [error,setError]=useState("");
  const setup=useSetup(open);
  useUnsavedWork(!!draft,busy&&!!draft);
  const rule=draft?draft.rule:(initial??null) as CheckAlert|null;
  return <details className="air-record" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Notifications · {initial?"On":"Off"}</summary>
    <p>A pack and its mounted cylinder share one check result.</p>
    <fieldset disabled={busy} className={styles.frame}>
      <Options air rule={rule} change={value=>{setDraft({rule:value,revision:draft?.revision??revision});setError("");}} setup={setup}/>
      {error&&<p role="alert">{error}</p>}
      <div className={styles.actions}>
        <button type="button" className="ops-primary" disabled={!draft} onClick={async()=>{
          const issue=checkAlertProblem(rule,"psi");
          if(issue){setError(issue);return;}
          if(draft&&await onSave("air-alert",{action:"update_air_alert",equipmentId:id,expectedUpdatedAt:draft.revision,checkAlert:rule}))setDraft(undefined);
        }}>Save notifications</button>
        <button type="button" disabled={!draft} onClick={()=>{setDraft(undefined);setError("");}}>Cancel changes</button>
      </div>
    </fieldset>
  </details>;
}
