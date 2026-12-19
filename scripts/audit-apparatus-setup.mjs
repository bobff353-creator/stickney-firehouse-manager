// Exercise the actual setup components with fictional records and loopback-only requests.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const server = await createServer({
  configFile: false, plugins: [react()],
  server: { host: "127.0.0.1", port: 0, watch: { ignored: ["**/.next/**"] } },
});
const browser = await chromium.launch();
try {
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  for (const width of [390, 820, 1180]) for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: width === 1180 ? 721 : 850 }, colorScheme });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const button = name => page.getByRole("button", { name, exact: true });
    const choose = async label => {
      const picker = page.getByLabel("Setup section", { exact: true });
      if (await picker.isVisible()) await picker.selectOption({ label });
      else await button(label).click();
    };
    await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=setup&compartments");
    await page.addStyleTag({ content: "#root > aside { display:none !important }" });
    const locations = page.getByRole("button", { name: /Compartments.*saved/ });
    await locations.waitFor();
    assert.equal(await page.locator(".builder-section > .sf-board").count(), 1);
    const insideViewport = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(await insideViewport());
    if (width === 1180) {
      const rail = await page.locator(".inventory-workspace-navigation").boundingBox();
      const header = await page.locator(".inventory-command-header").boundingBox();
      assert.ok(header.x >= rail.x + rail.width);
    }
    await locations.click();
    const equipment = button("View equipment in Driver side cabinet");
    await equipment.waitFor();
    assert.equal(await button("Delete compartment").isVisible(), false);
    await page.locator(".setup-location-options summary").first().click();
    await button("Edit compartment").first().click();
    await button("Cancel").first().click();
    await equipment.click();
    const search = page.getByRole("searchbox", { name: "Find an item", exact: true });
    await search.waitFor();
    assert.equal(await page.locator(".inventory-location-filters select").first().inputValue(), "fixture-cabinet");
    assert.ok(await search.evaluate(el => el.getBoundingClientRect().bottom < innerHeight - 46));
    await search.fill("Odometer");
    await button("Edit TEST Odometer").waitFor();
    await button("← Back to compartments").click();
    await equipment.waitFor();
    await choose("Checklists & schedules");
    await button("Edit Daily inspection").waitFor();
    assert.ok(await insideViewport());
    if (width === 1180) {
      await page.locator(".setup-more summary").click();
      await button("Fleet settings").click();
      await page.locator(".apparatus-admin-panel").getByRole("heading", { name: "Fleet settings" }).waitFor();
    }
    await choose("Apparatus & locations");
    const weekly = page.locator("select[name=weeklyDueDay]");
    await weekly.selectOption("3");
    page.once("dialog", dialog => dialog.dismiss());
    await choose("Equipment & kits");
    assert.equal(await weekly.inputValue(), "3");
    assert.equal(await page.locator("#audit-errors").innerText(), "");
    assert.equal(await page.locator("#audit-writes").innerText(), "Test writes: 0");
    console.log("PASS", width, colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
