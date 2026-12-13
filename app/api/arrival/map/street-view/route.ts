import {handle,identity} from "@/app/arrival/lib/server";
import {GET as streetView} from "@/app/api/respond/street-view/route";
export const dynamic="force-dynamic";
export async function GET(request:Request){return handle(async()=>{await identity(request);return streetView(request);});}
