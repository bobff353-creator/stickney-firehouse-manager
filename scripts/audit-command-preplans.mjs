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
    server.middlewares.use("/api/arrival/files/training-photo", (_req, res) => {
      res.setHeader("Content-Type","image/svg+xml");
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><text x="30" y="60">Department photo</text></svg>');
    });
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
          const front = page.locator(".crew-front");
          const add = button(page,"Take or upload Side A photo");
          const loadFront = async extra => {
            await page.goto(origin+"/tests/fixtures/preplan-usability.html?phone-overview&portal-styles&street-front&theme="+theme+extra);
            await button(page,/Published.*Fictional training market/).tap();
            await front.scrollIntoViewIfNeeded();
          };
          await loadFront("");
          const preview = front.locator("img.street-preview");
          await preview.waitFor();
          await preview.evaluate(el=>el.decode());
          assert.ok(await preview.evaluate(el=>{
            const image = el.getBoundingClientRect();
            const label = el.parentElement.querySelector("b").getBoundingClientRect();
            return image.height>100 && image.right<=innerWidth+1 && image.bottom<=label.top+1 && getComputedStyle(el).objectFit==="contain";
          }));
          await front.screenshot({path:out+"/front-"+width+theme+".png"});
          await add.tap();
          const slot = page.getByRole("group",{name:"A-side photo"});
          await slot.waitFor();
          assert.equal(await slot.locator('input[type="file"]').count(),1);
          assert.equal(await page.getByRole("group",{name:"B-side photo"}).count(),0);
          const upload = slot.locator('input[type="file"]');
          assert.equal(await upload.getAttribute("capture"),null);
          await upload.setInputFiles("public/og.png");
          await slot.getByText("Uploaded · og.png").waitFor();
          await loadFront("&role=reader&saved-front");
          await front.locator('img[alt*="Department image"]').waitFor();
          assert.equal(await preview.count(),0);
          assert.equal(await add.count(),0);
          fail = true;
          await loadFront("&role=reader");
          await front.getByText("Street View unavailable").waitFor();
          assert.equal(await add.count(),0);
          fail = false;
          await front.tap();
          const sideA = page.getByRole("dialog",{name:"Side A"});
          await sideA.locator("img").waitFor();
          await button(sideA,"Close").tap();
          await button(page.locator(".page-actions"),"More").tap();
          await button(page.locator(".record-tabs"),"Photos & plans").tap();
          const tile = page.locator(".photo-grid.viewing img.street-preview");
          await tile.scrollIntoViewIfNeeded();
          await tile.evaluate(el=>el.decode());
          assert.equal(await tile.evaluate(el=>getComputedStyle(el).objectFit),"contain");
          assert.equal(await page.locator("#fixture-writes").innerText(),"0");
          console.log(width,theme,"automatic preview, attribution, photo priority, upload shortcut, read-only and recovery passed");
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
