import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const folder = "outputs/apparatus-records";
await mkdir(folder, { recursive: true });
const vite = await createServer({
  configFile: "tests/fixtures/inventory-review-vite.config.mjs",
  server: { host: "127.0.0.1", port: 0 },
  optimizeDeps: { entries: ["tests/fixtures/inventory-air-audit.html"] },
});
let browser;
try {
  await vite.listen();
  const origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  const url = origin + "/tests/fixtures/inventory-air-audit.html?";
  browser = await chromium.launch();
  const failures = [];
  for (const width of [1440, 390, 820]) for (const colorScheme of ["light","dark"]) {
    const p = await browser.newPage({ viewport: {width, height: 875}, colorScheme });
    p.setDefaultTimeout(10000);
    p.on("pageerror", e => failures.push(e.message));
    await p.route("**/*", r => r.request().url().startsWith(origin + "/") ? r.continue() : r.abort());
    async function visit(query) {
      if (p.url().startsWith(origin)) assert.equal(await p.locator("#audit-writes").innerText(), "Test writes: 0");
      await p.goto(url + query);
      await p.locator("#audit-writes").waitFor();
    }
    async function check(name, selector) {
      const el = p.locator(selector).first();
      await el.waitFor();
      await el.evaluate(e => e.scrollIntoView({block:"start",behavior:"instant"}));
      await p.evaluate(() => scrollBy({top:innerWidth < 1024 ? -128 : -75,behavior:"instant"}));
      await p.screenshot({path: folder + "/" + width + colorScheme + name + ".png"});
      const stats = await p.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        writes: window.airAudit.requests.filter(r=>r.method==="POST").length,
      }));
      if (stats.overflow > 2 || stats.writes) failures.push({width,colorScheme,name,...stats});
    }
    const button = name => p.getByRole("button", {name});
    await visit("view=apparatus&directory");
    await check("fleet",".fleet-card");
    await check("metrics",".inventory-metrics");
    await p.locator(".fleet-card").first().getByText("Equipment records").click();
    await p.locator(".equipment-record-button").first().waitFor();
    assert.equal(await p.locator(".equipment-search-tools select").first().inputValue(),"fixture-engine");
    await check("directory",".equipment-search-card");
    await p.getByLabel("Show equipment").selectOption("hydro");
    assert.equal(await p.locator(".equipment-record-button").count(),1);
    await button(/View Preview air bottle equipment record/).click();
    await check("detail",".equipment-record-summary");
    assert.equal(await p.locator(".equipment-record-button").count(),0);
    await button(/QR label/).click();
    await button(/Print label/).waitFor();
    await button(/Back to equipment records/).click();
    assert.equal(await p.locator(".equipment-record-button").count(),1);
    await visit("equipment=fixture-bottle&directory");
    await button(/Open bottle & hydro tests/).click();
    await p.getByText(/BOTTLE-001/).first().waitFor();
    await check("air",".air-systems");
    await button(/Back to air bottles/).click();
    await button(/Weekly checks/).click();
    await p.getByText(/Preview next check/).first().waitFor();
    assert.equal(await p.getByText(/Customize weekly/).count(),0);
    await visit("view=setup");
    await p.locator(".apparatus-admin-layout").waitFor();
    const nav = p.locator(".apparatus-admin-layout").getByRole("button",{name:/Air packs & bottles/i});
    if (await nav.isVisible()) await nav.click();
    else await p.getByLabel("Setup section").selectOption({label:"Air packs & bottles"});
    await p.getByText(/Customize weekly/).first().click();
    await p.locator(".scba-position-editor input").first().waitFor();
    await check("weekly",".air-record");
    await visit("view=inventory&directory&counting");
    await check("counts",".inventory-checks-card");
    await p.getByText(/1 of 2 items remaining/).waitFor();
    assert.equal(await p.locator(".inspection-scheduler-card").count(), 0);
    await p.locator(".inventory-record-link").first().click();
    await p.locator(".equipment-record-button").first().waitFor();
    await visit("view=equipment&directory");
    await p.getByRole("button",{name:/Show next 50/}).click();
    assert.equal(await p.locator(".equipment-record-button").count(),100);
    await p.locator(".equipment-record-button").nth(90).click();
    await button(/Edit complete asset record/).waitFor();
    await button(/Back to equipment records/).click();
    assert.equal(await p.locator(".equipment-record-button").count(),100);
    assert.ok(await p.locator(".equipment-record-button").nth(90).evaluate(e=>document.activeElement===e));
    await visit("equipment=fixture-bottle&role=member");
    await p.locator(".equipment-record-summary").waitFor();
    assert.equal(await button(/Place out of service|Edit complete asset|Create repair ticket/).count(),0);
    await button(/Open bottle & hydro tests/).click();
    await p.getByText(/BOTTLE-001/).first().waitFor();
    assert.equal(await button(/Edit record & location/).count(),0);
    await p.close();
    console.log(width, colorScheme);
  }
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  await vite.close();
}
