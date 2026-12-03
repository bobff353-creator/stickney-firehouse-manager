"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { RecordCredibility, type Revision } from "./record-credibility";
import { confirmLeavingWork, useUnsavedWork } from "./use-unsaved-work";
import { readPortalJson } from "./portal-status";
import { useWorkspaceViewState } from "./workspace-view-state";
import { controlledDocumentTypes,emptyDocumentState,type DocumentState } from './document-workflow';
import { DocumentWorkflowPanel } from './document-workflow-panel';

type AuditFields = {
  status?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  revisions?: Revision[];
  revision?: string;
};

type Policy = AuditFields & { id: string; title: string; policyNumber: string; category: string; effectiveDate: string; body: string;documentType?:string;sourceUrl?:string;workflow?:DocumentState };
type BoxCardLayout = { signature: string; division: string; rows: Array<{ alarm: string; cells: string[] }>; interdivisional: string[] };
type BoxCard = AuditFields & { id: string; title: string; address: string; boxNumber: string; accessNotes: string; details: string; department: string; documentUrl?: string; documentPage?: number; effectiveDate?: string; reviewDate?: string; layoutData?: string };

const responseColumns = ["Engines", "Trucks", "Squads", "EMS", "Chiefs", "Special Equipment", "Change of Quarters", "Notifications"];
const alarmRows = ["Still", "Full Still (working fire)", "Box", "2nd", "3rd", "4th"];
const emptyLayout = (): BoxCardLayout => ({ signature: "", division: "11", rows: alarmRows.map((alarm) => ({ alarm, cells: responseColumns.map(() => "") })), interdivisional: ["", "", ""] });
function readLayout(value?: string): BoxCardLayout {
  try { const parsed = JSON.parse(value || "") as BoxCardLayout; if (Array.isArray(parsed.rows)) return parsed; } catch { /* Existing cards keep the approved image until a grid is saved. */ }
  return emptyLayout();
}

const emptyPolicy: Policy = { id: "", title: "", policyNumber: "", category: "General", effectiveDate: "", body: "" };
const emptyBoxCard: BoxCard = { id: "", title: "", address: "", boxNumber: "", accessNotes: "", details: "", department: "Stickney", effectiveDate: "", reviewDate: "", layoutData: JSON.stringify(emptyLayout()) };

function boxCardPageImage(card: BoxCard) {
  if (card.documentUrl === "/stickney-box-cards.pdf") return `/box-cards/stickney-${card.documentPage || 1}.jpg`;
  const filename = card.documentUrl?.split("/").pop()?.replace(/\.pdf$/i, "") || "box-card";
  return `/box-cards/${filename}-${card.documentPage || 1}.jpg`;
}

function BoxCardSheet({ card }: { card: BoxCard }) {
  const layout = readLayout(card.layoutData);
  const hasGrid = layout.rows.some((row) => row.cells.some((cell) => cell.trim())) || layout.signature.trim();
  if (!hasGrid && card.documentUrl) return <div className="box-card-image-wrap official-card-image"><Image unoptimized width={1980} height={1530} className="box-card-image" src={boxCardPageImage(card)} alt={`${card.department} Box Card ${card.boxNumber}: ${card.title}`} /></div>;
  return <><p className="box-sheet-help no-print">Wide response card · Scroll across the card if needed to see every column, or use Print / Save PDF.</p><div className="box-sheet-scroll" role="region" aria-label={`${card.title} response assignments`} tabIndex={0}><div className="mabas-sheet">
    <div className="mabas-header"><div><span>MABAS Division</span><strong>{layout.division || "11"}</strong></div><div><span>Department</span><strong>{card.department}</strong><span>Box Alarm #</span><strong>{card.boxNumber}</strong></div><div><span>Box Alarm Type</span><strong>{card.title}</strong><span>Location or Area</span><strong>{card.address}</strong></div><div><span>Effective Date</span><strong>{card.effectiveDate || "—"}</strong><span>Review Date</span><strong>{card.reviewDate || "—"}</strong><span>Authorized Signature</span><strong>{layout.signature || "—"}</strong></div></div>
    <div className="mabas-grid"><div className="mabas-grid-head"><strong>Alarm</strong>{responseColumns.map((column) => <strong key={column}>{column}</strong>)}</div>{layout.rows.map((row) => <div className="mabas-grid-row" key={row.alarm}><strong>{row.alarm}</strong>{row.cells.map((cell, index) => <div key={`${row.alarm}-${responseColumns[index]}`}>{cell || "—"}</div>)}</div>)}</div>
    <div className="mabas-interdivisional"><strong>Interdivisional Request</strong>{layout.interdivisional.map((choice, index) => <div key={index}><span>{index + 1}{index === 0 ? "st" : index === 1 ? "nd" : "rd"} Choice</span><b>{choice || "—"}</b></div>)}</div>
    {card.accessNotes && <div className="mabas-information"><strong>Information:</strong><span>{card.accessNotes}</span></div>}
  </div></div></>;
}

