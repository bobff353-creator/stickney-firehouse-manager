import { readFile } from "node:fs/promises";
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
    if (await picker.isVisible()) await picker.selectOption("import");
    else {
      await page.locator(".setup-more summary").click();
      await button("Import records").click();
    }
    const wizard = page.locator(".import-wizard");
    await wizard.waitFor();
    const check = async name => {
      if (process.env.EDITOR_SCREENSHOTS) await page.screenshot({path:"outputs/setup-layout/"+width+colorScheme+name+".png", fullPage:true});
      assert.deepEqual(await wizard.evaluate(el=>[el,...el.querySelectorAll(".import-actions,label,.import-rows,li,dl")].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[]);
    };
    await page.evaluate(()=>{
      const original=window.fetch;
      let fail=true;
      window.actions=[];
      window.fetch=async(url,init)=>{
        if(url!=="/api/operations/import")return original(url,init);
        const {action,csv,review}=JSON.parse(init.body);
        window.actions.push(action);
        if(action==="confirm"){
          if(fail){fail=false;return Response.json({error:"Preview again."},{status:409});}
          return Response.json({added:review.filter(r=>r.status==="ready").length});
        }
        const fields={quantity_needed:"2",group:"nozzles"};
        return Response.json({rows:[
          {name:"Test nozzle",line:2,rig:"TEST Engine",location:"Cab",status:csv.includes("invalid")?"error":"ready",fields},
          {name:"Test spare",line:3,rig:"TEST Engine",location:"Cab",status:"skip",reason:"Already saved",fields},
        ]});
      };
    });
    for(const kind of ["maintenance","medication","air","equipment"]){
      await wizard.locator("select").selectOption(kind);
      const pending=page.waitForEvent("download");
      await wizard.locator("a").click();
      const file=await pending;
      assert.equal(file.suggestedFilename(),"Stickney-"+kind+".csv");
      assert.match(await readFile(await file.path(),"utf8"),/^\uFEFFRig,/);
      await wizard.locator("summary").first().click();
      await check("template-"+kind);
      await wizard.locator("summary").first().click();
    }
    const upload=async text=>{
      await wizard.locator("input").setInputFiles({name:"sample.csv",mimeType:"text/csv",buffer:Buffer.from(text)});
      await button("Preview file").click();
      await wizard.locator("li").first().waitFor();
    };
    await upload("invalid");
    const submit=button("Confirm and add 1 record");
    assert.equal(await submit.count(),0);
    await button("Cancel import").click();
    await upload("Rig,Compartment,Name,Quantity needed\nTEST Engine,Cab,Test nozzle,2\nTEST Engine,Cab,Test spare,2");
    await wizard.locator("li summary").first().click();
    assert.match(await wizard.locator("dl").first().innerText(),/Nozzles & appliances/);
    await check("review-import");
    await submit.scrollIntoViewIfNeeded();
    await submit.evaluate(el=>el.scrollIntoView({block:"center"}));
    const unobscured=await submit.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      return document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)===el;
    });
    assert.equal(unobscured,true);
    await submit.click();
    await wizard.getByRole("alert").waitFor();
    await button("Preview file").click();
    await submit.click();
    await wizard.getByText("1 record added").waitFor();
    assert.deepEqual(await page.evaluate(()=>window.actions),["preview","preview","confirm","preview","confirm"]);
    await button("View equipment & kits").click();
    await page.getByRole("searchbox",{name:"Find an item"}).waitFor();
    assert.equal(await page.locator("#audit-errors").innerText(), "");
    console.log("PASS",width,colorScheme);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
