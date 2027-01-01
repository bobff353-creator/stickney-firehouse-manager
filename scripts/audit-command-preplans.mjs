import { chromium, webkit } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const out = "outputs/board-touch";
await mkdir(out, { recursive: true });
let fail = false;
const reference = {
  name: "mock-street-view",
  configureServer(server) {
    server.middlewares.use("/api/arrival/map/street-view", (_req, res) => {
      res.setHeader("Cache-Control","no-store");
      res.setHeader("Content-Type","image/svg+xml");
      res.statusCode = fail ? 503 : 200;
      res.end(fail ? "" : '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#465563"/><text x="30" y="60" fill="white">Training reference</text></svg>');
    });
  }
};
const server = await createServer({ configFile: false, plugins: [react(),reference], server: {host:"127.0.0.1",port:0} });
await server.listen();
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
const button = (parent, name) => parent.getByRole("button",{name,exact:typeof name === "string"});
try {
  for (const width of (process.argv.includes("--webkit") ? [820] : [390,1388])) {
    const browser = await (width === 820 ? webkit : chromium).launch();
    try {
      for (const theme of ["light","dark"]) {
        const page = await browser.newPage({viewport:{width,height:width===820?1024:844},hasTouch:true,colorScheme:theme});
        page.setDefaultTimeout(5500);
        const errors = [];
        page.on("pageerror",e=>errors.push(e.message));
        fail = false;
        await page.route("**/*", route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          return route.continue();
        });
        try {
          await page.goto(origin+"/tests/fixtures/preplan-usability.html?phone-overview&portal-styles&theme="+theme);
          await button(page,/Published.*Fictional training market/).tap();
          await button(page,"Show street view").evaluate(el=>el.scrollIntoView({block:"center"}));
          await button(page,"Show street view").tap();
          await page.locator(".sfm-street-view img").waitFor();
          await button(page,"Set Street View side").tap();
          const group = page.getByRole("group",{name:"Street View side"});
          await group.waitFor();
          for (const side of ["A","B","C","D"]) {
            await button(group,"Side "+side).tap();
            assert.match(await group.locator('[aria-pressed="true"]').innerText(),new RegExp("Side "+side,"i"));
          }
          await button(page,"Remove side reference").tap();
          assert.equal(await group.locator('[aria-pressed="true"]').count(),0);
          await button(group,"Side C").tap();
          assert.ok(await group.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
          await page.screenshot({path:out+"/side-"+width+theme+".png"});
          await button(page,"Save draft & return to review").tap();
          await page.getByText(/Google Street View · Side C/).waitFor();
          await page.goto(origin+"/tests/fixtures/command-layout.html?touch&plan&building&reader");
          await button(page,/100 Example Street/i).tap();
          await page.getByText(/Possible building match/).waitFor();
          const brief = page.getByRole("dialog",{name:"Approved preplan"});
          fail = true;
          await button(brief,/C.*Street View reference/).tap();
          const sidePanel = page.getByRole("dialog",{name:"Side C"});
          await sidePanel.getByText(/Street View is unavailable/).waitFor();
          fail = false;
          await button(sidePanel,"Retry").tap();
          await sidePanel.locator("img").waitFor();
          assert.equal(await sidePanel.getByRole("group",{name:"Street View side"}).count(),0);
          await button(sidePanel,"Close").tap();
          await button(brief,/Back to Command Board/).tap();
          await page.locator(".icb-building-floor").first().waitFor();
          assert.deepEqual(errors,[]);
          console.log(width,theme,"draft, change, removal, saved reference, possible match, crew view, offline retry and return passed");
        } catch(err) {
          console.log(errors, await page.locator(".sfm-street-view").first().innerText({timeout:500}).catch(()=>"no reference"));
          console.log((await page.locator("body").innerText()).slice(560,1360));
          throw err;
        } finally { await page.close(); }
      }
    } finally { await browser.close(); }
  }
} finally { await server.close(); }
