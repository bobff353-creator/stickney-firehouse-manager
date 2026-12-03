import type {ensureDatabase} from '../db/bootstrap';
import {DocumentConflict} from './document-workflow-store';

export const boxCardRevision = "md5(jsonb_build_array(title,address,box_number,access_notes,details,department,document_url,document_page,effective_date,review_date,layout_data)::text)";
const fields = ['title','address','boxNumber','accessNotes','details','department','documentUrl','documentPage','effectiveDate','reviewDate','layoutData'] as const;
const sqlFields = ['title','address','box_number','access_notes','details','department','document_url','document_page','effective_date','review_date','layout_data'];
const selectFields = sqlFields.map((field,index)=>`${field} AS ${fields[index]}`).join(',');
type Database = Awaited<ReturnType<typeof ensureDatabase>>;
export async function saveBoxCard(db:Database,body:Record<string,unknown>,actor:string) {
  const id=typeof body.id==='string'?body.id:'';
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw new Error('Reload the card library before adding or editing a card.');
  const page=Number(body.documentPage??0);
  if(!Number.isSafeInteger(page)||page<0||page>5000)throw new Error('Enter a whole source PDF page number from 0 to 5000.');
  const next=Object.fromEntries(fields.map(field=>[field,field==='documentPage'?page:String(body[field]??(field==='department'?'Stickney':'')).trim()]));
  if(!next.title||String(next.title).length>200||fields.some(field=>String(next[field]).length>75000))throw new Error('Enter a card title and keep each card field under 75000 characters.');
  next.department=next.department||'Stickney';
  const current=await db.prepare(`SELECT ${selectFields},${boxCardRevision} AS revision FROM box_cards WHERE id=?`).bind(id).first<Record<string,unknown>>();
  if(current&&fields.every(field=>current[field]===next[field]))return id;
  const expected=typeof body.revision==='string'?body.revision:'';
  if((current&&current.revision!==expected)||(!current&&expected))throw new DocumentConflict('This Box Card changed or was removed. Your edits are kept. Reload and review the latest saved card before saving.');
  const values=fields.map(field=>next[field] as string|number);
  const change=current
    ? db.prepare(`UPDATE box_cards SET ${sqlFields.map(field=>`${field}=?`).join(',')},updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND ${boxCardRevision}=?`).bind(...values,actor,id,expected)
    : db.prepare(`INSERT INTO box_cards(id,${sqlFields.join(',')},created_by,updated_by,updated_at) VALUES(?,${fields.map(()=>'?').join(',')},?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO NOTHING`).bind(id,...values,actor,actor);
  const auditId=crypto.randomUUID();
  const backup=db.prepare("INSERT INTO system_meta(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)").bind(`record-backup:boxCard:${auditId}`,JSON.stringify({id,before:current,after:next}));
  const audit=db.prepare("INSERT INTO record_revisions(id,record_type,record_id,revision_number,action,summary,actor) SELECT ?,'boxCard',?,COALESCE(MAX(revision_number),0)+1,?,?,? FROM record_revisions WHERE record_type='boxCard' AND record_id=?").bind(auditId,id,current?'Updated':'Created',`Box Card ${current?'updated':'created'}. Original content preserved with revision ${auditId}.`,actor,id);
  try{await db.batch([change.expectChanges(1),backup,audit]);}
  catch(error){if(error instanceof Error&&error.message.includes('SAVE_CONFLICT'))throw new DocumentConflict('This Box Card changed while saving. Reload and review the latest saved card.');throw error;}
  return id;
}
