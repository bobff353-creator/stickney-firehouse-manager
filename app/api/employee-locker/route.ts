import { backgroundDatabase } from "../../background-database";
import { verifyLockerRequest, sessionFailureResponse, sameOriginInventoryRequest } from "../../lib/inventory-session";
import { command, employeeKey, chicagoDay } from "../../locker/model";
import { history, locker, save } from "../../locker/store";
import { z } from "zod";
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
async function handle(req:Request,post:boolean) {
  const session=await verifyLockerRequest();
  if(!session.ok) return sessionFailureResponse(session);
  const {department,user,grants}=session.context;
  if(!grants.includes("employees.manage") || (post && !sameOriginInventoryRequest(req)))
    return json({error:"Use an authorized employee editor in this portal."},403);
  const canConfigure=grants.includes("permissions.manage");
  const query=new URL(req.url).searchParams;
  const employee=employeeKey.safeParse(query.get("employee"));
  if(!employee.success) return json({error:"Select a saved employee first."},400);
  const db=backgroundDatabase();
  try {
    if(!await db.prepare("select id from employees where id=?").bind(employee.data).first())
      return json({error:"Employee record unavailable."},404);
    if(post) {
      const parsed=command.safeParse(await req.json().catch(()=>null));
      if(!parsed.success) return json({error:parsed.error.issues[0]?.message || "Review the locker fields."},400);
      const cmd=parsed.data;
      if(cmd.employee!==employee.data || (cmd.action==="policy" && !canConfigure))
        return json({error:"Only a department administrator can set Locker reminders."},403);
      if(cmd.action==="item") {
        const today=chicagoDay();
        for (const field of ["lastInspection","lastWash","lastRepair"] as const)
          if(cmd.value[field]>today) return json({error:"Completed work cannot have a future date."},400);
      }
      if(!await save(db,department.id,user.id,cmd))
        return json({error:"This record changed. Review the saved version before editing again."},409);
      return json({saved:true});
    }
    if(query.has("history")) {
      const id=z.string().uuid().safeParse(query.get("history"));
      if(!id.success) return json({error:"Select a saved item."},400);
      return json({history:await history(db,department.id,employee.data,id.data)});
    }
    return json(await locker(db,department.id,employee.data,canConfigure));
  } catch {
    return json({error:post?"Save not confirmed. Retry with the same details or check the latest saved version.":"Locker is unavailable. Try again."},503);
  }
}
export const GET=(req:Request)=>handle(req,false);
export const POST=(req:Request)=>handle(req,true);
