import assert from "node:assert/strict";
import {mkdir} from 'node:fs/promises';
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
const server=await createServer({configFile:false,plugins:[react()],server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.next/**']}}});
const browser=await chromium.launch();
const out='outputs/kit-audit';
await mkdir(out,{recursive:true});
try {
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 for (const width of [390,820,1388]) for(const colorScheme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:width===390?844:970},colorScheme,isMobile:width===390,hasTouch:width<1000,timezoneId:'America/Chicago'});
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page.setDefaultTimeout(30000);
  const btn=name=>page.getByRole('button',{name,exact:true});
  const panel=page.locator('.container-editor');
  const shot=async stage=>{
   await page.screenshot({path:out+'/'+width+'-'+colorScheme+'-'+stage+'.png'});
   assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1),stage+' overflow');
  };
  try{
   await page.goto(origin+'/tests/fixtures/inventory-workflow-audit.html?view=setup&containers');
   await page.locator('.apparatus-admin-menu').waitFor();
   if(await page.getByLabel('Setup section').isVisible())await page.getByLabel('Setup section').selectOption('equipment');
   else await btn('Equipment & kits').click();
   const selectTask = async label => {
     const tasks = page.locator('.setup-task-options');
     await tasks.waitFor();
     if (await tasks.locator('select').isVisible()) await tasks.locator('select').selectOption({label});
     else await btn(label).click();
   };
   await selectTask('Equipment directory');
   const directory=page.locator('.inventory-admin-item-list');
   const box=directory.locator('article').filter({has:btn('Manage contents of TEST Tool box')});
   const tools=box.getByRole('list',{name:'Inside TEST Tool box'});
   const summary=box.getByText('14 items inside',{exact:true});
   await summary.waitFor();
   await directory.getByRole('article',{name:'TEST Tool box',exact:true}).waitFor();
   const verifyGroup = async () => {
     const result=await box.evaluate(row=>{
       const rect=node=>node.getBoundingClientRect();
       const card=rect(row);
       const inside=node=>{const b=rect(node);return b.left>=card.left&&b.right<=card.right+1&&b.top>=card.top&&b.bottom<=card.bottom+1};
       const controls=[...row.querySelectorAll('button,a,summary')].filter(el=>!el.closest('details:not([open]) ul')&&el.getClientRects().length);
       const group=row.querySelector('.setup-container-tools');
       const view=rect(row.querySelector('.record-link'));
       const edit=rect(row.querySelector('.setup-item-actions button'));
       return {
         oneCard:parseFloat(getComputedStyle(row).borderTopWidth)>0&&getComputedStyle(group).borderTopWidth==='0px',
         aligned:Math.abs(view.top-edit.top)<2,
         contained:controls.every(inside),
         touch:controls.every(el=>rect(el).height>=44),
         separate:controls.every((a,i)=>controls.slice(i+1).every(b=>{
           const x=rect(a),y=rect(b);
           return x.right<=y.left||y.right<=x.left||x.bottom<=y.top||y.bottom<=x.top;
         })),
       };
     });
     for(const [name,ok] of Object.entries(result))assert.ok(ok,width+' '+colorScheme+' '+name);
   };
   await box.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   await page.screenshot({path:out+'/'+width+'-'+colorScheme+'-grouped.png'});
   await verifyGroup();
   await summary.press('Enter');
   await tools.waitFor();
   assert.equal(await tools.getByRole('listitem').count(),14);
   await verifyGroup();
   assert.equal(await directory.getByRole('heading',{name:/TEST Box tool/}).count(),0);
   await box.screenshot({path:out+'/'+width+'-'+colorScheme+'-directory.png'});
   assert.ok(await box.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1));
   await page.getByRole('searchbox',{name:'Find an item',exact:true}).fill('Box tool 13');
   await box.getByText('1 of 14 items shown').waitFor();
   assert.equal(await tools.getByRole('listitem').count(),1);
   await btn('Edit TEST Box tool 13').click();
   await page.getByRole('button',{name:'Cancel',exact:true}).last().click();
   await page.getByRole('searchbox',{name:'Find an item',exact:true}).fill('TEST Tool box');
   await box.getByText('14 items inside',{exact:true}).waitFor();
   assert.equal(await tools.getByRole('listitem').count(),14);
   await btn('Clear item filters').click();
   await btn('Manage contents of TEST Tool box').click();
   await panel.getByText(/TEST Box tool 13/).first().waitFor();
   await btn('Close').click();
   await selectTask('Kits & containers');
   await btn('Build a bag, kit, case or toolbox').click();
   const form=page.locator('.inventory-setup-entry');
   await form.locator('[name=compartmentId]').selectOption('fixture-cabinet');
   await form.locator('[name=itemType]').selectOption('container');
   await form.locator('[name=name]').fill('Practice case');
   await btn('Save and add contents').click();
   await btn('Add compartment').waitFor();
   await shot('empty');
   const editorTabs=await panel.locator('.inventory-task-nav').evaluate(nav=>{
     const bounds=nav.getBoundingClientRect();
     const buttons=[...nav.querySelectorAll('button')].map(button=>button.getBoundingClientRect());
     return {
       count:buttons.length,
       rows:new Set(buttons.map(b=>b.top)).size,
       fits:buttons.every(b=>b.left>=bounds.left&&b.right<=bounds.right+1&&b.height>=44),
     };
   });
   assert.deepEqual(editorTabs,{count:5,rows:width===390?2:1,fits:true});
   await btn('Add compartment').click();
   await panel.getByLabel('Compartment name').fill('Upper pocket');
   await btn('Save compartment').click();
   const pocket=panel.locator('.kit-pocket').filter({hasText:'Upper pocket'});
   await pocket.getByText('Add equipment',{exact:true}).click();
   await panel.getByLabel('Equipment name',{exact:true}).fill('Demo light');
   await btn('Save equipment').click();
   await pocket.getByText('Add supply',{exact:true}).click();
   await panel.getByLabel('Supply name').fill('Training pads');
   await panel.getByLabel('Quantity needed').fill('5');
   await btn('Checklists').click();
   await btn('Contents').click();
   assert.equal(await panel.getByLabel('Supply name').inputValue(),'Training pads');
   await btn('Save supply').click();
   await panel.getByText(/Enter a whole quantity on hand/).waitFor();
   await panel.getByLabel('Quantity on hand').fill('2');
   await panel.locator('.kit-batch input[type=date]').fill('2020-03-03');
   await btn('Add another expiration date').click();
   await panel.getByLabel('Quantity on hand').last().fill('3');
   await panel.locator('.kit-batch input[type=date]').last().fill('2035-03-03');
   await shot('dates');
   await page.locator('#lose-create').evaluate(el=>{el.checked=true});
   await btn('Save supply').click();
   await btn('Retry save').click();
   await pocket.getByText('Training pads').waitFor();
   assert.equal(await pocket.getByText('Training pads').count(),1);
   assert.match(await pocket.innerText(),/Short 2/);
   await pocket.locator('.kit-toggle').scrollIntoViewIfNeeded();
   await shot('saved');
   assert.equal(await pocket.locator('strong.kit-warning').evaluate(el=>getComputedStyle(el).color),'rgb(112, 56, 0)');
   await btn('Edit Training pads').click();
   await panel.getByLabel('Quantity on hand').first().fill('0');
   await panel.getByLabel('Quantity on hand').last().fill('5');
   await btn('Save changes').click();
   await pocket.getByText('Training pads').waitFor();
   assert.doesNotMatch(await pocket.innerText(),/Short 2|need attention/);
   await btn('Edit Demo light').click();
   await panel.getByLabel('Compartment inside').selectOption('');
   await btn('Save changes').click();
   await panel.locator('[data-pouch=""]').getByText('Demo light').waitFor();
   await btn('Close').click();
   await btn('Manage contents of Practice case').click();
   await btn('Expand all').click();
   await pocket.getByText('Training pads').waitFor();
   await pocket.getByText('Add existing equipment or supply').click();
   await panel.getByLabel('Find equipment').fill('Portable radio');
   await panel.getByText('Add to this container',{exact:true}).click();
   await pocket.getByText('TEST Portable radio').waitFor();
   await btn('Edit compartment').click();
   assert.equal(await btn('Remove empty compartment').count(),0);
   await panel.getByLabel('Compartment name').fill('Outside pocket');
   await btn('Save compartment').click();
   await panel.locator('.kit-pocket').filter({hasText:'Outside pocket'}).getByText('Training pads').waitFor();
   console.log('PASS',width,colorScheme);
  } catch(e){console.log((await page.locator('body').innerText()).slice(-1400));await page.screenshot({path:out+'/failure.png'});throw e;}
  finally {await page.close()}
 }
}finally{await browser.close();await server.close()}