function PolicyRecord({ policy, canEdit, onEdit,onChange }: { policy: Policy; canEdit: boolean; onEdit: () => void;onChange:()=>Promise<unknown> }) {
  return <article className="content-card resource-record official-record policy-reader">
    <div className="resource-record-head">
      <div><span>{policy.category || "General"} · Policy {policy.policyNumber}</span><h2>{policy.title}</h2>{policy.effectiveDate && <time>Effective {policy.effectiveDate}</time>}</div>
      {canEdit && <button className="edit-employee no-print" onClick={onEdit}>Edit</button>}
    </div>
    <div className="resource-copy">{policy.body || "No policy text has been entered."}</div>
    {policy.workflow?.draft&&canEdit&&<p role="status">An unpublished draft is saved. The text above remains the published or legacy content.</p>}
    <DocumentWorkflowPanel key={`${policy.id}:${policy.workflow?.revision??''}`} id={policy.id} revision={policy.workflow?.revision??''} onChange={onChange}/>
    <RecordCredibility audit={{ recordNumber: `POL-${policy.policyNumber || policy.id.slice(0, 8).toUpperCase()}`, status: policy.status || "Active", createdBy: policy.createdBy, createdAt: policy.createdAt, updatedBy: policy.updatedBy, updatedAt: policy.updatedAt, revisions: policy.revisions }} />
  </article>;
}

function PolicyLibrary({ policies, selectedId, onSelect, canEdit, onEdit,onChange }: {
  policies: Policy[];
  selectedId: string;
  onSelect: (id: string) => void;
  canEdit: boolean;
  onEdit: (policy: Policy) => void;
  onChange:()=>Promise<unknown>;
}) {
  const selected = policies.find((policy) => policy.id === selectedId) ?? policies[0];
  if (!selected) return null;

  return <div className="policy-library">
    <nav className="content-card policy-toc" aria-label="Policy table of contents">
      <div className="policy-toc-head"><div><p className="eyebrow">Table of contents</p><h2>Department policies</h2></div><strong>{policies.length}</strong></div>
      <div className="policy-toc-list">
        {policies.map((policy) => {
          const isCurrent = policy.id === selected.id;
          return <button data-test-safe className={isCurrent ? "current" : ""} key={policy.id} type="button" aria-current={isCurrent ? "page" : undefined} onClick={() => onSelect(policy.id)}>
            <span>{policy.policyNumber || "—"}</span><strong>{policy.title}</strong><small>{policy.category || "General"}</small>
          </button>;
        })}
      </div>
    </nav>
    <PolicyRecord policy={selected} canEdit={canEdit} onEdit={() => onEdit(selected)} onChange={onChange}/>
  </div>;
}

