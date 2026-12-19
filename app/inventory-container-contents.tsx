"use client";
import { useEffect, useRef, useState } from 'react';
import {equipmentGroups, equipmentGroupLabel} from './inventory-equipment-groups';
import ItemCheckFields from './inventory-item-check-fields';
import { checkEntryOptions, type ItemCheckField } from './inventory-drug-model';
import { useUnsavedWork } from './use-unsaved-work';
import { containerEquipmentPage, containerText as text, type ContainerRow as Row } from './inventory-container-picker';
import { batches, isSupply, kitPouches, kitStatus, main, type Pouch } from './inventory-kit-model';
import {stockExpiryDays} from './inventory-check-flow';

type Props = { container: Row; equipment: Row[]; busy: boolean; onAction: (name: string, payload: Record<string, unknown>) => Promise<boolean>; message: string; onRefresh: () => Promise<boolean>; onDraftChange?: (dirty: boolean) => void; detailsDirty?:boolean };
type Draft = ReturnType<typeof itemDraft>;
function itemDraft(pouchId:string, supply:boolean, item?:Row) {
  const saved = item || {};
  const lots = batches(saved);
  return {item, supply, pouchId, group:text(saved,"equipment_group"), name:text(saved,'name'), needed:text(saved,'quantity_required')||'1',
    expires:text(saved,'expiration_date'), mode:text(saved,'response_type')||(supply?'quantity':'pass_fail'),
    fields:(Array.isArray(saved.check_fields)?saved.check_fields:[]) as ItemCheckField[],
    lots:lots.length?lots.map(b=>({count:String(b.quantity),date:b.date})):[{count:'',date:text(saved,'expiration_date')}],
    attempt:crypto.randomUUID()};
}
function BatchInfo({item}:{item:Row}) {
  const status=kitStatus(item);
  return <>
    {item.equipment_group && <small>{equipmentGroupLabel(item.equipment_group)}</small>}
    <span>{isSupply(item) && <>On hand <b>{status.onHand??'Unknown'}</b> · </>}Needed <b>{text(item,'quantity_required')||1}</b></span>
    {batches(item).map(({date,quantity},i)=>{
      const days=stockExpiryDays(date);
      return <small key={i}>{quantity} · {date ? (days!==null && days<0?'Expired ':days===0?'Expires today · ':'Expires ')+date.slice(5,7)+'/'+date.slice(8)+'/'+date.slice(0,4):'No expiration entered'}</small>;
    })}
    {!batches(item).length && item.expiration_date && <small>Expiration · {text(item,'expiration_date')}</small>}
    {status.warnings.length>0 && <strong className="kit-warning">{status.warnings.join(' · ')}</strong>}
  </>;
}
export default function InventoryContainerContents({ container, equipment, busy, onAction, message, onRefresh, onDraftChange, detailsDirty }: Props) {
  const [draft,setDraft]=useState<Draft|null>(null);
  const [pouch,setPouch]=useState<{id:string;name:string;version:Row[string];adding:boolean}|null>(null);
  const [locked,setLocked]=useState(false);
  const [finder,setFinder]=useState<Pouch|null>(null);
  const [confirmation,setConfirmation]=useState<{item:Row;operation:'add'|'remove'|'delete'}|null>(null);
  const [query,setQuery] = useState(''), [scope,setScope] = useState<'compartment'|'rig'>('compartment'), [grouping,setGrouping] = useState<'all'|'loose'|'grouped'>('all'), [page,setPage] = useState(1);
  const [filter,setFilter]=useState(''),[error,setError]=useState('');
  const [expanded,setExpanded]=useState<string[]>(()=>kitPouches(container).length?[]:[main.id]);
  const top=useRef<HTMLDivElement>(null),searchInput=useRef<HTMLInputElement>(null);
  const dirty=Boolean(draft||pouch);
  useUnsavedWork(dirty,busy);
  useEffect(()=>onDraftChange?.(dirty),[dirty,onDraftChange]);
  const children=equipment.filter(i=>i.parent_equipment_id===container.id&&!i.retired_at);
  const pouches=[main,...kitPouches(container)];
  const findPouch=(id:unknown)=>pouches.find(p=>p.id===id)||main;
  const parentName=(item:Row)=>text(equipment.find(e=>e.id===item.parent_equipment_id)||{},'name')||'another container';
  const picker=finder ? containerEquipmentPage(equipment,container,{query,scope,grouping,page}):null;
  const reveal=()=>window.requestAnimationFrame(()=>{
    top.current?.scrollIntoView({block:'start'});
    top.current?.querySelector<HTMLElement>('input:not(:disabled), [autofocus]')?.focus({preventScroll:true});
  });
  function reset(id?:string){
    setDraft(null);setPouch(null);setFinder(null);setConfirmation(null);setLocked(false);setError('');
    if(id!==undefined){
      setFilter('');setExpanded([id]);
      window.requestAnimationFrame(()=>top.current?.querySelector<HTMLElement>('[data-pouch="'+id+'"]')?.scrollIntoView({block:'start'}));
    }
  }
  async function savePouch(remove=false) {
    if(!pouch)return;
    if(remove&&!window.confirm('Remove the empty compartment “'+pouch.name+'”?'))return;
    const saved=await onAction('kit-pouch',{action:'kit_pouch',containerId:container.id,pouchId:pouch.id,
      name:pouch.name,expectedUpdatedAt:pouch.version,operation:remove?'remove':pouch.adding?'add':'rename'});
    if(saved)reset(remove?'':pouch.id);
  }
  async function manage(item:Row,operation:'add'|'remove'|'delete'){
    const target=finder?.id||'';
    const saved=await onAction('container-item',{action:operation==='delete'?'delete_equipment':'manage_container_item',
      containerId:container.id,equipmentId:item.id,operation,pouchId:target||null,expectedUpdatedAt:item.updated_at??null,confirmed:operation==='delete'});
    if(saved)reset(operation==='add'?target:text(item,'kit_pouch_id'));
  }
  async function saveItem(){
    if(!draft)return;
    const {item,supply,needed,mode,fields,lots,pouchId,name,expires,attempt}=draft;
    if(!locked && top.current?.querySelector('input:invalid')){setError('Check the quantities and enter complete dates.');return;}
    if(pouchId && !pouches.some(p=>p.id===pouchId)){setError('This compartment was removed. Choose another one.');return;}
    if(!name.trim()||!/^\d+$/.test(needed)||Number(needed)<1||Number(needed)>9999999||
       (mode!=='pass_fail'&&Number(needed)>100)){
      setError('Enter a name and a whole quantity needed of at least 1. Checks with readings or counts support up to 100.');return;
    }
    if(supply&&lots.some(b=>!/^\d{1,7}$/.test(b.count))){setError('Enter a whole quantity on hand for each batch. Enter 0 if empty.');return;}
    setError('');
    const data={name,equipmentGroup:draft.group,quantityRequired:Number(needed),responseType:mode,requiredFields:fields,pouchId:pouchId||null,
      ...(supply?{batches:lots.map(b=>({date:b.date,quantity:Number(b.count)}))}:{expirationDate:expires})};
    if(!item)setLocked(true);
    const saved=item?await onAction('container-item',{...data,action:'manage_container_item',containerId:container.id,equipmentId:item.id,
      operation:'edit',expectedUpdatedAt:item.updated_at??null}):
      await onAction('create-container-item',{...data,action:'create_equipment',createAttemptId:attempt,compartmentId:container.compartment_id,
        parentEquipmentId:container.id,itemType:supply?'consumable':'individual',equipmentCategory:'equipment',checkTypes:container.check_types||['inventory']});
    if(saved)reset(pouchId);
    else if(!item)setError('Save was not confirmed. Retry these details to check the same request, or refresh and review before starting over.');
  }
  const change=(patch:Partial<Draft>)=>{if(draft)setDraft({...draft,...patch})};
  const blocked=busy||locked;
  const term=filter.trim().toLowerCase();
  const groups=pouches.map(p=>{
    const all=children.filter(i=>findPouch(i.kit_pouch_id).id===p.id);
    const items=all.filter(i=>[p.name,i.name,i.barcode,i.serial_number,equipmentGroupLabel(i.equipment_group)].join(' ').toLowerCase().includes(term))
      .sort((a,b)=>text(a,'name').localeCompare(text(b,'name')));
    return {p,all,items};
  }).filter(({p,items})=>!term||items.length||p.name.toLowerCase().includes(term));
  return <section className="inventory-container-contents" aria-label="Items inside this container" onKeyDown={e=>{if(e.key==='Enter'&&(e.target as HTMLElement).tagName==='INPUT')e.preventDefault()}}>
    <div ref={top} className="kit-top">
    {message&&!dirty&&!confirmation&&!finder&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
    {dirty&&<button className="kit-back" type="button" disabled={busy} onClick={async()=>{
      if(!window.confirm(locked?'This may already have saved. Refresh and discard the local draft?':'Discard this draft and return to contents?'))return;
      if(!locked||await onRefresh())reset();
    }}>‹ Back to contents</button>}
    {confirmation?<div className="container-item-confirmation" role="alertdialog" aria-labelledby="container-confirm-title">
      <h4 id="container-confirm-title">{confirmation.operation==='delete'?'Delete':confirmation.operation==='remove'?'Remove':'Move'} {text(confirmation.item,'name')}?</h4>
      <p>{confirmation.operation==='delete'?'Remove from active inventory and retain service and inspection history.':confirmation.operation==='remove'?'Keep this item on the rig, outside the kit.':`Move the existing record from ${parentName(confirmation.item)} to ${text(container,'name')} › ${finder?.name}?`}</p>
      <button type="button" disabled={busy} onClick={()=>void manage(confirmation.item,confirmation.operation)}>Confirm {confirmation.operation==='add'?'move':confirmation.operation}</button>
      <button type="button" autoFocus disabled={busy} onClick={()=>setConfirmation(null)}>Cancel</button>
    </div>:pouch?<div className="kit-stack">
      <h4>{pouch.adding?'Add compartment':'Edit compartment'}</h4>
      <label>Compartment name<input value={pouch.name} maxLength={80} placeholder="Example: Inside lid" disabled={busy} onChange={e=>setPouch({...pouch,name:e.target.value})}/></label>
      <div className="container-mode-actions">
        <button type="button" className="kit-primary" disabled={busy||!pouch.name.trim()||pouches.some(p=>p.id!==pouch.id&&p.name.toLowerCase()===pouch.name.trim().toLowerCase())} onClick={()=>void savePouch()}>Save compartment</button>
        <button type="button" disabled={busy} onClick={()=>reset()}>Cancel</button>
        {!pouch.adding&&!children.some(i=>i.kit_pouch_id===pouch.id)&&<button type="button" disabled={busy} onClick={()=>void savePouch(true)}>Remove empty compartment</button>}
      </div>
      {pouches.some(p=>p.id!==pouch.id&&p.name.toLowerCase()===pouch.name.trim().toLowerCase())&&<p role="alert">This compartment name is already in use.</p>}
    </div>:draft?<div className="kit-stack">
      <h4>{draft.item?'Edit':'Add'} {draft.supply?'supply':'equipment'}</h4>
      <div className="kit-grid">
        <label>{draft.supply?'Supply':'Equipment'} name<input placeholder={draft.supply?"Example: Gauze pads":"Example: 1¾-inch fog nozzle"} disabled={blocked} value={draft.name} maxLength={180} onChange={e=>change({name:e.target.value})}/></label>
        <label>Equipment group<select value={draft.group} disabled={blocked} onChange={e=>change({group:e.target.value})}>
          <option value="">Unassigned</option>{equipmentGroups.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Compartment inside {text(container,'name')}<select disabled={blocked} value={draft.pouchId} onChange={e=>change({pouchId:e.target.value})}>{draft.pouchId&&!pouches.some(p=>p.id===draft.pouchId)&&<option value={draft.pouchId}>Removed · choose another</option>}{pouches.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
        <label>Quantity needed<input disabled={blocked} value={draft.needed} type="number" inputMode="numeric" min={1} onChange={e=>change({needed:e.target.value})}/></label>
        {!draft.supply&&<label>Expiration date (optional)<input type="date" disabled={blocked} value={draft.expires} onChange={e=>change({expires:e.target.value,...(e.target.value&&draft.mode!=='medication'?{mode:'equipment_readings',fields:[...new Set<ItemCheckField>([...draft.fields,'expiration_date'])]}:{})})}/></label>}
      </div>
      {draft.supply?<div className="kit-stack">
        {draft.lots.map((b,index)=><div className="kit-grid kit-batch" key={index}>
          <label>Quantity on hand<input type="number" min="0" inputMode="numeric" value={b.count} disabled={blocked} onChange={e=>change({lots:draft.lots.map((v,i)=>i===index?{...v,count:e.target.value}:v)})}/></label>
          <label>Expiration date<input type="date" value={b.date} disabled={blocked} onChange={e=>change({lots:draft.lots.map((v,i)=>i===index?{...v,date:e.target.value}:v)})}/></label>
          {draft.lots.length>1&&<button type="button" disabled={blocked} onClick={()=>change({lots:draft.lots.filter((_,i)=>i!==index)})}>Remove batch {index+1}</button>}
        </div>)}
        <button type="button" disabled={blocked||draft.lots.length>=100} onClick={()=>change({lots:[...draft.lots,{count:'',date:''}]})}>Add another expiration date</button>
        <p>Count each batch once. Leave the date blank for supplies without an expiration. Alerts appear in Groups &amp; work for active EMS groups 30 days before expiration.</p>
      </div>:draft.item&&<button type="button" disabled={blocked} onClick={()=>change({supply:true,lots:[{count:'',date:draft.expires}]})}>Track as a supply</button>}
      <details className="kit-checks"><summary>Crew check · {checkEntryOptions.find(([key])=>key===draft.mode)?.[1]}</summary>
        <label>Required check entry<select value={draft.mode} disabled={blocked} onChange={e=>change({mode:e.target.value,fields:e.target.value==='equipment_readings'?draft.fields:[]})}>{checkEntryOptions.filter(([key])=>['pass_fail','quantity','medication','equipment_readings',draft.mode].includes(key)).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        <ItemCheckFields fields={draft.fields} disabled={blocked} onChange={fields=>change({fields,mode:'equipment_readings'})}/>
        <p>Applies to future checks. Saved checks keep their original results.</p>
      </details>
      <div className="container-mode-actions">
        <button className="kit-primary" type="button" disabled={busy} onClick={()=>void saveItem()}>{locked&&!busy?'Retry save':draft.item?'Save changes':draft.supply?'Save supply':'Save equipment'}</button>
        <button type="button" disabled={busy} onClick={async()=>{if(locked&&(!window.confirm('The request may have saved. Refresh and discard only this local draft?')||!await onRefresh()))return;reset()}}>Cancel</button>
      </div>
    </div>:    picker && finder ? <section className="container-equipment-finder" aria-label="Equipment available to add">
      <h4>Add to {finder.name}</h4><button type="button" disabled={busy} onClick={()=>reset()}>Back to contents</button><p>These items are outside this container. Adding one moves its existing inventory record here.</p>
      <div className="container-finder-filters">
        <label>Find equipment<input ref={searchInput} type="search" value={query} placeholder="Name, barcode, model or bag" onChange={event=>{setQuery(event.target.value);setPage(1);}}/></label>
        <label>Look in<select value={scope} onChange={event=>{setScope(event.target.value as typeof scope);setPage(1);}}><option value="compartment">This compartment</option><option value="rig">All locations on this rig</option></select></label>
        <label>Current grouping<select value={grouping} onChange={event=>{setGrouping(event.target.value as typeof grouping);setPage(1);}}><option value="all">All eligible equipment</option><option value="loose">Not inside another container</option><option value="grouped">Inside another bag, kit or box</option></select></label>
      </div>
      <p role="status">{picker.total} matching items · Page {picker.page} of {picker.pages}</p>
      <ul className="container-candidate-list">{picker.rows.map(item=><li key={text(item,'id')}>
        <div><strong>{text(item,'name')} · Qty {text(item,'quantity_required')||'1'}</strong><p>{text(item,'compartment_label')||'Location not assigned'} · {item.parent_equipment_id?`Inside ${parentName(item)}`:'Not in a container'}</p>{(item.barcode||item.serial_number)&&<small>{item.barcode?`Barcode: ${text(item,'barcode')}`:`Serial: ${text(item,'serial_number')}`}</small>}</div>
        {item.compartment_id===container.compartment_id?<button type="button" disabled={busy} aria-label={`Add ${text(item,'name')} to ${text(container,'name')}`} onClick={()=>{if(item.parent_equipment_id)setConfirmation({item,operation:'add'});else void manage(item,'add');}}>{item.parent_equipment_id?'Review move here':'Add to this container'}</button>:<p>In another compartment. Change its saved location in Inventory before adding it here.</p>}
      </li>)}</ul>
      {!picker.total&&<p>No equipment available to add matches this search. Try All locations on this rig or clear the search. Registered air equipment and bags/kits are managed separately.</p>}
      {picker.pages>1&&<nav className="container-pages" aria-label="Equipment search pages"><button type="button" disabled={busy||picker.page===1} onClick={()=>setPage(picker.page-1)}>Previous equipment</button><span>{picker.page} / {picker.pages}</span><button type="button" disabled={busy||picker.page===picker.pages} onClick={()=>setPage(picker.page+1)}>Next equipment</button></nav>}</section>:<>
      <div className="kit-heading"><div><h4>Compartments</h4><span>{text(container,'compartment_label')||'Saved location'} · {children.length} {children.length===1?'item':'items'}</span></div>
        <button className="kit-primary" type="button" disabled={busy||detailsDirty} onClick={()=>{setPouch({id:crypto.randomUUID(),name:'',version:container.updated_at??null,adding:true});reveal()}}>Add compartment</button>
      </div>
      {detailsDirty&&<p>Save container details before changing compartments.</p>}
      <p>Use a compartment for each pocket or tray. Add reusable tools under Equipment and track batches and expiration dates under Supplies.</p>
      <div className="kit-tools">
        <label>Find contents<input type="search" value={filter} placeholder="Name, group, location or barcode" onChange={e=>setFilter(e.target.value)}/></label>
        {pouches.length>1&&!term&&<button type="button" onClick={()=>setExpanded(pouches.every(p=>expanded.includes(p.id))?[]:pouches.map(p=>p.id))}>{pouches.every(p=>expanded.includes(p.id))?'Collapse all':'Expand all'}</button>}
        <button type="button" disabled={busy} onClick={()=>void onRefresh()}>Refresh</button>
      </div>
      {!groups.length&&<p role="status">No matches. Clear the search to see all compartments.</p>}
      {groups.map(({p,all,items})=>{
        const open=Boolean(term)||expanded.includes(p.id);
        const warnings=all.filter(i=>kitStatus(i).warnings.length);
        return <div className="kit-pocket" key={p.id} data-pouch={p.id}>
          <button type="button" className="kit-toggle" aria-expanded={open} disabled={!!term} onClick={()=>setExpanded(open?expanded.filter(id=>id!==p.id):[...expanded,p.id])}>
            <span>{p.name} · {all.length} {all.length===1?'item':'items'}</span>{warnings.length>0&&<span className="kit-warning">{warnings.length} {warnings.length===1?'needs':'need'} attention</span>}<span aria-hidden>{open?'−':'+'}</span>
          </button>
          {open&&<div className="kit-body">
            {p.id&&<button type="button" className="kit-rename" disabled={busy||detailsDirty} onClick={()=>{setPouch({...p,adding:false,version:container.updated_at??null});reveal()}}>Edit compartment</button>}
            {[false,true].map(supply=>{
              const rows=items.filter(i=>isSupply(i)===supply);
              return <section className="kit-category" key={String(supply)}>
                <div className="kit-heading"><h4>{supply?'Supplies':'Equipment'} ({rows.length})</h4>
                  <button type="button" disabled={busy} onClick={()=>{setDraft(itemDraft(p.id,supply));reveal()}}>{supply?'Add supply':'Add equipment'}</button>
                </div>
                {!rows.length&&<p>{term?'No matching items.':supply?'Track counts and expiration dates.':'Add reusable tools and devices.'}</p>}
                {rows.map(item=><article className="kit-line" key={text(item,'id')}>
                  <div><strong>{text(item,'name')}</strong><BatchInfo item={item}/>
                    <small>{checkEntryOptions.find(([key])=>key===item.response_type)?.[1]||'Pass / fail'}{Array.isArray(item.check_fields)&&item.check_fields.length?' · '+item.check_fields.join(', ').replaceAll('_',' '):''}</small>
                  </div>
                  {item.scba_asset_kind?<span>Manage in Air Packs &amp; Bottles</span>:<div className="kit-actions">
                    <button type="button" disabled={busy} aria-label={'Edit '+text(item,'name')} onClick={()=>{setDraft(itemDraft(p.id,supply,item));reveal()}}>Edit / move</button>
                    <details><summary>More</summary>
                      <button type="button" disabled={busy} onClick={()=>{setConfirmation({item,operation:'remove'});reveal()}}>Remove from container</button>
                      <button type="button" disabled={busy} onClick={()=>{setConfirmation({item,operation:'delete'});reveal()}}>Delete item</button>
                    </details></div>}
                </article>)}
              </section>
            })}
            <button type="button" disabled={busy} onClick={()=>{setQuery('');setPage(1);setFinder(p);reveal()}}>Add existing equipment or supply</button>
          </div>}
        </div>
      })}
    </>}
    </div>
  </section>;
}
