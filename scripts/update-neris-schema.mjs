// Stage an API candidate for review. A raw download cannot replace the pilot's
// migration metadata or establish compatibility with old saved reports.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
const source='https://api.neris.fsri.org/openapi.json';
const current=JSON.parse(await fs.readFile('app/neris/schema.json','utf8'));
const response=await fetch(source);
if(!response.ok)throw Error('Schema download failed: '+response.status);
const raw=await response.text(),api=JSON.parse(raw);
const schemas=api.components.schemas,selected={};
function visit(node){
  if(!node||typeof node!=='object')return;
  if(node.$ref){
    const key=node.$ref.split('/').pop();
    if(!Object.hasOwn(selected,key)){
      if(!Object.hasOwn(schemas,key))throw Error('Missing '+key);
      selected[key]=schemas[key];
      visit(schemas[key]);
    }
  }
  for(const [key,value] of Object.entries(node))if(key!=='examples')visit(value);
}
if(!api.info.version||!schemas.IncidentPayload)throw Error('Missing API version or IncidentPayload.');
visit({$ref:'#/components/schemas/IncidentPayload'});
const candidate={
  source,version:api.info.version,verifiedAt:new Date().toISOString().slice(0,10),
  sha256:crypto.createHash('sha256').update(raw).digest('hex'),
  root:'IncidentPayload',components:{schemas:selected},
};
const output='outputs/neris-openapi-candidate.json';
await fs.mkdir('outputs',{recursive:true});
const json=JSON.stringify(candidate,(k,v)=>k==='examples'?undefined:v,2);
await fs.writeFile(output,json+'\n');
const before=current.components.schemas,after=JSON.parse(json).components.schemas;
const changes=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>!isDeepStrictEqual(before[k],after[k]));
console.log('API',candidate.version,'saved for comparison at',output);
console.log('Changed definitions, including descriptions:',changes.length,changes.join(', '));
console.log('Review field rules, schema metadata and saved report compatibility before updating app/neris/schema.json.');
