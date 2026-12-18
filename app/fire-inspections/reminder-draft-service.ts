import {createHash} from 'node:crypto';
import {emptyInspection,type InspectionRecord} from './model';
import {inspectionColumns,decodeInspection,type InspectionDb,type StoredInspection} from './server';
import {profileKey,type PropertyProfile} from './property-profiles';
import {inspectionReminders} from './reminders';
import {correctionClosesFinding,type CorrectionCase,type ReportAction} from './case-workflow';
import {reportIssuanceVoids} from './report-issuance';
import {defaultReminderDraftPolicy,normalizeReminderDraftPolicy,reminderLocalClock,reminderDateEligible,draftRecipients,reminderDraftWording,type ReminderDraftPolicy,type InspectionReminderDraft,type ReminderFindingSource} from './reminder-drafts';

export type ReminderEngineContext={db:InspectionDb;departmentId:string;actor:string;background:boolean};
type Meta={key:string;value:string};
type Counts={scanned:number;due:number;created:number;duplicates:number;noContact:number;optOut:number;notDue:number;unavailable:number};
type Run={id:string;date:string;mode:'cron'|'manual';state:'pending'|'running'|'complete'|'retryable';cursor:string;policyRevision:number;startedBy:string;startedAt:string;updatedAt:string;leaseToken:string;leaseUntil:number;error:string};
type Scan={token:string;inspectionId:string;counts:Counts;reason:string;at:string};
const now=()=>new Date().toISOString(),sha=(value:string)=>createHash('sha256').update(value).digest('hex'),prefix=(c:ReminderEngineContext,kind:string)=>'inspection-reminder-'+kind+':'+c.departmentId+':',key=(c:ReminderEngineContext,kind:string,id:string)=>prefix(c,kind)+id;
const json=(value:unknown)=>JSON.stringify(value),hex=(value:string)=>Buffer.from(value,'utf8').toString('hex'),sqlJson="convert_from(decode(?,'hex'),'UTF8')";
const counts=():Counts=>({scanned:0,due:0,created:0,duplicates:0,noContact:0,optOut:0,notDue:0,unavailable:0});
export class ReminderDraftError extends Error{constructor(message:string,public status=422,public code='REMINDER_REVIEW'){super(message);}}
const fail=(message:string,status=422,code='REMINDER_REVIEW')=>new ReminderDraftError(message,status,code);
const validId=(value:unknown)=>{if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value))throw fail('Use the original reminder request identifier.',400);return value;};
async function meta(c:ReminderEngineContext,recordKey:string){return c.db.prepare('SELECT key,value FROM system_meta WHERE key=?').bind(recordKey).first<Meta>();}
export async function loadReminderDraftPolicy(c:ReminderEngineContext){const row=await meta(c,key(c,'policy','current'));if(!row)return{policy:defaultReminderDraftPolicy(),raw:null};try{const policy=JSON.parse(row.value) as ReminderDraftPolicy;if(policy.id!=='inspection-reminder-policy'||policy.version!==1||policy.draftOnly!==true||!Number.isSafeInteger(policy.revision)||policy.revision<0)throw Error();normalizeReminderDraftPolicy({...policy,needsReview:false,recoveryHold:false},policy.revision,policy.updatedBy??'policy-check',policy.updatedAt??now());return {policy,raw:row.value};}catch{throw fail('The reminder policy needs recovery review. No reminder draft was prepared.',409,'REMINDER_POLICY_INVALID');}}
async function held(c:ReminderEngineContext){return c.db.prepare("SELECT id FROM fire_inspection_backup_jobs WHERE department_id=? AND kind='restore' AND state IN ('applying','complete') AND summary::jsonb->>'deliveryHeld'='true' LIMIT 1").bind(c.departmentId).first<{id:string}>();}
async function currentRun(c:ReminderEngineContext,id:string){const row=await meta(c,key(c,'run',validId(id)));if(!row)throw fail('The reminder run is unavailable in this department.',404);return {row,run:JSON.parse(row.value) as Run};}

