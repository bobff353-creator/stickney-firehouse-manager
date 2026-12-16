// Run against node scripts/preview-board-feeds.mjs. Fixture accounts and data only.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const browser=await chromium.launch();
try {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.clock.install({time:new Date('2026-12-16T17:47:00Z')});
  for(const [count,tv] of [[3,false],[5,false],[6,true],[9,false],[9,true],[12,true]]){
    await page.goto('http://127.0.0.1:4192/tests/fixtures/board-feeds-audit.html?configuration&station&busy&longcrew&crew='+count+(tv?'&tv':''));
    const roster=page.getByRole('list',{name:'Shift crew'});
    await roster.waitFor();
    await page.evaluate(()=>{window.boardFeedAudit.incoming=true;window.dispatchEvent(new Event('online'));});
    await page.locator('.st-call').filter({hasText:'SIMULATED CALL'}).waitFor();
    const rows=roster.getByRole('listitem');
    const original=await rows.allTextContents();
    assert.equal(await roster.locator('.st-initial:visible').count(),count>6?0:count);
    assert.equal(original.length,count);
    for(const [width,height] of tv?[[1180,721],[1280,720],[1920,1080],[3840,2160]]:[[1180,721],[768,1024],[390,844],[320,740]]){
      await page.setViewportSize({width,height});
      await page.clock.fastForward(13000);
      await page.waitForTimeout(150);
      assert.deepEqual(await rows.allTextContents(),original,'roster changed with the rotation');
      const result=await roster.evaluate(list=>{
        const box=list.closest('.st-panel').getBoundingClientRect();
        const rows=Array.from(list.children);
        const visible=rows.every(row=>{
          const r=row.getBoundingClientRect();
          return r.height>0&&r.top>=box.top&&r.bottom<=box.bottom&&r.left>=box.left&&r.right<=box.right&&row.scrollWidth<=row.clientWidth+1;
        });
        const board=document.querySelector('.st-live');
        return {visible,overflow:document.documentElement.scrollWidth-innerWidth,
          spill:board.scrollHeight-board.clientHeight,bottom:box.bottom-innerHeight,
          font:getComputedStyle(list.querySelector('b')).fontSize};
      });
      console.log({count,tv,width,...result});
      assert(result.visible&&result.overflow<=1);
      if(tv) assert(result.spill<=1&&result.bottom<=1);
      if(process.env.STATION_CREW_CAPTURE&&width===1180){
        await page.screenshot({path:process.env.STATION_CREW_CAPTURE+'/crew-'+count+'-'+(tv?'tv':'portal')+'.png',fullPage:true});
      }
    }
  }
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
