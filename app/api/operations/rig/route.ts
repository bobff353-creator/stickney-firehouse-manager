import {createInventorySupabaseClient} from "../../../lib/supabase-server";
import {canMutateInventory,sameOriginInventoryRequest,sessionFailureResponse,verifyInventoryRequest} from "../../../lib/inventory-session";
import {z} from "zod";
const id=z.guid()
const meter=z.number().int().min(0).max(99999999)
const plans=z.array(z.object({id,title:z.string().trim().min(1).max(100),date:z.string().date().refine(s=>s>="1900-01-01"&&s<="2100-12-31"),months:z.number().int().min(1).max(600),miles:meter.nullable(),baseline:meter.nullable(),current:meter.nullable(),active:z.boolean(),order:id.nullable()}).refine(p=>p.miles===null||(p.miles>0&&p.baseline!==null&&(p.current===null||p.current>=p.baseline)))).max(100)
const input=z.discriminatedUnion("op",[
 z.object({op:z.literal("plans"),rig:id,plans,base:plans}),
 z.object({op:z.literal("year"),rig:id,equipment:id,year:z.number().int().min(1900).max(2100).nullable(),version:z.string().datetime({offset:true})}),
 z.object({op:z.literal("references"),rig:id,base:z.record(z.string(),z.string()),refs:z.record(z.string(),z.string().trim().max(160))}),
 z.object({op:z.enum(["verify","observe","return"]),rig:id,order:id,note:z.string().trim().max(1000)}),
 z.object({op:z.enum(["copy","move","transfer","swap"]),rig:id,to:id,first:id.optional(),second:id.optional(),moves:z.record(id,z.object({version:z.string().datetime({offset:true}),from:id,bay:id.nullable()}))})
])
const reply=(payload:unknown,status=200)=>Response.json(payload,{status,headers:{"Cache-Control":"private, no-store"}})
export async function POST(request:Request){
 const session=await verifyInventoryRequest(request)
 if(!session.ok)return sessionFailureResponse(session)
 if(!sameOriginInventoryRequest(request))return reply({error:"Open Stickney to save this change."},403)
 const body=z.object({reference:id,input}).safeParse(await request.json().catch(()=>null))
 if(!body.success)return reply({error:"Check the selections and reload any missing records."},400)
 const {reference,input:cmd}=body.data
 const permission=["verify","observe","return"].includes(cmd.op)?"inventory.check":cmd.op==="plans"?"inventory.repairs.manage":"inventory.setup.manage"
 if(!canMutateInventory(session.context,permission))return reply({error:"Department permission required."},403)
 const db=await createInventorySupabaseClient()
 const {data,error}=await db.rpc("inventory_rig_action",{p_department:session.context.department.id,p_request:reference,p_input:cmd})
 if(error||!data?.saved||data.request!==reference)return reply({error:error?.code==="P0001"?error.message:"Save not confirmed. Refresh and review the saved records before retrying."},409)
 return reply({saved:true,reference})
}