export async function saveReminderDraftPolicy(c:ReminderEngineContext,input:Record<string,unknown>){
 const requestId=validId(input.requestId),revision=input.baseRevision;if(!Number.isInteger(revision)||Number(revision)<0)throw fail('Refresh the current reminder policy before saving.',400);
 const requestHash=sha(json({revision,policy:input.policy})),receiptKey=key(c,'audit','policy-'+requestId),receipt=await meta(c,receiptKey);
 if(receipt){const saved=JSON.parse(receipt.value);if(saved.requestHash!==requestHash)throw fail('This save identifier belongs to different content. Refresh and review the policy.',409);return {policy:saved.policy,replayed:true};}
 const saved=await loadReminderDraftPolicy(c);if(saved.policy.revision!==revision)throw fail('The reminder policy changed. Refresh it before saving.',409,'REMINDER_POLICY_CONFLICT');
 let policy:ReminderDraftPolicy;try{policy=normalizeReminderDraftPolicy(input.policy,Number(revision)+1,c.actor,now());}catch(error){throw fail(error instanceof Error?error.message:'Review the reminder policy.');}
 if(policy.enabled&&await held(c))throw fail('Review and release the recovery notice hold before enabling reminder drafts.',409,'REMINDER_RECOVERY_HOLD');
 const value=json(policy),recordKey=key(c,'policy','current'),at=now();
 try{await c.db.batch([saved.raw===null?c.db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,'+sqlJson+',?)').bind(recordKey,hex(value),at).expectChanges(1):c.db.prepare('UPDATE system_meta SET value='+sqlJson+',updated_at=? WHERE key=? AND value=?').bind(hex(value),at,recordKey,saved.raw).expectChanges(1),c.db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,'+sqlJson+',?)').bind(receiptKey,hex(json({kind:'policy',requestHash,actor:c.actor,at,policy})),at).expectChanges(1)]);}catch(error){const prior=await meta(c,receiptKey);if(prior&&JSON.parse(prior.value).requestHash===requestHash)return{policy:JSON.parse(prior.value).policy,replayed:true};if(/SAVE_CONFLICT|duplicate key/i.test(error instanceof Error?error.message:''))throw fail('Another policy change arrived first. Refresh and review it.',409,'REMINDER_POLICY_CONFLICT');throw error;}
 return{policy,replayed:false};
}

