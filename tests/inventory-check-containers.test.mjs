import test from 'node:test';
import assert from 'node:assert/strict';
import {ambulanceJumpBagChecklist,checklistContainers,checklistLocation,containedProgress,checklistProgressLabel} from '../app/inventory-check-containers.ts';
const asset=(id,parent=null,type='individual',rig='engine',location='cab')=>({id,name:id,item_type:type,parent_equipment_id:parent,apparatus_id:rig,compartment_id:location});
const row=(id,result='pending',location='Cab')=>({id:'saved-'+id,equipment_id:id,equipment_name:id,compartment_label:location,result});
const flatten=nodes=>nodes.flatMap(node=>[...(node.row?[node.row]:[]),...flatten(node.children)]);
test('container groups preserve every saved ID, separate results and child progress without changing records',()=>{
 const equipment=[asset('bag',null,'bag'),asset('tool','bag'),asset('spare','bag'),asset('loose')],rows=[row('bag','pass'),row('tool'),row('spare','pass'),row('loose')],before=structuredClone(rows);
 const groups=checklistContainers(rows,equipment),bag=groups.find(node=>node.label==='bag');
 assert.deepEqual(containedProgress(bag),{total:2,pending:1});assert.deepEqual(flatten(groups).map(r=>r.id).sort(),rows.map(r=>r.id).sort());assert.deepEqual(rows,before);
 assert.equal(bag.row.result,'pass');assert.equal(bag.children[0].row.result,'pending');
});
test('search/status filters can retain child access when the container row is not shown',()=>{
 const result=checklistContainers([row('tool')],[asset('box',null,'toolbox'),asset('tool','box')]);
 assert.equal(result[0].label,'box');assert.equal(result[0].row,undefined);assert.equal(result[0].children[0].row.id,'saved-tool');
 const before=checklistContainers([row('box'),row('tool')],[asset('box',null,'toolbox'),asset('tool','box')]);assert.equal(before[0].key,result[0].key,'saving/hiding the parent must not remount child editors');
});
test('orphaned, moved, foreign and cyclic legacy links never hide or duplicate check rows',()=>{
 const equipment=[asset('a','b','kit'),asset('b','a','bag'),asset('orphan','missing'),asset('foreignChild','foreignBox'),asset('foreignBox',null,'bag','ambulance'),asset('movedChild','movedBox'),asset('movedBox',null,'bag','engine','rear')];
 const rows=equipment.map(x=>row(x.id)),groups=checklistContainers(rows,equipment);
 assert.deepEqual(flatten(groups).map(r=>r.id).sort(),rows.map(r=>r.id).sort());
 for(const id of ['orphan','foreignChild','movedChild'])assert.ok(groups.some(node=>node.row?.equipment_id===id));
});
test('saved location differences remain separate and empty containers still open their own check',()=>{
 const groups=checklistContainers([row('bag','pending','Old cab'),row('child','pending','Rear')],[asset('bag',null,'bag'),asset('child','bag')]);
 assert.equal(groups.length,2);assert.equal(groups[0].container,true);assert.deepEqual(containedProgress(groups[0]),{total:0,pending:0});
});
test('duplicate legacy container rows retain unique rendered keys and separate saved IDs',()=>{
 const rows=[row('bag'),{...row('bag'),id:'second-saved-bag'},row('child')],groups=checklistContainers(rows,[asset('bag',null,'bag'),asset('child','bag')]);
 assert.equal(new Set(groups.map(node=>node.key)).size,groups.length);assert.deepEqual(flatten(groups).map(r=>r.id).sort(),rows.map(r=>r.id).sort());
});
test('explicit legacy parent links work even before the bag grouping type was recorded',()=>{
 const equipment=[asset('legacy-bag'),asset('tool','legacy-bag')],full=checklistContainers([row('legacy-bag'),row('tool')],equipment),filtered=checklistContainers([row('tool')],equipment);
 assert.equal(full[0].container,true);assert.equal(full[0].children[0].row.equipment_id,'tool');assert.equal(full[0].key,filtered[0].key);
});

test('ambulance Jump Bag groups the verified pouches without rewriting their location or saved results', () => {
 const bag = {...row('bag','pass','Fourth Shelf'),equipment_name:'Jump bag'};
 const cuff = row('cuff','pending','Jump Bag - Main Compartment');
 const glove = row('glove','pass','Jump Bag - Small Side Pouch');
 const pediatric = row('pediatric','pending','Pediatric Jump Bag');
 const existingOxygenBag = row('O2 bag','pending','Fourth Shelf');
 const rows = [pediatric,cuff,bag,glove,existingOxygenBag];
 const before = structuredClone(rows);
 const active = ambulanceJumpBagChecklist('1205','inventory');
 const group = checklistContainers(rows,[],active).find(node=>node.row?.id===bag.id);
 assert.equal(checklistLocation(cuff,active),checklistLocation(bag,active));
 assert.equal(checklistLocation(existingOxygenBag,active),'Fourth Shelf');
 assert.deepEqual(group.children.map(node=>node.label),['Main compartment','Small side pouch']);
 assert.deepEqual(containedProgress(group),{total:2,pending:1});
 assert.deepEqual(flatten(checklistContainers(rows,[],true)).map(item=>item.id).sort(),rows.map(item=>item.id).sort());
 assert.deepEqual(rows,before);
 assert.equal(ambulanceJumpBagChecklist('1207','inventory'),true);
 assert.equal(ambulanceJumpBagChecklist('1207','drug'),false);
 assert.equal(ambulanceJumpBagChecklist('1204','inventory'),false);
 assert.equal(checklistContainers([cuff],[],true)[0].children[0].children[0].row.id,cuff.id);
});

test('the same pouch holds equipment and supplies with independent crew results',()=>{
 const kit={...asset('kit',null,'kit'),kit_pouches:[{id:'a',name:'Upper'}]};
 const tools=['light','pads'].map(id=>({...asset(id,'kit'),kit_pouch_id:'a'}));
 tools[1].item_type='consumable';
 const [root]=checklistContainers([row('light','pass'),row('pads','pending'),row('book','pending')],[kit,...tools,asset('book','kit')]);
 assert.deepEqual(root.children.map(p=>p.label),['Upper','Main compartment']);
 assert.equal(root.children[0].children.length,2);
 assert.deepEqual(containedProgress(root),{total:3,pending:2});
});
test('bag summary counts separately checked bags and cylinders without counting grouping headers',()=>{
 const equipment=[asset('EMS Bag',null,'bag'),asset('O2','EMS Bag')];
 const label=(rows,preview=false)=>checklistProgressLabel(checklistContainers(rows,equipment)[0],preview);
 assert.equal(label([row('EMS Bag'),row('O2')]),'2 checks · 2 remaining');
 assert.equal(label([row('EMS Bag'),row('O2','pass')]),'2 checks · 1 remaining');
 assert.equal(label([row('EMS Bag','pass'),row('O2')]),'2 checks · 1 remaining');
 assert.equal(label([row('EMS Bag','pass'),row('O2','pass')]),'2 checks · 0 remaining');
 assert.equal(label([row('O2')]),'1 check · 1 remaining');
 assert.equal(label([row('EMS Bag')]),'1 check · 1 remaining');
 assert.equal(label([row('EMS Bag'),row('O2')],true),'2 checks');
});
