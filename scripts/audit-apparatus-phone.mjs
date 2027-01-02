import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

// Exercise the real components with in-browser fictional records and loopback-only requests.
const output = "outputs/apparatus-phone";
const server = await createServer({
  configFile: false, plugins: [react()],
  server: { host: "127.0.0.1", port: 0, watch: { ignored: ["**/.next/**"] } },
});
await mkdir(output, { recursive: true });
let browser;
const findings = [];
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const dueOnly = process.argv.includes("--due-only");
  const fixture = `${origin}/tests/fixtures/inventory-workflow-audit.html?role=member&phone-journey${dueOnly ? "&due-overview" : ""}`;
  const channel = process.env.INVENTORY_PLAYWRIGHT_CHANNEL;
  browser = await chromium.launch(channel ? { channel } : { executablePath: process.env.CHROMIUM_PATH });
  for (const width of [390, 820, 1388]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 960 },
        isMobile: width === 390, hasTouch: width <= 820, colorScheme,
        timezoneId: "America/Chicago", serviceWorkers: "block",
      });
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(7500);
      await page.clock.setFixedTime(new Date("2026-12-04T15:00:00Z"));
      const button = name => page.getByRole("button", { name, exact: true });
      const saved = text => page.locator(".crew-progress-count").getByText(text, { exact: true }).waitFor();
      const isUnobscured = locator => locator.evaluate(element => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      });
      const capture = async stage => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${stage} overflows at ${width}`);
        const scan = await new AxeBuilder({ page }).include("main.inventory-app-shell")
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        const violations = scan.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(node => ({ target: node.target, summary: node.failureSummary })) }));
        findings.push({ width, colorScheme, stage, violations });
        if (width === 390) await page.screenshot({ path: `${output}/${colorScheme}-${stage}.png` });
      };
      try {
        await page.goto(fixture, { timeout: 30000 });
        if (dueOnly) {
          await page.getByRole("heading", { name: "Choose a rig", exact: true }).waitFor();
          await capture("choose-rig");
          const search = page.getByRole("searchbox", { name: "Find a rig" });
          await search.fill("no-such-rig");
          await page.getByText("No rigs match these filters. Clear filters to see all results.", { exact: true }).waitFor();
          await search.fill("fictional station");
          assert.equal(await page.getByRole("button", { name: /^TEST ONLY Ambulance/ }).count(), 0);
        }
        await page.getByRole("button", { name: /^TEST ONLY Engine/ }).click();
        await page.getByRole("heading", { name: "Due checks", exact: true }).waitFor();
        await capture("due");
        if (dueOnly) {
          const summary = page.getByRole("definition").filter({ visible: true });
          assert.deepEqual(await summary.allTextContents(), ["1", "1", "1"]);
          await page.getByText("1 of 2 items saved", { exact: true }).waitFor();
          await page.getByText("Next check", { exact: true }).waitFor();
          await page.getByText("1 open work order", { exact: true }).waitFor();
          await page.getByText("Engine · In Service · Fictional Station", { exact: true }).waitFor();
          if (width === 390) assert.ok(await isUnobscured(button("Continue: Daily check")), "Continue must be reachable on the first phone screen");
          await button("Change rig").click();
          await button("Last rig · TEST ONLY Engine").click();
          await page.getByText("1 open work order", { exact: true }).waitFor();
          await button("Change rig").click();
          await page.getByRole("button", { name: /^TEST ONLY Ambulance/ }).click();
          assert.deepEqual(await summary.allTextContents(), ["0", "0", "0"]);
          await page.getByText("0 open work orders", { exact: true }).waitFor();
          await page.getByText("No checks due for this vehicle today.", { exact: true }).waitFor();
          await button("Change rig").click();
          await page.getByRole("button", { name: /^TEST ONLY Engine/ }).click();
          await page.getByRole("button", { name: /Open report: Inventory count/ }).click();
          await page.getByRole("region", { name: "Selected check report" }).getByText("TEST Portable radio", { exact: true }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("report"), "fixture-today-report");
          assert.equal(await page.locator("#audit-writes").textContent(), "Test writes: 0");
          assert.equal(await page.locator("#audit-errors").textContent(), "");
          console.log(`${width} ${colorScheme}: selected rig, next check, saved progress and report; zero writes`);
          continue;
        }
        await button("Start check: Daily check").click();
        await saved("0 of 3 saved");
        const reading = page.locator(".numeric-reading-entry input").filter({ visible: true });
        await reading.fill("1234");
        const hasDraft = () => page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith("sf-readings-v1:fixture:member:")));
        await page.getByText(/Unsaved readings kept in this tab/).waitFor();
        assert.ok(await hasDraft(), "Keep the unsaved reading for this viewer and check");
        await context.setOffline(true);
        // The portal hides operational records until access is verified again.
        await page.getByText("Offline. Reconnect to verify your current access.").waitFor();
        assert.equal(await reading.count(), 0);
        assert.ok(await hasDraft());
        await context.setOffline(false);
        await button("Recover for review").click();
        assert.equal(await reading.inputValue(), "1234");
        await page.locator("#fail-save").check();
        await button("Save reading").click();
        await page.locator(".check-save-feedback[role=alert]").waitFor();
        assert.equal(await reading.inputValue(), "1234");
        await saved("0 of 3 saved");
        await capture("failed-save");
        assert.ok(await hasDraft(), "A rejected save must keep the draft");
        await button("Save reading").click();
        await saved("1 of 3 saved");
        assert.equal(await hasDraft(), false, "Confirmed save clears the draft");
        await page.getByRole("button", { name: /Back to due checks/ }).click();
        await button("Continue: Daily check").click();
        await saved("1 of 3 saved");
        await page.getByText("Find a section", { exact: true }).click();
        await page.getByLabel("Inspection section").selectOption("review");
        assert.ok(await button("Submit Daily check").isDisabled());
        await page.getByRole("button", { name: /Go to unfinished items/ }).click();
        await page.getByRole("article").filter({ hasText: "TEST Portable radio" }).getByRole("button", { name: "Pass", exact: true }).click();
        await saved("2 of 3 saved");
        // The radio and hand light are both Equipment. Revisit Vehicle, then
        // confirm Next returns to the section with the remaining item.
        await page.getByRole("button", { name: /Previous section/ }).click();
        await page.getByRole("heading", { name: "Vehicle", exact: true }).waitFor();
        await page.getByRole("button", { name: /Next section.*Equipment/ }).click();
        await page.getByRole("article").filter({ hasText: "TEST Hand light" }).getByRole("button", { name: "Issue", exact: true }).click();
        const issue = page.getByRole("dialog", { name: "Record failed inspection item" });
        await issue.getByLabel("Failure notes").fill("TEST lamp does not turn on.");
        await issue.getByLabel("Required photo").setInputFiles({
          name: "fictional-evidence.png", mimeType: "image/png",
          buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4ioAAAAASUVORK5CYII=", "base64"),
        });
        const saveIssue = issue.getByRole("button", { name: "Save failed item and create repair" });
        if (width === 390) assert.ok(await isUnobscured(saveIssue), "The issue form must keep Save visible on a phone");
        await capture("issue");
        await saveIssue.click();
        const savedIssue = page.getByRole("region", { name: "Saved item issue" });
        const repair = savedIssue.getByRole("link", { name: "View open repair" });
        await repair.waitFor();
        assert.match(await repair.getAttribute("href"), /^\/inventory\?workOrder=fixture-repair-/);
        await savedIssue.getByRole("button", { name: "Continue check", exact: true }).click();
        assert.equal(await savedIssue.count(), 0);
        await saved("3 of 3 saved");
        await button("Review check").click();
        await page.getByRole("heading", { name: "Review this inspection" }).waitFor();
        await page.getByRole("link", { name: /View open repair · TEST lamp does not turn on/ }).waitFor();
        await capture("review");
        await page.locator("#fail-save").check();
        await button("Submit Daily check").click();
        await page.locator(".ops-message[role=alert]").waitFor();
        assert.equal(await page.getByRole("heading", { name: "Check submitted" }).count(), 0);
        await button("Submit Daily check").click();
        const receipt = page.getByRole("heading", { name: "Check submitted" });
        await receipt.waitFor();
        assert.ok(await isUnobscured(receipt), "The sticky navigation must not cover the submission confirmation");
        assert.equal(await page.getByRole("heading", { name: "Review this inspection" }).count(), 0);
        await capture("submitted");
        await button("Open this saved report").click();
        const report = page.getByRole("region", { name: "Selected check report" });
        await report.getByText("TEST Odometer", { exact: true }).waitFor();
        await report.getByText("TEST lamp does not turn on.", { exact: true }).waitFor();
        assert.ok(new URL(page.url()).searchParams.get("report"));
        await capture("saved-report");
        const records = await page.evaluate(() => JSON.parse(sessionStorage.getItem("fictional-inventory-workflow-v2")));
        assert.equal(records.checks.length, 1);
        assert.equal(records.checks[0].status, "completed");
        assert.equal(records.checkItems.length, 3);
        assert.equal(records.checkItems.filter(item => item.result === "pass").length, 2);
        assert.equal(records.checkItems.find(item => item.equipment_id === "fixture-light").result, "failed");
        assert.equal(records.workOrders.length, 1);
        assert.equal(await page.locator("#audit-errors").textContent(), "");
        console.log(`${width} ${colorScheme}: due → retry → resume → submit → saved report`);
      } catch (error) {
        console.error(await page.locator("main").ariaSnapshot());
        throw error;
      } finally {
        await context.close();
      }
    }
  }
  assert.equal(findings.reduce((count, row) => count + row.violations.length, 0), 0, `Accessibility findings in ${output}/results.json`);
} finally {
  await writeFile(`${output}/results.json`, JSON.stringify(findings, null, 2));
  await browser?.close();
  await server.close();
}
