'use client';
import {useId,useRef,useState} from 'react';
import {humanLabel,type Json} from './model';
import {matchesChoice} from './report-tools';

type Props={options:Json[];selected:Json[];label:string;onApply:(items:Json[])=>void};

export function SelectionDialog({options,selected,label,onApply}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const title=useId();
  const [pending,setPending]=useState<Json[]>([]);
  const [query,setQuery]=useState('');
  const [selectedOnly,setSelectedOnly]=useState(false);
  const visible=(selectedOnly?pending:options).filter(v=>matchesChoice(String(v),query));
  const changed=selected.length!==pending.length||selected.some(value=>!pending.includes(value));

  function open(){
    setPending([...selected]);
    setQuery('');
    setSelectedOnly(false);
    dialog.current?.showModal();
    dialog.current?.querySelector('input')?.focus();
  }
  return <div className="nr-multi">
    <button type="button" aria-haspopup="dialog" onClick={open}>Choose {label.toLowerCase()} · {selected.length} selected</button>
    {selected.length>0&&<ul>{selected.map((v,i)=><li key={i}>{humanLabel(String(v))}</li>)}</ul>}
    <dialog className="nr-select-dialog" aria-labelledby={title} ref={dialog}>
      <header>
        <p className="nr-eyebrow">REPORT CHOICES</p>
        <h3 id={title}>{label}</h3>
        <label>Find {label.toLowerCase()}<input type="search" placeholder="Search words or codes" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="nr-dialog-filters">
          <button type="button" aria-pressed={!selectedOnly} onClick={()=>setSelectedOnly(false)}>All ({options.length})</button>
          <button type="button" aria-pressed={selectedOnly} onClick={()=>{setSelectedOnly(true);setQuery('');}}>Selected ({pending.length})</button>
          {query&&<button type="button" onClick={()=>setQuery('')}>Clear search</button>}
        </div>
      </header>
      <div className="nr-dialog-list" key={query+'-'+selectedOnly}>
        {visible.map(v=>{
          const parts=String(v).split('||');
          const checked=pending.includes(v);
          return <label className="nr-check" key={String(v)}>
            <input type="checkbox" checked={checked} onChange={()=>setPending(checked?pending.filter(x=>x!==v):[...pending,v])}/>
            <span><strong>{humanLabel(parts.at(-1)!)}</strong>
              {parts.length>1&&<small>{parts.slice(0,-1).map(humanLabel).join(' / ')}</small>}
            </span>
          </label>;
        })}
        {!visible.length&&<p>{selectedOnly&&!query?'No choices selected.':'No matches. Try a shorter search.'}</p>}
      </div>
      <footer>
        <small role="status">{pending.length} selected · {visible.length} shown</small>
        <button type="button" onClick={()=>dialog.current?.close()}>Cancel</button>
        <button type="button" className="nr-primary" onClick={()=>{dialog.current?.close();if(changed)onApply(pending);}}>Apply to draft</button>
      </footer>
    </dialog>
  </div>;
}
