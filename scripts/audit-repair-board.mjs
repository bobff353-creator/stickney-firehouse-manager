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
  for (const width of [1180, 390, 820, 320]) for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: width === 1180 ? 721 : 850 }, colorScheme });
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const button = name => page.getByRole("button", { name, exact: true });
    page.setDefaultTimeout(6000);
    await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=setup&workspace-review");
    await page.addStyleTag({ content: "#root > aside { display:none !important }" });
    await page.locator(".apparatus-admin-panel").waitFor();
    const picker = page.getByLabel("Setup section", { exact: true });
    if (await picker.isVisible()) await picker.selectOption("repairs");
    else {
      await page.locator(".setup-more summary").click();
      await button("Work orders").click();
    }
    const board = page.locator(".repair-board");
    const card = board.locator("article").filter({ hasText: "TEST broken scene light" });
    const open = card.getByRole("button", { name: "Record completed repair" });
    await open.waitFor();
    await board.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 145));
    if (process.env.REPAIR_SCREENSHOTS) await page.screenshot({path: "outputs/setup-layout/board-"+width+colorScheme+".png"});
    const contrast = await board.locator(".repair-column > header strong, .repair-column-empty, .repair-column > header span").evaluateAll(nodes => {
      const luminance = color => color.match(/\d+/g).slice(0,3).reduce((sum,n,i) => {
        const c = Number(n)/255;
        return sum + [0.2126,0.7152,0.0722][i] * (c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
      }, 0);
      return nodes.map(node => {
        let parent = node;
        while (getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
        const fg = luminance(getComputedStyle(node).color);
        const bg = luminance(getComputedStyle(parent).backgroundColor);
        return (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05);
      });
    });
    console.log(width, colorScheme, "minimum contrast", Math.min(...contrast).toFixed(2));
    assert.ok(contrast.length && Math.min(...contrast) >= 4.5);
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Record completed repair" });
    await dialog.waitFor();
    if (process.env.REPAIR_SCREENSHOTS) await page.screenshot({path: "outputs/setup-layout/form-"+width+colorScheme+".png"});
    assert.match(await dialog.innerText(), /TEST broken scene light/);
    assert.ok(await dialog.evaluate(el => el.matches(":modal") &&
      el.clientWidth >= Math.min(800,innerWidth * .85) &&
      el.getBoundingClientRect().bottom <= innerHeight + 1 &&
      [...el.querySelectorAll(".repair-body, fieldset, label, footer"), el, document.documentElement]
        .every(node => node.scrollWidth <= node.clientWidth + 1)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({state:"hidden"});
    assert.ok(await open.evaluate(el => el === document.activeElement));
    await open.click();
    const save = dialog.getByRole("button", {name:"Save completed work"});
    await save.click();
    assert.equal(await page.locator("#audit-writes").innerText(), "Test writes: 0");
    await dialog.locator("[name=repairDate]").fill("2026-12-10");
    const notes = dialog.locator("[name=resolutionNotes]");
    await notes.fill("Fixture lens replaced");
    await dialog.locator("[name=vendor]").fill("Fixture shop");
    await dialog.locator('input[type=file]').setInputFiles({name:"parts.pdf",mimeType:"application/pdf",buffer:Buffer.from("Fixture only")});
    const attach = dialog.getByRole("button",{name:"Attach to work order"});
    await attach.click();
    assert.match(await dialog.getByRole("alert").innerText(), /label/);
    await dialog.getByLabel("Attachment label").fill("Fixture parts receipt");
    await save.click();
    assert.match(await dialog.getByRole("alert").innerText(), /Attach the file/);
    await page.locator("#fail-save").evaluate(el=>{el.checked=true;});
    await attach.click();
    await dialog.getByText(/Simulated save failure/).waitFor();
    await attach.click();
    await dialog.getByRole("status").waitFor();
    assert.equal(await dialog.getByText(/Receipt · Fixture parts receipt/i).count(),1);
    assert.equal(await notes.inputValue(), "Fixture lens replaced");
    page.once("dialog", prompt => prompt.dismiss());
    await dialog.getByRole("button", {name:"Cancel"}).click();
    await page.locator("#fail-save").evaluate(el => {el.checked = true;});
    await save.click();
    await dialog.getByRole("alert").waitFor();
    assert.match(await dialog.getByRole("alert").innerText(), /Simulated save failure/);
    assert.equal(await notes.inputValue(), "Fixture lens replaced");
    assert.equal(await dialog.locator("[name=vendor]").inputValue(), "Fixture shop");
    await save.click();
    await dialog.waitFor({state:"hidden"});
    assert.equal(await page.locator("#audit-writes").innerText(), "Test writes: 1 · close_work_order");
    await page.locator(".repair-workspace").getByRole("button", {name:/Completed repairs/}).click();
    await card.getByText(/Fixture lens replaced/).waitFor();
    assert.equal(await card.getByRole("button").count(),0);
    assert.equal(await page.locator("#audit-errors").innerText(), "");
    if (width === 1180 || width === 390) {
      for (const view of ["service", "maintenance"]) {
        await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=" + view + "&workspace-review");
        if (view === "maintenance") await button("Open work").click();
        const launch = page.locator(view === "maintenance" ? ".maintenance-open-list" : ".assigned-repairs")
          .locator("article").filter({hasText:"TEST broken scene light"}).getByRole("button", {name:"Record completed repair"});
        await launch.click();
        await dialog.waitFor();
        await dialog.getByRole("button", {name:"Cancel"}).click();
        await dialog.waitFor({state:"hidden"});
        assert.equal(await page.locator("#audit-writes").innerText(), "Test writes: 0");
      }
    }
    console.log("PASS", width, colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
