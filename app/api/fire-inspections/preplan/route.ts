import {requireNativeInspectionAccess,assertNativeAssignedCase,NativeInspectionAccessError} from '../../../fire-inspections/access-context';
import {createHash} from 'node:crypto';
import type {Observation} from '../../../arrival/lib/observations';
import { hasPermission } from '../../../server-permissions';
import { inspectionBoundary, inspectionJson, decodeInspection, inspectionColumns, type StoredInspection } from '../../../fire-inspections/server';
import { observationFields } from '../../../fire-inspections/field-workflow';

export async function POST(request: Request) {
  const denied =await inspectionBoundary(request, true); if (denied) return denied;
  try {
    const context=await requireNativeInspectionAccess(request,'properties.write');
    const {departmentId:department,email:actor,db}=context;
    if(request.headers.get('origin')!==new URL(request.url).origin||!await hasPermission(request,db,'field_preplans.view'))return inspectionJson({error:'Open the department portal with preplan access.'},403);
    if (!await hasPermission(request,db,'field_preplans.edit')) return inspectionJson({error:'Preplan editing permission is required.'},403);
    const raw=await request.text(); if(raw.length>12000)return inspectionJson({error:'The review is too large.'},413);
    const body=JSON.parse(raw);
    if(body.mode!==undefined&&body.mode!=='review'&&body.mode!=='apply')return inspectionJson({error:'Choose a preplan review action.'},400);
    const review=body.mode==='review';
    const row=await db.prepare(`SELECT ${inspectionColumns} FROM fire_inspection_pilot_records WHERE department_id=? AND id=?`).bind(department,String(body.recordId||'')).first<StoredInspection>();
    if(!row)return inspectionJson({error:'This inspection is not available.'},404);
    const record=decodeInspection(row);assertNativeAssignedCase(context,record.data);
    if(record.version!==body.version)return inspectionJson({error:'The inspection changed. Reload and review its latest observations.'},409);
    if(record.archived||record.kind!=='inspection'||!record.data.propertyId||record.data.test)return inspectionJson({error:'Choose an active, linked department inspection. Test inspections cannot change operational preplans.'},400);
    // A review-only request must also fail closed on older servers that only know direct updates.
    const selected=review?body.reviewFields:body.fields;
    const keys=Array.isArray(selected)?[...new Set(selected)] as (keyof typeof observationFields)[]:[];
    if(!keys.length||keys.some(key=>typeof key!=='string'||!Object.hasOwn(observationFields,key)||!record.data.preplanObservations[key]?.trim()))return inspectionJson({error:'Choose recorded observations to apply.'},400);
    const fields={accessInfo:'access_info',knoxBox:'knox_box',fdc:'fdc',alarmSystem:'alarm_system',sprinklerSystem:'sprinkler_system'};
    const key=(review?'review:':'')+`inspection-preplan:${department}:${record.id}:${record.version}:${keys.slice().sort().join(',')}`;
    const prior=await db.prepare('SELECT value FROM system_meta WHERE key=?').bind(key).first<{value:string}>();
    if(prior)return inspectionJson({saved:true,receipt:JSON.parse(prior.value),replayed:true});
    const plan=await db.prepare('SELECT id,address,publication_status publicationStatus,updated_at updatedAt,access_info accessInfo,knox_box knoxBox,fdc,alarm_system alarmSystem,sprinkler_system sprinklerSystem FROM field_preplans WHERE id=?').bind(record.data.propertyId).first<{id:string;address:string;publicationStatus:string;updatedAt:string}&Record<keyof typeof observationFields,string>>();
    if(!plan||plan.publicationStatus==='archived')return inspectionJson({error:'The linked department preplan is unavailable.'},404);
    if(typeof body.expectedUpdatedAt!=='string'||!body.expectedUpdatedAt||body.expectedUpdatedAt!==plan.updatedAt)return inspectionJson({error:'The preplan changed. Refresh the property and review its current values before applying these observations.'},409);
    // Legacy writers timestamp to the second. Compare selected values too, so two edits
    // within that second cannot silently replace each other.
    if(!body.expectedValues||keys.some(k=>typeof body.expectedValues[k]!=='string'||body.expectedValues[k]!==String(plan[k]??'')))return inspectionJson({error:'A selected preplan field changed. Refresh the property and compare its current values.'},409);
    // The portal adapter selects the verified department schema. These notes use
    // the same store as the separate Maps & Preplans observation review queue.
    if(review){
      if(!/^[a-zA-Z0-9-]{1,100}$/.test(plan.id))return inspectionJson({error:'This property needs a supported preplan link before review.'},409);
      const at=new Date().toISOString();
      const statements=[];
      for(const field of keys){
        const id='inspection-'+createHash('sha256').update(JSON.stringify([department,plan.id,record.id,record.version,field])).digest('hex');
        const note:Observation={id,planId:plan.id,address:plan.address,priority:'note',state:'unreviewed',revision:1,createdAt:at,updatedAt:at,reviewNote:'',hasPhoto:false,photoType:null,photoName:null,
          text:['Inspection observation for review',record.data.actualDate||'Visit date unavailable',observationFields[field],record.data.preplanObservations[field]].join(' · ')};
        statements.push(db.prepare("INSERT INTO arrival_preplan_records(kind,id,parent_id,revision,payload,created_by,updated_at) VALUES('observation',?,?,1,?,?,?) ON CONFLICT(kind,id) DO NOTHING").bind(id,plan.id,JSON.stringify(note),actor,at));
      }
      const receipt={recordId:record.id,version:record.version,propertyId:plan.id,fields:keys,actor,queuedAt:at,mode:'review'};
      // Insert the receipt only while both source versions still match. A conflict rolls back the notes.
      statements.push(db.prepare(`INSERT INTO system_meta(key,value,updated_at)
        SELECT ?,?,CURRENT_TIMESTAMP FROM field_preplans p JOIN fire_inspection_pilot_records r ON r.department_id=? AND r.id=?
        WHERE p.id=? AND p.updated_at=? AND p.publication_status<>'archived' AND r.version=? AND r.archived=0
        AND ${keys.map(k=>`COALESCE(p.${fields[k]},'')=?`).join(' AND ')}
        FOR UPDATE OF p,r`).bind(key,JSON.stringify(receipt),department,record.id,plan.id,plan.updatedAt,record.version,...keys.map(k=>body.expectedValues[k])).expectChanges(1));
      await db.batch(statements);
      return inspectionJson({saved:true,receipt});
    }
    if(await db.prepare("SELECT id FROM arrival_preplan_records WHERE kind='plan' AND id=?").bind(plan.id).first()){
      return inspectionJson({error:'This building has a separate preplan copy. Use Send to preplan review so the working copy and published brief stay intact.'},409);
    }
    const receipt={recordId:record.id,version:record.version,propertyId:plan.id,fields:keys,actor,appliedAt:new Date().toISOString(),previous:Object.fromEntries(keys.map(k=>[k,plan[k]])),applied:Object.fromEntries(keys.map(k=>[k,record.data.preplanObservations[k]]))};
    await db.batch([
      // Guard both source inspection and destination, in the same transaction as the receipt.
      db.prepare('UPDATE fire_inspection_pilot_records SET version=version WHERE department_id=? AND id=? AND version=? AND archived=0').bind(department,record.id,record.version).expectChanges(1),
      db.prepare(`UPDATE field_preplans SET ${keys.map(k=>`${fields[k]}=?`).join(',')},updated_by=?,updated_at=? WHERE id=? AND updated_at=? AND publication_status<>'archived' AND NOT EXISTS (SELECT 1 FROM arrival_preplan_records WHERE kind='plan' AND id=field_preplans.id) AND ${keys.map(k=>`COALESCE(${fields[k]},'')=?`).join(' AND ')}`).bind(...keys.map(k=>record.data.preplanObservations[k]),actor,receipt.appliedAt,plan.id,body.expectedUpdatedAt,...keys.map(k=>body.expectedValues[k])).expectChanges(1),
      db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)').bind(key,JSON.stringify(receipt)).expectChanges(1),
    ]);
    return inspectionJson({saved:true,receipt});
  }catch(error){if(error instanceof NativeInspectionAccessError)return inspectionJson({error:error.message,code:error.code},error.status);const message=error instanceof Error?error.message:'';
    if(/SAVE_CONFLICT|duplicate key/.test(message))return inspectionJson({error:'Another save arrived first. Refresh and review again; no partial update was applied.'},409);
    if(/Portal database|Portal transaction|fetch|bootstrap/.test(message))return inspectionJson({error:'The preplan update was not confirmed. Retry this same review.'},503);
    return inspectionJson({error:'Check the selected observations and retry.'},400);
  }
}
