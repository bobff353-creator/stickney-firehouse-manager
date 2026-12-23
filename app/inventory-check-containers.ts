import type {InventoryRow} from './inventory-index';
const text=(row:InventoryRow|undefined,key:string)=>String(row?.[key]??'');
const kinds=new Set(['bag','kit','toolbox','container']);
export type ChecklistNode={key:string;label:string;row?:InventoryRow;container:boolean;children:ChecklistNode[]};
const jumpBagSection = 'EMS Jump Bag · Fourth Shelf';
const jumpBagPockets = new Map([
 ['Jump Bag - Main Compartment', 'Main compartment'],
 ['Jump Bag - Top Mesh Pouch', 'Top mesh pouch'],
 ['Jump Bag - Small Side Pouch', 'Small side pouch'],
 ['Jump Bag - Large Side Pouch 1', 'Large side pouch 1'],
 ['Jump Bag - Large Side Pouch 2', 'Large side pouch 2'],
]);
const isJumpBagRow = (row?: InventoryRow) => text(row, 'compartment_label') === 'Fourth Shelf'
 && text(row, 'equipment_name').toLowerCase() === 'jump bag';

export function ambulanceJumpBagChecklist(unit: unknown, type: string) {
 return type === 'inventory' && (unit === '1205' || unit === '1207');
}

export function checklistLocation(row: InventoryRow, groupJumpBag: boolean) {
 const location = text(row, 'compartment_label');
 return groupJumpBag && (jumpBagPockets.has(location) || isJumpBagRow(row))
  ? jumpBagSection : location || 'Location not assigned';
}

/** Presentation only: retain every saved row/ID, including orphaned and legacy rows. */
export function checklistContainers(rows:InventoryRow[],equipment:InventoryRow[], groupJumpBag = false):ChecklistNode[]{
 const assets=new Map(equipment.map(row=>[text(row,'id'),row]));
 const linkedParents=new Set(equipment.filter(row=>{const parent=assets.get(text(row,'parent_equipment_id'));return parent&&text(parent,'id')!==text(row,'id')&&text(parent,'apparatus_id')===text(row,'apparatus_id')&&text(parent,'compartment_id')===text(row,'compartment_id');}).map(row=>text(row,'parent_equipment_id')));
 const containerKeys=new Set<string>();
 const nodes:ChecklistNode[]=rows.map(row=>{const assetId=text(row,'equipment_id'),container=kinds.has(text(assets.get(assetId),'item_type'))||linkedParents.has(assetId),key=container&&!containerKeys.has(assetId)?'container:'+assetId:'row:'+text(row,'id');if(container)containerKeys.add(assetId);return {key,label:text(row,'equipment_name')||text(row,'name')||'Unnamed item',row,container,children:[]};});
 const byAsset=new Map<string,ChecklistNode>();for(const node of nodes)if(!byAsset.has(text(node.row,'equipment_id')))byAsset.set(text(node.row,'equipment_id'),node);
 const parent=new Map<ChecklistNode,ChecklistNode>();
 for(const node of [...nodes]){
  const asset=assets.get(text(node.row,'equipment_id')),parentId=text(asset,'parent_equipment_id'),container=assets.get(parentId);
  if(!asset||!container||parentId===text(asset,'id')||text(asset,'apparatus_id')!==text(container,'apparatus_id')||text(asset,'compartment_id')!==text(container,'compartment_id'))continue;
  let target=byAsset.get(parentId);
  if(target?.row&&text(target.row,'compartment_label')!==text(node.row,'compartment_label'))continue;
  if(!target){target={key:'container:'+parentId,label:text(container,'name')||'Container',container:true,children:[]};byAsset.set(parentId,target);nodes.push(target);}
  // Break corrupt legacy cycles instead of hiding a saved check item.
  let ancestor:ChecklistNode|undefined=target;const seen=new Set<ChecklistNode>([node]);let cycle=false;
  while(ancestor){if(seen.has(ancestor)){cycle=true;break;}seen.add(ancestor);ancestor=parent.get(ancestor);}
  if(!cycle){parent.set(node,target);target.container=true;}
 }
 // Group by the saved pouch without creating any extra check results.
 const pocketsById = new Map<string,ChecklistNode>();
 for (const [child,target] of parent) {
  const asset=assets.get(text(child.row,'equipment_id'));
  const kit=assets.get(text(asset,'parent_equipment_id'));
  const pouches:unknown=kit?.kit_pouches;
  if(!Array.isArray(pouches)||!pouches.length){target.children.push(child);continue;}
  const pouch=pouches.find(p=>p.id===asset?.kit_pouch_id);
  const key=target.key+':pouch:'+(pouch?.id||'main');
  let pocket=pocketsById.get(key);
  if(!pocket){
    pocket={key,label:pouch?.name||'Main compartment',container:true,children:[]};
    pocketsById.set(key,pocket);target.children.push(pocket);
  }
  pocket.children.push(child);
 }
 const roots = nodes.filter(node => !parent.has(node));
 if (!groupJumpBag) return roots;

 // Aladtec lists the ambulance bag on the fourth shelf and its pockets as
 // separate locations. Group the view without moving assets or changing results.
 const jumpBag = roots.find(node => isJumpBagRow(node.row));
 const pouches = new Map<string, ChecklistNode>();
 const partOfBag = new Set<ChecklistNode>();
 for (const root of roots) {
  const pocket = jumpBagPockets.get(text(root.row ?? root.children[0]?.row, 'compartment_label'));
  if (!pocket) continue;
  const pouch = pouches.get(pocket) ?? {key:'ambulance-jump-bag:' + pocket,label:pocket,container:true,children:[]};
  pouch.children.push(root);
  pouches.set(pocket, pouch);
  partOfBag.add(root);
 }
 if (!partOfBag.size) return roots;
 const pockets = [...jumpBagPockets.values()].flatMap(pocket => pouches.get(pocket) ?? []);
 const combined: ChecklistNode = jumpBag
  ? {...jumpBag,label:jumpBagSection,container:true,children:[...jumpBag.children,...pockets]}
  : {key:'ambulance-jump-bag',label:jumpBagSection,container:true,children:pockets};
 const first = jumpBag ?? [...partOfBag][0];
 return roots.flatMap(root => root === first ? [combined] : partOfBag.has(root) ? [] : [root]);
}
export function containedProgress(node:ChecklistNode):{total:number;pending:number}{
 return node.children.reduce((count,child)=>{const nested=containedProgress(child);return {total:count.total+(child.row?1:0)+nested.total,pending:count.pending+(child.row?.result==='pending'?1:0)+nested.pending};},{total:0,pending:0});
}

/** The bag may have its own result or just group other rows. */
export function checklistProgressLabel(node: ChecklistNode, preview = false) {
 const contents = containedProgress(node);
 const total = contents.total + (node.row ? 1 : 0);
 const remaining = contents.pending + (node.row?.result === 'pending' ? 1 : 0);
 const count = total + (total === 1 ? ' check' : ' checks');
 return preview ? count : count + ' · ' + remaining + ' remaining';
}
