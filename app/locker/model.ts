import { z } from "zod";

export const gearTypes = ["Helmet","Gloves","Turnout coat","Turnout pants","Boots","Hood","Suspenders","Facepiece","Radio strap","Eye protection","Hearing protection","Wildland gear","Other"];
export const states = ["Issued","Spare","In cleaning","In repair","Out of service","Returned","Retired"] as const;
export const rules = {
  expires: "Expiration", inspection: "Annual inspection", washing: "Annual washing",
  repair: "Repair follow-up", warranty: "Warranty ending", service: "Other service",
};
export type Rule = keyof typeof rules;
export const kinds = Object.keys(rules) as Rule[];
const switchRule = z.object({ on:z.boolean(), days:z.number().int().min(0).max(365) }).strict();
export const policySchema = z.object({
  push:z.boolean(), expires:switchRule, inspection:switchRule, washing:switchRule,
  repair:switchRule, warranty:switchRule, service:switchRule,
}).strict();
export type Policy = z.infer<typeof policySchema>;
export const defaults:Policy = {
  push:true, expires:{on:true,days:30}, inspection:{on:true,days:30}, washing:{on:true,days:30},
  repair:{on:false,days:30}, warranty:{on:false,days:30}, service:{on:false,days:30},
};
const text = z.string().trim().max(160).default("");
const date = z.union([z.string().date(),z.literal("")]).default("");
export const itemSchema = z.object({
  name:z.string().trim().min(1).max(100), status:z.enum(states), quantity:z.number().int().min(1).max(999),
  tag:text, serial:text, barcode:text, size:text, color:text, brand:text, model:text, lot:text, spec:text,
  location:text, vendor:text, po:text, cost:z.string().regex(/^(?:\d{1,8}(?:\.\d{1,2})?)?$/).default(""),
  manufactured:date, purchased:date, issued:date, inService:date, returned:date, retired:date, expires:date, warranty:date,
  lastInspection:date, inspection:date, inspector:text, result:z.enum(["","Pass","Fail","Needs review"]).default(""),
  lastWash:date, washing:date, cleaner:text, lastRepair:date, repair:date, service:date, serviceName:text,
  condition:text, notes:z.string().trim().max(3000).default(""),
  details:z.array(z.object({label:z.string().trim().min(1).max(60),value:z.string().trim().min(1).max(300)}).strict()).max(40).default([]),
}).strict().superRefine((v,ctx) => {
  if (v.quantity > 1 && (v.serial || v.tag || v.barcode))
    ctx.addIssue({code:"custom",message:"Save individually numbered gear one item at a time."});
  for (const [a,b] of [["lastWash","washing"],["lastInspection","inspection"],["manufactured","expires"],["issued","returned"],["lastRepair","repair"]] as const)
    if(v[a] && v[b] && v[a]>v[b]) ctx.addIssue({code:"custom",message:"Check the date order for "+a+" and "+b+"."});
});
export type Item = z.infer<typeof itemSchema>;
export const employeeKey = z.string().trim().min(1).max(160);
const base = {employee:employeeKey,version:z.number().int().nonnegative(),nonce:z.string().uuid()};
export const command = z.discriminatedUnion("action",[
  z.object({...base,action:z.literal("item"),id:z.string().uuid(),value:itemSchema,entry:z.string().trim().max(800)}).strict(),
  z.object({...base,action:z.literal("policy"),value:policySchema}).strict(),
]);
export type Command = z.infer<typeof command>;
export type Saved<T> = {version:number,nonce:string,by:string,at:string,value:T};
export type RecordItem = Saved<Item> & {id:string,employee:string,entry:string};
export type Locker = {items:RecordItem[],policy:Policy,version:number,canConfigure:boolean,staffed:number,devices:number,today:string};
export type GearAlert = {id:string, title:string, due:string, days:number, name:string, employee:string};
export function chicagoDay(now=new Date()) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function annual(day:string) {
  if(!day) return "";
  const d=new Date(day+"T00:00:00Z");
  const m=d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear()+1);
  if(d.getUTCMonth()!==m) d.setUTCDate(0);
  return d.toISOString().slice(0,10);
}
export function dueDate(item:Item,kind:Rule) {
  if (item[kind]) return item[kind];
  if (kind==="inspection" || kind==="washing")
    return annual((kind==="inspection"?item.lastInspection:item.lastWash)||item.inService||item.issued);
  return "";
}
export function dueAlerts(record:RecordItem,employee:string,policy:Policy,today:string):GearAlert[] {
  const item=record.value;
  if(item.status==="Returned" || item.status==="Retired") return [];
  return kinds.flatMap(kind=>{
    const due=dueDate(item,kind);
    if(!policy[kind].on || !due) return [];
    const days=(Date.parse(due)-Date.parse(today))/86400000;
    return days<=policy[kind].days ? [{
      id:record.id+"-"+kind+"-"+due, title:kind==="service" && item.serviceName ? item.serviceName : rules[kind],
      name:[item.name,item.tag || item.serial].filter(Boolean).join(" · "), employee,due,days,
    }] : [];
  });
}
