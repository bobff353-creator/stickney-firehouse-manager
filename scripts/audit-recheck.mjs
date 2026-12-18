import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";
import {createServer} from "vite";
import react from "@vitejs/plugin-react";

// Run the four-check test with CHECK_ALERT_DEMO=1 first. It exports fictional SQL results only.
const out="outputs/recheck";
const {board,signout}=JSON.parse(await readFile(out+"/fictional.json","utf8"));
const browser=await chromium.launch();
const server=await createServer({configFile:false,plugins:[react()],server:{host:'127.0.0.1',port:0}});
try{
  await server.listen();
  const origin="http://127.0.0.1:"+server.httpServer.address().port;
  const portal=origin+"/tests/fixtures/portal-audit.html?display=portal&role=admin&alert-audit&page=";
  for(const width of [1388,390,820])for(const colorScheme of ["light","dark"]){
    const page=await browser.newPage({viewport:{width,height:970},colorScheme,serviceWorkers:"block"});
    await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    page.setDefaultTimeout(12000);page.setDefaultNavigationTimeout(60000);
    const shot=async name=>{
      await page.screenshot({path:out+"/"+width+"-"+colorScheme+"-"+name+".png"});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),name+" overflow");
    };
    const text=s=>page.getByText(s,{exact:true}).first();
    const click=name=>page.getByRole("button",{name,exact:true}).click();
    await page.addInitScript(({board,signout})=>{
      if(location.pathname.includes("portal-audit")){
        sessionStorage.setItem("demo-board",JSON.stringify(board));
        sessionStorage.setItem("demo-log",JSON.stringify(signout));
      }
    },{board,signout});
    try {
      await page.goto(portal+"daily-log");
      await text("Check alerts for handoff (4) · Review and fix").click();
      const links=[];
      for(const entry of signout){
        const card=page.locator("div").filter({has:page.getByText(entry.item,{exact:true})}).filter({has:page.getByText("How to clear · Recheck or write up",{exact:true})}).last();
        await card.locator("summary").click();
        const link=card.locator("a[href*='recheck=']");
        await link.waitFor();
        links.push(new URL(await link.getAttribute("href"),origin));
        if(entry.recheck.type==="weekly")assert.equal(await card.getByText("Open repair →").count(),1);
        if(entry.recheck.type==="drug"){
          await card.scrollIntoViewIfNeeded();
          await shot("drug");
        }
        await card.locator("summary").click();
      }
      await text("Check alerts for handoff (4) · Review and fix").scrollIntoViewIfNeeded();
      await shot("log");
      await page.getByText("How to clear · Recheck or write up",{exact:true}).nth(signout.findIndex(a=>a.recheck.type==="weekly")).click();
      await click("Still broken · Send to Repairs");
      const dialog=page.getByRole("dialog",{name:"Write up equipment issue"});
      await dialog.waitFor();
      await click("Save to work order");
      await dialog.getByRole("alert").waitFor();
      const note=dialog.getByRole("textbox");
      await note.fill("Switch still fails after changing battery");
      await page.evaluate(()=>sessionStorage.setItem("demo-save-fail","1"));
      await click("Save to work order");
      await dialog.getByText(/Work order not confirmed/).waitFor();
      assert.equal(await note.inputValue(),"Switch still fails after changing battery");
      await shot("write-up");
      await page.evaluate(()=>sessionStorage.removeItem("demo-save-fail"));
      await click("Save to work order");
      await page.getByText(/note was added to the existing work order/).waitFor();
      await click("Done");
      await page.getByText(/Check alerts for handoff .3/).waitFor();
      assert.equal(await text(signout.find(a=>a.recheck.type==="weekly").item).count(),0);
      await page.evaluate(()=>sessionStorage.setItem("demo-fail","1"));
      await click("Refresh alerts");
      await page.getByText(/Check alerts unavailable/).waitFor();
      await page.evaluate(()=>{ sessionStorage.removeItem("demo-fail");sessionStorage.setItem("demo-log","[]"); });
      await click("Retry");
      await page.getByText(/No open check alerts/).waitFor();
      await shot("cleared");
      if(width===1388 && colorScheme==="light"){
        for(const link of links){
          const type=link.searchParams.get("recheck");
          link.searchParams.set("apparatus","fixture-engine");
          await page.evaluate(()=>sessionStorage.clear());
          await page.goto(origin+"/tests/fixtures/inventory-workflow-audit.html"+link.search);
          if(type==="daily"){
            await text("Recheck here ↓").waitFor();
            assert.equal(await page.locator("#audit-writes").innerText(),"Test writes: 0");
            await page.getByRole("button").filter({hasText:"Recheck here"}).click();
          }
          await page.getByText(/Recheck · (Work light|Officer seat|Practice medication|Tank level)/).waitFor();
          if(type==="drug")assert.equal(await page.getByRole("button",{name:"Save draft"}).count(),0);
          await shot(type+"-item");
          if(type==="air_pack"){
            await page.getByPlaceholder("4500").fill("4100");
            await click("Update entry");
          }else if(type==="weekly"){
            await click("Pass");
          }else{
            const editor=page.locator("article.drug-check:visible");
            if(type==="daily"){
              await editor.locator("select").first().selectOption("satisfactory");
              await editor.locator('input[type="number"]').fill("1");
              await editor.locator("select").last().selectOption("three_quarters");
            }else{
              await click("Satisfactory");
              await click("Counted 2");
              for(const field of await editor.getByPlaceholder("MM/DD/YYYY").all())await field.fill("12/31/2032");
              for (const field of await editor.getByLabel("Observed location").all()) assert.ok(await field.inputValue());
            }
            await click("Save item result");
          }
          await page.waitForFunction(type=>{
            const data=JSON.parse(sessionStorage.getItem("fictional-inventory-workflow-v2")||"null");
            if(type==="air_pack")return data?.scbaEntries.some(i=>i.psi===4100 && i.checked_at);
            return data?.checkItems.some(i=>i.result==="pass" && i.checked_at &&
              (type==="weekly" || i.drug_response?.includes(type==="daily"?"three_quarters":"2032-12-31")));
          },type);
          console.log(type,"correction saved in fixture");
          await click("Show full checklist");
        }
      }
      await page.goto(portal+"operations-board");
      await page.getByLabel("Show section").selectOption("equipment");
      for(const entry of board)await text(entry.item).waitFor();
      assert.equal(await page.getByText(/Practice medication/).count(),0);
      await page.getByText("How to clear · Recheck or write up",{exact:true}).first().click();
      await page.getByText(/Alert below 4100 PSI/).waitFor();
      await page.getByText(/Alert below 4100 PSI/).evaluate(el=>el.scrollIntoView({block:"center"}));
      await shot("board");
      await click("Still a problem · Send to Repairs");
      await dialog.getByRole("textbox").fill("Needs a replacement");
      await click("Save work order");
      await page.getByText(/Work order saved. The check alert/).waitFor();
      await click("Done");
      await text(board.find(a=>a.recheck.type==="air_pack").item).waitFor({state:"hidden"});
      console.log(width,colorScheme,"passed");
    } catch(error) {
      console.log((await page.locator("body").innerText()).slice(0,1000));
      await page.screenshot({path:out+"/error.png"});
      throw error;
    } finally {await page.close();}
  }
} finally {await browser.close();await server.close();}
