import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {PGlite} from "@electric-sql/pglite";
import {equipmentGroups} from "../app/inventory-equipment-groups.ts";

const read = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("group migration leaves old rows unassigned and keeps RLS and the equipment category",async()=>{
  const db = new PGlite();
  try {
    await db.exec("create table inventory_equipment(id int primary key,equipment_category text); alter table inventory_equipment enable row level security; insert into inventory_equipment values (1,'equipment')");
    await db.exec(read("supabase/migrations/20261219051120_inventory_equipment_group.sql"));
    assert.deepEqual((await db.query("select * from inventory_equipment")).rows,[{id:1,equipment_category:"equipment",equipment_group:null}]);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='inventory_equipment'::regclass")).rows[0].relrowsecurity,true);
    for(const [key] of equipmentGroups) await db.query("update inventory_equipment set equipment_group=$1",[key]);
    await assert.rejects(db.exec("update inventory_equipment set equipment_group='unlisted'"),/inventory_equipment_group_check/);
  } finally {await db.close();}
});

test("private attachment upload validates scope, labels and replay without duplicating files",async()=>{
  const source=ts.transpileModule(read("app/api/operations/documents/route.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  let permitted=true,origin=true,uploads=0,fail=false;
  const documents=[],removed=[];
  const db={
    from(table){
      const filters={};
      return {
        select(){return this;},eq(key,value){filters[key]=value;return this;},
        async maybeSingle(){
          assert.equal(filters.department_id,"dept");
          if(table==="inventory_work_orders")return {data:filters.id==="order"?{id:"order",apparatus_id:"rig"}:null};
          assert.equal(table,"inventory_work_order_documents");
          assert.equal(filters.work_order_id,"order");
          return {data:documents.find(row=>row.id===filters.id)};
        },
        async insert(row){
          assert.equal(row.department_id,"dept");
          if(fail)return {error:true};
          documents.push(row);
          return {};
        },
      };
    },
    storage:{from(){return {
      async upload(key,file,options){
        assert.ok(key.startsWith("dept/rig/maintenance/order/"));
        assert.equal(options.upsert,false);
        uploads++;return {};
      },
      async remove(keys){removed.push(...keys);},
    };}},
  };
  const session={
    verifyInventoryRequest:async()=>({ok:true,context:{department:{id:"dept"},user:{email:"fixture@example.test"}}}),
    sameOriginInventoryRequest:()=>origin,canMutateInventory:(_,permission)=>permitted&&permission==="inventory.repairs.manage",
  };
  const mod={};
  new Function("require","exports",source)(name=>name.endsWith("inventory-session")?session:{createInventorySupabaseClient:async()=>db},mod);
  const id=crypto.randomUUID();
  const post=async(overrides={})=>{
    const form=new FormData();
    const values={workOrderId:"order",documentType:"invoice",note:"Pump parts",uploadId:id,file:new File(["test"],"parts.pdf",{type:"application/pdf"}),...overrides};
    for(const [key,val] of Object.entries(values))form.set(key,val);
    return (await mod.POST(new Request("https://fixture.test/api/operations/documents",{method:"POST",body:form}))).status;
  };
  permitted=false;assert.equal(await post(),403);
  permitted=true;origin=false;assert.equal(await post(),403);
  origin=true;assert.equal(await post({workOrderId:"foreign"}),404);
  assert.equal(await post({note:" "}),400);
  assert.equal(await post({file:new File(["test"],"file.txt",{type:"text/plain"})}),400);
  assert.equal(uploads,0);
  assert.equal(await post(),201);
  assert.equal(await post(),200);
  assert.equal(await post({note:"Changed"}),409);
  assert.equal(documents[0].note,"Pump parts");
  assert.equal(documents[0].document_type,"invoice");
  assert.equal(uploads,1);
  fail=true;
  assert.equal(await post({uploadId:crypto.randomUUID()}),503);
  assert.equal(removed.length,1);
  assert.equal(documents.length,1);
});
