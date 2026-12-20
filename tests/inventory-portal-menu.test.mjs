import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import test from 'node:test';
import * as navigation from '../app/portal-navigation.ts';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
function compile(path,dependencies={}){const exports={};vm.runInNewContext(ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{if(!(name in dependencies))throw Error('Unexpected dependency '+name);return dependencies[name];},URLSearchParams});return exports;}
const menu=compile('app/portal-menu-items.ts',{'./portal-navigation':navigation});

test('shared portal navigation fails closed and honors individual grants/removals',()=>{
  assert.deepEqual(Array.from(menu.portalNavigationForPermissions(null)),[]);
  assert.deepEqual(Array.from(menu.portalNavigationForPermissions([])),[]);
  assert.deepEqual(Array.from(menu.portalNavigationForPermissions(['inventory.view'])),['Inventory','My Account']);
  assert.ok(menu.portalNavigationForPermissions(['employees.view']).includes('Employees'));
  assert.ok(menu.portalNavigationForPermissions(['employees.manage']).includes('Employees'));
  const all=[...new Set(Object.values(menu.navPermission))];
  assert.equal(menu.portalNavigationForPermissions(all,true).length,navigation.portalPages.length);
  assert.ok(!menu.portalNavigationForPermissions(all).includes('Test View'));
  for(const grant of all){const allowed=menu.portalNavigationForPermissions(all.filter(value=>value!==grant));for(const page of navigation.portalPages.filter(page=>menu.navPermission[page]===grant))assert.ok(!allowed.includes(page),`${page} must hide when ${grant} is removed`);}
  assert.ok(!menu.portalNavigationForPermissions(['inventory.view','field_preplans.view']).includes('Operations Board'));
  assert.ok(menu.portalNavigationForPermissions(['operations_board.view']).includes('Operations Board'));
});

test('inventory shares portal labels and routes without carrying apparatus/check query state',()=>{
  assert.deepEqual(Array.from(menu.featuredNavItems,item=>item.label),['Today','Response','Apparatus & checks','Schedule']);
  assert.ok(menu.adminNavGroups.some(group=>group.label==='Station Duties'&&group.items.some(item=>item.page==='Daily Duties')));
  for(const page of navigation.portalPages){const url=navigation.portalPageUrl('/','',page);assert.equal(navigation.portalPageFromSearch(url.slice(1)),page);assert.ok(!/[?&](apparatus|check)=/.test(url));}
});

test('department follow-ups keep the authorized route but stay out of all menu groups',()=>{
  const pages=menu.portalNavigationForPermissions(['dashboard.view','command_center.view','daily_log.view']);
  assert.ok(pages.includes('Task Queue'));
  assert.equal(navigation.portalPageFromSearch('?page=task-queue&display=portal'),'Task Queue');
  assert.equal(navigation.portalPageLabel('Task Queue'),'Department follow-ups');
  const entries=menu.portalToolGroups(pages).flatMap(group=>group.items.map(item=>item.page));
  assert.ok(!entries.includes('Task Queue'));
  assert.ok(entries.includes('Activity Timeline') && entries.includes('Daily Log'));
  assert.ok(!menu.portalNavigationForPermissions(['daily_log.view']).includes('Task Queue'));
});

test('menu does not fetch, poll, prefetch or remount the inventory workspace',()=>{
  const source=read('app/components/PortalModuleMenu.tsx'),inventory=read('app/inventory-live.tsx');
  assert.doesNotMatch(source,/fetch\(|setInterval|usePermissions|payroll-app|SmartAlerts|from ["']next\/link/);
  assert.match(source,/portalNavigationForPermissions\(permissions, canTestMember\)/);
  assert.match(inventory,/permissions = access\.verified \? access\.permissions : \[\]/);
  assert.match(inventory,/<PortalModuleMenu permissions=\{permissions\} currentPage="Inventory"/);
  assert.match(source,/page === currentPage[\s\S]*event\.preventDefault\(\); setOpen\(false\); return/);
  assert.match(source,/confirmLeavingWork\(\)/);
  assert.match(read('app/payroll-app.tsx'),/portalNavigationForPermissions\(permissions, canTestMember\)/);
});

test('navigation is a focus-managed modal with explicit trigger, close and print hiding',()=>{
  const source=read('app/components/PortalModuleMenu.tsx'),css=read('app/components/portal-module-menu.css');
  assert.match(source,/useState\(false\)/);assert.match(source,/showModal\(\)/);assert.match(source,/panel\.close\(\)/);
  assert.match(source,/const returnFocus = trigger\.current/);
  assert.match(source,/returnFocus\?\.isConnected\) returnFocus\.focus\(\{ preventScroll: true \}\)/);assert.match(source,/previousOverflow/);
  assert.match(source,/aria-expanded=\{open\}/);assert.match(source,/onCancel=/);assert.match(source,/Close navigation/);
  assert.match(css,/min-height:44px/);assert.match(css,/@media print/);assert.match(css,/max-width:820px/);
});
