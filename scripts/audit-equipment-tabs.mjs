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
    await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=setup&containers");
    await page.addStyleTag({ content: "#root > aside { display:none !important }" });
    await page.locator(".apparatus-admin-panel").waitFor();
    const picker = page.getByLabel("Setup section", { exact: true });
    if (await picker.isVisible()) await picker.selectOption("equipment");
    else await button("Equipment & kits").click();
    const search = page.getByRole("searchbox", { name:"Find an item", exact:true });
    await search.fill("TEST Tool box");
    await button("Edit TEST Tool box").click();
    const editor = page.locator(".equipment-editor");
    const tab = name => editor.getByRole("button",{name,exact:true});
    const shot = async name => {
      if (process.env.EDITOR_SCREENSHOTS) await page.screenshot({path:"outputs/setup-layout/"+width+colorScheme+name+".png"});
      const overflow = await editor.evaluate(el=>[el,...el.querySelectorAll(".editor-body,fieldset,nav,.inventory-editor-footer")].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className));
      assert.deepEqual(overflow, [], width+" "+name+" overflow: "+overflow.join(","));
    };
    for (const name of ["Contents","Item & location","Checklists","Notifications","Service & details"]) {
      await tab(name).click();
      await shot(name);
    }
    await editor.getByLabel("Service every",{exact:true}).scrollIntoViewIfNeeded();
    await shot("reminders");
    await tab("Item & location").click();
    await editor.locator('[name=equipmentGroup]').selectOption("nozzles");
    await tab("Checklists").click();
    await tab("Item & location").click();
    assert.equal(await editor.locator('[name=equipmentGroup]').inputValue(),"nozzles");
    await page.locator("#fail-save").evaluate(el=>{el.checked=true;});
    await tab("Save container").click();
    await editor.getByRole("alert").waitFor();
    assert.equal(await editor.locator('[name=equipmentGroup]').inputValue(),"nozzles");
    await tab("Save container").click();
    await editor.waitFor({state:"hidden"});
    await search.fill("");
    await page.locator(".inventory-group-filter select").selectOption("nozzles");
    await button("Edit TEST Tool box").click();
    assert.equal(await editor.locator('[name=equipmentGroup]').inputValue(),"nozzles");
    await tab("Cancel").click();
    assert.equal(await page.locator("#audit-errors").innerText(), "");
    console.log("PASS",width,colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
