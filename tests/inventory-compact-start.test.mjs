import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as indices from '../app/inventory-index.ts';
import * as workflow from '../app/inventory-check-flow.ts';
import * as statuses from '../app/workflow-status.ts';
import * as services from '../app/inventory-service-schedule.ts';
import * as filters from '../app/inventory-workspace-filters.ts';
import * as attention from '../app/inventory-asset-attention.ts';
import * as air from '../app/inventory-air-checks.ts';
import * as rigModel from '../app/rig-workspace-model.ts';
import * as rigQueue from '../app/inventory-rig-queue.ts';
import * as recurrence from '../app/inventory-check-recurrence.ts';
import * as containers from '../app/inventory-check-containers.ts';
import * as dailyModel from '../app/inventory-daily.ts';
import * as vehicleReadings from '../app/inventory-vehicle-readings.ts';
import * as locationFilters from '../app/inventory-location-filter.ts';

const require=createRequire(import.meta.url);
const jsx=require('react/jsx-runtime');
const now=Date.parse('2026-10-23T15:00:00Z');
class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
const compile=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8')+'\nexport {emptyData};',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function walk(node,parents=[],out=[]){if(Array.isArray(node)){node.forEach(item=>walk(item,parents,out));return out;}if(node&&typeof node==='object'){out.push({node,parents});walk(node.props?.children,[...parents,node],out);}return out;}
const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):typeof node==='boolean'?'':String(node??'');

function fixture({critical=true,loading=false,unavailable=false,equipmentRows,canLeave=true,selected=true,canSetup=true,outOfService=false}={}){
  let state=0,data;
  const navigations=[],opened=[];
  const react={useState(initial){const slot=state++;return[slot===0?data:slot===1?loading:slot===17&&unavailable?'Preview source unavailable':typeof initial==='function'?initial():initial,()=>{}];},useRef:initial=>({current:initial}),useEffect(){},useCallback:fn=>fn,useMemo:fn=>fn(),useDeferredValue:value=>value};
  const mods={react,'react/jsx-runtime':jsx,'./rig-workspace-model':rigModel,'./inventory-index':indices,'./inventory-check-flow':workflow,'./workflow-status':statuses,'./inventory-service-schedule':services,'./inventory-workspace-filters':filters,'./inventory-asset-attention':attention,'./inventory-air-checks':air,'./inventory-rig-queue':rigQueue,
    './inventory-check-recurrence':recurrence,'./inventory-check-containers':containers,'./inventory-daily':dailyModel,'./inventory-vehicle-readings':vehicleReadings,
    './workspace-view-state':{useWorkspaceViewState:(_key,initial)=>[initial,()=>{}]},'./use-unsaved-work':{useUnsavedWork(){},confirmLeavingWork:()=>canLeave},'./inventory-save-reference':{createInventorySaveReferences:()=>({})},'./conditional-json-reader':{createConditionalJsonReader:()=>({})},
  };
  const target={exports:{}};
  mods['./inventory-location-filter']=locationFilters;
  const boardTarget={exports:{}};
  new Function('require','module','exports','Date',compile('../app/rig-workspace.tsx').replace('exports.emptyData = emptyData;', ''))(name=>mods[name]??{},boardTarget,boardTarget.exports,Clock);
  mods['./rig-workspace']=boardTarget.exports;
  new Function('require','module','exports','Date',compile('../app/inventory-operations.tsx'))(name=>mods[name]??{},target,target.exports,Clock);
  const rig={id:'preview-engine',name:'1203',status:'in_service'};
  const reserve={id:'preview-reserve',name:'1201',status:outOfService?'out_of_service':'in_service'};
  data={...structuredClone(target.exports.emptyData),configured:!unavailable,apparatus:[rig,reserve],engineRoles:{first_out:'1203',revision:4},equipment:equipmentRows??[{id:'preview-radio',apparatus_id:rig.id,name:'Preview radio',compartment_label:'Preview shelf',check_types:['daily','inventory'],service_status:critical?'out_of_service':'in_service'}],
    checks:[{id:'preview-daily',apparatus_id:rig.id,check_type:'daily',status:'in_progress',started_at:'2026-10-22T12:00:00Z'},{id:'preview-inventory',apparatus_id:rig.id,check_type:'inventory',status:'in_progress'}],
    checkItems:[{id:'preview-result',check_id:'preview-daily',equipment_id:'preview-radio',result:'pending'}],inspectionSchedules:[{id:'preview-schedule',apparatus_id:rig.id,check_type:'daily',day_of_week:5,active:true}],
    workOrders:critical?[{id:'preview-urgent',status:'open',priority:'high'},{id:'preview-closed',status:'closed',priority:'critical'}]:[],
    stock:critical?[{id:'preview-supply',name:'Preview supply',lot_id:'preview-expired',expires_at:'2020-01-01',quantity_on_hand:2},{id:'preview-zero',name:'Preview empty lot',lot_id:'preview-empty',expires_at:'2020-01-01',quantity_on_hand:0}]:[],
  };
  const tree=target.exports.default({view:'due',initialDueRigId:selected?rig.id:'',onSetup(){},canCheck:true,canSetup,onNavigate:view=>navigations.push(view),onOpenUnit:(id,type,resume)=>opened.push([id,type,resume])});
  const items=walk(tree)
  const board=items.find(x=>x.node.type===boardTarget.exports.CrewBoard)?.node
  const rendered=board?.type(board.props)
  return{tree:[tree,rendered],items:[...items,...walk(rendered)],navigations,opened};
}

