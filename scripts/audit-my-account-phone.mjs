import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { AxeBuilder } from '@axe-core/playwright';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const output = 'outputs/my-account-phone';
await mkdir(output, { recursive: true });
const server = await createServer({ configFile: false, plugins: [react()], server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const fixture = `${origin}/tests/fixtures/portal-audit.html?display=portal&role=member`;
const browser = await chromium.launch();
try {
  for (const width of [390, 820, 1388]) for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin && route.request().method() === 'GET' ? route.continue() : route.abort());
    try {
      const page = await context.newPage();
      if (width === 390) {
        await page.goto(fixture);
        await page.getByRole('navigation', { name: 'Primary mobile navigation' }).getByRole('button', { name: 'More', exact: true }).click();
        await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'My Account', exact: true }).click();
      } else await page.goto(`${fixture}&page=my-account`);

      const account = page.getByRole('region', { name: 'My Account', exact: true });
      const navigation = account.getByRole('navigation', { name: 'My Account sections' });
      const checkView = async (name) => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const { violations } = await new AxeBuilder({ page }).include('.my-account').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
        assert.deepEqual(violations.flatMap(item => item.nodes.map(node => `${item.id} ${node.target.join(' ')}: ${node.failureSummary}`)), []);
        if (width === 390) await page.screenshot({ path: `${output}/${colorScheme}-${name}.png` });
      };
      await account.getByText('Fictional emergency contact', { exact: true }).waitFor();
      await checkView('information');
      await navigation.getByRole('button', { name: 'My Records', exact: true }).click();
      await account.getByRole('button', { name: /My Timesheet/ }).waitFor();
      await account.getByRole('button', { name: /My schedule/ }).waitFor();
      assert.equal(await account.getByText('Fictional emergency contact').count(), 0);
      assert.equal(await account.getByRole('button', { name: /Training|Disciplinary/ }).count(), 0);
      await checkView('records');
      await navigation.getByRole('button', { name: 'Settings & Notifications', exact: true }).click();
      assert.equal(await account.getByText('Off', { exact: true }).count(), 2);
      await checkView('settings');
      await account.getByRole('button', { name: 'Manage push on this device', exact: true }).click();
      await page.getByRole('heading', { name: 'Push notification settings', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.portalAudit.writes()), 0);
      if (width === 390) {
        await page.goto(`${fixture}&page=my-account&account-restricted&account-unlinked`);
        await account.getByText(/no active employee record/).waitFor();
        await navigation.getByRole('button', { name: 'My Records', exact: true }).click();
        assert.equal(await account.getByRole('button', { name: /My schedule/ }).count(), 0);
        await account.getByRole('button', { name: /My Timesheet/ }).waitFor();
        assert.equal(await page.evaluate(() => window.portalAudit.writes()), 0);
      }
      console.log(`${width} ${colorScheme}: account sections, permitted personal links, and device settings; zero writes`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); await server.close(); }