function SharedPage({ type }: { type: "policy" | "boxCard" }) {
  const isPolicy = type === "policy";
  const [items, setItems] = useState<Array<Policy | BoxCard>>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [search, setSearch] = useWorkspaceViewState(`${type}-search`, "");
  const [selectedPolicyId, setSelectedPolicyId] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useWorkspaceViewState("box-card-department", "");
  const [selectedBoxCardId, setSelectedBoxCardId] = useState("");
  const [draft, setDraft] = useState<Policy | BoxCard | null>(null);
  const [draftBaseline, setDraftBaseline] = useState("");
  const [creatingRecord, setCreatingRecord] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [documentKind,setDocumentKind]=useState(''),[includeArchived,setIncludeArchived]=useState(false);
  useUnsavedWork(Boolean(draft) && JSON.stringify(draft) !== draftBaseline, saving);

  const load = useCallback(async () => {
    setLoading(true);
    try {
    const data = await readPortalJson<{ items?: Array<Policy | BoxCard>; canEdit?: boolean }>(`/api/resources?type=${type}`, "Unable to load records");
    setItems(data.items ?? []);
    setCanEdit(Boolean(data.canEdit));
    setError("");
    const params = new URLSearchParams(window.location.search);
    const requested = params.get(type === "policy" ? "policy" : "boxCard");
    if (requested) {
      const record = data.items?.find(item => item.id === requested);
      if (record) {
        setReaderOpen(true);
        if (type === "policy") setSelectedPolicyId(record.id);
        else { setSelectedDepartment((record as BoxCard).department || "Stickney"); setSelectedBoxCardId(record.id); }
      } else setError("That record is unavailable or no longer in this library. Choose another record below.");
    }
    return data.items ?? [];
    } catch (caught) { setError(`${caught instanceof Error ? caught.message : "Records unavailable"}. Retry to load the library; displayed records may be out of date.`); return null; }
    finally { setLoading(false); }
  }, [type, setSelectedDepartment]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter(item=>{const policy=item as Policy;return (!query||Object.values(item).join(' ').toLowerCase().includes(query))&&(!isPolicy||(!documentKind||(policy.workflow?.publishedType??(policy.status==='Draft'?policy.workflow?.draft?.documentType:'Policy')??'Policy')===documentKind)&&(!policy.workflow?.archived||includeArchived&&canEdit));});
  }, [items, search,isPolicy,documentKind,includeArchived,canEdit]);
  const filteredPolicies = isPolicy ? filtered as Policy[] : [];
  const boxCards = useMemo(() => !isPolicy ? items as BoxCard[] : [], [isPolicy, items]);
  const departments = useMemo(() => Array.from(new Set(boxCards.map((card) => card.department || "Stickney"))).sort(), [boxCards]);
  const departmentCards = (filtered as BoxCard[])
    .filter((card) => (card.department || "Stickney") === selectedDepartment)
    .sort((a, b) => a.boxNumber.localeCompare(b.boxNumber, undefined, { numeric: true, sensitivity: "base" }) || a.title.localeCompare(b.title));
  const selectedBoxCard = departmentCards.find((card) => card.id === selectedBoxCardId);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true); setError(""); setMessage("");
    try {
    const response = await fetch(`/api/resources?type=${type}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({...draft,...(isPolicy?{revision:(draft as Policy).workflow?.revision??''}:{})}),signal:AbortSignal.timeout(20000) });
    const result = await response.json() as { error?: string; id?: string };
    if (!response.ok) throw new Error(result.error || "Unable to save record");
    setDraft(null);
    setMessage(isPolicy ? "Policy saved." : "Box Card saved.");
    const refreshed = await load();
    const savedRecord = refreshed?.find(item => item.id === (result.id || draft.id));
    if (savedRecord) {
      setSearch("");
      if (isPolicy) setDocumentKind('');
      if (!isPolicy) setSelectedDepartment((savedRecord as BoxCard).department || "Stickney");
      const url = new URL(window.location.href);
      url.searchParams.set(isPolicy ? "policy" : "boxCard", savedRecord.id);
      window.history.replaceState(null, "", url);
      openReader(savedRecord.id);
      setMessage(isPolicy?'Draft saved. Review and publish it in Versions & acknowledgements. The member-facing text is retained.':'Box Card saved. Showing the reloaded member-facing record.');
    } else {
      setReaderOpen(false);
      setMessage("Saved, but the saved record could not be reloaded for preview. Retry the library before checking the result.");
    }
    } catch (caught) { setError(`${caught instanceof Error ? caught.message : "Record was not saved"}. Your edits remain here. Retry the save.`); }
    finally { setSaving(false); }
  }

  function editRecord(record: Policy | BoxCard) {
    if (!confirmLeavingWork()) return;
    setCreatingRecord(!record.id);
    const nextRecord=isPolicy?{...record,id:record.id||crypto.randomUUID(),documentType:(record as Policy).workflow?.publishedType??'Policy',sourceUrl:(record as Policy).workflow?.publishedReference??'',...(record as Policy).workflow?.draft,workflow:(record as Policy).workflow??emptyDocumentState()}:{...record,id:record.id||crypto.randomUUID()};
    setDraft(nextRecord);
    setDraftBaseline(JSON.stringify(nextRecord));
    window.setTimeout(() => document.querySelector<HTMLElement>(".resource-form")?.scrollIntoView({ block: "start", behavior: "instant" }), 0);
  }

  function openReader(id: string) {
    setReaderOpen(true);
    if (isPolicy) setSelectedPolicyId(id); else setSelectedBoxCardId(id);
    window.setTimeout(() => document.querySelector<HTMLElement>(".resource-record")?.scrollIntoView({ block: "start", behavior: "instant" }), 0);
  }

  function backToList() {
    setReaderOpen(false);
    const url = new URL(window.location.href); url.searchParams.delete("policy"); url.searchParams.delete("boxCard");
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    window.setTimeout(() => document.querySelector<HTMLElement>(".policy-toc")?.scrollIntoView({ block: "start", behavior: "instant" }), 0);
  }

  return <section data-editing={Boolean(draft)} className={`resource-page${readerOpen ? " resource-reader-open" : ""}`}>
    <div className="resource-heading standard-page-header">
      <div><span className="page-icon" aria-hidden="true">{isPolicy ? "POL" : "BOX"}</span><div><p className="eyebrow">Stickney Fire Department</p><h1>{isPolicy ? "Policies" : "Box Cards"}</h1><p>{isPolicy ? "Choose a policy from the table of contents to read it." : "Search building access, box, and response card information."}</p></div></div>
      {canEdit ? <button className="primary-action" disabled={saving} onClick={() => editRecord(isPolicy ? emptyPolicy : emptyBoxCard)}>+ Add {isPolicy ? "Policy" : "Box Card"}</button> : <span className="read-only-badge">View only</span>}
    </div>
    {(isPolicy || selectedDepartment) && <label className="resource-search" data-test-safe><span aria-hidden="true">⌕</span><span className="sr-only">Search {isPolicy ? "policies" : "box cards"}</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${isPolicy ? "by number, title, category, or policy text" : `${selectedDepartment} by box number, type, or area`}…`} /></label>}
    {isPolicy&&<div className="document-library-filters"><label>Document type<select value={documentKind} onChange={e=>setDocumentKind(e.target.value)}><option value="">All document types</option>{controlledDocumentTypes.map(kind=><option key={kind}>{kind}</option>)}</select></label>{canEdit&&<label><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/>Include archived documents</label>}</div>}
    {loading && <p role="status">Loading library…</p>}
    {error && <div className="error-banner" role="alert"><span>{error}</span><button type="button" disabled={loading || saving} onClick={() => void load()}>Retry library</button></div>}
    {readerOpen && !draft && <button type="button" className="quiet-button resource-reader-back" onClick={backToList}>← Back to {isPolicy ? "policies" : "cards"}</button>}
    {message && <div className="phone-message" role="status">{message}</div>}

    {draft && <form className="content-card resource-form" onSubmit={(event) => void save(event)}>
      <fieldset className="portal-save-fields" disabled={saving}>
      <div className="section-header"><div><h2>{creatingRecord ? "Add" : "Edit"} {isPolicy ? "document draft" : "Box Card"}</h2><p>{isPolicy?'Save a draft, review it, then publish a new version. Historical versions and receipts remain.':'Changes become available to everyone immediately after saving.'}</p></div><button type="button" className="quiet-button" disabled={saving} onClick={() => { if (confirmLeavingWork()) setDraft(null); }}>Cancel</button></div>
      {isPolicy ? (() => { const value = draft as Policy; return <div className="resource-form-grid">
        <label className="resource-title"><span>Policy title *</span><input required value={value.title} onChange={(event) => setDraft({ ...value, title: event.target.value })} /></label>
        <label><span>Policy number</span><input value={value.policyNumber} onChange={(event) => setDraft({ ...value, policyNumber: event.target.value })} /></label>
        <label><span>Category</span><input value={value.category} onChange={(event) => setDraft({ ...value, category: event.target.value })} /></label>
        <label><span>Document type</span><select value={value.documentType??'Policy'} onChange={event=>setDraft({...value,documentType:event.target.value})}>{controlledDocumentTypes.map(kind=><option key={kind}>{kind}</option>)}</select></label>
        <label><span>Document reference (https)</span><input type="url" value={value.sourceUrl??''} onChange={event=>setDraft({...value,sourceUrl:event.target.value})}/></label>
        <label><span>Effective date</span><input type="date" value={value.effectiveDate} onInput={(event) => setDraft({ ...value, effectiveDate: event.currentTarget.value })} onChange={(event) => setDraft({ ...value, effectiveDate: event.target.value })} /></label>
        <label className="resource-body"><span>Policy text</span><textarea rows={12} value={value.body} onChange={(event) => setDraft({ ...value, body: event.target.value })} /></label>
      </div>; })() : (() => { const value = draft as BoxCard; const layout = readLayout(value.layoutData); const updateLayout = (next: BoxCardLayout) => setDraft({ ...value, layoutData: JSON.stringify(next) }); return <div className="resource-form-grid">
        <label className="resource-title"><span>Alarm type / card title *</span><input required value={value.title} onChange={(event) => setDraft({ ...value, title: event.target.value })} /></label>
        <label><span>Box or card number</span><input value={value.boxNumber} onChange={(event) => setDraft({ ...value, boxNumber: event.target.value })} /></label>
        <label><span>Department *</span><input required value={value.department} onChange={(event) => setDraft({ ...value, department: event.target.value })} placeholder="Stickney, Berwyn, Forest View…" /></label>
        <label className="resource-wide"><span>Location or response area</span><input value={value.address} onChange={(event) => setDraft({ ...value, address: event.target.value })} /></label>
        <label><span>Effective date</span><input type="date" value={value.effectiveDate || ""} onChange={(event) => setDraft({ ...value, effectiveDate: event.target.value })} /></label>
        <label><span>Review date</span><input type="date" value={value.reviewDate || ""} onChange={(event) => setDraft({ ...value, reviewDate: event.target.value })} /></label>
        <label><span>MABAS division</span><input value={layout.division} onChange={(event) => updateLayout({ ...layout, division: event.target.value })} /></label>
        <label className="resource-wide"><span>Authorized signature</span><input value={layout.signature} onChange={(event) => updateLayout({ ...layout, signature: event.target.value })} /></label>
        <div className="resource-body editable-mabas"><div className="editable-mabas-head"><strong>Editable alarm assignments</strong><span>Enter one department or apparatus per line, matching the approved card.</span></div><div className="editable-mabas-scroll"><div className="editable-mabas-grid"><div className="editable-mabas-label">Alarm</div>{responseColumns.map((column) => <div className="editable-mabas-label" key={column}>{column}</div>)}{layout.rows.map((row, rowIndex) => <div className="editable-mabas-row" key={row.alarm}><div className="editable-mabas-alarm">{row.alarm}</div>{row.cells.map((cell, cellIndex) => <textarea key={cellIndex} rows={3} value={cell} aria-label={`${row.alarm} ${responseColumns[cellIndex]}`} onChange={(event) => { const rows = layout.rows.map((item, index) => index === rowIndex ? { ...item, cells: item.cells.map((current, columnIndex) => columnIndex === cellIndex ? event.target.value : current) } : item); updateLayout({ ...layout, rows }); }} />)}</div>)}</div></div></div>
        <div className="resource-body interdivisional-editor"><strong>Interdivisional request</strong>{layout.interdivisional.map((choice, index) => <label key={index}><span>{index + 1}{index === 0 ? "st" : index === 1 ? "nd" : "rd"} choice</span><input value={choice} onChange={(event) => updateLayout({ ...layout, interdivisional: layout.interdivisional.map((item, choiceIndex) => choiceIndex === index ? event.target.value : item) })} /></label>)}</div>
        <label className="resource-body"><span>Information / special instructions</span><textarea rows={5} value={value.accessNotes} onChange={(event) => setDraft({ ...value, accessNotes: event.target.value })} placeholder="Station location, callback, rehab, staging, or other information…" /></label>
      </div>; })()}
      <div className="admin-save-bar"><span>{JSON.stringify(draft) !== draftBaseline ? "Unsaved changes" : "Editing saved record"}</span><div><button type="button" className="quiet-button" disabled={saving} onClick={() => { if (confirmLeavingWork()) setDraft(null); }}>Cancel editing</button><button className="primary-action compact" disabled={saving} type="submit">{saving ? "Saving…" : isPolicy ? "Save draft & review" : "Save & view"}</button></div></div>
      </fieldset>
    </form>}

    {isPolicy && filteredPolicies.length > 0 && <PolicyLibrary policies={filteredPolicies} selectedId={selectedPolicyId} onSelect={openReader} canEdit={canEdit} onEdit={editRecord} onChange={async()=>{setMessage('');return load();}}/>}

    {!isPolicy && !selectedDepartment && <div className="box-department-grid">{departments.map((department) => {
      const count = boxCards.filter((card) => (card.department || "Stickney") === department).length;
      return <button data-test-safe className="content-card box-department-card" type="button" key={department} onClick={() => { setSelectedDepartment(department); setSelectedBoxCardId(""); setSearch(""); }}><span aria-hidden="true">BOX</span><div><strong>{department}</strong><small>{count} box {count === 1 ? "card" : "cards"}</small></div><b aria-hidden="true">›</b></button>;
    })}</div>}

    {!isPolicy && selectedDepartment && <div className="box-card-browser">
      <div className="box-browser-bar"><button data-test-safe className="quiet-button" type="button" onClick={() => { setSelectedDepartment(""); setSelectedBoxCardId(""); setSearch(""); }}>← All departments</button><div><span className="eyebrow">Department</span><strong>{selectedDepartment}</strong></div><span>{departmentCards.length} cards</span></div>
      <div className="policy-library box-card-library">
        <nav className="content-card policy-toc" aria-label={`${selectedDepartment} box cards`}><div className="policy-toc-head"><div><p className="eyebrow">Select a card</p><h2>{selectedDepartment} Box Cards</h2></div><strong>{departmentCards.length}</strong></div><div className="policy-toc-list">{departmentCards.map((item) => <button data-test-safe className={selectedBoxCard?.id === item.id ? "current" : ""} key={item.id} type="button" onClick={() => openReader(item.id)}><span>{item.boxNumber || "—"}</span><strong>{item.title}</strong><small>{item.address || "Response card"}</small></button>)}</div></nav>
        {selectedBoxCard ? <article className="content-card resource-record official-record box-card-viewer"><div className="resource-record-head"><div><span>{selectedDepartment} · Box Card {selectedBoxCard.boxNumber}</span><h2>{selectedBoxCard.title}</h2>{selectedBoxCard.address && <p>{selectedBoxCard.address}</p>}</div><div className="box-card-actions">{canEdit && <button className="primary-action compact" disabled={saving} onClick={() => editRecord(selectedBoxCard)}>Edit Box Card</button>}</div></div><BoxCardSheet card={selectedBoxCard} />{selectedBoxCard.documentUrl && <details className="box-card-source"><summary>Approved source and full-size copy</summary><div className="box-source-actions"><a className="primary-action compact" href={boxCardPageImage(selectedBoxCard)} target="_blank" rel="noreferrer">Open full size</a><a className="quiet-button" href={`${selectedBoxCard.documentUrl}#page=${selectedBoxCard.documentPage || 1}`} target="_blank" rel="noreferrer">Original PDF</a></div></details>}<RecordCredibility audit={{ recordNumber: `BOX-${selectedBoxCard.boxNumber || selectedBoxCard.id.slice(0, 8).toUpperCase()}`, status: selectedBoxCard.status || "Active", createdBy: selectedBoxCard.createdBy, createdAt: selectedBoxCard.createdAt, updatedBy: selectedBoxCard.updatedBy, updatedAt: selectedBoxCard.updatedAt, revisions: selectedBoxCard.revisions }} /></article> : <div className="content-card box-select-prompt"><span aria-hidden="true">BOX</span><div><strong>Select a box card</strong><p>Choose a card from the list to read its response assignments.</p></div></div>}
      </div>
    </div>}

    {!loading && !error && (isPolicy ? filtered.length === 0 : selectedDepartment ? departmentCards.length === 0 : departments.length === 0) && <div className="content-card action-empty-state resource-action-empty"><span aria-hidden="true">⌕</span><div><strong>No matching {isPolicy ? "policies" : "Box Cards"}</strong><p>{search ? "Try another search or clear the current search." : canEdit ? `Add the first ${isPolicy ? "policy" : "Box Card"} to make it available to the department.` : "An administrator has not added any records yet."}</p></div>{search ? <button className="quiet-button" onClick={() => setSearch("")}>Clear Search</button> : canEdit ? <button className="quiet-button" disabled={saving} onClick={() => editRecord(isPolicy ? emptyPolicy : emptyBoxCard)}>Add {isPolicy ? "Policy" : "Box Card"}</button> : null}</div>}
  </section>;
}

export function PoliciesPage() { return <SharedPage type="policy" />; }
export function BoxCardsPage() { return <SharedPage type="boxCard" />; }