test('Due Now picks a rig before showing due work and resumes the exact saved check',()=>{
  const unselected = fixture({selected:false});
  assert.match(text(unselected.tree), /Choose a rig/);
  assert.ok(!unselected.items.some(({node})=>node.props?.id==='rig-due-heading'));
  const f=fixture();
  const card=f.items.find(({node})=>node.props?.className==='ops-card due-now-card rig-check-queue');
  const engineOrder=f.items.find(({node})=>node.props?.className==='engine-order-disclosure');
  assert.ok(card);assert.ok(engineOrder);
  assert.ok(f.items.indexOf(card)<f.items.indexOf(engineOrder),'first-out is below required checks');
  assert.ok(!engineOrder.parents.includes(card.node),'first-out is not inside the rig header');
  assert.ok(!engineOrder.node.props.open,'first-out starts collapsed');
  assert.equal(f.items.some(({node})=>node.props?.className==='inventory-operating-summary'),false);
  assert.match(text(card.node),/Due checks/);assert.match(text(card.node),/Unfinished checks/);
  const resume=f.items.find(({node})=>node.type==='button'&&text(node)==='Continue');assert.ok(resume);assert.equal(resume.node.props.disabled,false);
  resume.node.props.onClick();assert.deepEqual(f.opened,[['preview-engine','daily','preview-daily']]);
  assert.ok(!card.parents.some(parent=>parent.type==='details'),'due work stays outside disclosures');
});

test('critical issues remain outside collapsed summaries and use department-wide, deduplicated source counts',()=>{
  const f=fixture();
  const warning=f.items.find(({node})=>node.props?.className==='inventory-priority-notice inventory-critical-work');
  assert.ok(warning);assert.ok(!warning.parents.some(parent=>parent.type==='details'));
  assert.match(text(warning.node),/1 asset with critical issues/);assert.match(text(warning.node),/1 high \/ critical repair/);assert.match(text(warning.node),/1 supply with expired stock/);assert.match(text(warning.node),/Department-wide saved records/);
  const actions=walk(warning.node).filter(({node})=>node.type==='button');actions.forEach(({node})=>node.props.onClick());
  assert.deepEqual(f.navigations,['service','stock']);
  const equipmentLink=walk(warning.node).find(({node})=>node.type==='a');
  assert.equal(equipmentLink.node.props.href,'/inventory?equipment=preview-radio');
  assert.match(text(equipmentLink.node),/Preview radio/);assert.match(text(equipmentLink.node),/1203 · Preview shelf/);assert.match(text(equipmentLink.node),/Out of service/);
  const clear=fixture({critical:false});assert.ok(!clear.items.some(({node})=>node.props?.className==='inventory-priority-notice inventory-critical-work'),'absence of saved critical issues does not manufacture a warning');
  assert.ok(clear.items.some(({node})=>node.props?.className==='ops-card due-now-card rig-check-queue'));
});

test('critical warnings name each item and all saved critical reasons with a distinct encoded record link',()=>{
  const f=fixture({equipmentRows:[
    {id:'preview/radio?one',name:'Preview radio',apparatus_id:'preview-engine',compartment_label:'Shelf A',service_status:'out_of_service',expiration_date:'2020-01-01'},
    {id:'preview-second',name:'Preview radio',apparatus_id:'preview-engine',compartment_label:'Shelf B',service_status:'in_repair'},
    {id:'preview-retired',name:'Retired preview',service_status:'out_of_service',retired_at:'2026-01-01'},
    {id:'preview-cleared',name:'Clear preview',service_status:'in_service'},
  ]});
  const warning=f.items.find(({node})=>node.props?.className==='inventory-priority-notice inventory-critical-work');
  const links=walk(warning.node).filter(({node})=>node.type==='a');
  assert.equal(links.length,2,'multiple reasons for one item must not duplicate its warning');
  assert.match(text(warning.node),/2 assets with critical issues/);
  assert.deepEqual(links.map(({node})=>new URL(node.props.href,'https://preview.invalid').searchParams.get('equipment')),['preview/radio?one','preview-second']);
  assert.match(text(links[0].node),/Shelf A/);assert.match(text(links[0].node),/Out of service · Expiration overdue/);
  assert.match(text(links[1].node),/Shelf B/);assert.match(text(links[1].node),/In repair/);
  assert.doesNotMatch(text(warning.node),/Retired preview|Clear preview/);
});

