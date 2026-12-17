"use client";
import { useEffect, useState } from "react";
import type { DispatchKey } from "./cis-dispatch-keys";
import type { CisSettings } from "./cis-cad-routing";
import styles from "./cis-routing.module.css";

export type Register = { keys: DispatchKey[]; revision: string };
type Props = {
  register: Register;
  address: React.ReactNode;
  settings: CisSettings;
  disabled: boolean;
  onChange: (register: Register) => void;
};

export default function DispatchKeys({ register, settings, disabled, onChange, address }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [agency, setAgency] = useState("");
  const [live, setLive] = useState(false);
  const [token, setToken] = useState("");
  const [visible, setVisible] = useState(false);
  const [unlock, setUnlock] = useState<{ id: string; code: string; revision: string }>();
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const blocked = busy || disabled;
  const liveAllowed = settings.units.some(u=>u.agency===agency);
  useEffect(() => {
    if (!unlock) return;
    const timer = window.setTimeout(() => { setUnlock(undefined); setConfirm(""); }, 120000);
    return () => window.clearTimeout(timer);
  }, [unlock]);
  useEffect(() => {
    if (!token) return;
    const clear = () => { setToken(""); setVisible(false); };
    const timer = window.setTimeout(clear, 300000);
    window.addEventListener("pagehide", clear);
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", clear); };
  }, [token]);

  async function change(keyAction: "issue" | "unlock" | "lock" | "revoke", id?: string) {
    if (blocked) return;
    setBusy(true);
    setMessage("");
    try {
      const body = keyAction === "issue"
        ? { name, agency, mode: live ? "live" : "shadow", routingRevision: settings.revision, confirmLiveKey: live }
        : keyAction === "unlock" ? { id } : { id, unlockCode: unlock?.code, confirm };
      const response = await fetch("/api/cad/cis", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, keyAction, revision: register.revision }),
        signal: AbortSignal.timeout(20000),
      });
      const result = await response.json();
      if (!response.ok) { setMessage(result.error || "Refresh status and try again."); return; }
      if (!result.register?.revision || !Array.isArray(result.register.keys) ||
          (keyAction === "issue" && !result.token) || (keyAction === "unlock" && !result.unlockCode)) throw Error();
      onChange(result.register);
      setConfirm("");
      setUnlock(keyAction === "unlock" && id ? { id, code: result.unlockCode, revision: result.register.revision } : undefined);
      if (keyAction === "issue") {
        setVisible(false); setToken(result.token); setOpen(false); setName(""); setLive(false);
      }
      if (keyAction === "revoke") setMessage("Key revoked. Other keys are unchanged.");
    } catch {
      setMessage("Change not confirmed. Refresh status first. If a new key appears without a copy, revoke it before making another.");
    } finally { setBusy(false); }
  }

  return <section className={`content-card ${styles.settings}`} aria-label="Dispatch keys">
    <div className={styles.row}>
      <h2>Dispatch keys</h2>
      {!open && !token && <button type="button" className="primary-action" disabled={blocked}
        onClick={() => { setAgency(settings.agencies[0] || ""); setOpen(true); setLive(false); setMessage(""); setUnlock(undefined); }}>Create dispatch key</button>}
    </div>
    <p>One key covers new calls, updates and clears. Email delivery needs no key.</p>
    <p><strong>Saved delivery mode · {settings.mode==="disabled"?"Off":settings.mode==="shadow"?"Shadow test":"Live"}</strong> · {register.keys.length} saved {register.keys.length===1?"key":"keys"}</p>
    {address}
    {open && <>
      {settings.agencies.length === 0 ? <p role="status">First, get the agency ID from dispatch. <a href="#cis-routing">Save the agency ID below</a> with delivery disabled, then return here.</p> : <>
        <label>Dispatch center<input maxLength={64} value={name} onChange={e=>setName(e.target.value)} placeholder="Center name" disabled={blocked}/></label>
        <label>Saved agency<select value={agency} disabled={blocked} onChange={e=>{ setAgency(e.target.value); setLive(false); }}>
          <option value="">Choose agency</option>
          {settings.agencies.map(a=><option key={a}>{a}</option>)}
        </select></label>
        <label className={styles.confirm}><input type="checkbox" disabled={blocked || !liveAllowed}
          checked={live} onChange={e=>setLive(e.target.checked)}/>I have finished testing and need a live key for this agency.</label>
        <p>{live ? "This key can change real calls when Live mode is on." : "Test only. Use Shadow test mode. A live key requires a saved apparatus mapping."}</p>
      </>}
      <div className={styles.row}>
        <button className="quiet-button" disabled={busy} onClick={()=>{setOpen(false);setLive(false);setMessage("");}}>Cancel</button>
        {settings.agencies.length>0 && <button className="primary-action" disabled={blocked || (live && !liveAllowed) || !name.trim() || !settings.agencies.includes(agency)}
          onClick={()=>void change("issue")}>{live?"Generate live key":"Generate test key"}</button>}
      </div>
    </>}
    {token && <div className={styles.box}>
      <strong>Key created and locked</strong>
      <p>Copy it now. This is the only copy shown and it disappears in 5 minutes. Send it privately to dispatch IT using an approved secure channel.</p>
      <div className={styles.row}>
        <button className="primary-action" onClick={async()=>{try{ await navigator.clipboard.writeText(token); setMessage("Key copied. Clear the clipboard after handoff."); }catch{setVisible(true);setMessage("Select the key below and copy it manually.");}}}>Copy key</button>
        <button className="quiet-button" onClick={()=>setVisible(!visible)}>{visible?"Hide key":"Show key"}</button>
        <button className="quiet-button" onClick={()=>{setToken("");setVisible(false);setMessage("");}}>Done</button>
      </div>
      {visible && <code className={styles.token}>{token}</code>}
    </div>}
    {message && <p role="status">{message}</p>}
    {register.keys.length>0 && <p>Saving settings keeps keys locked. To replace one, create a second key, switch dispatch to it, then revoke the old key.</p>}
    {register.keys.map(k=>{
      const unlocked=unlock?.id===k.id && unlock.revision===register.revision;
      const usable=settings.mode===k.mode && settings.agencies.includes(k.agency) && (k.mode!=="live" || settings.units.some(u=>u.agency===k.agency));
      return <div key={k.id} className={styles.box}>
        <div className={styles.row}>
          <strong>{k.name} · {k.agency} · {k.mode==="live"?"Live":"Test only"}</strong>
          <strong>{unlocked?"Unlocked for 2 minutes":"Locked"}</strong>
        </div>
        <p>Key ID {k.id.slice(0,8)} · {new Date(k.created).toLocaleString()} · {usable?"Allowed by saved routing":"Blocked by saved routing"}</p>
        {unlocked ? <>
          <label>Revoking stops deliveries with this key. Type REVOKE to confirm.
            <input value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="off" disabled={blocked}/>
          </label>
          <div className={styles.row}>
            <button className="quiet-button" disabled={busy} onClick={()=>void change("lock",k.id)}>Cancel and lock</button>
            <button className="primary-action" disabled={blocked || confirm!=="REVOKE"} onClick={()=>void change("revoke",k.id)}>Revoke key</button>
          </div>
        </> : <div><button className="quiet-button" disabled={blocked || !!token || open} onClick={()=>void change("unlock",k.id)}>Unlock to revoke</button></div>}
      </div>;
    })}
  </section>;
}
