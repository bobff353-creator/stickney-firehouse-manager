import {canMutateInventory, sameOriginInventoryRequest, sessionFailureResponse, verifyInventoryRequest} from "../../../lib/inventory-session";
import {createInventorySupabaseClient} from "../../../lib/supabase-server";
import {importTemplates, parseImport, type ImportKind, type Review} from "../../../inventory-import";

const reply = (body:unknown,status=200) => Response.json(body,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});

export async function POST(request:Request) {
  const session=await verifyInventoryRequest(request);
  if(!session.ok)return sessionFailureResponse(session);
  const context=session.context;
  if(!sameOriginInventoryRequest(request)||!canMutateInventory(context,"inventory.setup.manage"))
    return reply({error:"Apparatus setup permission required."},403);
  const body=await request.json().catch(()=>null);
  if(!body||typeof body.kind!=="string"||!Object.hasOwn(importTemplates,body.kind)||
    typeof body.csv!=="string"||Buffer.byteLength(body.csv)>500000||!["preview","confirm"].includes(body.action))
    return reply({error:"Choose a supported CSV and review it before importing."},400);
  const kind=body.kind as ImportKind;
  if(kind==="maintenance"&&!canMutateInventory(context,"inventory.repairs.manage"))
    return reply({error:"Repair management permission required."},403);
  const confirm=body.action==="confirm";
  let rows;
  try {rows=parseImport(kind,body.csv);}
  catch(e){return reply({error:e instanceof Error?e.message:"Check the file format."},400);}
  if(confirm&&(!Array.isArray(body.review)||body.review.length!==rows.length||
    body.review.some((r:Review)=>!r||!["ready","skip"].includes(r.status))||
    !body.review.some((r:Review)=>r.status==="ready")))return reply({error:"Review this file again."},400);
  const db=await createInventorySupabaseClient();
  const {data,error}=await db.rpc("inventory_import_records",{
    p_department:context.department.id,p_kind:kind,p_rows:rows,p_expected:confirm?body.review:null,
  });
  if(error){
    if(error.code==="42501")return reply({error:"You no longer have permission for this import."},403);
    if(["PT409","23505"].includes(error.code))return reply({error:"Saved records changed. Preview the file again to see which rows are already saved."},409);
    if(error.code?.startsWith("22")||error.code?.startsWith("23")||error.code==="P0001")
      return reply({error:"The department could not accept these values. Check the dates, quantities and IDs. No rows were added."},400);
  }
  if(!error && (confirm?data?.added===body.review.filter((r:Review)=>r.status==="ready").length:
    Array.isArray(data?.rows)&&data.rows.length===rows.length))return reply(data);
  return reply({error:"Could not confirm the result. Preview the same file again before trying to import."},503);
}
