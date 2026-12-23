import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {trainingModules} from './helpers/training-modules.mjs';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import {meterTemplate} from '../app/inventory-meter-model.ts';
import {drugSchema} from '../app/inventory-drug-model.ts';
import {openRepair} from '../app/inventory-workspace-filters.ts';
import * as dailyModel from '../app/inventory-daily.ts';
import * as vehicleReadings from '../app/inventory-vehicle-readings.ts';

// Render and exercise the real checklist row without a production session or database.
const source=fs.readFileSync(new URL('../app/inventory-operations.tsx',import.meta.url),'utf8');
const helpers=source.slice(source.indexOf('function isNumericReadingItem'),source.indexOf('const repairStages'));
const renderer=source.slice(source.indexOf('  const renderActiveItem ='),source.indexOf('  const remainingForCheck ='));
const compiled=ts.transpileModule(helpers+renderer+'\nreturn renderActiveItem;', {compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(reading='',canCheck=true,overrides={}) {
 const state={saved:[],issue:null};
 const scope={weeklyRecurrenceLabel:()=>null,...dailyModel,...vehicleReadings,vehicleReadings:{},activeCheckType:'daily',templateType:'daily',drugSchema,meterTemplate,value:(row,key)=>String(row[key]??''),canCheck,numericReadings:{item:reading},busy:'',openOrdersByEquipment:new Map(),activeAllowsRelocation:false,pendingLocationChangeByEquipmentId:new Map(),itemSaveError:null,
  data:{exceptions:[],workOrders:[]},repairsForFinding:trainingModules()('app/equipment-continuity-model.ts').repairsForFinding,openRepair,setNumericReadings:()=>{},recordCheckItems:(_key,payload)=>state.saved.push(payload),setDeficiencyAssignees:()=>{},setDeficiencyItem:item=>{state.issue=item;},...overrides};
 const render=new Function('require','exports',...Object.keys(scope),compiled)(()=>jsx,{},...Object.values(scope));
 return {state,render:(name,extra={},preview=false)=>render({id:'item',equipment_name:name,result:'pending',response_type:'pass_fail',...extra},preview)};
}
function elements(node,type) {
 if (!node || typeof node!=='object') return [];
 if (Array.isArray(node)) return node.flatMap(child=>elements(child,type));
 return [...(node.type===type?[node]:[]),...elements(node.props?.children,type)];
}
test('daily and weekly mileage labels require a number before saving',()=>{
 for(const name of ['Record miles','Record mileage','Odometer']) {
  for(const reading of ['', '-1','not a number','12000.5']) {
   const f=fixture(reading);const row=f.render(name);const inputs=elements(row,'input');const buttons=elements(row,'button');
   assert.equal(inputs.length,1);assert.equal(inputs[0].props.type,'number');
   assert.equal(buttons.length,1);assert.equal(buttons[0].props.disabled,reading!=='12000.5');
   if(!buttons[0].props.disabled) {buttons[0].props.onClick();assert.equal(f.state.saved[0].numericReading,reading);}
   assert.match(renderToStaticMarkup(row),/Current mileage \/ odometer/);
  }
 }
});
test('all matching oil and transmission checks expose level choices and retain issue handling',()=>{
 for(const name of ['Engine oil','Engine oil in range','Transmission fluid (vehicle must be on and in neutral)']) {
  const f=fixture();const row=f.render(name);const buttons=elements(row,'button');
  assert.deepEqual(buttons.map(button=>button.props.children),['Low','In range','High']);
  buttons[1].props.onClick();assert.equal(f.state.saved[0].notes,'Fluid level: In range');
  for(const index of [0,2]) {buttons[index].props.onClick();assert.equal(f.state.issue.notes,`Fluid level: ${buttons[index].props.children}`);}
  const html=renderToStaticMarkup(f.render(name,{result:'failed',notes:'Fluid level: Low\nNeeds attention'}));
  assert.match(html,/Fluid level: Low/);
  assert.ok(elements(fixture('',false).render(name),'button').every(button=>button.props.disabled));
 }
});
test('coolant buttons retain each saved reading format and route low or high to the issue form',async()=>{
  const checks=[
    ['1b50ddee-1981-4ee5-927b-3f2e9120541b','daily'],
    ['98bb0fd3-c7d6-4987-8bd6-1fc5912683f6','daily'],
    ['128900cd-63c6-4ce7-b5de-55202bc422ce','daily'],
    ['08a131d4-bb4c-45a3-a518-9224142b0413','daily'],
    ['9d4b2119-c01d-4b56-9202-31b007401964','daily'],
    ['9173c344-799c-4e60-99a2-d8638be2dfe8','daily'],
    ['e2e598e3-8426-4bc5-a037-ec67f524e8ee','weekly'],
    ['efa62428-9d3c-4497-acc6-1ad9775f788b','daily'],
    ['98bb0fd3-c7d6-4987-8bd6-1fc5912683f6','weekly'],
    ['1b50ddee-1981-4ee5-927b-3f2e9120541b','weekly']
  ];
  for(const [equipment_id,activeCheckType] of checks){
    const spec=vehicleReadings.vehicleReading(equipment_id,activeCheckType);
    const cleared=[];
    const f=fixture('',true,{activeCheckType,templateType:activeCheckType,clearVehicleReading:id=>cleared.push(id)});
    const row=f.render('Antifreeze / coolant level',{equipment_id});
    const buttons=elements(row,'button');
    assert.equal(elements(row,'select').length,0);
    assert.deepEqual(buttons.map(b=>b.props.children),['Low','In range','High']);
    assert.deepEqual(buttons.map(b=>b.props.className),['failed','pass','failed']);
    for(const n of [0,2]){
      await buttons[n].props.onClick();
      const note=f.state.issue.notes;
      assert.equal(note,spec.label+': '+buttons[n].props.children);
      assert.equal(vehicleReadings.vehicleReadingResult(spec,vehicleReadings.savedVehicleReading(spec,note).value),'failed');
    }
    assert.equal(f.state.saved.length,0);
    await buttons[1].props.onClick();
    assert.equal(f.state.saved.length,1);
    assert.equal(f.state.saved[0].result,'pass');
    assert.equal(f.state.saved[0].notes,spec.label+': In range');
    assert.deepEqual(cleared,['item']);
    assert.ok(renderToStaticMarkup(f.render('Antifreeze',{equipment_id,notes:f.state.saved[0].notes,result:'pass'})).includes(spec.label+': In range'));
    assert.ok(elements(f.render('Antifreeze',{equipment_id},true),'button').every(b=>b.props.disabled));
    const retry=fixture('',true,{activeCheckType,recordCheckItems:()=>false,clearVehicleReading:id=>cleared.push(id)});
    await elements(retry.render('Antifreeze',{equipment_id}),'button')[1].props.onClick();
    assert.deepEqual(cleared,['item']);
  }
});
test('ordinary checks keep Pass, Issue and N/A',()=>{
 assert.deepEqual(elements(fixture().render('Vehicle horn operational'),'button').map(button=>button.props.children),['Pass','Issue','N/A']);
});
