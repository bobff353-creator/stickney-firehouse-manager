import test from 'node:test';
import assert from 'node:assert/strict';
import {isChecklistLocation,isEmpty1203Placeholder,inventoryAdminGroups,inventoryLocationFilter} from '../app/inventory-location-filter.ts';
const locations=[{id:'cab',apparatus_id:'engine',label:'Cab'},{id:'rear',apparatus_id:'engine',label:'Rear'},{id:'other',apparatus_id:'ambulance',label:'Cab'}];
const item=(id,location,parent=null,type='individual',rig='engine')=>({id,name:'Same name',apparatus_id:rig,compartment_id:location,parent_equipment_id:parent,item_type:type});
const items=[item('bag','cab',null,'bag'),item('tool','cab','bag'),item('loose','cab'),item('box','rear',null,'toolbox'),item('wrench','rear','box'),item('foreign','other',null,'bag','ambulance'),item('orphan','gone'),item('unassigned',null),{...item('retired','cab',null,'kit'),retired_at:'2026-01-01'}];
const run=(locationId='',containerId='',rigId='engine')=>inventoryLocationFilter(items,locations,'engine',{rigId,locationId,containerId});
test('directory groups by saved parent before paging and keeps child searches in context', () => {
 const children=[item('battery','cab','bag'),item('detector','cab','bag')];
 const rows=[...children, ...Array.from({length:25},(_,i)=>item('loose'+i,'cab')),items[0]];
 const groups=inventoryAdminGroups(rows,rows);
 assert.equal(groups.length,26);
 assert.equal(groups[0].item.id,'bag');
 assert.deepEqual(groups[0].children,children);
 const hits=inventoryAdminGroups([children[1]],rows);
 assert.deepEqual(hits,[{item:items[0],children:[children[1]],total:2}]);
 assert.equal(inventoryAdminGroups([items[0]],rows)[0].children.length,0);
});
test('unavailable or mismatched parents do not hide equipment or borrow names from other rigs', () => {
 const loose=[item('a','cab','retired'),item('b','cab','foreign'),item('c','cab','box'),item('d','cab','gone')];
 assert.deepEqual(inventoryAdminGroups(loose,[...items,...loose]).map(group=>group.item),loose);
});
test('location and container filters use saved IDs and preserve records with duplicate names',()=>{
 const before=structuredClone(items),result=run('cab','bag');
 assert.deepEqual(result.items.map(x=>x.id),['bag','tool']);assert.deepEqual(result.containers.map(x=>x.id),['bag']);assert.deepEqual(items,before);
 assert.deepEqual(run('rear','box').items.map(x=>x.id),['box','wrench']);
 assert.deepEqual(run('cab','loose').items.map(x=>x.id),['bag','loose']);
});
test('a stale container or rig selection cannot hide items in the next location or leak another rig',()=>{
 assert.equal(run('rear','bag').containerId,'');assert.deepEqual(run('rear','bag').items.map(x=>x.id),['box','wrench']);
 assert.equal(run('cab','bag','ambulance').locationId,'');assert.equal(run('cab','bag','ambulance').containerId,'');
 assert.ok(!run().items.some(x=>['foreign','retired'].includes(x.id)));
});
test('unassigned and orphaned saved locations stay reachable, even with no containers',()=>{
 assert.equal(run().hasUnassigned,true);assert.ok(run().locations.some(x=>x.id==='gone'));
 assert.deepEqual(run('gone').items.map(x=>x.id),['orphan']);assert.deepEqual(run('unassigned').items.map(x=>x.id),['unassigned']);
 assert.equal(run('gone').containers.length,0);
});
test('containers with explicit saved children remain selectable before their grouping type is updated',()=>{
 const result=inventoryLocationFilter([item('legacy','cab'),item('child','cab','legacy')],locations,'engine',{rigId:'engine',locationId:'cab',containerId:'legacy'});
 assert.equal(result.containers.length,1);assert.deepEqual(result.items.map(x=>x.id),['legacy','child']);
});

