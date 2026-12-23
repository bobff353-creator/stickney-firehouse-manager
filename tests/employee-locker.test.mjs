import test from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {PGlite} from "@electric-sql/pglite";
import {trainingModules} from "./helpers/training-modules.mjs";
import {annual,defaults,dueAlerts,itemSchema,dueDate,chicagoDay} from "../app/locker/model.ts";

test("Locker handles annual dates, overrides, missing dates, returned gear and lead time boundaries",()=>{
  assert.equal(annual("2024-02-29"),"2025-02-28");
  assert.equal(chicagoDay(new Date("2026-12-23T04:00:00Z")),"2026-12-22");
  const value=itemSchema.parse({name:"Gloves",status:"Issued",quantity:1,issued:"2025-02-01",expires:"2026-02-01"});
  assert.equal(dueAlerts({id:"1",value},"A",defaults,"2026-01-02").length,3);
  assert.equal(dueAlerts({id:"1",value},"A",defaults,"2026-01-01").length,0);
  assert.equal(dueDate({...value,issued:""},"washing"),"");
  assert.equal(dueDate({...value,lastWash:"2026-01-01"},"washing"),"2027-01-01");
  assert.equal(dueDate({...value,washing:"2027-07-01"},"washing"),"2027-07-01");
  for(const status of ["Returned","Retired"]) assert.deepEqual(dueAlerts({id:"1",value:{...value,status}},"A",defaults,"2027-01-01"),[]);
  assert.throws(()=>itemSchema.parse({...value,serial:"1",quantity:2}));
  assert.throws(()=>itemSchema.parse({...value,expires:"2027-02-29"}));
});
test("server scopes gear, history, admin rules, concurrent updates, current group membership and push receipts",async()=>{
  const pg=new PGlite(),dept=randomUUID(),other=randomUUID(),account=randomUUID(),device=randomUUID(),group=randomUUID();
  try {
    await pg.exec(`
      create table system_meta(key text primary key,value text,updated_at text);
      create table employees(id text primary key,name text);
      insert into employees values('a','A'),('b','B');
      create table crew_groups(id uuid,department_id uuid,active boolean,topics text[]);
      create table crew_group_members(group_id uuid,department_id uuid,employee_id text);
      create table push_subscriptions(id text,user_id text,endpoint text,auth text,p256dh text,department_id text,active int);
      create function crew_current_employee(text) returns boolean language sql as $$select $1='b'$$;
      create function crew_recipient(uuid,text,uuid) returns boolean language sql as $$select $1='${dept}' and $2='b' and $3='${account}'$$;
      insert into crew_groups values('${group}','${dept}',true,array['gear']);
      insert into crew_group_members values('${group}','${dept}','b');
      insert into push_subscriptions values('${device}','${account}','owned','','','${dept}',1),
        ('x','${account}','other','','','${other}',1),('z','${account}','disabled','','','${dept}',0);
      insert into system_meta(key,value) values('unrelated','not-json');
    `);
    const client={rpc:async(name,args)=>{
      if(name.endsWith("_batch")){
        await pg.transaction(async tx=>{
          for(const q of args.p_statements) {
            const result=await tx.query(q.sql);
            if(q.requiredChanges!=null && q.requiredChanges!==result.affectedRows) throw Error("conflict");
          }
        });
        return {data:[]};
      }
      const r=await pg.query(args.p_sql);
      return {data:args.p_mode==="run"?{meta:{changes:r.affectedRows}}:args.p_mode==="first"?r.rows[0]??null:r.rows};
    }};
    const context={user:{id:account},grants:["employees.manage"],department:{id:dept}};
    let db,origin=true;
    const load=trainingModules({
      [resolve("app/supabase-server.ts")]:{getSupabaseServerClient:()=>client},
      [resolve("app/department-portal.ts")]:{getPortalDepartment:async()=>context.department},
      [resolve("app/lib/inventory-session.ts")]:{verifyLockerRequest:async()=>({ok:true,context}),sameOriginInventoryRequest:()=>origin},
      [resolve("app/background-database.ts")]:{backgroundDatabase:()=>db},
      [resolve("app/cad-push.ts")]:{webPushPublicConfig:()=>({configured:true})}
    });
    db=load("db/postgres-adapter.ts").createPostgresD1Adapter();
    const route=load("app/api/employee-locker/route.ts"),store=load("app/locker/store.ts");
    const {lockerPush}=load("app/locker/push.ts");
    const url="https://example.invalid/api/employee-locker?employee=";
    const post=(cmd)=>route.POST(new Request(url+cmd.employee,{method:"POST",body:JSON.stringify(cmd)}));
    const get=async suffix=> (await route.GET(new Request(url+suffix))).json();
    const id=randomUUID();
    const cmd={id,action:"item",employee:"a",version:0,nonce:randomUUID(),entry:"Issue",value:{notes:"Looks like new; fitted",name:"Coat",status:"Issued",quantity:1,expires:"2027-01-15",details:[{label:"Fit",value:"Medium"}]}};
    const config={action:"policy",employee:"a",version:0,nonce:randomUUID(),value:defaults};
    assert.equal((await post(config)).status,403);
    context.grants=[];
    assert.equal((await post(cmd)).status,403);
    context.grants=["employees.manage","permissions.manage"];
    origin=false;
    assert.equal((await post(cmd)).status,403);
    origin=true;
    assert.equal((await post({...cmd,department:other})).status,400);
    assert.equal((await post({...cmd,value:{...cmd.value,lastWash:"2099-01-01"}})).status,400);
    assert.equal((await store.policyFor(db,other)).policy.push,false);
    assert.deepEqual((await store.policyFor(db,"14a76771-4c24-481b-8def-e6cce005c17b")).policy,defaults);
    assert.equal((await post(config)).status,200);
    assert.equal((await post(cmd)).status,200);
    assert.equal((await post(cmd)).status,200);
    const a=await get("a");
    assert.equal(a.items.length,1);
    assert.equal(a.items[0].value.notes,"Looks like new; fitted");
    assert.equal(a.devices,1);
    assert.equal(a.staffed,1);
    assert.equal(a.items[0].value.details[0].value,"Medium");
    assert.equal((await get("b")).items.length,0);
    assert.equal((await post({...cmd,version:1,employee:"b",nonce:randomUUID()})).status,409);
    assert.equal((await post({...cmd,version:1,nonce:randomUUID(),entry:"Inspection"})).status,200);
    assert.equal((await post({...cmd,version:1,nonce:randomUUID(),entry:"Older"})).status,409);
    assert.equal((await get("a&history="+id)).history.length,2);
    assert.equal((await get("b&history="+id)).history.length,0);
    assert.deepEqual(await store.memberAlerts(db,dept,"a"),[]);
    assert.equal((await store.gearDue(db,other,"2027-01-01")).alerts.length,0);
    const seen=[];
    const send=async(d,p)=>seen.push([d.endpoint,p.title]);
    const push=()=>lockerPush(db,dept,new Date("2027-01-01T16:00:00Z"),send);
    await Promise.all([push(),push()]);
    assert.deepEqual(seen,[["owned","Gear group · Locker"]]);
    await pg.exec("update crew_groups set active=false");
    await lockerPush(db,dept,new Date("2027-01-15T16:00:00Z"),send);
    assert.equal(seen.length,1);
    await pg.exec("update crew_groups set active=true");
    assert.equal((await post({...config,version:1,nonce:randomUUID(),value:{...defaults,expires:{on:false,days:30}}})).status,200);
    assert.equal((await store.gearDue(db,dept,"2027-01-15")).alerts.length,0);
  } finally {await pg.close();}
});
