import {equipmentGroups} from "./inventory-equipment-groups.ts";

const location = ["Rig","Compartment","Name"];
const asset = ["Manufacturer","Model","Serial number","Barcode","Purchase date","In service date","Expiration date"];
export const importTemplates = {
  equipment: {title:"Equipment & kits", required:[...location,"Quantity needed"],
    optional:["Group","Item kind","Container","Checklist",...asset,"Model year","Notes"],
    help:"Use one row per item at a location. Item kind can be individual, bag, kit, toolbox or case. For loose equipment leave Container blank. Import new containers before their contents. Checklist defaults to Inventory. Choose Daily, Weekly or Inventory."},
  medication: {title:"Medications",required:[...location,"Quantity needed"],
    optional:["Container","Quantity on hand","Expiration date","Barcode","Notes"],
    help:"Use the medication name and strength. One row per medication at a location. On-hand counts require an existing bag or case. Add multiple expiration batches in Contents. Medications go on Drug Check only."},
  air: {title:"Air packs & bottles",required:[...location,"Asset ID","Kind"],
    optional:[...asset,"SKU","Hydro test date","Hydro due date","Notes"],
    help:"Kind is pack or bottle. Use the department asset ID for each unit. Imported assets start as additional air check items. Assign seats and mounted bottles in Air packs & bottles."},
  maintenance: {title:"Maintenance history",required:["Rig","Repair date","Summary","Work performed"],
    optional:["Asset ID","Barcode","Service type","Cost","Vendor","Invoice","Technician","Labor hours","Mileage","Parts","Next service date","Next service mileage"],
    help:"Use one row per completed repair. Link an air asset by Asset ID or equipment by Barcode. Leave both blank for vehicle work. History does not change current service status."},
} as const;
export type ImportKind = keyof typeof importTemplates;
export type ImportRow = Record<string,string>;
export type Review = {line:number; status:"ready"|"skip"|"error"; reason:string; name:string; rig:string; location:string; rigId:string|null; fields:ImportRow};
export const serviceTypes = ["repair","inspection","preventive","recall","tires","fluids","electrical","body","other"];
export const importLimit = 250;
const normalize = (s:string) => s.toLowerCase().trim().replace(/[ _-]+/g," ");
const aliases:Record<string,string> = {"apparatus":"rig","unit":"rig","unit number":"rig","location":"compartment","item":"name","item name":"name","medication":"name","quantity":"quantity needed","qty":"quantity needed","quantity required":"quantity needed","equipment group":"group","serial":"serial number","asset number":"asset id","invoice number":"invoice","expiration":"expiration date","manufacturer name":"manufacturer","on hand":"quantity on hand","odometer":"mileage","performed by":"technician"};

export function csvTemplate(kind: ImportKind) {
  const {required,optional} = importTemplates[kind];
  return "\uFEFF"+[...required,...optional].join(",")+"\r\n";
}

// Quoted commas, escaped quotes and line breaks in service notes are valid CSV.
function cells(raw:string) {
  const data=raw.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  if (!data || data.includes("\0") || data.includes("\uFFFD")) throw Error("Choose a UTF-8 CSV file saved from your spreadsheet.");
  const result:string[][]=[];
  let row:string[]=[], cell="",quoted=false,closed=false;
  for(let i=0;i<=data.length;i++){
    const char=data[i]??"\n";
    if(quoted){
      if(char!=='"')cell+=char;
      else if(data[i+1]==='"'){cell+='"';i++;}
      else {quoted=false;closed=true;}
    } else if(char===","||char==="\n"){
      row.push(cell.trim());cell="";closed=false;
      if(row.length>40)throw Error("Too many columns. Start with the matching template.");
      if(char==="\n"){
        if(row.some(Boolean))result.push(row);
        if(result.length>importLimit+1)throw Error("Split the file into groups of 250 records or fewer.");
        row=[];
      }
    } else if(char==='"'&&!cell&&!closed)quoted=true;
    else if(closed||char==='"')throw Error("Check the quotation marks near row "+(result.length+1)+".");
    else cell+=char;
  }
  if(quoted)throw Error("The last quoted cell is incomplete.");
  return result;
}

