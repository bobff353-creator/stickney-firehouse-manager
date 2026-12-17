import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {chromium} from "playwright";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";

const out="outputs/dispatch-keys";
await mkdir(out,{recursive:true});
const server=await createServer({configFile:false,plugins:[react()],server:{host:"127.0.0.1",port:0}});
const browser=await chromium.launch();
try {
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  for(const width of [390,820,1388]) for(const colorScheme of ["light","dark"]){
    const page=await browser.newPage({viewport:{width,height:940},colorScheme,serviceWorkers:"block"});
    await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    page.setDefaultTimeout(10000);
    const click=name=>page.getByRole("button",{name,exact:true}).click();
    const see=text=>page.getByText(text,{exact:true}).first().waitFor();
    const shot=async stage=>{
      await page.screenshot({path:out+"/"+width+"-"+colorScheme+"-"+stage+".png"});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 && [...document.querySelectorAll(".cad-settings-page section")].every(s=>s.scrollWidth<=s.clientWidth+2)),stage+" overflow");
    };
    try{
      await page.goto(origin+"/tests/fixtures/portal-audit.html?display=portal&page=cad-integration&role=admin&cad-key-check=1");
      await click("Create dispatch key");
      const center=page.getByLabel("Dispatch center");
      await center.fill("Failure");
      await click("Generate test key");
      await see("Fictional failure");
      await center.fill("Practice center");
      await shot("setup");
      await click("Generate test key");
      await see("Key created and locked");
      await click("Show key");
      await see("preview-only");
      await click("Done");
      await click("Refresh status");
      await see("Locked");
      assert.equal(await page.getByText("preview-only").count(),0);
      await click("Unlock to revoke");
      await click("Cancel and lock");
      await see("Locked");
      await click("Unlock to revoke");
      assert.ok(!await page.getByRole("button",{name:"Revoke key",exact:true}).isEnabled());
      await page.getByLabel(/Type REVOKE/).fill("REVOKE");
      await click("Revoke key");
      await see("Key revoked. Other keys are unchanged.");
      await page.getByText("CAD field mapping & preview",{exact:true}).click();
      await page.getByText("Match dispatch field names",{exact:true}).click();
      await page.getByLabel("Incident ID",{exact:true}).fill("RunNo");
      await page.getByText("Match dispatch field names",{exact:true}).click();
      const raw=[
        {agency:"DEMO",RunNo:"DEMO-123",status:"new",sequence:1,dispatchedAt:"2026-01-01T12:00:00Z",callType:"Practice",assignedUnits:["DEMO1"]},
        {RunNo:"DEMO-123",status:"update",sequence:2,notes:"Practice update"},
        {RunNo:"DEMO-123",status:"closed",sequence:3}
      ];
      for(const [i,label] of ["New call","Update","Clear"].entries())await page.getByLabel(label+" sample").fill(JSON.stringify(raw[i]));
      await click("Preview translation");
      await see("Clear · Preview only");
      assert.equal(await page.getByText("Practice update",{exact:true}).count(),2);
      await page.getByText("New call · Preview only").scrollIntoViewIfNeeded();
      await shot("preview");
      await click("Clear samples");
      console.log(width,colorScheme,"passed");
    } catch(error){
      console.log((await page.locator('body').innerText()).slice(0,650));
      throw error;
    } finally {await page.close();}
  }
} finally {await browser.close();await server.close();}