const stickney = "14a76771-4c24-481b-8def-e6cce005c17b";
const weekly = {item_type:"individual",source_form:"1203 Weekly Check (FRONTLINE) form 251",check_types:["weekly"]};
test("fleet storage excludes only verified imported inspection groups in Stickney", () => {
  for (const label of ["Vehicle","Front Tires","Rear Tires","Pump / Booster & Foam Tank","  front  TIRES ",
    "Pump / Booster Tank","Tools & Equipment","Disinfection / Cleaning","Engine Compartment","Lights & Electrical",
    "Oxygen","Cot","Miscellaneous","Mechanical"]) {
    assert.equal(isChecklistLocation(stickney,label,[weekly]),true,label);
    assert.equal(isChecklistLocation("other",label,[weekly]),false);
    assert.equal(isChecklistLocation(stickney,label,[]),false);
  }
  assert.ok(isChecklistLocation(stickney,"Mechanical",[{...weekly,source_form:"Division XI Weekly Light Tower Trailer Check, Aladtec form 393"}]));
  assert.ok(isChecklistLocation(stickney,"Pump / Booster Tank",[{...weekly,source_form:"Stickney Engine 1204 weekly pump checklist"}]));
  assert.ok(isChecklistLocation(stickney,"Vehicle",[{...weekly,check_types:[],source_form:"1209 Daily Check form 268"}]));
});
test("mixed, physical, newly configured and asset locations stay visible", () => {
  for (const label of ["Cab","Cab - Cabinet","SCBA","Pump tools","Oxygen Bag","Engineer's Panel (Compartment 3)","Hose","Inventory","1","pump"]) {
    assert.equal(isChecklistLocation(stickney,label,[weekly]),false,label);
  }
  for (const asset of [{check_types:["daily","inventory"]},{check_types:["drug"]},{check_types:["air_pack"]},
    {source_form:null},{source_form:"Manual"},{serial_number:"123"},{barcode:"001"},{scba_asset_kind:"pack"},
    {parent_equipment_id:"box"},{item_type:"kit"},{check_types:null}]) {
    assert.equal(isChecklistLocation(stickney,"Tools & Equipment",[weekly,{...weekly,...asset}]),false);
  }
});
test("storage filters keep orphaned records reachable without reintroducing inspection sections", () => {
  const inspection = {id:"psi",apparatus_id:"engine",label:"Front Tires"};
  const everyLocation = [...locations,inspection];
  const everyItem = [...items,item("gauge","psi")];
  const selection = {rigId:"engine",locationId:"",containerId:""};
  const storage = inventoryLocationFilter(everyItem,locations.map(place=>({...place})),"engine",selection,everyLocation);
  assert.ok(storage.locations.some(row=>row.id==="gone"));
  assert.ok(!storage.locations.some(row=>row.id==="psi"));
  assert.ok(!storage.items.some(row=>row.id==="gauge"));
  const checks = inventoryLocationFilter(everyItem,everyLocation,"engine",{...selection,locationId:"psi"});
  assert.deepEqual(checks.items.map(row=>row.id),["gauge"]);
});

test("only the nine original empty locations from the 1203 setup are hidden", () => {
  for (const label of ["1","2","3","4","5","6","7","8","pump"]) {
    const row = {label,created_at:"2026-07-31T14:00:00+00:00"};
    assert.ok(isEmpty1203Placeholder(stickney,"1203",row,[]));
    assert.ok(!isEmpty1203Placeholder(stickney,"1203",row,[item("equipment","cab")]));
    assert.ok(!isEmpty1203Placeholder(stickney,"1203",{...row,created_at:"2026-12-19T12:00:00Z"},[]));
    assert.ok(!isEmpty1203Placeholder(stickney,"1203",{...row,label:"Compartment "+label},[]));
    assert.ok(!isEmpty1203Placeholder(stickney,"1204",row,[]));
    assert.ok(!isEmpty1203Placeholder("other","1203",row,[]));
  }
});
