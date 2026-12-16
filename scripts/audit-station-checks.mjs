// Run against scripts/preview-board-feeds.mjs. Only the isolated browser fixture changes.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const browser=await chromium.launch();
try {
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(45000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const panel=page.locator('.st-panel').filter({hasText:'Duties & checks'});
  const refresh=async state=>page.evaluate(value=>{
    window.boardFeedAudit.checkState=value;
    window.dispatchEvent(new Event('online'));
  },state);
  for(const [type,width] of [['daily',722],['drug',1180],['weekly',1280],['inventory',1920],['air_pack',390]]){
    await page.setViewportSize({width,height:width===1920?1080:721});
    await page.goto('http://127.0.0.1:4192/tests/fixtures/board-feeds-audit.html?configuration&station&check-cycle='+type+(width>1000?'&tv':''));
    const name='Sample '+type.replace('_',' ')+' check';
    await panel.getByText('0 pending · 1 in progress').waitFor();
    assert.equal(await panel.getByText(name,{exact:true}).count(),1);
    assert.doesNotMatch(await panel.innerText(),/Exempt/);
    await refresh('submitted');
    await panel.getByText('No outstanding checks').waitFor();
    assert.doesNotMatch(await panel.innerText(),/Sample|Exempt|Completed|Overdue|In progress/);
    assert.match(await panel.innerText(),/Fixture station duty/);
    assert.match(await page.locator('.st-live').innerText(),/1 equipment issue/i);
    await refresh('returned');
    await panel.getByText('1 pending · 0 in progress').waitFor();
    assert.equal(await panel.getByText(name,{exact:true}).count(),1);
    await refresh('unconfirmed');
    await panel.getByText('Check records unconfirmed').waitFor();
    assert.doesNotMatch(await panel.innerText(),/No outstanding checks/);
    console.log(type,width,'open, submitted, returned and unavailable passed');
  }
  await page.clock.install();
  await page.setViewportSize({width:1180,height:721});
  await page.goto('http://127.0.0.1:4192/tests/fixtures/board-feeds-audit.html?configuration&station&busy&tv');
  await panel.getByText('House duty').waitFor();
  const checks=new Set();
  for(let i=0;i<4;i++){
    await page.clock.fastForward(12500);
    const text=await panel.innerText();
    assert.match(text,/Fixture station duty/);
    for(const name of text.match(/Test \d+ daily check/g)||[])checks.add(name);
    assert.ok(await panel.evaluate(node=>node.scrollHeight<=node.clientHeight+1));
  }
  assert.equal(checks.size,9);
  console.log('House duty stayed on every page of nine scheduled checks');
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
