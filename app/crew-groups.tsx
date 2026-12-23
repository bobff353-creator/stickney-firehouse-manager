"use client";
import {CheckAlertActions} from "./check-alert-actions";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  crewTopics,
  crewEvents,
  crewActions,
  allowedCrewActions,
} from "./crew-groups-model";
import type { CrewGroup, CrewWorkspace, CrewWork } from "./crew-groups-model";
import { confirmLeavingWork, useUnsavedWork } from "./use-unsaved-work";
import InventoryAssignments, { inventoryCoverage } from "./crew-assignments";
import { crewMatches } from "./crew-groups-model";
import "./crew-groups.css";
import PushNotifications from "./push-notifications";
type Save = (body: object) => Promise<boolean>;
function Checks({
  options,
  value,
  change,
  label,
}: {
  options: readonly (readonly [string, string])[];
  value: string[];
  change: (v: string[]) => void;
  label: string;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {options.map(([id, name]) => (
        <label className="cg-check" key={id}>
          <input
            type="checkbox"
            checked={value.includes(id)}
            onChange={(e) =>
              change(
                e.target.checked
                  ? [...value, id]
                  : value.filter((v) => v !== id),
              )
            }
          />
          <span>{name}</span>
        </label>
      ))}
    </fieldset>
  );
}
export default function CrewGroups({
  preview = false,
  personal = false,
}: {
  preview?: boolean;
  personal?: boolean;
}) {
  const [data, setData] = useState<CrewWorkspace | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [stale, setStale] = useState(false),
    [revision, setRevision] = useState(0),
    [tab, setTab] = useState(personal ? "work" : "groups"),
    [editor, setEditor] = useState<CrewGroup | "new" | null>(null),
    [work, setWork] = useState<CrewWork | null>(null),
    [scope, setScope] = useState(""),
    [query, setQuery] = useState("");
  const writing = useRef(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/crew-groups", { cache: "no-store" }),
        body = await r.json();
      if (!r.ok) throw Error(body.error || "Groups could not load.");
      setData(body);
      setRevision((v) => v + 1);
      setTab((current) =>
        !body.canManage && ["groups", "inventory"].includes(current)
          ? "work"
          : current,
      );
      setStale(false);
      return true;
    } catch (e) {
      setStale(true);
      setError(e instanceof Error ? e.message : "Groups could not load.");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener("firehouse:check-repair",refresh);
    return () => window.removeEventListener("firehouse:check-repair",refresh);
  },[load]);
  useEffect(() => {
    const start = setTimeout(() => void load(), 0);
    return () => clearTimeout(start);
  }, [load]);
  const save: Save = async (body) => {
    if (preview || writing.current || stale) return false;
    writing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/crew-groups", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        result = await r.json();
      if (!r.ok || !result.saved)
        throw Error(result.error || "Save could not be confirmed.");
      setNotice(typeof result.notice==='string'?result.notice:"Saved to Firehouse Manager.");
      if (!(await load()))
        setError(
          "Saved, but the refreshed records could not load. Refresh before making another change.",
        );
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Save could not be confirmed. Your selections are kept.",
      );
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  async function testRegisteredPhones() {
    if(writing.current || preview) return;
    writing.current=true;setBusy(true);setError('');setNotice('');
    try {
      const response=await fetch('/api/push/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({registered:true,context:'crew'})});
      const result=await response.json();
      if(!response.ok) throw Error(result.error||'The phone provider did not accept the test. Enable push again on your phone and retry.');
      setNotice(`Provider accepted the test for ${result.accepted} of your registered devices. Check your phone; receipt is not confirmed yet. If it does not appear, allow Chrome notifications in Android Settings and check Do Not Disturb.`);
    } catch(error) {setError(error instanceof Error?error.message:'The phone test could not be confirmed.');}
    finally {writing.current=false;setBusy(false);}
  }
  if (!data)
    return (
      <section className="crew-groups">
        <h2>Groups & notifications</h2>
        <p role={error ? "alert" : "status"}>
          {error || "Loading saved groups…"}
        </p>
        {error && <button onClick={() => void load()}>Try again</button>}
      </section>
    );
  const disabled = preview || busy || loading || stale;
  const coverage = inventoryCoverage(data);
  const rows = data.work.filter(
    (w) =>
      (!scope ||
        data.groups.some((g) => g.id === scope && crewMatches(g, w.topics))) &&
      `${w.summary} ${w.apparatus} ${w.equipment || ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const emsMembers = new Set(data.groups
    .filter(group => group.active && group.topics.includes("ems"))
    .flatMap(group => group.members));
  const eligibleEMS = data.canManage && data.employees.some(employee =>
    employee.eligible === true && emsMembers.has(employee.id));
  const memberships = data.groups.filter(
    (g) => g.active && g.members.includes(data.employeeId || ""),
  );
  return (
    <section className="crew-groups" aria-label="Groups and apparatus work">
      <header>
        <div>
          <p className="cg-kicker">STICKNEY FIRE DEPARTMENT</p>
          <h2>{personal ? "Groups & work" : "Groups & notifications"}</h2>
          <p>
            One place for the people who look after our apparatus and equipment.
          </p>
        </div>
        <button
          className="cg-secondary"
          disabled={busy || loading}
          onClick={() => {
            if (!confirmLeavingWork()) return;
            setError("");
            void load();
          }}
        >
          Refresh
        </button>
      </header>
      {error && (
        <p role="alert" className="cg-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="cg-success">
          {notice}
        </p>
      )}
      {preview && <p className="cg-callout">Member preview is read-only.</p>}
      {!stale && data.gearAlerts === null && <p role="alert">Locker reminders unavailable. Refresh to retry.</p>}
      {!stale && !!data.gearAlerts?.length && <details open className="cg-card">
        <summary>Gear group · Locker reminders ({data.gearAlerts.length})</summary>
        <p>Department administrators set these reminders in Employees → Locker.</p>
        {data.gearAlerts.map(a=><p key={a.id}><strong>{a.employee} · {a.name}</strong> · {a.title} · {a.due} · {a.days<0 ? -a.days+" days overdue" : a.days===0 ? "Due today" : "Due in "+a.days+" days"}</p>)}
      </details>}
      {!stale && !!data.checkAlerts?.length && <details open className="cg-card">
        <summary>Group check alerts ({data.checkAlerts.length})</summary>
        {data.checkAlerts.map(a=><div key={a.id}><strong>{a.item}</strong> · {a.status} · {a.detail}<CheckAlertActions compact readOnly={!!preview} issue={a}/></div>)}
      </details>}
      {data.kitAlerts && !stale && (
        <details className="cg-callout" open>
          <summary>EMS · Kit expirations ({data.kitAlerts.items.length})</summary>
          {!data.kitAlerts.staffed && <p role="alert">No current employees belong to an active group covering EMS. Assign members in Groups.</p>}
          {data.canManage && data.kitAlerts.staffed && !eligibleEMS && (
            <p role="alert">No EMS members have a confirmed login with inventory access. Review member accounts and group assignments. Administrators can still review expirations here.</p>
          )}
          {data.kitAlerts.datedItems === 0 ? (
            <p>No kit items have saved expiration dates. Add dates in Equipment &amp; kits → Kits &amp; containers → Open contents.</p>
          ) : (
            <p>{data.kitAlerts.datedItems} kit items with dates. {data.kitAlerts.items.length ? "Expired and upcoming batches are listed below." : "No saved dates are past due or within 30 days."} Refresh after restocking.</p>
          )}
          {data.kitAlerts.items.map((item,index) => <p key={item.id + '-' + index}>
            <strong>{item.days < 0 ? "Expired" : item.days === 0 ? "Expires today" : "Expires soon"} · {item.expires} · {item.name}</strong>
            {item.quantity !== null && <> · Qty {item.quantity}</>}<br/>
            {[item.rig, item.location, item.kit, item.pouch].filter(Boolean).join(" › ")}
          </p>)}
        </details>
      )}
      <nav aria-label="Group sections">
        {(personal || !data.canManage
          ? [
              ["work", "Group work"],
              ["preferences", "My notifications"],
              ["updates", "Updates"],
            ]
          : [
              ["groups", "Groups"],
              ["inventory", "Inventory assignments"],
              ["work", "Group work"],
              ["preferences", "My notifications"],
              ["updates", "Updates"],
            ]
        ).map(([id, label]) => (
          <button
            key={id}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => {
              if (id !== tab && confirmLeavingWork()) {
                setTab(id);
                setNotice("");
                if (!stale) setError("");
              }
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "inventory" && !personal && data.canManage && (
        <InventoryAssignments
          key={revision}
          data={data}
          coverage={coverage}
          disabled={disabled}
          busy={busy}
          save={save}
          edit={setEditor}
          error={error}
        />
      )}
      {tab === "groups" && data.canManage && (
        <>
          {data.delivery.emailState==='unverified' && <p className="cg-callout">Email is waiting for department sender verification. Member choices are saved. <button disabled={disabled} onClick={()=>void save({action:'verify_email'})}>Check email setup</button></p>}
          <div className="cg-row">
            <p>
              Choose members, what reaches the group, and what its members can
              update.
            </p>
            <button disabled={disabled} onClick={() => setEditor("new")}>
              Add group ＋
            </button>
          </div>
          <div className="cg-row cg-callout">
            <span>
              {data.routes
                ? coverage.rows.length.toLocaleString() +
                  " active items · " +
                  coverage.review +
                  " need review"
                : "Inventory assignments unavailable"}
            </span>
            <button onClick={() => setTab("inventory")}>
              Assign inventory →
            </button>
          </div>
          <div className="cg-cards">
            {data.groups.map((g) => (
              <button
                className="cg-card"
                key={g.id}
                onClick={() => setEditor(g)}
              >
                <strong>{g.name}</strong>
                <span>
                  {g.members.length}{" "}
                  {g.members.length === 1 ? "member" : "members"} ·{" "}
                  {g.active ? "Active" : "Paused"}
                  {data.routes &&
                    " · " +
                      coverage.rows.filter((r) => r.owners.includes(g)).length +
                      " items"}
                </span>
                <span>
                  {crewTopics
                    .filter(([id]) => g.topics.includes(id))
                    .map(([, label]) => label)
                    .join(" · ") || "Assigned items only"}
                </span>
                {data.employees.some((e) => e.eligible !== undefined) && (
                  <span>
                    {
                      data.employees.filter(
                        (e) => g.members.includes(e.id) && e.eligible,
                      ).length
                    }{" "}
                    eligible for alerts ·{" "}
                    {
                      data.employees.filter(
                        (e) => g.members.includes(e.id) && e.device,
                      ).length
                    }{" "}
                    with registered devices
                  </span>
                )}
                <b>Members & options →</b>
              </button>
            ))}
          </div>
          <p className="cg-help">
            Open a group to add employees. Alerts require a verified department
            login and inventory access. Device registration alone does not
            confirm delivery. Employees choose alerts in My Account → Groups &
            work.
          </p>
        </>
      )}
      {tab === "work" && (
        <>
          <div className="cg-row cg-filters">
            <label>
              Find a write-up
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Apparatus, item, or problem"
              />
            </label>
            <label>
              Group
              <select value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="">All my groups</option>
                {data.groups.map(({ id, name: label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <a href="/inventory">Apparatus & checks →</a>
          </div>
          <p className="cg-help">
            Open and recent work, up to 100 records. Full repair history and new
            item setup are in Apparatus & checks.
          </p>
          <div className="cg-work-list">
            {rows.map((w) => (
              <button
                className="cg-work-card"
                key={w.id}
                onClick={() => setWork(w)}
              >
                <span>
                  <strong>{w.summary}</strong>
                  <small>
                    {w.apparatus}
                    {w.equipment ? " · " + w.equipment : ""}
                  </small>
                </span>
                <span className="cg-badge">
                  {w.verification === "pending"
                    ? "Crew verification needed"
                    : w.status.replaceAll("_", " ")}
                </span>
                <b aria-hidden>→</b>
              </button>
            ))}
          </div>
          {!rows.length && (
            <p className="cg-empty">
              No matching group write-ups. Your administrator can add you to a
              group. Existing work stays available in Apparatus & checks.
            </p>
          )}
        </>
      )}
      {tab === "preferences" && (
        <>
          <p>
            Administrators control Locker reminders for the Gear group.
            Choose your other group updates here. Push also needs to be
            enabled on your phone. Email is optional and goes to your verified
            sign-in address.
          </p>
          <p className="cg-callout">
            Push service: {data.delivery.push ? "configured" : "not configured"}
            . Email delivery:{" "}
            {data.delivery.email
              ? "configured"
              : data.delivery.emailState==='unverified' ? 'waiting for department sender verification; your choices are saved'
              : data.delivery.emailState==='unavailable' ? 'provider check unavailable; saved emails stay queued for retry'
              : "not set up yet; saved email choices take effect when delivery is enabled"}
            .
          </p>
          {!preview && <PushNotifications context="crew" />}
          {!preview && <p className="cg-help">Testing from a computer? <button disabled={disabled} onClick={()=>void testRegisteredPhones()}>Test my registered phones</button> Sends only to devices already registered to your signed-in account.</p>}
          {memberships.map((g) => (
            <Preferences
              key={g.id + ":" + g.version + ":" + (g.preference?.version || 0)}
              group={g}
              disabled={disabled}
              save={save}
            />
          ))}
          {!memberships.length && (
            <p className="cg-empty">
              You have not been assigned to a group yet.
            </p>
          )}
        </>
      )}
      {tab === "updates" && (
        <>
          <p className="cg-help">
            Recent saved updates for your group topics. Opening this page does
            not send a notification.
          </p>
          {data.updates.map((e) => (
            <article className="cg-update" key={e.id}>
              <strong>{e.title}</strong>
              <p>{e.detail}</p>
              <small>
                {new Date(e.created_at).toLocaleString("en-US", {
                  timeZone: "America/Chicago",
                })}{" "}
                CT
              </small>
            </article>
          ))}
          {!data.updates.length && (
            <p className="cg-empty">
              New group updates will appear here as records change.
            </p>
          )}
        </>
      )}
      {editor && (
        <GroupEditor
          data={data}
          original={editor === "new" ? null : editor}
          disabled={disabled}
          busy={busy}
          error={error}
          save={save}
          close={() => setEditor(null)}
        />
      )}
      {work && (
        <WorkEditor
          data={data}
          work={work}
          disabled={disabled}
          busy={busy}
          error={error}
          save={save}
          close={() => setWork(null)}
        />
      )}
    </section>
  );
}
function Modal({
  title,
  busy,
  dirty,
  error,
  close,
  children,
}: {
  title: string;
  busy: boolean;
  dirty: boolean;
  error: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useUnsavedWork(dirty, busy);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const back = () => {
    if (!busy && (!dirty || window.confirm("Discard these unsaved changes?")))
      close();
  };
  return (
    <dialog
      className="crew-groups cg-dialog"
      ref={ref}
      aria-labelledby="cg-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
    >
      <div className="cg-row">
        <h2 id="cg-dialog-title">{title}</h2>
        <button
          className="cg-secondary"
          aria-label="Close group form"
          disabled={busy}
          onClick={back}
        >
          ×
        </button>
      </div>
      {error && (
        <p className="cg-error" role="alert">
          {error}
        </p>
      )}
      {children}
      <button
        type="button"
        className="cg-secondary"
        disabled={busy}
        onClick={back}
      >
        Back
      </button>
    </dialog>
  );
}
function GroupEditor({
  data,
  original,
  disabled,
  busy,
  error,
  save,
  close,
}: {
  data: CrewWorkspace;
  original: CrewGroup | null;
  disabled: boolean;
  busy: boolean;
  error: string;
  save: Save;
  close: () => void;
}) {
  const start = {
    name: original?.name || "",
    topics: original?.topics || [],
    events: original?.events || crewEvents.map(([id]) => id),
    actions: original?.actions || ["progress", "scheduled"],
    members: original?.members || [],
    active: original?.active ?? true,
  };
  const [form, setForm] = useState(start),
    [query, setQuery] = useState("");
  const [initial] = useState(() => JSON.stringify(start));
  const dirty = JSON.stringify(form) !== initial;
  return (
    <Modal
      title={original ? "Edit " + original.name : "Add group"}
      busy={busy}
      dirty={dirty}
      error={error}
      close={close}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await save({
              action: "group",
              id: original?.id || null,
              version: original?.version || null,
              ...form,
            })
          )
            close();
        }}
      >
        <label>
          Group name
          <input
            required
            maxLength={80}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
        </label>
        <fieldset>
          <legend>Members · {form.members.length} selected</legend>
          {data.employees.some(
            (e) => e.eligible === false && form.members.includes(e.id),
          ) && (
            <p className="cg-callout">
              Some selected employees cannot receive alerts yet. Check their
              department login and inventory access before relying on
              notifications.
            </p>
          )}
          <div className="cg-members">
            {form.members.map((id) => (
              <button
                key={id}
                type="button"
                disabled={disabled}
                className="cg-secondary"
                aria-label={
                  "Remove " +
                  (data.employees.find((e) => e.id === id)?.name ||
                    "inactive member")
                }
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    members: f.members.filter((m) => m !== id),
                  }))
                }
              >
                {data.employees.find((e) => e.id === id)?.name ||
                  "Inactive member"}{" "}
                ×
              </button>
            ))}
          </div>
          <label>
            Find a member
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Employee name"
            />
          </label>
          <div className="cg-member-list">
            {data.employees
              .filter((e) => e.name.toLowerCase().includes(query.toLowerCase()))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((e) => (
                <label className="cg-check" key={e.id}>
                  <input
                    type="checkbox"
                    checked={form.members.includes(e.id)}
                    onChange={(event) =>
                      setForm((f) => ({
                        ...f,
                        members: event.target.checked
                          ? [...f.members, e.id]
                          : f.members.filter((id) => id !== e.id),
                      }))
                    }
                  />
                  <span>
                    {e.name}
                    {e.eligible === false && (
                      <small> · Check login or inventory access</small>
                    )}
                    {e.eligible && !e.device && (
                      <small> · No registered push device</small>
                    )}
                  </span>
                </label>
              ))}
          </div>
        </fieldset>
        <Checks
          label="Automatic topics · leave empty for assigned items only"
          options={crewTopics}
          value={form.topics}
          change={(topics) => setForm((f) => ({ ...f, topics }))}
        />
        <Checks
          label="Updates sent to this group"
          options={crewEvents}
          value={form.events}
          change={(events) => setForm((f) => ({ ...f, events }))}
        />
        <Checks
          label="What members can do on matching write-ups"
          options={crewActions}
          value={form.actions}
          change={(actions) => setForm((f) => ({ ...f, actions }))}
        />
        <p className="cg-help">
          A repaired or replaced report still needs the existing crew
          verification. Removing from active inventory preserves the original
          record and history.
        </p>
        <label className="cg-check">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) =>
              setForm((f) => ({ ...f, active: e.target.checked }))
            }
          />{" "}
          Active group · uncheck to pause its access and alerts
        </label>
        <button type="submit" disabled={disabled}>
          {busy ? "Saving…" : "Save group"}
        </button>
      </form>
    </Modal>
  );
}
function Preferences({
  group,
  disabled,
  save,
}: {
  group: CrewGroup;
  disabled: boolean;
  save: Save;
}) {
  const [events, setEvents] = useState(
      group.preference?.events || group.events,
    ),
    [push, setPush] = useState(group.preference?.push ?? true),
    [email, setEmail] = useState(group.preference?.email ?? false),
    [dirty, setDirty] = useState(false);
  useUnsavedWork(dirty);
  return (
    <form
      className="cg-preference"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          await save({
            action: "preference",
            id: group.id,
            version: group.preference?.version || 0,
            events,
            push,
            email,
          })
        )
          setDirty(false);
      }}
    >
      <h3>{group.name}</h3>
      <label className="cg-check">
        <input
          type="checkbox"
          checked={group.events.every((id) => events.includes(id))}
          onChange={(e) => {
            setEvents(e.target.checked ? group.events : []);
            setDirty(true);
          }}
        />{" "}
        All updates for this group
      </label>
      <Checks
        label="Or choose only these"
        options={crewEvents.filter(([id]) => group.events.includes(id))}
        value={events}
        change={(v) => {
          setEvents(v);
          setDirty(true);
        }}
      />
      <div className="cg-row">
        <label className="cg-check">
          <input
            type="checkbox"
            checked={push}
            onChange={(e) => {
              setPush(e.target.checked);
              setDirty(true);
            }}
          />{" "}
          Push notifications
        </label>
        <label className="cg-check">
          <input
            type="checkbox"
            checked={email}
            onChange={(e) => {
              setEmail(e.target.checked);
              setDirty(true);
            }}
          />{" "}
          Email notifications
        </label>
      </div>
      <button disabled={disabled || !dirty}>Save my choices</button>
    </form>
  );
}
function WorkEditor({
  data,
  work,
  disabled,
  busy,
  error,
  save,
  close,
}: {
  data: CrewWorkspace;
  work: CrewWork;
  disabled: boolean;
  busy: boolean;
  error: string;
  save: Save;
  close: () => void;
}) {
  const actions = allowedCrewActions(data, work),
    [op, setOp] = useState(actions[0]?.[0] || ""),
    [note, setNote] = useState(""),
    [scheduled, setScheduled] = useState(""),
    [replacement, setReplacement] = useState(""),
    [requestId] = useState(() => crypto.randomUUID());
  const closed = ["closed", "completed", "cancelled"].includes(work.status);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (
      await save({
        action: "work",
        id: work.id,
        version: work.version,
        requestId,
        op,
        note,
        ...(op === "scheduled"
          ? { scheduledAt: new Date(scheduled).toISOString() }
          : {}),
        ...(op === "replaced" ? { replacement } : {}),
      })
    )
      close();
  };
  return (
    <Modal
      title="Update group work"
      busy={busy}
      dirty={!!note || !!scheduled || !!replacement}
      error={error}
      close={close}
    >
      <h3>{work.summary}</h3>
      <p>
        {work.apparatus}
        {work.equipment ? " · " + work.equipment : ""}
      </p>
      <p className="cg-badge">
        {work.status.replaceAll("_", " ")}
        {work.verification === "pending" ? " · Crew verification needed" : ""}
      </p>
      {work.crew_log?.map((entry, i) => (
        <article className="cg-update" key={i}>
          <strong>{entry.action.replaceAll("_", " ")}</strong>
          <p>{entry.note}</p>
          <small>
            {entry.by} · {new Date(entry.at).toLocaleString()}
          </small>
        </article>
      ))}
      {!closed && actions.length > 0 ? (
        <form onSubmit={submit}>
          <label>
            What changed?
            <select
              value={op}
              onChange={(e) => setOp(e.target.value as typeof op)}
            >
              {actions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {op === "scheduled" && (
            <label>
              Repair date and time (your local time)
              <input
                type="datetime-local"
                required
                value={scheduled}
                onChange={(e) => setScheduled(e.target.value)}
              />
            </label>
          )}
          {op === "replaced" && (
            <>
              <label>
                Installed replacement · saved inventory item
                <select
                  required
                  value={replacement}
                  onChange={(e) => setReplacement(e.target.value)}
                >
                  <option value="">Choose the actual replacement</option>
                  {data.items
                    .filter(
                      (i) =>
                        i.id !== work.equipment_id &&
                        i.apparatus_id === work.apparatus_id,
                    )
                    .map((i) => (
                      <option value={i.id} key={i.id}>
                        {i.name}
                      </option>
                    ))}
                </select>
              </label>
              <p className="cg-help">
                The old item is marked out of service and its history is kept. A
                new purchase must first be added through the existing inventory
                setup.
              </p>
            </>
          )}
          {["retired", "out_of_service"].includes(op) && (
            <p className="cg-callout">
              This changes the saved item’s availability. Its record and prior
              checks are retained.
            </p>
          )}
          <label>
            Work notes
            <textarea
              required
              maxLength={1000}
              rows={4}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What was done, who is handling it, or what happens next"
            />
          </label>
          <button disabled={disabled}>Save update</button>
        </form>
      ) : (
        <p className="cg-help">
          {closed
            ? "This saved work is closed. Review verification and repair history in Apparatus & checks."
            : "Your group has view access. An administrator can enable update options."}
        </p>
      )}
      <a href="/inventory">Open Apparatus & checks →</a>
    </Modal>
  );
}
