// Run against inventory-review-vite.config.mjs --port 5299 --strictPort. All writes use fictional fixture data.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch();
try {
  for (const width of [390, 722, 1440, 320])
    for (const scheme of ['light', 'dark']) {
      const p = await browser.newPage({ viewport: { width, height: 880 }, colorScheme: scheme });
      const errors = [];
      p.setDefaultTimeout(10500);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/*', (r) =>
        new URL(r.request().url()).origin === 'http://127.0.0.1:5299' ? r.continue() : r.abort(),
      );
      await p.goto(
        'http://127.0.0.1:5299/tests/fixtures/inventory-workflow-audit.html?view=check&drug-check&role=member',
      );
      const items = p.locator('.drug-medication'),
        first = items.first(),
        second = items.nth(1),
        third = items.nth(2);
      try {
        await p
          .getByText(/FICTIONAL LOCAL/)
          .first()
          .waitFor();
        await first.waitFor();
        assert.equal(await items.count(), 3);
        const button = (row, name) => row.getByRole('button', { name, exact: true });
        const date = (row) => row.getByRole('textbox', { name: 'Expiration date' });
        const calendar = (row) => button(row, 'Choose expiration date on calendar');
        const click = async (locator) => {
          await locator.scrollIntoViewIfNeeded();
          await locator.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await locator.click();
        };
        const fits = async () =>
          assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        const confirm = (row) => button(row, 'Save item result');
        const status = (row, name) => row.locator('.drug-state').filter({ hasText: name }).waitFor();
        await fits();

        const listed = 'Training engine · Medication - Jump Bag';
        assert.equal(await first.getByLabel('Observed location').inputValue(), listed);
        assert.equal(await first.getByLabel('Actual count').inputValue(), '');
        assert.equal(await date(first).inputValue(), '');
        await click(button(first, 'Satisfactory'));
        await click(button(first, 'Counted 1'));
        await date(first).fill('02/29/2027');
        assert.equal(
          await first.getByLabel('Observed location').inputValue(),
          'Training engine · Medication - Jump Bag',
        );
        await click(confirm(first));
        await first.getByText(/Enter valid expiration dates/).waitFor();
        await click(calendar(first));
        await fits();
        await first.getByLabel('Month', { exact: true }).selectOption('1');
        await first.getByLabel('Year', { exact: true }).selectOption({ label: '2028' });
        await click(button(first, 'February 29, 2028'));
        assert.equal(await date(first).inputValue(), '02/29/2028');
        await p.locator('#fail-save').check();
        await click(confirm(first));
        await first.getByText(/Simulated save failure/).waitFor();
        assert.equal(await date(first).inputValue(), '02/29/2028');
        await click(confirm(first));
        await first.waitFor({ state: 'hidden' });
        await date(second).first().waitFor();
        assert.equal(await date(second).count(), 2);
        await click(button(second, 'Satisfactory'));
        await date(second).first().pressSequentially('11052029');
        assert.equal(await date(second).first().inputValue(), '11/05/2029');
        await click(button(second, 'Counted 2'));
        await date(second).nth(1).fill('2030-04-30');
        const locations = second.getByLabel('Observed location');
        assert.equal(await locations.first().inputValue(), listed);
        assert.equal(await locations.nth(1).inputValue(), listed);
        await locations.first().fill('Other compartment');
        await second.getByText(/observed at a different location/).first().waitFor();
        await click(button(second, 'Counted 2'));
        assert.equal(await locations.first().inputValue(), 'Other compartment');
        await locations.first().fill('');
        assert.equal(await locations.first().inputValue(), '');
        await click(button(second, 'Restore inventory location for all containers'));
        assert.equal(await locations.first().inputValue(), listed);
        p.once('dialog', (dialog) => dialog.dismiss());
        await second.getByLabel('Actual count').fill('1');
        assert.equal(await date(second).count(), 2);
        assert.equal(await date(second).nth(1).inputValue(), '04/30/2030');
        await click(button(second, 'Save draft'));
        await status(second, /Draft/);
        assert.equal(await date(second).nth(1).inputValue(), '04/30/2030');
        await click(confirm(second));
        await second.waitFor({ state: 'hidden' });
        await date(third).waitFor();
        await date(third).fill('01202020');
        await third.getByText(/expired 2020-01-20/).waitFor();
        await click(third.getByLabel('Unable to verify expiration'));
        assert.equal(await date(third).isDisabled(), true);
        await third.getByText(/expiration could not be verified/).waitFor();
        await click(confirm(third));
        await third.getByText(/Attach a photo documenting/).waitFor();
        await click(button(third, 'N/A'));
        await click(confirm(third));
        await third.getByText(/Explain the issue/).waitFor();
        await fits();
        assert.match(await first.locator('summary').textContent(), /02\/29\/2028/);
        assert.equal(await p.locator('#audit-errors').textContent(), '');
        assert.deepEqual(errors, []);
        console.log('OK', width, scheme);
      } catch (e) {
        console.log(errors, (await p.locator('body').innerText()).slice(-680));
        throw e;
      }
      await p.close();
    }
} finally {
  await browser.close();
}
