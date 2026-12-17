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
  page.setDefaultTimeout(6500);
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
   await btn('Kits & containers').click();
   await btn('Build a bag, kit, case or toolbox').click();
   const form=page.locator('.inventory-setup-entry');
   await form.locator('[name=compartmentId]').selectOption('fixture-cabinet');
   await form.locator('[name=itemType]').selectOption('container');
   await form.locator('[name=name]').fill('Practice case');
   await btn('Save and add contents').click();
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
   console.log('PASS',width,colorScheme);
  } catch(e){console.log((await page.locator('body').innerText()).slice(-1400));await page.screenshot({path:out+'/failure.png'});throw e;}
  finally {await page.close()}
 }
}finally{await browser.close();await server.close()}
