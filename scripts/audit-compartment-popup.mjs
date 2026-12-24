import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const server = await createServer({configFile:false,plugins:[react()],server:{host:"127.0.0.1",port:0,watch:{ignored:["**/.next/**"]}}});
let browser;
try {
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch();
  for (const width of [375,820,1440]) for (const colorScheme of ["light","dark"]) {
    const context = await browser.newContext({viewport:{width,height:780},colorScheme,hasTouch:width<1000,serviceWorkers:"block"});
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if(url.origin !== origin) return route.abort();
      if(url.pathname === "/api/digital-twin/media/mock") return route.fulfill({
        contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="260"><rect width="100%" height="100%" fill="gray"/></svg>'
      });
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.setDefaultNavigationTimeout(90000);
    page.on("pageerror",e=>console.error(e.message));
    await page.goto(origin+"/tests/fixtures/inventory-workflow-audit.html?role=member&phone-journey&compartments&popup");
    await page.getByRole("button",{name:/^TEST ONLY Engine/}).click();
    const summary = page.locator(".sf-map summary");
    const panel = page.getByRole("dialog");
    const bay = label=>page.locator(".sf-bays button").filter({hasText:label});
    const close = ()=>panel.getByRole("button",{name:"Close"}).click();
    await summary.click();
    assert.equal(await bay("Ambulance").count(),0);
    await bay("Driver side cabinet").click();
    await panel.getByText("TEST Portable radio",{exact:true}).waitFor();
    assert.equal(await panel.getByText("TEST Hand light").count(),0);
    assert.match(await panel.getByRole("link",{name:/Portable radio/}).getAttribute("href"),/equipment=fixture-radio$/);
    assert.ok(await panel.evaluate(d=>d.matches(":modal") && d.contains(document.activeElement) &&
      d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().bottom<=innerHeight &&
      d.querySelector(".sf-contents-list").scrollHeight>d.querySelector(".sf-contents-list").clientHeight));
    await page.screenshot({path:join(tmpdir(),"cabinet-"+width+"-"+colorScheme+".png")});
    await page.keyboard.press("Escape");
    await panel.waitFor({state:"hidden"});
    assert.ok(await bay("Driver side cabinet").evaluate(b=>document.activeElement===b));
    await bay("Empty shelf").click();
    await panel.getByText(/No equipment is assigned/).waitFor();
    await close();
    const marker=page.locator(".sf-photo button");
    await marker.click();
    await panel.getByText("TEST Hand light",{exact:true}).waitFor();
    assert.equal(await panel.getByRole("link").count(),1);
    await close();
    await marker.click();
    await close();
    assert.equal(await page.locator("#audit-writes").textContent(),"Test writes: 0");
    await summary.click();
    await page.getByRole("button",{name:"Start check: Daily check",exact:true}).click();
    const reading=page.locator(".numeric-reading-entry input").filter({visible:true});
    await reading.fill("1234");
    await summary.click();
    await bay("Empty shelf").click();
    await panel.getByText("Go to check section").click();
    await panel.getByText("No matching item in this check.").waitFor();
    await close();
    await bay("Driver side cabinet").click();
    await panel.getByText("Go to check section").click();
    await panel.waitFor({state:"hidden"});
    assert.equal(await reading.inputValue(),"1234");
    assert.equal(await page.locator("#audit-errors").textContent(),"");
    console.log(width,colorScheme,"popup, filtering, empty, marker, keyboard, check and unsaved reading passed");
    await context.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