const fingerprint="md5(COALESCE(string_agg(r.id || ':' || r.version::text || ':' || r.archived::text,'|' ORDER BY r.id COLLATE \"C\"),''))";
async function thinContext(c:ReminderEngineContext){
 const row=await c.db.prepare(`WITH source AS (SELECT r.*,r.payload::jsonb p FROM fire_inspection_pilot_records r WHERE department_id=? AND kind='inspection' ORDER BY id LIMIT 10001), thin AS (
 SELECT id,version,archived,updated_at,created_at,updated_by,(p->>'status'='In progress' AND CASE WHEN jsonb_typeof(p->'evidenceManifest')='array' THEN jsonb_array_length(p->'evidenceManifest')>0 ELSE false END) staged_evidence,jsonb_build_object('title',p->>'title','address',p->>'address','propertyId',p->>'propertyId','parentId',p->>'parentId','status',p->>'status','type',p->>'type','scheduledDate',p->>'scheduledDate','scheduledTime',p->>'scheduledTime','nextDueDate',p->>'nextDueDate','followUpKind',p->>'followUpKind','test',COALESCE(p->'test','false'::jsonb),'checks',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',item->>'id','label',left(item->>'label',300),'result',item->>'result','dueDate',item->>'dueDate')) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'checks')='array' THEN p->'checks' ELSE '[]'::jsonb END) item),'[]'::jsonb)) data FROM source)
 SELECT count(*) n,${fingerprint} fingerprint,COALESCE(jsonb_agg(jsonb_build_object('id',r.id,'kind','inspection','version',r.version,'archived',r.archived<>0,'createdAt',r.created_at,'updatedAt',r.updated_at,'updatedBy',r.updated_by,'stagedEvidence',r.staged_evidence,'data',r.data) ORDER BY r.id),'[]'::jsonb)::text records FROM thin r`).bind(c.departmentId).first<{n:number;fingerprint:string;records:string}>();
 if(!row||Number(row.n)>10000)throw fail('Reminder context exceeds the supported 10,000-record safety bound. Add paginated dependency loading before expanding it.',413);
 const records=(JSON.parse(row.records) as (InspectionRecord&{stagedEvidence?:boolean})[]).map(record=>({...record,data:{...emptyInspection(),...record.data}}));return {records,fingerprint:row.fingerprint};
}
// A historical Void can still govern the current issuance after archive/restore.
// Bind every related report action to the scan commit, including late inserts.
async function caseState(c:ReminderEngineContext,ids:string[]){const uniqueIds=[...new Set(ids)],rows=(await c.db.prepare("SELECT key,value FROM system_meta WHERE (key LIKE ? OR key LIKE ?) AND value::jsonb->'source'->>'inspectionId' IN (SELECT jsonb_array_elements_text(?::jsonb)) ORDER BY key COLLATE \"C\" LIMIT 1001").bind('inspection-case:'+c.departmentId+':%','inspection-report-action:'+c.departmentId+':%',json(uniqueIds)).all<Meta>()).results;if(rows.length>1000)throw fail('This inspection has more than 1,000 case decisions. Review its history before preparing reminders.',413);const actions=rows.filter(row=>row.key.startsWith('inspection-report-action:')),actionFingerprint=createHash('md5').update(actions.map(row=>Buffer.byteLength(row.key,'utf8')+':'+row.key+Buffer.byteLength(row.value,'utf8')+':'+row.value).join('')).digest('hex');return {ids:uniqueIds,actionFingerprint,cases:rows.filter(row=>row.key.startsWith('inspection-case:')).map(row=>JSON.parse(row.value) as CorrectionCase),actions:actions.map(row=>JSON.parse(row.value) as ReportAction)};}
async function sourceRecord(c:ReminderEngineContext,id:string,cache:Map<string,StoredInspection>){let row=cache.get(id);if(!row){row=await c.db.prepare('SELECT '+inspectionColumns+' FROM fire_inspection_pilot_records WHERE department_id=? AND id=? AND kind=\'inspection\'').bind(c.departmentId,id).first<StoredInspection>()??undefined;if(row)cache.set(id,row);}return row;}

