'use client';
import {useMemo,useState,type ReactNode} from 'react';
import {checklistContainers,containedProgress,type ChecklistNode} from './inventory-check-containers';
import type {InventoryRow} from './inventory-index';
export default function InventoryGroupedChecklist({items,equipment,expandVisible=false,preview=false,visibleIds,renderItem,groupJumpBag=false}:{items:InventoryRow[];equipment:InventoryRow[];expandVisible?:boolean;preview?:boolean;visibleIds?:ReadonlySet<string>;renderItem:(row:InventoryRow)=>ReactNode;groupJumpBag?:boolean}){
 // Keep active editors in place if another administrator moves inventory mid-check.
 const [openedEquipment]=useState(()=>equipment.map(({id,name,item_type,parent_equipment_id,kit_pouches,kit_pouch_id,apparatus_id,compartment_id})=>({id,name,item_type,parent_equipment_id,kit_pouches,kit_pouch_id,apparatus_id,compartment_id}) as InventoryRow));
 const links=preview?equipment:openedEquipment;
 const nodes=useMemo(()=>checklistContainers(items,links,groupJumpBag),[items,links,groupJumpBag]);
 const visible=(row:InventoryRow)=>!visibleIds||visibleIds.has(String(row.id));
 function subtreeVisible(node:ChecklistNode):boolean {
  return Boolean(node.row&&visible(node.row))||node.children.some(subtreeVisible);
 }
 function render(node:ChecklistNode):ReactNode{
  if(!node.container)return node.row?<div key={node.key} hidden={!visible(node.row)}>{renderItem(node.row)}</div>:null;
  const progress=containedProgress(node);
  return <details open={expandVisible && subtreeVisible(node) ? true : undefined} className="check-container-group" key={node.key} hidden={!subtreeVisible(node)}><summary><strong>{node.label}</strong><span>{progress.total} {progress.total===1?'item':'items'} inside{!preview&&progress.total?` · ${progress.pending} remaining`:''}</span><span className="check-container-open">Show / hide contents</span></summary><div className="check-container-body"><p>{preview?'Read-only preview. Result controls stay disabled.':'Record each listed item separately. Saving the container does not check its contents.'}</p>{node.row?<div hidden={!visible(node.row)}>{renderItem(node.row)}</div>:<p>Container shown for grouping; only the listed items have check controls here.</p>}{node.children.length?node.children.map(render):<p>No contained items are listed on this checklist. Inventory setup controls which items appear on future checks.</p>}</div></details>;
 }
 return <>{nodes.map(render)}</>;
}
