import {ensureDatabase} from "../../../../db/bootstrap";
import {canMutateInventory, sameOriginInventoryRequest, sessionFailureResponse, verifyInventoryRequest} from "../../../lib/inventory-session";

const json = (data:object,status=200) => Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const uuid = (s:unknown):s is string => typeof s==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);

export async function POST(request:Request) {
  const session=await verifyInventoryRequest(request);
  if(!session.ok)return sessionFailureResponse(session);
  if(!sameOriginInventoryRequest(request)||!canMutateInventory(session.context,"inventory.check"))
    return json({error:"Use the department app with check permission."},403);
  if(Number(request.headers.get("content-length"))>12000)return json({error:"Write-up too long."},413);
  const body=await request.json().catch(()=>null);
  const note=typeof body?.note==="string"?body.note.trim():"";
  if(!uuid(body?.row)||!uuid(body?.check)||typeof body.at!=="string"||body.at.length>45||
    !Number.isFinite(Date.parse(body.at))||!note||note.length>1000||note.includes("\0"))
    return json({error:"Select a current alert and enter a note of up to 1,000 characters."},400);
  try {
    // Use the signed-in portal connection. The SQL function checks auth.uid()
    // and inventory permissions again before writing the order and receipt.
    const encoded=Buffer.from(JSON.stringify({row:body.row,check:body.check,at:body.at,note})).toString("base64");
    const result=await (await ensureDatabase()).prepare("SELECT transfer_check_alert(?,?) AS saved")
      .bind(session.context.department.id,encoded)
      .first<{saved:{conflict?:boolean;workOrderId?:string;reused?:boolean;replayed?:boolean}}>();
    if(result?.saved?.conflict)return json({error:"This alert changed or was already sent. Copy your note, then refresh and check Repairs."},409);
    if(!uuid(result?.saved?.workOrderId))throw Error();
    return json(result.saved);
  } catch {
    return json({error:"Work order not confirmed. Retry with the same note."},503);
  }
}
