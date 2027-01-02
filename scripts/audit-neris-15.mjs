// Start scripts/preview-neris.mjs first. The local fixture intercepts all saves.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url='http://127.0.0.1:4187/neris.html';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
  for(const width of [390,820,1366])for(const theme of ['light','dark']){
    const page=await browser.newPage({viewport:{width,height:width===390?844:980},colorScheme:theme});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
    page.setDefaultTimeout(6500);
    const button=name=>page.getByRole('button',{name,exact:true});
    const jump=step=>page.selectOption('.nr-quick-jump',step);
    const field=path=>page.locator('[id="'+path+'"]');
    async function fits(step){
      const actual=await page.evaluate(()=>document.documentElement.scrollWidth);
      assert.ok(actual<=width+1,step+' '+theme+' '+width+' overflow '+actual);
    }
    await page.goto(url);
    if(theme==='light')await page.getByLabel('Light shell').check();
    await page.getByText('Start a report').click();
    await field('local.title').locator('input').fill('Fictional local exercise');
    await page.getByLabel('Search official incident types').fill('agricultural');
    await page.locator('.nr-type-results input').check();
    await page.getByLabel('Search official incident types').fill('arcing');
    assert.equal(await page.locator('.nr-type-results input').count(),1);
    await fits('Incident');

    await jump('location');
    await field('base.location_use').locator('button').click();
    const use=field('base.location_use.use_type').locator('select');
    await use.selectOption('COMMERCIAL||DATA_CENTER');
    assert.equal(await use.locator('option[value*="DETATCHED"]').count(),0);
    await field('base.location_use.location_modifiers').getByLabel('Short term rental').check();
    const person=field('base.person_experiencing_homelessness').locator('select');
    assert.equal(await person.inputValue(),'');
    await person.selectOption('no');
    await fits('Location');

    await jump('dispatch');
    for(const [name,time] of [['dispatch.tactic_timestamps','12:01'],['tactic_timestamps','12:03']]){
      await field(name).locator('button').click();
      const rapid=field(name+'.rapid_intervention_established');
      await rapid.locator('input').fill('2026-10-15T'+time);
      await rapid.locator('select').selectOption('-05:00');
    }
    await fits('Dispatch');
    await jump('actions');
    await field('actions_tactics').locator('button').click();
    await page.getByLabel('Were actions taken?').selectOption('ACTION');
    await page.getByRole('button',{name:/Choose actions/}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('searchbox').fill('rapid intervention');
    await dialog.getByLabel(/Rapid intervention established/).check();
    await button('Apply to draft').click();
    await fits('Actions');
    await jump('details');
    await field('fire_detail').locator('button').click();
    await field('fire_detail.location_detail').locator('select').first().selectOption('OUTSIDE');
    await field('fire_detail.location_detail.details.violated_local_ordinance').locator('select').selectOption('yes');
    await fits('Outside fire');
    await button('Check report').click();
    await page.getByText(/total to check/).waitFor();
    await button('Fail next save').click();
    await button('Save draft').click();
    await page.getByRole('alert').filter({hasText:'Simulated connection failure'}).waitFor();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('neris-fixture')),null);
    await button('Save draft').click();
    await page.getByText('Saved v1',{exact:true}).waitFor();
    await page.reload();
    await page.getByRole('heading',{name:'Fictional local exercise'}).waitFor();
    const [saved]=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('neris-fixture')));
    const {payload,schemaVersion}=saved.data;
    assert.equal(schemaVersion,'1.5');
    assert.equal(payload.incident_types[0].type,'FIRE||TRANSPORTATION_FIRE||VEHICLE_FIRE_AGRICULTURAL');
    assert.equal(payload.base.person_experiencing_homelessness,false);
    assert.deepEqual(payload.base.location_use.location_modifiers,['SHORT_TERM_RENTAL']);
    assert.equal(payload.fire_detail.location_detail.violated_local_ordinance,true);
    assert.equal(payload.dispatch.tactic_timestamps.rapid_intervention_established,'2026-10-15T12:01:00-05:00');
    assert.equal(payload.tactic_timestamps.rapid_intervention_established,'2026-10-15T12:03:00-05:00');
    assert.deepEqual(payload.actions_tactics.action_noaction.actions,['COMMAND_AND_CONTROL||RAPID_INTERVENTION_ESTABLISHED']);
    await jump('location');
    assert.equal(await person.inputValue(),'no');
    assert.equal(await use.inputValue(),'COMMERCIAL||DATA_CENTER');
    assert.deepEqual(errors,[]);
    console.log('Passed',width,theme);
    await page.close();
  }
} finally {await browser.close();}
