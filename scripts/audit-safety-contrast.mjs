import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { AxeBuilder } from '@axe-core/playwright';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const output = 'outputs/safety-contrast';
await mkdir(output, { recursive: true });
const server = await createServer({ configFile: false, plugins: [react()], server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/.next/**'] } } });
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const fixture = `${origin}/tests/fixtures/portal-audit.html?display=portal&role=admin&page=safety-inspections&draft-audit`;
const browser = await chromium.launch();
try {
  for (const width of [390, 820, 1388]) for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin && route.request().method() === 'GET' ? route.continue() : route.abort());
    try {
      const page = await context.newPage();
      await page.goto(fixture);
      const drafts = page.getByRole('region', { name: 'Saved drafts' });
      await drafts.getByRole('button', { name: 'Continue inspection' }).first().waitFor({timeout:12000});
      assert.equal(await drafts.getByRole('article').count(), 4);
      assert.equal(await drafts.getByRole('button', { name: 'Open saved draft' }).count(), 1);
      assert.ok(await drafts.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1));
      await drafts.screenshot({path: output + '/' + width + '-' + colorScheme + '.png'});
      await drafts.getByRole('link', { name: /Find all saved drafts/ }).click();
      assert.equal(await page.getByRole('combobox', { name: 'Status', exact: true }).inputValue(), 'open');
      assert.equal(await page.locator('.safety-report-table tbody tr').count(), 5);
      const { violations } = await new AxeBuilder({ page }).include('.safety-inspections-page').withRules(['color-contrast']).analyze();
      const failures = violations.flatMap(v => v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary));
      assert.deepEqual(failures, []);
      console.log('PASS', width, colorScheme);
    } finally { await context.close(); }
  }
} finally { await browser.close(); await server.close(); }
