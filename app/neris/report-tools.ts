import {getAt, humanLabel, type Section, type Values} from './model';

const modules:Record<string,string>={fire_detail:'FIRE',medical_details:'MEDICAL',hazsit_detail:'HAZSIT'};

export function visiblePaths(section:Section,payload:Values) {
  const types=payload.incident_types;
  return section.paths.filter(path=>{
    if(path==='base.department_neris_id')return false;
    if(!modules[path]||getAt(payload,path)!=null)return true;
    return Array.isArray(types)&&types.some(t=>t&&typeof t==='object'&&!Array.isArray(t)&&String(t.type).startsWith(modules[path]+'||'));
  });
}

const labels:Record<string,string>={
  'local.title':'Report details','base.department_neris_id':'Department','base.location':'Address',
  'base.point':'Map point','base.polygon':'Boundary','base.location_use':'Location use',
  dispatch:'Dispatch details','dispatch.call_arrival':'Call times','dispatch.location':'Dispatch location',
  'dispatch.unit_responses':'Dispatched units','dispatch.tactic_timestamps':'Dispatch tactic times',
  tactic_timestamps:'Incident tactic times',unit_responses:'Responding units','local.personnel':'Personnel',
  intervals:'Response intervals',actions_tactics:'Actions taken',aids:'Fire department aid',nonfd_aids:'Other aid',
  fire_detail:'Fire',medical_details:'EMS',hazsit_detail:'Hazardous situation',
};
export function fieldLabel(path:string){
  switch(path){
    case 'actions_tactics':return 'Department actions';
    case 'aids':return 'Fire department aid';
    case 'nonfd_aids':return 'Other agency assistance';
    case 'tactic_timestamps':return 'Incident tactic times';
    default:return humanLabel(path.split('.').at(-1)!);
  }
}
export function sectionLinks(step:string,paths:string[]){
  const targets=step==='core'?['local.title','base.department_neris_id',...paths]:
    step==='dispatch'?['dispatch','dispatch.call_arrival','dispatch.location','dispatch.unit_responses','dispatch.tactic_timestamps','tactic_timestamps']:
    step==='units'?[...paths,'local.personnel','intervals']:paths;
  return targets.map(path=>({path:'/'+path.replaceAll('.','/'),label:labels[path]||humanLabel(path.split('.').at(-1)!)}));
}

export function matchesChoice(value:string,query:string){
  const words=query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const text=(humanLabel(value)+' '+value).toLowerCase();
  return words.every(word=>text.includes(word));
}