function dateValue(text:string){
  const m=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const date=m?m[3]+"-"+m[1].padStart(2,"0")+"-"+m[2].padStart(2,"0"):text;
  if(!/^\d{4}-\d\d-\d\d$/.test(date)||date<"1900-01-01"||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date) return "";
  return date;
}

export function parseImport(kind:ImportKind,raw:string):ImportRow[]{
  const [head,...rows]=cells(raw);
  if(!head||!rows.length)throw Error("Add at least one record below the template headings.");
  const {required,optional}=importTemplates[kind];
  const known=[...required,...optional].map(normalize);
  const keys=head.map(column=>{
    const key=normalize(column);
    const field=Object.hasOwn(aliases,key)?aliases[key]:key;
    if(!known.includes(field))throw Error("Unrecognized column “"+column+"”. Use the "+importTemplates[kind].title+" template.");
    return field;
  });
  if(new Set(keys).size!==keys.length)throw Error("Two columns refer to the same field. Keep just one.");
  for(const field of required)if(!keys.includes(normalize(field)))throw Error("Missing column · "+field);
  return rows.map((values,index)=>{
    const invalid=(message:string):never=>{throw Error("Row "+(index+2)+" · "+message);};
    if(values.length!==head.length)invalid("The number of cells does not match the headings.");
    const row:ImportRow={};
    keys.forEach((key,i)=>{
      let v=values[i];
      if(!v)return;
      if(v.length>(["notes","work performed","parts"].includes(key)?1000:["barcode","serial number","asset id","sku"].includes(key)?80:180))invalid("Shorten "+key+".");
      if(key.endsWith("date")){
        v=dateValue(v);
        if(!v)invalid("Use a real "+key+" in YYYY-MM-DD or M/D/YYYY format.");
      }
      if(["quantity needed","quantity on hand","mileage","next service mileage","model year"].includes(key)&&!/^\d{1,7}$/.test(v))invalid("Use a whole number for "+key+".");
      if(["cost","labor hours"].includes(key)&&!/^\d{1,7}(\.\d{1,2})?$/.test(v))invalid("Use a positive number or zero for "+key+".");
      if(key==="group"){
        const match=equipmentGroups.find(([id,label])=>normalize(id)===normalize(v)||normalize(label).replace("&","and")===normalize(v).replace("&","and"));
        if(!match)return invalid("Choose a group listed in the column guide.");
        v=match[0];
      }
      if(["kind","item kind","checklist","service type"].includes(key))v=normalize(v);
      row[key.replaceAll(" ","_")]=v;
    });
    for(const field of required)if(!row[normalize(field).replaceAll(" ","_")])invalid("Enter "+field+".");
    if(row.quantity_needed && (+row.quantity_needed<1||+row.quantity_needed>(kind==="medication"?100:9999999)))invalid("Check quantity needed. Medications allow 1 to 100.");
    if(row.quantity_on_hand && +row.quantity_on_hand===0 && row.expiration_date)invalid("Leave expiration blank for zero on hand.");
    if(row.quantity_on_hand && !row.container)invalid("For an on-hand batch, enter the saved container.");
    if(row.model_year && (+row.model_year<1900||+row.model_year>2100))invalid("Check the model year.");
    if(row.kind && !["pack","bottle"].includes(row.kind))invalid("Kind must be pack or bottle.");
    if(row.item_kind && !["individual","bag","kit","toolbox","case"].includes(row.item_kind))invalid("Choose a listed item kind.");
    if(row.container&&row.item_kind&&row.item_kind!=="individual")invalid("Import containers separately from their contents.");
    if(row.checklist&&!["inventory","daily","weekly"].includes(row.checklist))invalid("Choose Daily, Weekly or Inventory.");
    if(row.service_type&&!serviceTypes.includes(row.service_type))invalid("Choose a service type from the column guide.");
    if(row.hydro_due_date<row.hydro_test_date)invalid("Hydro due date comes before the test date.");
    if(row.next_service_date<row.repair_date)invalid("Next service date comes before the repair date.");
    if(row.barcode&&row.asset_id&&kind==="maintenance")invalid("Use either Barcode or Asset ID for one repair.");
    return row;
  });
}