test('opening a warning record honors cancelled unsaved-work navigation',()=>{
  const f=fixture({canLeave:false});let prevented=false;
  const link=f.items.find(({node})=>node.props?.className==='inventory-critical-asset-link');
  link.node.props.onClick({preventDefault(){prevented=true;}});assert.equal(prevented,true);
  const allowed=fixture();prevented=false;
  allowed.items.find(({node})=>node.props?.className==='inventory-critical-asset-link').node.props.onClick({preventDefault(){prevented=true;}});assert.equal(prevented,false);
});

test('loading and initial source failure do not expose first-out controls or a false clear',()=>{
  for(const state of [{loading:true},{unavailable:true}]){
    const f=fixture(state);assert.ok(!f.items.some(({node})=>node.props?.className==='engine-order-disclosure'));
    assert.ok(!f.items.some(({node})=>node.props?.className==='ops-card due-now-card rig-check-queue'),'no empty or ready due list is shown before source verification');
    assert.match(text(f.tree),state.loading?/Loading saved Inventory records/:/Preview source unavailable/);
  }
});

test('Due Now shell keeps its apparatus menu and safety notices without duplicate footer links',()=>{
  const source=readFileSync(new URL('../app/inventory-live.tsx',import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const render=sourceState=>{
    let state=0;
    const suite={configured:true,department:{id:'preview-department',name:'Preview department'},apparatus:[{id:'preview-oos',call_sign:'TEST 1',unit_name:'Preview Engine',status:'out_of_service'}],events:[]};
    const react={useState(initial){const slot=state++;return[slot===7?sourceState:slot===8?suite:typeof initial==='function'?initial():initial,()=>{}];},useRef:initial=>({current:initial}),useEffect(){},useCallback:fn=>fn,useMemo:fn=>fn()};
    const Nav=()=>null, Guide=()=>null;
    const mods={react,'react/jsx-runtime':jsx,'./inventory-workspace-navigation':{default:Nav},'./everyday-guide':{default:Guide},'./use-permissions':{usePermissions:()=>({verified:true,permissions:['inventory.view','inventory.check'],confirmation:{required:false}})},'./use-unsaved-work':{confirmLeavingWork:()=>true},'./portal-navigation':{portalPageUrl:()=>'/fixture-portal'}};
    const target={exports:{}};new Function('require','module','exports',code)(name=>mods[name]??{},target,target.exports);
    return {items:walk(target.exports.default({departmentId:'preview-department',departmentName:'Preview department',permissions:[]})),Nav,Guide};
  };
  const {items:ready,Nav,Guide}=render('ready');
  assert.equal(ready.filter(({node})=>node.type===Nav).length,1);
  assert.equal(ready.filter(({node})=>node.type===Guide).length,0);
  for (const name of ['inventory-secondary-tools','inventory-status-details','inventory-more-tools','rig-check-links','inventory-admin-shortcuts']) {
    assert.ok(!ready.some(({node})=>node.props?.className===name),name);
  }
  const mobile=ready.find(({node})=>node.props?.className==='mobile-nav');assert.equal(walk(mobile.node).find(({node})=>node.props?.['aria-current']==='page').node.props.children[1],'Due today');
  const priority=ready.find(({node})=>node.props?.className==='inventory-priority-notice');assert.ok(priority);assert.match(text(priority.node),/1 apparatus out of service or impaired/);assert.match(text(priority.node),/TEST 1/);assert.ok(!priority.parents.some(parent=>parent.type==='details'));
  const failed=render('unavailable').items;assert.ok(failed.some(({node,parents})=>node.props?.className==='inventory-priority-notice'&&text(node).includes('could not be refreshed')&&!parents.some(parent=>parent.type==='details')));
});

test('first-out is available in one place and keeps permission and out-of-service safeguards',()=>{
  for (const selected of [false,true]) {
    const f=fixture({selected});
    const disclosure=f.items.filter(({node})=>node.props?.className==='engine-order-disclosure');
    assert.equal(disclosure.length,1);
    const nested=disclosure[0].node.props.children[1];
    assert.equal(nested.props.canEdit,false,'crew workflow is read-only even for administrators');
    assert.match(readFileSync(new URL('../app/inventory-operations.tsx',import.meta.url),'utf8'),/canEdit=\{view==="builder" && canSetup && !refreshError\}/);
    const card=nested.type({...nested.props,canEdit:true});
    const change=walk(card).find(({node})=>node.type==='button');
    assert.match(text(card),/First out · Engine 1203/);
    assert.equal(text(change.node),'Move 1201 to first out');
    assert.equal(change.node.props.disabled,false);
  }
  const down=fixture({outOfService:true}).items.find(({node})=>node.props?.className==='engine-order-disclosure').node.props.children[1];
  assert.equal(walk(down.type({...down.props,canEdit:true})).find(({node})=>node.type==='button').node.props.disabled,true);
  const member=fixture({canSetup:false}).items.find(({node})=>node.props?.className==='engine-order-disclosure').node;
  assert.match(text(member.props.children[0]),/View first-out engine/);
  const readOnly=member.props.children[1];
  assert.ok(!walk(readOnly.type(readOnly.props)).some(({node})=>node.type==='button'));
});
