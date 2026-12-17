import { backgroundDatabase } from "../../background-database";
import { checkAlertProblem } from "../../inventory-drug-model";
import { canMutateInventory, sameOriginInventoryRequest, sessionFailureResponse, verifyInventoryRequest, verifySignoutAlerts } from "../../lib/inventory-session";

function json(payload:unknown,status=200) {
  return Response.json(payload,{status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
}

export async function GET(request:Request) {
  const signout=new URL(request.url).searchParams.get("view")==="signout";
  const session=signout?await verifySignoutAlerts():await verifyInventoryRequest(request);
  if(!session.ok)return sessionFailureResponse(session);
  const {department,grants}=session.context;
  if(!signout&&!canMutateInventory(session.context,"inventory.setup.manage"))return json({error:"Inventory setup access required."},403);
  try {
    const statement=signout
      ? backgroundDatabase().prepare("SELECT check_alerts(?,'signout',null) AS payload").bind(department.id)
      : backgroundDatabase().prepare("SELECT check_alert_setup(?,?::boolean) AS payload").bind(department.id,grants.includes("employees.manage"));
    const row=await statement.first<{payload:object}>();
    if(!row?.payload)throw Error();
    return json(row.payload);
  } catch {return json({error:"Check alerts could not load. Retry to verify current settings."},503);}
}

export async function POST(request:Request) {
  const session=await verifyInventoryRequest(request);
  if(!session.ok)return sessionFailureResponse(session);
  if(!sameOriginInventoryRequest(request)||!canMutateInventory(session.context,"inventory.setup.manage"))
    return json({error:"Use Inventory setup in the department portal."},403);
  const body=await request.json().catch(()=>null);
  if(!body||!["all","equipment","inventory","weekly","daily","drug","air_pack"].includes(body.scope)||
    !Number.isSafeInteger(body.version)||body.version<0)return json({error:"Review the checklist and reload its current version."},400);
  const problem=checkAlertProblem(body.rule,body.scope==="air_pack"?"psi":undefined);
  if(problem)return json({error:problem},400);
  try {
    const row=await backgroundDatabase().prepare(
      "SELECT save_check_default(?,?,convert_from(decode(?,'base64'),'UTF8')::jsonb,?::integer,?) AS version"
    ).bind(session.context.department.id,body.scope,body.rule===null?null:Buffer.from(JSON.stringify(body.rule)).toString("base64"),
      body.version,session.context.user.id).first<{version:number|null}>();
    if(!row)throw Error();
    if(row.version===null)return json({error:"Another administrator changed this rule. Reload and compare before saving."},409);
    if(row.version!==body.version+1)throw Error();
    return json({version:row.version});
  } catch {return json({error:"Save not confirmed. Check the selected group and reload to compare or retry."},503);}
}
