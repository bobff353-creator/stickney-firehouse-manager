import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as imports from "../app/inventory-import.ts";

const {parseImport, csvTemplate} = imports;
const file = "Unit,Location,Item,Qty,Equipment group,Barcode\nTest,Cab,Tip,2,Nozzles and appliances,00123";

test("four downloaded templates round trip without repeated fields",()=>{
  for(const [kind,template] of Object.entries(imports.importTemplates)){
    const header=csvTemplate(kind);
    const values=header.trim().split(",").map(h=>({
      Rig:"TEST",Compartment:"Cab",Name:"Item","Quantity needed":"2",Kind:"pack","Asset ID":"001",
      "Repair date":"2/29/2024",Summary:"Fix","Work performed":"Repaired",
    }[h]||""));
    assert.equal(parseImport(kind,header+values.join(","))[0].rig,"TEST");
    assert.equal(values.length,template.required.length+template.optional.length);
  }
  assert.equal(parseImport("equipment",file)[0].group,"nozzles");
  assert.equal(parseImport("equipment",file)[0].barcode,"00123");
  const [repair]=parseImport("maintenance",'Rig,Repair date,Summary,Work performed,Cost\r\nTEST,2/29/2024,"Test, service","First\n""second""",12.50');
  assert.equal(repair.repair_date,"2024-02-29");
  assert.equal(repair.work_performed,'First\n"second"');
});

test("empty, malformed, ambiguous and oversized files stop before preview",()=>{
  for(const invalid of [file.replace("Barcode","Qty"),file.replace("Barcode","unknown"),file.replace(",Tip,",',"Tip,'),
    file.replace(",2,",",-2,"),file.replace("Nozzles","Other"),csvTemplate("equipment"),file+"\n".concat(file.split("\n")[1]).repeat(250)]){
    assert.throws(()=>parseImport("equipment",invalid));
  }
  assert.throws(()=>parseImport("medication","Rig,Location,Name,Qty,Expiration\nTEST,Cab,Item,1,2/29/2025"),/Row 2/);
  assert.throws(()=>parseImport("medication","Rig,Location,Name,Qty,On hand\nTEST,Cab,Item,1,2"),/container/);
  assert.throws(()=>parseImport("air","Rig,Location,Name,Kind,Asset ID\nTEST,Cab,Item,tank,A1"),/pack or bottle/);
  assert.throws(()=>parseImport("maintenance","Rig,Repair date,Summary,Work performed,Barcode,Asset ID\nTEST,2024-01-01,X,Y,A,B"),/either/);
});

test("route derives the department, checks both permissions and requires a fresh review",async()=>{
  const source=ts.transpileModule(readFileSync(new URL("../app/api/operations/import/route.ts",import.meta.url),"utf8"),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const api={},calls=[];
  let origin=false, setup=false, repairs=false, stale=false;
  const rows=[{status:"ready"}];
  const mock={
    verifyInventoryRequest:async()=>({ok:true,context:{department:{id:"verified"}}}),
    sameOriginInventoryRequest:()=>origin,
    canMutateInventory:(_,permission)=>permission==="inventory.setup.manage"?setup:repairs,
    createInventorySupabaseClient:async()=>({rpc:async(name,args)=>{
      assert.equal(name,"inventory_import_records");
      assert.equal(args.p_department,"verified");
      calls.push(args);
      if(stale)return {error:{code:"PT409"}};
      return {data:args.p_expected?{added:1}:{rows}};
    }}),
  };
  new Function("exports","require",source)(api,path=>path.endsWith("inventory-import")?imports:mock);
  const send=async(overrides={})=>(await api.POST(new Request("https://test.invalid",{method:"POST",
    body:JSON.stringify({action:"preview",department:"forged",csv:file,kind:"equipment",...overrides})}))).status;
  assert.equal(await send(),403);
  origin=true;
  assert.equal(await send(),403);
  setup=true;
  assert.equal(await send({kind:"maintenance"}),403);
  assert.equal(await send({kind:"__proto__"}),400);
  assert.equal(await send({action:"confirm"}),400);
  assert.equal(await send({action:"confirm",review:[{status:"error"}]}),400);
  assert.equal(calls.length,0);
  assert.equal(await send(),200);
  assert.equal(calls[0].p_expected,null);
  repairs=true;
  assert.equal(await send({action:"confirm",review:rows}),200);
  stale=true;
  assert.equal(await send({action:"confirm",review:rows}),409);
});
