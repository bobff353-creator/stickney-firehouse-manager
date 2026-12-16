import { compile } from './board-links-harness.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
const gate=compile('app/tv-gate.ts',{});
const model=compile('app/tv-model.ts',{});
const store=compile('app/tv-store.ts',{});
const context=new AsyncLocalStorage();
const dept='14a76771-4c24-481b-8def-e6cce005c17b';
export function tvHarness(db){
  const files=new Map();
  const api=compile('app/api/station-tv/route.ts',{
    '../../lib/operational-signals':{readOperationalSignal:async(req,grants)=>grants.includes('operations_board.view')?{verified:true}:null},
    'next/headers':{cookies:async()=>context.getStore().jar},
    '../../../db/bootstrap':{ensureDatabase:async()=>db},
    '../../server-permissions':{permissionsForEmail:async email=>new Set(email==='admin'?['operations_board.view','settings.manage','respond_devices.manage','field_preplans.view']:email==='tv'?['operations_board.view','field_preplans.view']:[])},
    '../../department-portal':{getPortalDepartment:async()=>({id:dept,isolated:false})},
    '../../portal-storage':{getPortalStorage:()=>({put:async(k,v,o)=>files.set(k,{body:await new Response(v).arrayBuffer(),httpMetadata:o.httpMetadata}),get:async k=>files.get(k),delete:async k=>files.delete(k)})},
    '../../respond-device':compile('app/respond-device.ts',{}),
    '../../system-health-model':{releaseIdentity:()=>({commit:'111111111111'})},
    '../../tv-gate':gate,'../../tv-store':store,'../../tv-model':model
  });
  return async function run({role='admin',cookie='',query='',body,origin='http://localhost',department=dept,mime='application/json'}={}){
    const method=body?'POST':'GET';
    const request=new Request('http://localhost/api/station-tv'+query,{method,headers:{origin,'content-type':mime,'x-department-id':department,'x-authenticated-user-id':'user-'+role,'oai-authenticated-user-email':role},...(body?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})});
    const jar={get:()=>cookie?{value:cookie}:undefined,set:(_,v)=>{cookie=v;}};
    const response=await context.run({jar},()=>api[method](request));
    return {response,cookie};
  };
}
