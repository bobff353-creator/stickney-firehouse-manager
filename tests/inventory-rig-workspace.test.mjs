import test from "node:test"
import assert from "node:assert/strict"
import {randomUUID as uuid} from "node:crypto"
import {readFileSync,readdirSync} from "node:fs"
import {PGlite} from "@electric-sql/pglite"
import {rigMatches,onTruck,mapMoves,nextService} from "../app/rig-workspace-model.ts"

const migration=name=>readFileSync("supabase/migrations/"+readdirSync("supabase/migrations").find(f=>f.endsWith("_"+name+".sql")),"utf8")
test("rig IDs search and a nested bag is never selected until a user chooses it",()=>{
 assert.ok(rigMatches({rig_references:{cad:"Unit AB"}},"unit ab"))
 const rows=[{id:"1"},{id:"3",parent_equipment_id:"2"},{id:"2",parent_equipment_id:"1"},{id:"4"}]
 assert.equal(onTruck(rows,"").length,0)
 assert.equal(onTruck(rows,"1").length,3)
 const plan={active:true,months:1,date:"2026-01-31",miles:1500,baseline:1000,current:2500}
 assert.deepEqual(nextService(plan,"2026-02-02"),{date:"2026-02-28",due:true,miles:2500})
 assert.equal(nextService({...plan,active:false},"2026-03-03").due,false)
})
test("isolated rig migration, access, retries, approval, transfers, templates and verification",async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 const [dept,actor,rig,to,empty,first,bag,child,second,bay,other,order]=Array.from({length:12},()=>uuid())
 const trigger=migration("add_inventory_location_change_approvals")
 const report=migration("inventory_crew_problem_reports")
 await db.exec(`
 create schema auth;create schema private;create role anon;create role authenticated;
 create function auth.uid() returns uuid language sql as $$select '${actor}'::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select '{"email":"crew@example.invalid"}'::jsonb$$;
 create function private.portal_server_request() returns boolean language sql as $$select true$$;
 create function private.inventory_can_write(uuid) returns boolean language sql as $$select $1='${dept}'::uuid$$;
 create function private.inventory_can_admin(uuid) returns boolean language sql as $$select true$$;
 create function private.portal_has_permission(text) returns boolean language sql as $$select $1='inventory.check' or current_setting('test.admin',true)='yes'$$;
 create function public.inventory_record_item_atomic(uuid,uuid,text,text,numeric,uuid,text[],text[],text[]) returns jsonb language sql as $$select '{"saved":true}'::jsonb$$;
 create table public.inventory_check_items(id uuid default gen_random_uuid(),department_id uuid,check_id uuid,equipment_id uuid,result text,notes text,checked_by text,checked_at timestamptz,unique(check_id,equipment_id));
 ${readFileSync('tests/fixtures/rig-schema.sql','utf8')}
 ${trigger.slice(trigger.indexOf('create or replace function private.apply_inventory_location_change()'),trigger.indexOf('create or replace function private.audit_inventory_location_change()'))}
 ${report.slice(report.indexOf('create function public.inventory_report_problem'))}
 insert into inventory_apparatus_profiles(id,department_id,name,asset_type) values ('${rig}','${dept}','A','engine'),('${to}','${dept}','B','engine'),('${empty}','${dept}','C','engine');
 insert into inventory_compartments(id,department_id,apparatus_id,label,side) values ('${bay}','${dept}','${rig}','A1','driver'),('${other}','${dept}','${to}','B1','rear');
 insert into inventory_equipment(id,department_id,apparatus_id,compartment_id,name,serial_number,item_type,parent_equipment_id) values
 ('${first}','${dept}','${rig}','${bay}','Light','123','individual',null),
 ('${bag}','${dept}','${rig}','${bay}','Bag',null,'bag',null),
 ('${child}','${dept}','${rig}','${bay}','Inside',null,'individual','${bag}'),
 ('${second}','${dept}','${to}','${other}','Light','456','individual',null);
 insert into inventory_inspection_schedules(department_id,apparatus_id,check_type,day_of_week,created_by,updated_by) values ('${dept}','${rig}','weekly',1,'test','test');
 insert into inventory_scba_templates(department_id,apparatus_id) values ('${dept}','${rig}');
 insert into inventory_work_orders(id,department_id,apparatus_id,summary,opened_by) values ('${order}','${dept}','${rig}','Test','test');
 ${migration('inventory_rig_workspace')}
 `)
 const query=async(q,p=[])=>(await db.query(q,p)).rows
 const run=async(input,request=uuid(),scope=dept)=>(await query("select inventory_rig_action($1,$2,$3) as result",[scope,request,JSON.stringify({rig,...input})]))[0].result
 const items=id=>query("select *,updated_at::text as updated_at from inventory_equipment where apparatus_id=$1",[id])
 const req=uuid(),refs={op:"references",base:{},refs:{neris:"A"}}
 await assert.rejects(run(refs),/permission/i)
 await db.exec("set test.admin='yes'")
 await assert.rejects(run(refs,uuid(),uuid()),/permission/i)
 assert.deepEqual(await run(refs,req),await run(refs,req))
 await assert.rejects(run(refs),/changed/i)
 const plans=[{title:"test",months:6,miles:null,baseline:null,current:null,date:"2026-01-01",id:uuid(),order:null,active:true}]
 await run({op:"plans",plans,base:[]})
 await assert.rejects(run({op:"plans",plans,base:[]}),/changed/)
 const year={op:"year",equipment:first,year:2023,version:(await items(rig)).find(x=>x.id===first).updated_at}
 await run(year)
 await assert.rejects(run(year),/changed/)
 const moves=mapMoves(await items(rig),{[bay]:other})
 await run({op:"copy",to:empty,moves})
 const copies=await items(empty)
 assert.equal(copies.length,3)
 assert.ok(copies.every(x=>!x.serial_number&&x.service_status==="out_of_service"))
 assert.equal(copies.find(x=>x.name==="Inside").parent_equipment_id,copies.find(x=>x.name==="Bag").id)
 assert.equal((await query("select active from inventory_inspection_schedules where apparatus_id=$1",[empty]))[0].active,false)
 await assert.rejects(run({op:"copy",to:empty,moves}),/empty/)
 await assert.rejects(run({op:"move",to,moves:{[bag]:moves[bag]}}),/contents/)
 await db.query("insert into inventory_checks(department_id,apparatus_id,started_by) values ($1,$2,'fixture')",[dept,rig])
 await assert.rejects(run({op:"transfer",to,moves}),/active checks/i)
 const row=(await query("insert into inventory_check_items(department_id,check_id,equipment_id) select department_id,id,$1 from inventory_checks returning id",[first]))[0]
 const review=()=>query("select inventory_record_reviewed_item($1,$2,'pass',null,null,null,'{}','{}','{}',null) as result",[dept,row.id])
 assert.ok((await review())[0].result.saved)
 await db.exec("update inventory_check_items set checked_at=now()")
 await assert.rejects(review(),/result changed/)
 await db.exec("update inventory_checks set status='completed'")
 await run({op:"swap",to,first,second,moves:{[first]:moves[first],...mapMoves(await items(to),{[other]:bay})}})
 await assert.rejects(run({op:"transfer",to,moves}),/changed/)
 assert.ok((await items(rig)).some(x=>x.id===second))
 await run({op:"transfer",to,moves:mapMoves(await items(rig),{[bay]:other})})
 assert.equal((await items(rig)).length,0)
 assert.equal((await query("select * from inventory_location_change_requests where status='approved'")).length,5)
 await db.exec("set test.admin='no'")
 await run({op:"observe",order,note:"Fixture comment"})
 await db.exec("update inventory_work_orders set status='completed'")
 const returned=await run({op:"return",order,note:"Second inspection"})
 assert.ok(returned.workOrderId)
 await assert.rejects(run({op:"verify",order}),/changed/)
 await db.exec("update inventory_work_orders set status='closed' where status='new'")
 await run({op:"verify",order:returned.workOrderId})
 assert.equal((await query("select * from inventory_work_orders where verification='verified'")).length,1)
})