async function scan(c:ReminderEngineContext,run:Run,policy:ReminderDraftPolicy,policyRaw:string|null,context:Awaited<ReturnType<typeof thinContext>>,source:StoredInspection,notices:ReturnType<typeof inspectionReminders>){
 const db=c.db,record=decodeInspection(source),sourceHash=sha(source.payload),scanKey=key(c,'scan',run.id+'-'+sha(source.id).slice(0,32)),prior=await meta(c,scanKey);if(prior)return;
 const stats=counts();stats.scanned=1;let reason='',trigger:'appointment'|'correction'|undefined,dueDate='';const findings:ReminderFindingSource[]=[];
 const byId=new Map(context.records.map(item=>[item.id,item]));const stagedRelated=context.records.some(item=>{if(!item.stagedEvidence)return false;const seen=new Set<string>();let current:InspectionRecord|undefined=item;while(current&&!seen.has(current.id)){if(current.id===record.id)return true;seen.add(current.id);current=byId.get(current.data.parentId);}return false;});
 const targetNotices=notices.filter(item=>item.kind==='Correction'&&record.data.checks.some(check=>item.id===record.id+':'+check.id)&&reminderDateEligible(item.dueDate,run.date,policy,true));
 const state=await caseState(c,[record.id,...targetNotices.map(item=>item.recordId)]),cache=new Map([[source.id,source]]);
 for(const id of state.ids)await sourceRecord(c,id,cache);
 const issuedTargets=[...cache.values()].filter(row=>decodeInspection(row).data.status==='Completed').map(row=>({id:row.id,version:row.version})),voids=await reportIssuanceVoids(db,c.departmentId,issuedTargets,state.actions);
 if(record.archived||record.data.test||record.data.status==='Canceled'||voids.has(record.id+':'+record.version)){stats.unavailable=1;reason='Archived, test, canceled or voided report issuance.';}
 else if(stagedRelated||record.data.status==='In progress'&&record.data.evidenceManifest.length){stats.unavailable=1;reason='Frozen evidence capture is still in progress; no issued notice was inferred.';}
 else if(policy.includeAppointments&&['Scheduled','Needs scheduling','Draft'].includes(record.data.status)&&reminderDateEligible(record.data.scheduledDate||record.data.nextDueDate,run.date,policy)){trigger='appointment';dueDate=record.data.scheduledDate||record.data.nextDueDate;}
 else if(policy.includeCorrections&&record.data.status==='Completed'){
  for(const item of targetNotices){const operative=await sourceRecord(c,item.recordId,cache);if(!operative||operative.archived)continue;const data=decodeInspection(operative),hash=sha(operative.payload),checkId=record.data.checks.find(check=>item.id===record.id+':'+check.id)!.id;
   if(data.data.status!=='Completed'||data.data.test||voids.has(operative.id+':'+operative.version)||state.cases.some(row=>correctionClosesFinding(row,operative.id,operative.version,checkId,hash)))continue;
   findings.push({inspectionId:operative.id,inspectionVersion:operative.version,payloadHash:hash,checkId,caseKey:item.id,title:item.title,dueDate:item.dueDate});
  }if(findings.length){findings.sort((a,b)=>a.caseKey.localeCompare(b.caseKey));trigger='correction';dueDate=findings.reduce((date,item)=>item.dueDate<date?item.dueDate:date,findings[0].dueDate);}
 }
 if(!trigger&&!stats.unavailable)stats.notDue=1;
 const profileRow=record.data.propertyId?await meta(c,profileKey(c.departmentId,record.data.propertyId)):null,profile=profileRow?JSON.parse(profileRow.value) as PropertyProfile:undefined,recipients=draftRecipients(profile?.data,record,policy);
 if(trigger){stats.due=1;if(!recipients.emails.length){if(recipients.reason==='opt-out'){stats.optOut=1;reason='Property or selected recipients opted out.';}else{stats.noContact=1;reason='No valid explicit email address for selected owner/contact roles.';}}}
 const token=crypto.randomUUID(),at=now();
 const guard=`EXISTS(SELECT 1 FROM system_meta WHERE key=? AND value::jsonb->>'leaseToken'=? AND value::jsonb->>'state'='running') AND NOT EXISTS(SELECT 1 FROM fire_inspection_backup_jobs WHERE department_id=? AND kind='restore' AND state IN ('applying','complete') AND summary::jsonb->>'deliveryHeld'='true') AND (SELECT ${fingerprint} FROM fire_inspection_pilot_records r WHERE department_id=? AND kind='inspection')=? AND ${policyRaw===null?'NOT EXISTS(SELECT 1 FROM system_meta WHERE key=?)':'EXISTS(SELECT 1 FROM system_meta WHERE key=? AND value=?)'} AND ${profileRow?'EXISTS(SELECT 1 FROM system_meta WHERE key=? AND value=?)':'NOT EXISTS(SELECT 1 FROM system_meta WHERE key=?)'} AND NOT EXISTS(SELECT 1 FROM system_meta decision CROSS JOIN jsonb_array_elements(?::jsonb) expected WHERE decision.key LIKE ? AND decision.value::jsonb->>'status'='Verified' AND COALESCE((decision.value::jsonb->>'recoveryHold')::boolean,false)=false AND decision.value::jsonb->'source'->>'inspectionId'=expected->>'inspectionId' AND decision.value::jsonb->'source'->>'inspectionVersion'=expected->>'inspectionVersion' AND decision.value::jsonb->'source'->>'payloadHash'=expected->>'payloadHash' AND decision.value::jsonb->'source'->>'checkId'=expected->>'checkId') AND (SELECT md5(COALESCE(string_agg(octet_length(action.key)::text || ':' || action.key || octet_length(action.value)::text || ':' || action.value,'' ORDER BY action.key COLLATE "C"),'')) FROM system_meta action WHERE action.key LIKE ? AND action.value::jsonb->'source'->>'inspectionId' IN (SELECT jsonb_array_elements_text(?::jsonb)))=?`;
 const guardValues=[key(c,'run',run.id),run.leaseToken,c.departmentId,c.departmentId,context.fingerprint,key(c,'policy','current'),...(policyRaw===null?[]:[policyRaw]),profileKey(c.departmentId,record.data.propertyId),...(profileRow?[profileRow.value]:[]),json(findings),'inspection-case:'+c.departmentId+':%','inspection-report-action:'+c.departmentId+':%',json(state.ids),state.actionFingerprint];
 const scanValue:Scan={token,inspectionId:record.id,counts:stats,reason,at};
 const statements=[db.prepare('INSERT INTO system_meta(key,value,updated_at) SELECT ?,'+sqlJson+',? WHERE '+guard+' ON CONFLICT(key) DO NOTHING').bind(scanKey,hex(json(scanValue)),at,...guardValues)];
 const draftKeys:string[]=[];
 if(trigger)for(const recipient of recipients.emails){const caseKey=trigger==='appointment'?'visit:'+record.id+':'+dueDate:findings.map(item=>item.caseKey+':'+item.inspectionVersion+':'+item.payloadHash).join('|'),id=run.date+'-'+sha(json([c.departmentId,trigger,caseKey,record.version,sourceHash,dueDate,recipient,policy.templateVersion])).slice(0,48),draftKey=key(c,'draft',id);draftKeys.push(draftKey);
  const draft:InspectionReminderDraft={id,status:'Draft',draftOnly:true,runId:run.id,runDate:run.date,to:[recipient],...reminderDraftWording(record,trigger,dueDate,findings,run.date),source:{inspectionId:record.id,inspectionVersion:record.version,payloadHash:sourceHash,caseKey,trigger,dueDate,propertyId:record.data.propertyId,operativeSources:findings},createdAt:at};
  statements.push(db.prepare('INSERT INTO system_meta(key,value,updated_at) SELECT ?,'+sqlJson+',? WHERE EXISTS(SELECT 1 FROM system_meta WHERE key=? AND value::jsonb->>\'token\'=?) ON CONFLICT(key) DO NOTHING').bind(draftKey,hex(json(draft)),at,scanKey,token));
 }
 // system_meta also holds plain text. A WHERE clause alone lets PostgreSQL
 // parse unrelated values before matching the draft keys. Isolate the rows
 // first and use the same count for both statistics inside the transaction.
 statements.push(db.prepare(`UPDATE system_meta AS scan SET value=jsonb_set(
   jsonb_set(scan.value::jsonb,'{counts,created}',to_jsonb(totals.created)),
   '{counts,duplicates}',to_jsonb(?::integer-totals.created))::text
   FROM (
     WITH matching_drafts AS MATERIALIZED (
       SELECT value FROM system_meta WHERE key IN (SELECT jsonb_array_elements_text(?::jsonb))
     )
     SELECT count(*)::integer AS created FROM matching_drafts WHERE value::jsonb->>'runId'=?
   ) AS totals
   WHERE scan.key=? AND scan.value::jsonb->>'token'=?`).bind(draftKeys.length,json(draftKeys),run.id,scanKey,token));
 await db.batch(statements);if(!await meta(c,scanKey))throw fail('An inspection, follow-up, contact, proof decision or policy changed during the scan. Retry to use the current saved records.',409,'REMINDER_SOURCE_CHANGED');
}

