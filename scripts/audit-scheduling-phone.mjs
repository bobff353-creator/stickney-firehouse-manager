import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { createServer } from "vite";

const output = "outputs/scheduling-phone";
await mkdir(output, { recursive: true });
const server = await createServer({
  cacheDir: resolve("node_modules/.vite-schedule-audit"), configFile: false, root: resolve("tests/fixtures"), publicDir: resolve("public"), plugins: [react()],
  server: { host: "127.0.0.1", port: 0, fs: { allow: [process.cwd()] } },
});
let browser;
const scans = [];
const readOnly = process.argv.includes("--read-only");
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
  for (const width of [390, 820, 1388]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, timezoneId: "America/Chicago", serviceWorkers: "block" });
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        if (readOnly) await page.clock.setFixedTime(new Date("2026-12-04T18:00:00Z"));
        const control = (name) => page.getByRole("button", { name, exact: true });
        for (const task of ["setup", "patterns", "shiftTypes", "roster", "alerts", "reminders", "confirmation", "setupRules"]) {
          await page.goto(origin + "/scheduler-workspace.html?staffing-only&adminTask=" + task);
          await control("Manage").waitFor();
          await control("Manage").click();
          await page.getByRole("combobox", { name: "All scheduling tools" }).waitFor();
          assert.equal(await control("Setup").count(), 0, task);
          assert.equal(await page.getByRole("navigation", { name: "Schedule setup" }).count(), 0, task);
        }
        await page.goto(origin + "/scheduler-workspace.html?adminTask=patterns");
        await page.getByRole("heading", { name: "Recurring schedules" }).waitFor();
        await control("Setup").waitFor();
        const setup = page.getByRole("navigation", { name: "Schedule setup" });
        await setup.getByRole("button", { name: "Shift patterns" }).waitFor();
        assert.ok(await control("Setup").isVisible());
        const setupScan = await new AxeBuilder({ page }).include('nav[aria-label="Schedule setup"]').withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
        scans.push({ width, colorScheme, stage: "schedule-setup", violations: setupScan.violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.map(node => node.target) })) });
        await setup.getByRole("button", { name: "Recurring crews" }).click();
        await page.getByRole("heading", { name: "Standing assignments" }).waitFor();
        const capture = async (stage, scope) => {
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${stage} overflows at ${width}`);
          if (width === 390) await page.screenshot({ path: `${output}/${colorScheme}-${stage}.png` });
          const { violations } = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
          scans.push({ width, colorScheme, stage, violations: violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) })) });
        };
        await page.goto(`${origin}/scheduler-workspace.html?member&phone-journey&long-list${readOnly ? "&clean-trades" : ""}`);
        const month = page.getByLabel("Shift month");
        await month.waitFor();
        const guide = page.getByRole("region", { name: "Start, save and next step" });
        if (width === 390) {
          assert.equal(await guide.count(), 0, "The guide must leave space for the member's next shift");
          await page.getByLabel("Help: next steps, saving and notifications").click();
          assert.equal(await guide.count(), 1, "The phone guide remains available under Help");
          await page.getByLabel("Help: next steps, saving and notifications").click();
          const nextShift = page.locator(".sf-next");
          assert.ok(await nextShift.evaluate(el => el.getBoundingClientRect().top < innerHeight), "The next shift starts within the phone viewport");
          for (const action of [control("Edit availability"), nextShift.getByRole("button", { name: /Offer a trade for/ })]) {
            assert.ok(await action.evaluate(el => {
              const { left, top, width, height, bottom } = el.getBoundingClientRect();
              return top >= 0 && bottom <= innerHeight && height >= 44 && el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
            }), "Both shortcuts must be reachable on the first phone screen");
          }
        } else {
          assert.equal(await guide.count(), 1, "The desktop and tablet guide stays in the workspace");
        }
        const laterMonth = await month.locator("option").last().getAttribute("value");
        const before = await page.locator(".sf-slot").first().textContent();
        await capture("01-shifts", ".sf-schedule");
        await month.selectOption(laterMonth);
        assert.notEqual(await page.locator(".sf-slot").first().textContent(), before);
        if (readOnly) {
          await page.locator(".sf-next").getByRole("button", { name: /Offer a trade for.*Dec 5/ }).click();
          const trade = page.getByRole("dialog", { name: "Offer a trade" });
          await trade.getByText(/Dec 5/).waitFor();
          assert.ok(await trade.getByRole("button", { name: "Post trade offer" }).isEnabled());
          await capture("05-trade", ".sf-dialog");
          await trade.getByRole("button", { name: "Close dialog" }).click();
        }
        await control("Edit availability").click();
        assert.ok(await page.getByRole("heading", { name: "Your availability" }).evaluate(el => el === document.activeElement));
        const saved = page.getByRole("region", { name: "Saved availability entries" });
        await saved.getByText("Fictional saved availability", { exact: true }).waitFor({ state: "attached" });
        assert.equal(await page.getByText("Shift requests and trades", { exact: true }).count(), 0);
        await capture("02-availability", ".sf-schedule");
        await saved.getByRole("button", { name: /Edit availability for/ }).click();
        const dialog = page.getByRole("dialog");
        if (!readOnly) await dialog.getByLabel("Ends (Central)").fill("17:00");
        const saveChanges = dialog.getByRole("button", { name: "Save changes", exact: true });
        if (width === 390) assert.ok(await saveChanges.evaluate(button => {
          const { left, top, width, height } = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }), "Save changes remains within reach at phone width");
        await capture("03-edit", ".sf-dialog");
        if (readOnly) {
          await dialog.getByRole("button", { name: "Close dialog" }).click();
          await control("My shifts").click();
          assert.deepEqual(JSON.parse(await page.locator("#fixture-writes").textContent()), []);
          await page.goto(`${origin}/scheduler-workspace.html?member&phone-journey&current-tour&clean-trades`);
          const next = page.locator(".sf-next");
          await next.getByText("Trades close when a shift starts.", { exact: true }).waitFor();
          assert.ok(await next.getByRole("heading", { name: /Dec 5/ }).isVisible());
          await page.locator(".sf-slot").first().click();
          const current = page.getByRole("dialog", { name: "Shift details" });
          await current.getByText(/Trades close when a shift starts/).waitFor();
          assert.equal(await current.getByRole("button", { name: "Post trade offer" }).count(), 0);
          assert.deepEqual(JSON.parse(await page.locator("#fixture-writes").textContent()), []);
          if (width === 390) {
            await page.goto(`${origin}/scheduler-workspace.html?member&phone-journey&no-upcoming-shift`);
            await page.getByRole("heading", { name: "No upcoming shifts", exact: true }).waitFor();
            assert.equal(await page.locator(".sf-next").getByRole("button", { name: /Offer a trade/ }).count(), 0);
            assert.ok(await control("Edit availability").isEnabled());
            assert.deepEqual(JSON.parse(await page.locator("#fixture-writes").textContent()), []);
          }
          console.log(`${width} ${colorScheme}: next shift, trade, edit availability and started-shift rule; zero writes`);
          continue;
        }
        await saveChanges.click();
        await page.getByText(/^Availability saved\./).waitFor().catch(async error => {
          console.error((await page.locator("body").ariaSnapshot()).slice(-5000));
          throw error;
        });
        await page.getByRole("button", { name: /View saved availability/ }).click();
        assert.ok(await saved.evaluate(el => el === document.activeElement));
        await saved.getByText(/06:00–17:00/).waitFor();
        await capture("04-saved", ".sf-schedule");
        const writes = JSON.parse(await page.locator("#fixture-writes").textContent());
        assert.equal(writes.length, 1);
        assert.equal(writes[0].action, "saveAvailability");
        assert.equal(writes[0].dates.length, 1);
        await control("My shifts").click();
        await page.getByLabel("Shift month").selectOption("");
        assert.equal(await page.locator(".sf-slot").first().textContent(), before);
        console.log(`${width} ${colorScheme}: shift month → availability → edit → saved → same shift`);

        if (width === 390) {
          await page.clock.setFixedTime(new Date("2026-12-04T18:00:00Z"));
          await page.goto(`${origin}/scheduler-workspace.html?member&phone-journey&current-tour&clean-trades`);
          const next = page.locator(".sf-next");
          assert.ok(await next.getByText("Trades close when a shift starts.").isVisible());
          const offer = next.getByRole("button", { name: /Offer a trade for .*Dec 5/ });
          await offer.click();
          const trade = page.getByRole("dialog", { name: "Offer a trade" });
          assert.ok(await trade.getByText(/Dec 5/).isVisible());
          assert.ok(await trade.getByRole("button", { name: "Post trade offer" }).isEnabled());
          await trade.getByRole("button", { name: "Close dialog" }).click();
          await page.locator(".sf-slot").first().click();
          const current = page.getByRole("dialog", { name: "Shift details" });
          assert.ok(await current.getByText(/Trades close when a shift starts/).isVisible());
          assert.equal(await current.getByRole("button", { name: "Post trade offer" }).count(), 0);
          assert.deepEqual(JSON.parse(await page.locator("#fixture-writes").textContent()), []);
          console.log(`${width} ${colorScheme}: started tour explains the rule and the dated trade button opens the future shift`);
        }
      } finally {
        await context.close();
      }
    }
  }
  assert.equal(scans.flatMap(scan => scan.violations).length, 0, `See ${output}/results.json`);
} finally {
  await writeFile(`${output}/results.json`, JSON.stringify(scans, null, 2));
  await browser?.close();
  await server.close();
}
