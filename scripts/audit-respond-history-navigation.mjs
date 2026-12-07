import assert from 'node:assert/strict';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

const server = await createServer({configFile:false,plugins:[react()],server:{host:'127.0.0.1',port:0}});
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
try {
  for (const width of [390, 820, 1388]) for (const colorScheme of ['light','dark']) {
    const context = await browser.newContext({viewport:{width,height:844},colorScheme,serviceWorkers:'block'});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
      if (url.pathname === '/__recent-calls') return route.fulfill({json:[{reportNumber:'RECENT-FIXTURE',callType:'Fictional completed call',address:'Fictional address',logDate:'2026-12-04',timeOut:'0830',timeIn:'0900',latitude:41.818,longitude:-87.777}]});
      return route.continue();
    });
    try {
      const page = await context.newPage();
      await page.goto(`${origin}/tests/fixtures/respond-progress.html?history&unit=1204&photo=landscape&operational`);
      const current = page.getByRole('heading',{name:'FICTIONAL TEST CALL',exact:true});
      await current.waitFor();
      const brief = page.getByRole('region', { name: 'Fictional preview building' });
      await brief.getByRole('img', { name: /A side of/ }).waitFor();
      await brief.getByText('No access notes on record', { exact: true }).waitFor();
      await brief.getByText('Fictional shutter access note', { exact: true }).waitFor();
      await brief.getByRole('button', { name: 'Open full preplan' }).click();
      await page.getByText('Preview navigation: Field Preplans · fixture-plan', { exact: true }).waitFor();
      const history = page.getByText('Recent completed calls',{exact:true});
      await history.click();
      await page.getByText('Fictional completed call',{exact:true}).waitFor();
      assert.ok(await current.isVisible());
      assert.equal(await page.evaluate(()=>window.progressAudit.writes),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth + 1),false);
      const audit = await new AxeBuilder({page}).include('.respond-recent-history').include('.respond-quick-brief').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      assert.deepEqual(audit.violations.map(v=>v.id),[]);
      await page.goto(`${origin}/tests/fixtures/respond-progress.html?monitor`);
      await page.getByText('No active incident shown', { exact: true }).waitFor();
      await page.getByText('CAD feed unverified. Follow normal dispatch and radio procedures.', { exact: true }).waitFor();
      await page.getByText('No active calls in this view', { exact: true }).waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth + 1),false);
      await page.goto(`${origin}/tests/fixtures/respond-recent.html`);
      await page.getByRole('button',{name:'Review recent calls (1)',exact:true}).click();
      const recentTab = page.getByRole('tab',{name:'Recent calls 1'});
      assert.equal(await recentTab.getAttribute('aria-selected'),'true');
      assert.ok(await recentTab.evaluate(el=>el === document.activeElement));
      await page.goto(`${origin}/tests/fixtures/portal-audit.html?display=portal&role=admin&shift-handoff-audit`);
      const handoff = page.getByRole('region', {name:'Shift handoff'});
      assert.match(await handoff.getByRole('link', {name:/Fictional Engine · Daily check/}).getAttribute('href'), /apparatus=fixture-rig&check=daily&resume=fixture-in-progress$/);
      assert.equal(await handoff.getByRole('link', {name:/Fictional repair/}).getAttribute('href'), '/inventory?workOrder=fixture-open-repair');
      assert.match(await handoff.getByRole('link', {name:'Open previous shift log'}).getAttribute('href'), /logDate=\d{4}-\d{2}-\d{2}&logShift=afternoon$/);
      assert.equal(await page.evaluate(()=>window.portalAudit.writes()),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth + 1),false);
      console.log(`${width} ${colorScheme}: call preplan, recent calls, exact handoff links; zero writes`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); await server.close(); }
