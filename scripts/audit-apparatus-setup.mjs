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
    page.setDefaultTimeout(8500);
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
    await page.screenshot({path:"outputs/rig-selector-"+width+"-"+colorScheme+".png"});
    await locations.click();
    const equipment = button("View equipment in Driver side cabinet");
    await equipment.waitFor();
    assert.equal(await button("Delete compartment").isVisible(), false);
    await page.locator(".setup-location-options summary").first().click();
    await button("Edit compartment").first().click();
    await button("Cancel").first().click();
    await equipment.click();
    const list = page.locator(".compartment-items");
    await list.getByRole("heading", {name:"TEST ONLY Engine · Driver side cabinet"}).waitFor();
    assert.equal(await page.locator(".inventory-builder-toolbar:visible,.inventory-admin-list:visible").count(), 0);
    assert.equal(await list.getByText("TEST Hand light").count(), 0);
    assert.ok(await insideViewport());
    await list.getByRole("button", {name:/TEST Odometer/}).click();
    const record = page.getByLabel("Selected equipment record");
    await record.getByRole("heading",{name:"TEST Odometer"}).waitFor();
    await button("Edit complete asset record").waitFor();
    assert.ok(await insideViewport());
    await button("← Back to Driver side cabinet").click();
    assert.equal(await page.locator(":focus").getAttribute("data-record"),"fixture-mileage");
    await button("+ Add equipment").click();
    const form = page.locator(".inventory-setup-entry");
    assert.equal(await form.locator("select[name=compartmentId]").inputValue(),"fixture-cabinet");
    assert.ok(await form.locator("select[name=compartmentId]").isDisabled());
    await button("← Back to items").click();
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
    await weekly.selectOption({index:0});
    await locations.click();
    page.once("dialog", dialog => dialog.accept());
    await button("View equipment in Empty shelf").click();
    await list.getByText("No equipment in this compartment yet.").waitFor();
    await button("+ Add equipment").click();
    const name = form.locator("input[name=name]");
    await name.fill("TEST Shelf radio");
    const failNext = () => page.locator("#fail-save").evaluate(input => {input.checked=true;});
    await failNext();
    await form.getByRole("button",{name:"Add item",exact:true}).click();
    await page.getByText(/Simulated save failure/).first().waitFor();
    assert.equal(await name.inputValue(), "TEST Shelf radio");
    await form.getByRole("button",{name:"Add item",exact:true}).click();
    await list.getByText("TEST Shelf radio").waitFor();
    assert.equal(await list.locator(".compartment-item").count(),1);
    await button("← Back to compartments").click();
    await equipment.click();
    await list.getByText("TEST Odometer").waitFor();
    assert.equal(await list.getByText("TEST Shelf radio").count(),0);
    await page.screenshot({path:"outputs/compartment-"+width+"-"+colorScheme+".png"});
    await button("← Back to compartments").click();
    await button("+ Add apparatus").click();
    const addRig = page.locator(".apparatus-create-form");
    await addRig.getByLabel("Unit name").fill("TEST ONLY Engine");
    await addRig.getByLabel("Apparatus type").fill("Engine");
    await button("Save apparatus").click();
    await page.getByText(/That unit already exists/).waitFor();
    await addRig.getByLabel("Unit name").fill("TEST New engine");
    await failNext();
    await button("Save apparatus").click();
    await page.getByText(/Simulated save failure/).first().waitFor();
    assert.equal(await addRig.getByLabel("Unit name").inputValue(),"TEST New engine");
    assert.ok(await insideViewport());
    await page.screenshot({path:"outputs/add-rig-"+width+"-"+colorScheme+".png"});
    await button("Save apparatus").click();
    await page.getByRole("heading",{name:"TEST New engine · Status & schedule"}).waitFor();
    assert.equal(await page.locator(".builder-apparatus-picker option:checked").innerText(),"TEST New engine");
    await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=stock");
    await page.addStyleTag({ content: "#root > aside { display:none !important }" });
    const addLocation = button("+ Add supply location");
    await addLocation.click();
    const draft = page.getByLabel("New supply location");
    await draft.fill("TEST   Shelf");
    assert.ok(await insideViewport());
    await page.screenshot({path:"outputs/add-location-"+width+"-"+colorScheme+".png"});
    await failNext();
    await button("Save location").click();
    await page.getByText(/Simulated save failure/).first().waitFor();
    assert.equal(await draft.inputValue(),"TEST   Shelf");
    await button("Save location").click();
    const picker = page.getByLabel("Supply location",{exact:true});
    await page.getByText("Receive a new lot", {exact:true}).click();
    assert.equal(await page.locator(".stock-new-lot input[name=locationId]").getAttribute("list"),"saved-supply-locations");
    assert.equal(await page.locator('input[name="locationId"]').first().inputValue(),"TEST Shelf");
    await picker.selectOption("TEST Shelf");
    await page.getByText("Add a supply record",{exact:true}).click();
    assert.equal(await page.locator('input[name="locationId"]').first().inputValue(),"TEST Shelf");
    await page.reload();
    await picker.selectOption("TEST Shelf");
    assert.equal(await page.locator("#saved-supply-locations option[value='TEST Shelf']").count(),1);
    await addLocation.click();
    await draft.fill("test shelf");
    await button("Save location").click();
    assert.equal(await page.locator("#audit-writes").innerText(), "Test writes: 0");
    await page.goto(origin + "/tests/fixtures/inventory-workflow-audit.html?view=setup&role=member");
    await page.getByText("Administration access is required").first().waitFor();
    assert.equal(await button("+ Add apparatus").count(),0);
    assert.equal(await addLocation.count(),0);
    console.log("PASS", width, colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
