import "server-only";
import { departmentId as stickney } from "../scheduling/push-policy";
import type { PostgresD1Adapter as Db } from "../../db/postgres-adapter";
import { chicagoDay, defaults, dueAlerts, type Command, type Policy, type RecordItem, type Saved } from "./model.ts";

const prefix = (department:string) => "locker:"+department+":";
const gearMembers = `select distinct m.employee_id from crew_groups g
  join crew_group_members m on m.group_id=g.id and m.department_id=g.department_id
  where g.department_id=?::uuid and g.active and 'gear'=any(g.topics)
    and crew_current_employee(m.employee_id)`;
const devices = `select distinct s.id,s.endpoint,s.p256dh,s.auth from push_subscriptions s
  join (${gearMembers}) m on crew_recipient(?::uuid,m.employee_id,
    case when s.user_id ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then s.user_id::uuid end)
  where s.active=1 and s.department_id=?`;
export type Device={id:string,endpoint:string,p256dh:string,auth:string};
export async function gearDevices(db:Db,dept:string) {
  return (await db.prepare(devices).bind(dept,dept,dept).all<Device>()).results;
}
async function read<T>(db:Db,key:string) {
  const row=await db.prepare("select value from system_meta where key=?").bind(key).first<{value:string}>();
  return row ? JSON.parse(row.value) as T : null;
}
export async function policyFor(db:Db,dept:string) {
  const saved=await read<Saved<Policy>>(db,prefix(dept)+"policy");
  const initial=structuredClone(defaults);
  if(dept!==stickney) {
    initial.push=false;
    initial.expires.on=initial.inspection.on=initial.washing.on=false;
  }
  return {policy:saved?.value ?? initial,version:saved?.version ?? 0};
}
export async function locker(db:Db,dept:string,employee:string,canConfigure:boolean) {
  const [records,settings,counts] = await Promise.all([
    db.prepare("select value from system_meta where key like ? and case when key like ? then value::jsonb->>'employee'=? else false end order by key")
      .bind(prefix(dept)+"item:%",prefix(dept)+"item:%",employee).all<{value:string}>(),
    policyFor(db,dept),
    db.prepare("select (select count(*) from ("+gearMembers+") m) staffed,(select count(*) from ("+devices+") d) devices")
      .bind(dept,dept,dept,dept).first<{staffed:number,devices:number}>(),
  ]);
  return {items:records.results.map(r=>JSON.parse(r.value) as RecordItem).sort((a,b)=>b.at.localeCompare(a.at)),
    ...settings,canConfigure,today:chicagoDay(),staffed:Number(counts?.staffed),devices:Number(counts?.devices)};
}
export async function history(db:Db,dept:string,employee:string,id:string) {
  const rows=await db.prepare("select value from system_meta where key like ? order by key desc")
    .bind(prefix(dept)+"history:item:"+id+":%").all<{value:string}>();
  return rows.results.map(r=>JSON.parse(r.value) as RecordItem).filter(r=>r.employee===employee);
}
export async function save(db:Db,dept:string,by:string,cmd:Command) {
  const key=prefix(dept)+(cmd.action==="item"?"item:"+cmd.id:"policy");
  const old=await read<RecordItem|Saved<Policy>>(db,key);
  if (cmd.action==="item" && old && (!("employee" in old) || old.employee!==cmd.employee)) return false;
  if (old && old.nonce===cmd.nonce) return old.by===by && JSON.stringify(old.value)===JSON.stringify(cmd.value)
    && (cmd.action==="policy" || ("entry" in old && old.entry===cmd.entry));
  if ((old?.version ?? 0)!==cmd.version) return false;
  const version=cmd.version+1;
  const value=JSON.stringify({version,by,nonce:cmd.nonce,at:new Date().toISOString(),value:cmd.value,
    ...(cmd.action==="item"?{id:cmd.id,employee:cmd.employee,entry:cmd.entry}:{})});
  // The shared SQL adapter translates words such as LIKE even inside literals.
  // Preserve free-form gear notes and compare the exact previous snapshot.
  const encoded=Buffer.from(value).toString("base64");
  const json="convert_from(decode(?, 'base64'), 'UTF8')";
  const change = old ? db.prepare("update system_meta set value="+json+",updated_at=CURRENT_TIMESTAMP where key=? and value="+json)
    .bind(encoded,key,Buffer.from(JSON.stringify(old)).toString("base64")) :
    db.prepare("insert into system_meta(key,value) values(?,"+json+") on conflict(key) do nothing").bind(key,encoded);
  const audit=prefix(dept)+"history:"+key.slice(prefix(dept).length)+":"+String(version).padStart(12,"0");
  await db.batch([change.expectChanges(1),db.prepare("insert into system_meta(key,value) values(?,"+json+")").bind(audit,encoded).expectChanges(1)]);
  return true;
}
export async function gearDue(db:Db,dept:string,today=chicagoDay()) {
  const {policy}=await policyFor(db,dept);
  const key=prefix(dept)+"item:%";
  const rows=await db.prepare(`select s.value,e.name from system_meta s left join employees e
    on case when s.key like ? then s.value::jsonb->>'employee' end=e.id where s.key like ?`)
    .bind(key,key).all<{value:string,name:string|null}>();
  const alerts=rows.results.flatMap(r=>dueAlerts(JSON.parse(r.value),r.name || "Former employee",policy,today))
    .sort((a,b)=>a.days-b.days);
  return {policy,alerts};
}
export async function memberAlerts(db:Db,dept:string,employee:string|null) {
  if(!employee) return [];
  const member=await db.prepare("select 1 ok from ("+gearMembers+") m where m.employee_id=?")
    .bind(dept,employee).first();
  if(!member) return [];
  return (await gearDue(db,dept)).alerts;
}