async function summary(c:ReminderEngineContext,run:Run){const row=await c.db.prepare("SELECT COALESCE(sum((value::jsonb->'counts'->>'scanned')::integer),0)::integer scanned,COALESCE(sum((value::jsonb->'counts'->>'due')::integer),0)::integer due,COALESCE(sum((value::jsonb->'counts'->>'created')::integer),0)::integer created,COALESCE(sum((value::jsonb->'counts'->>'duplicates')::integer),0)::integer duplicates,COALESCE(sum((value::jsonb->'counts'->>'noContact')::integer),0)::integer noContact,COALESCE(sum((value::jsonb->'counts'->>'optOut')::integer),0)::integer optOut,COALESCE(sum((value::jsonb->'counts'->>'unavailable')::integer),0)::integer unavailable FROM system_meta WHERE key LIKE ?").bind(prefix(c,'scan')+run.id+'-%').first<Counts>();return {...run,...row,leaseToken:undefined,leaseUntil:undefined};}
export async function runReminderDraftPage(c:ReminderEngineContext,options:{mode:'cron'|'manual';requestId?:string;runId?:string;now?:Date}={mode:'manual'}){
 const clock=reminderLocalClock(options.now),saved=await loadReminderDraftPolicy(c);
 if(options.mode==='cron'&&clock.hour<7)return {state:'before-local-time',hasMore:false,localDate:clock.date};
 if(await held(c))return {state:'held',hasMore:false,reason:'Recovery is holding reminder generation. Review and release its notice hold.'};
 if(!saved.policy.enabled||saved.policy.needsReview||saved.policy.recoveryHold)return {state:'disabled',hasMore:false,reason:'Review or enable the department reminder draft policy.'};
 if(options.mode==='cron'&&await meta(c,key(c,'day',clock.date)))return{state:'complete',hasMore:false,reason:'Today’s scheduled scan already completed.'};
 const id=options.runId?validId(options.runId):options.mode==='cron'?'daily-'+clock.date+'-p'+saved.policy.revision:'manual-'+validId(options.requestId),runKey=key(c,'run',id),at=now();
 const initial:Run={id,date:clock.date,mode:options.mode,state:'pending',cursor:'',policyRevision:saved.policy.revision,startedBy:c.actor,startedAt:at,updatedAt:at,leaseToken:'',leaseUntil:0,error:''};
 await c.db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,'+sqlJson+',?) ON CONFLICT(key) DO NOTHING').bind(runKey,hex(json(initial)),at).run();
 const current=await currentRun(c,id);let run=current.run;if(run.date!==clock.date||run.policyRevision!==saved.policy.revision)throw fail('This run belongs to another date or policy revision. Start a new current scan.',409,'REMINDER_RUN_STALE');
 if(run.state==='complete')return{state:'complete',hasMore:false,run:await summary(c,run)};
 if(run.leaseUntil>Date.now())return{state:'busy',hasMore:true,run:await summary(c,run)};
 run={...run,state:'running',leaseToken:crypto.randomUUID(),leaseUntil:Date.now()+70000,updatedAt:now(),error:''};
 try{await c.db.prepare('UPDATE system_meta SET value='+sqlJson+',updated_at=? WHERE key=? AND value=?').bind(hex(json(run)),run.updatedAt,runKey,current.row.value).expectChanges(1).run();}catch(error){if(/SAVE_CONFLICT/i.test(error instanceof Error?error.message:''))return{state:'busy',hasMore:true};throw error;}
 try{
  const context=await thinContext(c),notices=inspectionReminders(context.records,false,run.date),rows=(await c.db.prepare('SELECT '+inspectionColumns+' FROM fire_inspection_pilot_records WHERE department_id=? AND kind=\'inspection\' AND id>? ORDER BY id LIMIT 26').bind(c.departmentId,run.cursor).all<StoredInspection>()).results;
  for(const source of rows.slice(0,25)){await scan(c,run,saved.policy,saved.raw,context,source,notices);run={...run,cursor:source.id,updatedAt:now()};await c.db.prepare('UPDATE system_meta SET value='+sqlJson+',updated_at=? WHERE key=? AND value::jsonb->>\'leaseToken\'=?').bind(hex(json(run)),run.updatedAt,runKey,run.leaseToken).expectChanges(1).run();}
  const more=rows.length>25;run={...run,state:more?'pending':'complete',updatedAt:now(),leaseUntil:0};const result=await summary(c,run);
  const statements=[c.db.prepare('UPDATE system_meta SET value='+sqlJson+',updated_at=? WHERE key=? AND value::jsonb->>\'leaseToken\'=?').bind(hex(json({...run,leaseToken:''})),run.updatedAt,runKey,run.leaseToken).expectChanges(1)];
  if(!more){statements.push(c.db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,'+sqlJson+',?) ON CONFLICT(key) DO NOTHING').bind(key(c,'audit',id),hex(json({kind:'run-summary',actor:c.actor,at:run.updatedAt,draftOnly:true,summary:result})),run.updatedAt));if(options.mode==='cron')statements.push(c.db.prepare('INSERT INTO system_meta(key,value,updated_at) VALUES(?,'+sqlJson+',?) ON CONFLICT(key) DO NOTHING').bind(key(c,'day',run.date),hex(json({runId:id,completedAt:run.updatedAt})),run.updatedAt));}
  await c.db.batch(statements);return{state:run.state,hasMore:more,run:result};
 }catch(error){await c.db.prepare('UPDATE system_meta SET value='+sqlJson+',updated_at=? WHERE key=? AND value::jsonb->>\'leaseToken\'=?').bind(hex(json({...run,state:'retryable',leaseUntil:0,leaseToken:'',updatedAt:now(),error:error instanceof Error?error.message:'Reminder scan paused.'})),now(),runKey,run.leaseToken).run();throw error;}
}
export async function reminderDraftStatus(c:ReminderEngineContext,options:{before?:string;limit?:number}={}){
 const limit=options.limit??20;if(!Number.isInteger(limit)||limit<1||limit>50)throw fail('Choose a draft page of 1–50 records.',400);
 const saved=await loadReminderDraftPolicy(c),before=options.before??'~';if(before.length>240)throw fail('The draft cursor is invalid.',400);
 const rows=(await c.db.prepare('SELECT key,value FROM system_meta WHERE key LIKE ? AND key<? ORDER BY key DESC LIMIT ?').bind(prefix(c,'draft')+'%',options.before?prefix(c,'draft')+before:prefix(c,'draft')+'~',limit+1).all<Meta>()).results;
 const runs=(await c.db.prepare('SELECT key,value FROM system_meta WHERE key LIKE ? ORDER BY updated_at DESC,key DESC LIMIT 5').bind(prefix(c,'run')+'%').all<Meta>()).results;
 const skips=(await c.db.prepare("SELECT value FROM system_meta WHERE key LIKE ? AND COALESCE(value::jsonb->>'reason','')<>'' ORDER BY updated_at DESC,key LIMIT 8").bind(prefix(c,'scan')+'%').all<{value:string}>()).results;
 return{policy:saved.policy,dispatchHold:await held(c),deliveryMode:'draft-only',schedule:{localTime:'07:00',timeZone:'America/Chicago',checkEveryMinutes:15,verified:false},drafts:rows.slice(0,limit).map(row=>JSON.parse(row.value) as InspectionReminderDraft),nextCursor:rows.length>limit?rows[limit-1].key.slice(prefix(c,'draft').length):null,runs:await Promise.all(runs.map(row=>summary(c,JSON.parse(row.value)))),skips:skips.map(row=>JSON.parse(row.value) as Scan)};
}
