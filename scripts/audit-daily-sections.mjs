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
  for (const width of [390, 820, 1440]) for (const colorScheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: width === 1440 ? 721 : 850 }, colorScheme });
    page.setDefaultTimeout(8500);
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const button = name => page.getByRole("button", { name, exact: true });
    const choose = async label => {
      const picker = page.getByLabel("Setup section", { exact: true });
      if (await picker.isVisible()) await picker.selectOption({ label });
      else await button(label).click();
    };
    const url = origin + "/tests/fixtures/inventory-workflow-audit.html?daily-sections&phone-journey";
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.clock.setFixedTime(new Date("2026-12-04T15:00:00Z"));
    try {
      await page.goto(url + "&view=setup");
      await page.addStyleTag({content:"#root > aside {display:none!important}"});
      await page.getByRole("button",{name:/Compartments.*saved/}).waitFor();
      await choose("Equipment & kits");
      await button("Daily check · Off").click();
      await page.getByRole("checkbox",{name:"Include on this rig’s daily check"}).check();
      await page.getByRole("combobox",{name:"Daily section"}).selectOption("tools");
      await page.getByLabel("Power check").selectOption("fuel");
      await page.getByLabel("Pass / Fail question").fill("Runs properly");
      await fits();
      if (colorScheme === "dark") {
        await button("Save & preview").click();
        const preview = page.getByRole("region",{name:"Read-only member checklist preview"});
        await preview.getByText("Runs properly").waitFor();
        assert.ok(await preview.getByLabel("Fuel level").isDisabled());
        await fits();
      } else {
        await button("Save item").click();
        await button("Daily · Small tools & electronics").waitFor();
      }
      await page.goto(url + "&role=member");
      await page.getByRole("button", {name:/^TEST ONLY Engine/}).click();
      await button("Start check: Daily check").click();
      const steps = page.locator(".daily-steps");
      await steps.waitFor();
      assert.deepEqual(await steps.locator("strong").allTextContents(),["Vehicle","Pump / Booster","Equipment","Small tools & electronics"]);
      const step = label => steps.getByRole("button",{name: new RegExp("^"+label)}).click();
      const saved = count => page.locator(".crew-progress-count").getByText(count+" of 5 saved",{exact:true}).waitFor();
      await fits();
      await step("Small tools");
      const tool = page.locator(".daily-tool").filter({visible:true});
      const pass = tool.getByRole("button",{name:"Pass",exact:true});
      assert.ok(await pass.isDisabled());
      await tool.getByLabel("Fuel level").selectOption({label:"3/4"});
      await fits();
      await step("Pump");
      await step("Small tools");
      assert.equal(await tool.getByLabel("Fuel level").inputValue(),"3/4");
      await page.locator("#fail-save").check();
      await pass.click();
      await page.locator(".check-save-feedback[role=alert]").waitFor();
      assert.equal(await tool.getByLabel("Fuel level").inputValue(),"3/4");
      if (colorScheme === "dark") {
        await tool.getByRole("button",{name:"Fail / issue"}).click();
        const issue = page.getByRole("dialog",{name:"Record failed inspection item"});
        await issue.getByLabel("Failure notes").fill("TEST starter failed");
        await issue.getByLabel("Required photo").setInputFiles({name:"fictional.png",mimeType:"image/png",
          buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4ioAAAAASUVORK5CYII=","base64")});
        await issue.getByRole("button",{name:"Save failed item and create repair"}).click();
        await button("Continue check").click();
      } else await pass.click();
      await saved(1);
      await step("Vehicle");
      await page.locator(".numeric-reading-entry input:visible").fill("1200");
      await button("Save reading").click();
      await saved(2);
      await step("Pump");
      await button("Pass").click();
      await saved(3);
      await step("Equipment");
      await button("Pass").first().click();
      await saved(4);
      await button("Pass").click();
      await saved(5);
      await button("Review check").click();
      await button("Submit Daily check").click();
      await page.getByRole("heading",{name:"Check submitted"}).waitFor();
      await button("Open this saved report").click();
      const report = page.getByRole("region",{name:"Selected check report"});
      await report.getByText("Fuel level: 3/4 · Runs properly: "+(colorScheme==="dark"?"Fail":"Pass"),{exact:false}).first().waitFor();
      console.log(width,colorScheme,"daily setup, four sections, retry, result, submission and report passed");
    } catch (error) {
      console.log((await page.locator("body").innerText()).slice(-1600));
      throw error;
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  await server.close();
}
