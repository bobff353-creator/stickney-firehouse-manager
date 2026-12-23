export const drugModes = ['medication','pass_fail','quantity','expiration_date','numeric','mileage','text','psi','fill_level','equipment_readings'] as const;
export const checkEntryOptions = [['pass_fail','Pass / fail'],['expiration_date','Expiration date'],['psi','Pressure (PSI)'],['fill_level','Fill level'],['quantity','Quantity count'],['medication','Medication count, expirations & locations'],['numeric','Numeric reading'],['mileage','Mileage / odometer'],['text','Text entry'],['equipment_readings','Quantity + readings for each item']] as const;
export const itemCheckFields = [['expiration_date','Expiration date'],['bottle_number','Bottle number'],['psi','Pressure (PSI)'],['fill_level','Fill level'],['text','Text entry']] as const;
export type ItemCheckField = typeof itemCheckFields[number][0];
export const responseArray = {expiration_date:'expirations',bottle_number:'bottleNumbers',psi:'pressures',fill_level:'fillLevels',text:'entries'} as const;
export type DrugSchema = {version:1;minimumPsi?:4100;title:string;mode:typeof drugModes[number];expectedQuantity:number;location:string;requiredFields?:ItemCheckField[]};
export type DrugResponse = {condition:string;count:string;expirations:string[];locations:string[];value:string;notes:string;pressures?:string[];fillLevels?:string[];entries?:string[];bottleNumbers?:string[]};
export const emptyDrugResponse = (): DrugResponse => ({condition:'',count:'',expirations:[],locations:[],value:'',notes:''});
function object(value: unknown): Record<string,unknown> | null {
  try {const parsed=typeof value==='string'?JSON.parse(value):value;return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null;}catch{return null;}
}
export function drugSchema(value: unknown): DrugSchema | null {
  const schema=object(value);
  return schema?.version===1&&typeof schema.title==='string'&&drugModes.includes(schema.mode as DrugSchema['mode'])&&Number.isInteger(schema.expectedQuantity)&&Number(schema.expectedQuantity)>0&&Number(schema.expectedQuantity)<=100&&typeof schema.location==='string'&&(schema.mode!=='equipment_readings'||(Array.isArray(schema.requiredFields)&&schema.requiredFields.every(field=>itemCheckFields.some(([key])=>key===field))))?schema as DrugSchema:null;
}
export function drugResponse(value: unknown): DrugResponse {
  const source=object(value),response=emptyDrugResponse();
  for(const key of ['condition','count','value','notes'] as const)response[key]=typeof source?.[key]==='string'?source[key]:'';
  response.expirations=Array.isArray(source?.expirations)?source.expirations.filter((date:unknown)=>typeof date==='string'):[];
  response.locations=Array.isArray(source?.locations)?source.locations.filter((location:unknown)=>typeof location==='string'):[];
  for(const key of ['pressures','fillLevels','entries','bottleNumbers'] as const)if(Array.isArray(source?.[key]))response[key]=source[key].filter((v:unknown)=>typeof v==='string');
  return response;
}
export function validDrugDate(value: string): boolean {
  const date=new Date(value+'T12:00:00Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
// Keep the full editor for multi-bottle entries and older, nonstandard counts.
export function singleRitBottle(schema: DrugSchema, draft: DrugResponse) {
  return schema.mode === 'equipment_readings' && schema.expectedQuantity === 1
    && /\br\.?\s*i\.?\s*t\b/i.test(schema.title)
    && schema.requiredFields?.length === 2 && schema.requiredFields.includes('bottle_number')
    && schema.requiredFields.includes('psi') && ['', '0', '1'].includes(draft.count)
    && (draft.pressures?.length ?? 0) <= 1 && (draft.bottleNumbers?.length ?? 0) <= 1;
}

export function lowDailyPressure(schema: DrugSchema, value: string) {
  return schema.minimumPsi === 4100 && value.trim() !== '' && Number(value) < 4100;
}
export function needsTopOff(schema: DrugSchema, response: DrugResponse) {
  return schema.mode === "psi" ? lowDailyPressure(schema, response.value)
    : schema.mode === "equipment_readings" && Boolean(response.pressures?.some(value => lowDailyPressure(schema, value)));
}
export const topOffMessage = "Top off bottle. Minimum 4,100 PSI. Recheck the pressure before saving.";

export function drugIssues(schema: DrugSchema,response: DrugResponse,today:string): string[] {
  const issues=response.condition==='issue'?['An issue was reported']:[];
  if(response.condition==='not_applicable')return [];
  if(['medication','quantity','equipment_readings'].includes(schema.mode)&&/^\d+$/.test(response.count)&&Number(response.count)<schema.expectedQuantity)issues.push(`Count ${response.count}; required ${schema.expectedQuantity}`);
  if(schema.mode==='medication')response.locations.forEach((location,index)=>{if(location.trim()&&location.trim().toLowerCase()!==schema.location.trim().toLowerCase())issues.push(`Container ${index+1}: observed at a different location`);});
  const dates=schema.mode==='medication'||(schema.mode==='equipment_readings'&&schema.requiredFields?.includes('expiration_date'))?response.expirations:schema.mode==='expiration_date'?[response.value]:[];
  dates.forEach((date,index)=>{if(date==='unknown')issues.push(`Container ${index+1}: expiration could not be verified`);else if(validDrugDate(date)&&date<today)issues.push(`Container ${index+1}: expired ${date}`);});
  if(schema.mode==='equipment_readings')for(const field of schema.requiredFields||[])if(field!=='expiration_date')(response[responseArray[field]]||[]).forEach((v,i)=>{if(v==='unknown')issues.push(`Item ${i+1}: ${field.replaceAll('_',' ')} could not be verified`);});
  if(schema.minimumPsi!==4100&&schema.mode==='equipment_readings'&&schema.requiredFields?.includes('bottle_number')&&schema.requiredFields.includes('psi')){
    (response.pressures||[]).forEach((pressure,index)=>{
      if(pressure && pressure!=='unknown' && Number.isFinite(Number(pressure)) && Number(pressure)!==4500) issues.push(`Bottle ${index+1}: ${pressure} PSI (4500 required)`);
    });
  }
  return issues;
}
export function drugErrors(schema:DrugSchema,response:DrugResponse,today:string,complete=true):string[]{
  const errors:string[]=[];
  if(needsTopOff(schema,response))errors.push(topOffMessage);
  if(response.condition&&!['satisfactory','issue','not_applicable'].includes(response.condition))errors.push('Choose a valid observed result.');
  if(response.count&&(!/^\d{1,3}$/.test(response.count)||Number(response.count)>100))errors.push('Enter a whole count from 0 to 100.');
  if(response.expirations.length>100||response.expirations.some(date=>date!==''&&date!=='unknown'&&!validDrugDate(date)))errors.push('Enter valid expiration dates or mark them unable to verify.');
  if(['numeric','mileage','psi'].includes(schema.mode)&&response.value&&(!/^(\d+(\.\d*)?|\.\d+)$/.test(response.value)||!Number.isFinite(Number(response.value))||Number(response.value)<0))errors.push('Enter a nonnegative decimal reading.');
  if(schema.mode==='psi'&&response.value&&Number(response.value)>6000)errors.push('Enter PSI from 0 to 6000.');
  if(schema.mode==='fill_level'&&response.value&&!['empty','quarter','half','three_quarters','full'].includes(response.value))errors.push('Choose a valid fill level.');
  if(schema.mode==='expiration_date'&&response.value&&response.value!=='unknown'&&!validDrugDate(response.value))errors.push('Enter a valid expiration date.');
  if(response.notes.length>4000||response.locations.length>100||response.locations.some(location=>location.length>240)||response.value.length>4000)errors.push('An entry is too long.');
  for(const [field,key] of Object.entries(responseArray)){
    const values=response[key as typeof responseArray[ItemCheckField]]||[];
    if(values.length>100||values.some(v=>v.length>(field==='text'?1000:30)))errors.push('An item reading is too long.');
    if(field==='psi'&&values.some(v=>v!==''&&v!=='unknown'&&(!/^(\d+(\.\d*)?|\.\d+)$/.test(v)||Number(v)>6000)))errors.push('Enter PSI from 0 to 6000 or mark unable to verify.');
    if(field==='fill_level'&&values.some(v=>v!==''&&!['empty','quarter','half','three_quarters','full','unknown'].includes(v)))errors.push('Choose a valid fill level.');
  }
  if(!complete)return errors;
  if(!response.condition)errors.push('Choose the observed result.');
  if(response.condition==='satisfactory'){
    if(['medication','quantity','equipment_readings'].includes(schema.mode)&&response.count==='')errors.push('Enter the actual quantity counted.');
    if(schema.mode==='equipment_readings')for(const field of schema.requiredFields||[]){const values=response[responseArray[field]]||[];if(values.length!==Number(response.count)||values.some(v=>!v.trim()))errors.push(`Record ${itemCheckFields.find(([key])=>key===field)?.[1]} for each item present.`);}
    if(schema.mode==='medication'){
      if(response.locations.length!==Number(response.count)||response.locations.some(location=>!location.trim()))errors.push('Record the observed location for each container present.');
      if(response.expirations.length!==Number(response.count)||response.expirations.some(date=>!date))errors.push('Record an expiration date for every container present, or mark unable to verify.');
    }
    if(['numeric','mileage','text','expiration_date','psi','fill_level'].includes(schema.mode)&&!response.value.trim())errors.push('Record the required reading.');
  }
  if((response.condition==='not_applicable'||drugIssues(schema,response,today).length)&&!response.notes.trim())errors.push('Explain the issue or why this item does not apply.');
  return errors;
}
export function drugSummary(schema:DrugSchema,response:DrugResponse):string{
  return [schema.title,`Observed result: ${response.condition.replaceAll('_',' ')||'Not recorded'}`,
    ['medication','quantity','equipment_readings'].includes(schema.mode)?`Quantity counted: ${response.count||'Not recorded'}; required ${schema.expectedQuantity}`:'',
    ...(schema.mode==='medication'?response.expirations.map((date,index)=>`Container ${index+1} expiration: ${date==='unknown'?'Unable to verify':date||'Not recorded'}`):[]),
    ...(schema.mode==='medication'?response.locations.map((location,index)=>`Container ${index+1} observed location: ${location||'Not recorded'}`):[]),
    ['numeric','mileage','text','expiration_date','psi','fill_level'].includes(schema.mode)?`${schema.mode==='psi'?'Pressure (PSI)':schema.mode==='fill_level'?'Fill level':'Reading'}: ${response.value==='unknown'?'Unable to verify':response.value.replaceAll('_',' ')||'Not recorded'}`:'',
    ...(schema.mode==='equipment_readings'?(schema.requiredFields||[]).flatMap(field=>(response[responseArray[field]]||[]).map((v,i)=>`Item ${i+1} ${itemCheckFields.find(([key])=>key===field)?.[1]}: ${v==='unknown'?'Unable to verify':v.replaceAll('_',' ')||'Not recorded'}`)):[]),
    response.notes.trim()?`Comments: ${response.notes.trim()}`:''].filter(Boolean).join('\n');
}

// Only complete dates become ISO values. Keep partial input visible for correction.
export function typedExpiration(input: string): string {
  const raw = input.trim();
  const parts = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(raw) ||
    /^(\d{2})(\d{2})(\d{4})$/.exec(raw);
  if (!parts) return raw === 'unknown' ? '' : raw;
  const iso = parts[3] + '-' + parts[1].padStart(2,'0') + '-' + parts[2].padStart(2,'0');
  return validDrugDate(iso) ? iso : raw;
}

export type CheckAlert = {
  targets: string[];
  groupId: string | null;
  missing: boolean;
  broken: boolean;
  failed: boolean;
  expired: boolean;
  op: string | null;
  level: number | null;
  psiBelow?: number | null;
};
export function checkAlertProblem(input: unknown,mode?:unknown,fields?:unknown,types?:unknown): string {
  if(input===null)return "";
  const rule=input as CheckAlert;
  if(!rule || !Array.isArray(rule.targets) || !rule.targets.length || rule.targets.length>4 ||
    rule.targets.some(t=>!["board","group","signout","duty"].includes(t))) return "Choose who should see this alert.";
  if(rule.targets.includes("group") ? !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(rule.groupId||"") : rule.groupId!==null)
    return "Choose a department group.";
  if(Object.keys(rule).some(k=>!["targets","groupId","missing","broken","failed","expired","op","level","psiBelow"].includes(k)) ||
    [rule.missing,rule.broken,rule.failed,rule.expired].some(v=>typeof v!=="boolean") ||
    (rule.op===null ? rule.level!==null : !["lt","lte","eq","gt","gte"].includes(rule.op) || ![0,1,2,3,4].includes(rule.level??-1)) ||
    !(rule.missing||rule.broken||rule.failed||rule.expired||rule.op||rule.psiBelow!=null))return "Choose at least one valid trigger.";
  if(rule.op && ((rule.op==="lt"&&rule.level===0)||(rule.op==="gt"&&rule.level===4))) return "Choose a fill comparison that can occur.";
  const has=(field:string)=>mode===undefined||mode===field||(mode==="equipment_readings"&&Array.isArray(fields)&&fields.includes(field));
  if(rule.psiBelow!=null&&(!Number.isInteger(rule.psiBelow)||rule.psiBelow<1||rule.psiBelow>6000||!has("psi")))
    return "Use a PSI reading with a threshold from 1 to 6000.";
  if(rule.op&&!has("fill_level")) return "Select Fill level in Checklists, or remove the fill trigger.";
  if(rule.expired&&mode!=="medication"&&(!has("expiration_date")||(mode==="expiration_date"&&!(Array.isArray(types)&&types.includes("drug")))))
    return "Select medication or quantity with expiration dates in Checklists, or remove the expiration trigger.";
  return "";
}
