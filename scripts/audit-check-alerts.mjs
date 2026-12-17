import assert from "node:assert/strict";
import {mkdir} from 'node:fs/promises';
import {chromium} from "playwright";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";
const server=await createServer({configFile:false,plugins:[react()],server:{host:'127.0.0.1',port:0,watch:{ignored:['**/.next/**']}}});
const browser=await chromium.launch();
const out='outputs/check-alert-audit';
await mkdir(out,{recursive:true});
try {
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 for(const width of [390,820,1388])for(const colorScheme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:width===390?844:970},colorScheme,isMobile:width===390,hasTouch:width<1000,timezoneId:'America/Chicago'});
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  page.setDefaultTimeout(12000);
  const btn=name=>page.getByRole('button',{name,exact:true});
  const check=name=>page.getByRole('checkbox',{name});
  const edit=btn('Edit TEST Portable radio');
  const shot=async stage=>{
    await page.screenshot({path:out+'/'+width+'-'+colorScheme+'-'+stage+'.png'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.equipment-editor')].every(e=>e.scrollWidth<=e.clientWidth+1)),stage+' overflow');
  };
  try{
   await page.goto(origin+'/tests/fixtures/inventory-workflow-audit.html?view=setup');
   await page.locator('.apparatus-admin-menu').waitFor();
   if(await page.getByLabel('Setup section').isVisible())await page.getByLabel('Setup section').selectOption('equipment');
   else await btn('Equipment & kits').click();
   await btn('Checklist notifications').click();
   assert.equal(await page.getByRole('combobox',{name:'Apply to'}).inputValue(),'equipment');
   await page.getByRole('combobox',{name:'Apply to'}).selectOption('inventory');
   await check('Notify for this checklist').check();
   await check('Officer sign-out').check();
   await check('Live Ops board').check();
   await check(/^Group/).check();
   await page.getByLabel('Department group').selectOption({index:1});
   await page.getByText('Practice member').waitFor();
   await shot('all');
   await page.locator('#fail-save').check();
   await btn('Save notifications').click();
   await page.getByText(/Simulated save failure/).first().waitFor();
   await btn('Save notifications').click();
   await page.getByText('Checklist notifications saved.').waitFor();
   await btn('Equipment directory').click();
   await edit.click();
   await btn('Checklists').click();
   await check('Fill level').check();
   await btn('Notifications').click();
   await check('Notify for this item').check();
   await check('On duty').check();
   await check('Fill level').check();
   await page.getByText('Matches Empty, ¼, ½.').waitFor();
   await shot('item');
   await btn('Save item').click();
   await page.locator('.equipment-editor').waitFor({state:'hidden'});
   await edit.click();
   await btn('Notifications').click();
   assert.equal(await page.getByLabel('Fill threshold').inputValue(),'3');
   assert.ok(await check('On duty').isChecked());
   await btn('Cancel').click();
   await btn('Checklist notifications').click();
   await page.getByRole('combobox',{name:'Apply to'}).selectOption('inventory');
   await page.getByText('Practice member').waitFor();
   assert.ok(await check('Missing or below').isChecked()&&await check('Broken / damaged').isChecked());
   await page.getByRole('combobox',{name:'Apply to'}).selectOption('air_pack');
   await check('Notify for this checklist').check();
   await check('Pressure below').check();
   await page.getByLabel('Threshold (PSI)').fill('3100');
   await check('Officer sign-out').check();
   await btn('Save notifications').click();
   await page.getByText('Checklist notifications saved.').waitFor();
   if(await page.getByLabel('Setup section').isVisible())await page.getByLabel('Setup section').selectOption({label:'Air packs & bottles'});
   else await btn('Air packs & bottles').click();
   await page.locator('.air-tabs').getByText(/^Air packs/).click();
   await page.locator('.air-asset-card').first().click();
   await page.getByText('Notifications · Off',{exact:true}).click();
   await check('Notify for this item').check();
   await check('Pressure below').check();
   await page.getByLabel('Threshold (PSI)').fill('3200');
   await check('Live Ops board').check();
   await shot('air');
   await btn('Save notifications').click();
   await page.getByText('Notifications · On',{exact:true}).waitFor();
   assert.equal(await page.locator('#audit-errors').innerText(),'');
   console.log(width,colorScheme,'passed');
  }catch(err){console.log((await page.locator('body').innerText()).slice(-970));await page.screenshot({path:out+'/error.png'});throw err;}
  finally{await page.close();}
 }
}finally{await browser.close();await server.close();}
