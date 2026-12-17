import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server=await createServer({configFile:'tests/fixtures/phase-five-vite.config.mjs',optimizeDeps:{include:['@supabase/ssr']},server:{port:0,host:'127.0.0.1',hmr:false}});
let browser;
try{
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const url=origin+'/tests/fixtures/phase-five-preview.html';
 browser=await chromium.launch();
 for(const width of [390,722,820,1388])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:850},colorScheme:theme,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.route(origin+'/?**',async route=>{
   const params=new URL(route.request().url()).searchParams;
   const src=params.get('page')==='field-preplans'?'linked-preplan':'phase-five-preview';
   return route.fulfill({contentType:'text/html',body:await server.transformIndexHtml('/index.html','<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/tests/fixtures/'+src+'.tsx"></script></body></html>')});
  });
  const page=await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror',e=>console.error(e.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),theme+' '+width+' horizontal overflow');
  await page.goto(url+'?theme='+theme);
  await button('Start a visit').click();
  await page.getByRole('button',{name:/Fictional practice property/}).click();
  const link=page.getByRole('link',{name:/Open preplan/});
  assert.equal(await link.getAttribute('target'),'_blank');
  assert.equal(new URL(await link.getAttribute('href'),origin).searchParams.get('preplan'),'fictional-property');
  if(width===390||width===1388){
   const [preplan]=await Promise.all([context.waitForEvent('page'),link.click()]);
   preplan.on('pageerror',err=>console.error(err.message));preplan.setDefaultTimeout(20000);
   const back=preplan.getByRole('link',{name:/Property inspections/});
   await back.waitFor();
   assert.equal(new URL(await back.getAttribute('href'),origin).searchParams.get('inspectionProperty'),'fictional-property');
   const [history]=await Promise.all([context.waitForEvent('page'),back.click()]);
   await history.getByRole('heading',{name:'Fictional practice property'}).first().waitFor({timeout:12000});
   await history.close();await preplan.close();
   await link.waitFor();
  }
  await page.locator('.fi-steps button').filter({hasText:'Plan'}).click();
  await page.locator('.fi-topic-grid input:visible').first().check();
  await page.locator('.fi-steps button').filter({hasText:'Checklist'}).click();
  await button('Show checklist by section').click();
  await fit();
  await page.locator('.fi-topic-item').first().getByText('Acceptable',{exact:true}).click();
  await page.locator('.fi-walk-tools summary').click();
  await page.getByPlaceholder('For example, blocked rear exit').fill('Extra field observation');
  await button('Add and document finding').click();
  await page.getByRole('heading',{name:'Extra field observation',exact:true}).waitFor();
  await page.locator('.fi-guided-details textarea').first().fill('Fictional test note');
  await page.locator('.fi-steps button').filter({hasText:'Findings'}).click();
  await button('← Continue walkthrough').click();
  assert.equal(await page.locator('.fi-guided-details textarea').first().inputValue(),'Fictional test note');
  await fit();
  await button('Return to visit steps and preplan links').click();
  await page.getByText('Preplan observations for review',{exact:true}).click();
  await page.getByLabel('FDC',{exact:true}).fill('Fictional FDC location');
  await page.getByLabel('Alarm panel',{exact:true}).fill('Unselected note');
  await button('Fail next save').click();
  await button('Save progress').first().click();
  await page.locator('.fi-editor>.fi-error').waitFor();
  assert.equal(await page.locator('.fi-guided-details textarea').first().inputValue(),'Fictional test note');
  await button('Save & exit').click();
  if(width===390||width===1388){
   const [target]=await Promise.all([context.waitForEvent('page'),link.click()]);
   await target.getByText(/Field observations · 0/).click();
   await page.getByRole('checkbox',{name:'FDC',exact:true}).check();
   await button('Send to preplan review').click();
   await page.getByText(/Sent to preplan review/).waitFor();
   await target.getByRole('button',{name:'Refresh notes'}).click();
   await target.getByText('Fictional FDC location',{exact:true}).waitFor({timeout:12000});
   assert.equal(await target.getByText('Unselected note').count(),0);
   await target.close();
  }
  await button('Findings').click();
  await page.locator('#fi-detail-2').waitFor();
  await fit();
  await page.goto(url+'?theme='+theme+'&inspectionProperty=missing-property');
  await page.getByText('The linked property is unavailable in this directory.').waitFor();
  await button('Browse all properties').click();
  await page.getByText('Finding history (1)',{exact:true}).click();
  await page.getByRole('button',{name:/Open finding/}).click();
  await page.locator('details.fi-saved-check[open]').getByText('Fictional test note',{exact:true}).waitFor();
  await fit();
  console.log(width,theme,'passed');
  await context.close();
 }
}finally{await browser?.close();await server.close();}
