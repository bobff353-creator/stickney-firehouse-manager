import { readOperationalSignal } from '../../lib/operational-signals';
import { cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { ensureDatabase } from '../../../db/bootstrap';
import { permissionsForEmail } from '../../server-permissions';
import { getPortalDepartment } from '../../department-portal';
import { getPortalStorage } from '../../portal-storage';
import { stickneyBoard } from '../../respond-device';
import { releaseIdentity } from '../../system-health-model';
import { tvCookie, hashToken } from '../../tv-gate';
import { tvStore, TvConflict } from '../../tv-store';
import { audience, validateProfile, validateMemo, uuid, type Memo } from '../../tv-model';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const json=(body:unknown,status=200)=>Response.json(body,{headers,status});
const fail=(error:string,status=400)=>json({error},status);
const denied=()=>fail('Station screen access is required.',403);
const version=()=>releaseIdentity({...process.env,APP_BUILD_SHA:process.env.APP_BUILD_SHA}).commit??'local';
const fileKey=(dept:string,id:string)=>'station-tv/'+dept+'/'+id;
const fileType=(m:Memo)=>m.format==='pdf'?'application/pdf':'image/jpeg';
async function serve(request:Request){
  const writing=request.method==='POST', url=new URL(request.url);
  if(writing&&request.headers.get('origin')!==url.origin)return denied();
  const department=await getPortalDepartment();
  const user=request.headers.get('x-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email');
  if(!user||!email||!stickneyBoard(department.id)||department.isolated||request.headers.get('x-department-id')!==department.id)return denied();
  const db=await ensureDatabase();
  const grants=await permissionsForEmail(email,db);
  if(!grants.has('operations_board.view'))return denied();
  const jar=await cookies();
  const token=jar.get(tvCookie)?.value;
  const hash=token?hashToken(token,user,department.id):'';
  const admin=!token&&grants.has('settings.manage');
  const store=tvStore(db,department.id);
  const {state,raw}=await store.load();
  const now=Date.now();
  const screen=state.screens.find(s=>hash&&state.bindings[s.id]?.hash===hash);
  const memos=state.memos.filter(m=>audience(m,screen?.id??'',now));
  if(!writing){
    const file=url.searchParams.get('file');
    if(file){
      if(token&&!screen)return denied();
      const m=state.memos.find(m=>uuid(file)&&m.media===file&&(admin||memos.includes(m)||(!token&&m.end>now&&m.start<=now&&m.format==='pdf')));
      if(!m)return denied();
      const item=await getPortalStorage().get(fileKey(department.id,m.media));
      if(!item)return fail('Attachment unavailable.',404);
      return new Response(item.body,{headers:{...headers,'Content-Type':item.httpMetadata.contentType||fileType(m),'Content-Disposition':m.format==='pdf'?'attachment; filename="Station-memo.pdf"':'inline','Content-Security-Policy':"default-src 'none'; sandbox"}});
    }
    if(url.searchParams.get('view')==='shared'&&!token){
      const nextStart=state.memos.filter(m=>!m.targets.length&&m.start>now).sort((a,b)=>a.start-b.start)[0]?.start;
      return json({screen:null,memos,nextStart});
    }
    if(!admin)return denied();
    return json({revision:state.revision,screens:state.screens,memos:state.memos.filter(m=>m.end>now),health:await store.health(state.screens),version:version(),canDispatch:grants.has('respond_devices.manage')});
  }
  if(Number(request.headers.get('content-length'))>3400000)return fail('Use an attachment up to 3 MB.');
  const form=request.headers.get('content-type')?.includes('multipart/form-data')?await request.formData():null;
  const text=form?String(form.get('data')):await request.text();
  if(text.length>10000)return fail('Screen settings are too long.');
  let body;
  try{body=JSON.parse(text);}catch{return fail('Check the screen settings.');}
  const action=body?.action;
  if(action==='check'||action==='start'){
    if(!grants.has('field_preplans.view'))return fail('This station account needs both Live Operations and Respond access.',403);
    if(screen){
      if(body.applied===screen.revised&&body.heartbeat!==false){
        await store.heartbeat(screen.id,{when:now,version:/^[a-f0-9]{12}$/.test(body.version)?body.version:'local',applied:screen.revised,
          reload:uuid(body.reload)?body.reload:'',delayed:body.delayed!==false,sound:body.sound===true});
      }
      // The same verified session renews the private revision lease. Include
      // visible IDs so scheduled posts appear and expire without early release.
      const operational=await readOperationalSignal(request,[...grants]);
      const revision=state.revision+':'+memos.map(m=>m.id).join(',');
      if(body.revision===revision&&body.applied===screen.revised&&body.reload===screen.reload){
        return json({unchanged:true,operational});
      }
      return json({screen,memos,version:version(),revision,operational});
    }
    if(action==='check')return json({screen:null});
    const secret=randomBytes(32).toString('hex');
    const pending=await store.requestCode(hashToken(secret,user,department.id),user,now);
    jar.set(tvCookie,secret,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:31536000});
    return json({code:pending.code,expires:pending.expires});
  }
  if(!admin)return denied();
  if(body.revision!==state.revision)throw new TvConflict('Settings changed in another session. Reload the list and check your draft.');
  const id=body.id;
  const current=state.screens.find(s=>s.id===id);
  state.spent=state.spent.filter(b=>b.expires>now);
  state.memos=state.memos.filter(m=>m.end>now);
  if(action==='profile'){
    let profile;
    try{profile=validateProfile(body.profile);}catch(e){return fail((e as Error).message);}
    if(!grants.has('respond_devices.manage')&&(profile.respondSeconds!==(current?.respondSeconds??45)||profile.unit!==(current?.unit??'')||profile.tone!==(current?.tone??'silent')))return denied();
    if(state.screens.some(s=>s.id!==id&&s.name.toLowerCase()===profile.name.toLowerCase()))return fail('Each TV needs a different name.');
    if(current)Object.assign(current,profile,{revised:crypto.randomUUID()});
    else {
      if(id||!/^\d{6}$/.test(body.code)||state.screens.length>=24)return fail('Check the six-digit code. Up to 24 TVs can be paired.');
      const next=crypto.randomUUID();
      await store.pair(state,String(body.code),next,now);
      state.screens.push({...profile,id:next,revised:crypto.randomUUID(),reload:''});
    }
  }else if(action==='revoke'&&current){
    state.spent.push(state.bindings[id]);
    delete state.bindings[id];
    state.screens=state.screens.filter(s=>s.id!==id);
    state.memos=state.memos.filter(m=>m.targets.length!==1||m.targets[0]!==id).map(m=>({...m,targets:m.targets.filter(t=>t!==id)}));
  }else if(action==='reload'&&current){
    current.reload=crypto.randomUUID();
  }else if(action==='remove'&&state.memos.some(m=>m.id===id)){
    state.memos=state.memos.filter(m=>m.id!==id);
  }else if(action==='memo'){
    if(state.memos.length>=24)return fail('End a message before adding another. Up to 24 can be active or scheduled.');
    const upload=form?.get('file');
    const file=upload instanceof File?upload:null;
    let memo;
    try{
      memo=validateMemo({...body.memo,id:crypto.randomUUID(),media:file?crypto.randomUUID():'',format:file?(file.type==='application/pdf'?'pdf':'photo'):'logo'},state.screens,now);
    }catch(e){return fail((e as Error).message);}
    if(memo.type==='override'&&state.memos.some(m=>m.type==='override'&&m.start<memo.end&&memo.start<m.end))return fail('End the overlapping override first.');
    if(file){
      if(!file.size||file.size>3145728)return fail('Choose a photo or PDF up to 3 MB.');
      const head=Buffer.from(await file.slice(0,12).arrayBuffer());
      const mime=head.subarray(0,5).toString()==='%PDF-'?'application/pdf':head.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':
        head.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':'';
      if(!mime||file.type!==mime)return fail('Choose a valid JPG, PNG or PDF.');
      await getPortalStorage().put(fileKey(department.id,memo.media),file.stream(),{httpMetadata:{contentType:mime}});
    }
    state.memos.unshift(memo);
    try{return json({revision:await store.save(state,raw,user,action)});}
    catch(error){
      if(file&&error instanceof TvConflict)await getPortalStorage().delete(fileKey(department.id,memo.media)).catch(()=>undefined);
      throw error;
    }
  }else return fail('Choose a current screen or message.');
  return json({revision:await store.save(state,raw,user,action)});
}
async function handle(request:Request){
  try{return await serve(request);}catch(e){
    if(e instanceof TvConflict)return fail(e.message,409);
    return fail('The station update could not be confirmed. Reload before retrying.',503);
  }
}
export const GET=handle;
export const POST=handle;
