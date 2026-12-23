import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { PostgresD1Adapter as Db } from "../../db/postgres-adapter";
import { gearDevices, gearDue } from "./store";
import { chicagoDay } from "./model";
import { deliverSchedulerPush, webPushPublicConfig } from "../cad-push";

// Called only by the authenticated crew cron. One digest for each device
// entering a new advance, due-today or overdue window. Never consult a
// member's optional crew topic choices for administrator-controlled rules.
export async function lockerPush(db:Db,dept:string,at=new Date(),send=deliverSchedulerPush) {
  const hour=Number(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",hour:"2-digit",hourCycle:"h23"}).format(at));
  if(hour<8 || hour>=20 || !webPushPublicConfig().configured) return 0;
  const {policy,alerts}=await gearDue(db,dept,chicagoDay(at));
  if(!policy.push || !alerts.length) return 0;
  const devices=await gearDevices(db,dept);
  const phases=alerts.map(a=>a.id+":"+Math.sign(a.days));
  const results=await Promise.allSettled(devices.map(async device=>{
    const key="locker:"+dept+":push:"+createHash("sha256").update(device.id).digest("hex");
    const prior=await db.prepare("select value from system_meta where key=?").bind(key).first<{value:string}>();
    const sent:string[]=prior ? JSON.parse(prior.value) : [];
    const fresh=phases.filter(p=>!sent.includes(p));
    if(!fresh.length) return 0;
    const value=JSON.stringify(phases);
    const claim=prior?db.prepare("update system_meta set value=? where key=? and value=?").bind(value,key,prior.value):
      db.prepare("insert into system_meta(key,value) values(?,?) on conflict(key) do nothing").bind(key,value);
    if(!(await claim.run()).meta.changes) return 0;
    try {
      await send(device,{kind:"crew",eventId:randomUUID(),tag:"locker-gear",title:"Gear group · Locker",
        body:fresh.length+" new gear reminder"+(fresh.length===1?"":"s")+". Open Groups & work for due dates.",
        url:"/?display=portal&page=my-account&crew=work"},3600);
      return 1;
    } catch {
      await db.prepare("update system_meta set value=? where key=? and value=?").bind(JSON.stringify(sent),key,value).run();
      throw Error("Locker push not confirmed");
    }
  }));
  if(results.some(r=>r.status==="rejected")) throw Error("Locker delivery incomplete");
  return results.filter(r=>r.status==="fulfilled" && r.value===1).length;
}
