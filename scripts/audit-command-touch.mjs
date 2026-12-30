import { chromium, webkit } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const out="outputs/board-touch";
await mkdir(out,{recursive:true});
const server=await createServer({configFile:false,plugins:[react()],server:{host:"127.0.0.1",port:0,watch:{ignored:["**/.next/**"]}}});
await server.listen();
const origin="http://127.0.0.1:"+server.httpServer.address().port;
const safari=process.argv.includes("--webkit");
const browser=safari ? await webkit.launch() : await chromium.launch({ignoreDefaultArgs:["--hide-scrollbars"]});
try{

// Interact with the actual board. The fixture handles every request in memory.
const errors=[];
const cancelAlert=()=>page.getByRole("alertdialog").getByText("Cancel",{exact:true}).tap();
const page=await browser.newPage({viewport:{width:1024,height:768},hasTouch:true});
page.setDefaultTimeout(8000);
await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
page.on("pageerror",err=>errors.push(err.message));
const button=(name)=>page.getByRole("button",{name,exact:true});
const dialog=page.locator(".icb-quick-editor[role=dialog]");
const unit=page.getByRole("combobox",{name:"Unit to place"});
const floors=page.locator(".icb-floor-tabs");
const card=page.locator(".icb-unit-cards button").first();
const saved=async()=>JSON.parse(await page.locator("#root").getAttribute("data-saved")||"null");
const open=async (opts="")=>{
  await page.goto(origin+"/tests/fixtures/command-layout.html?touch&"+opts);
  await floors.waitFor();
};
const close=async()=>{await dialog.getByText("Cancel",{exact:true}).tap();assert.equal(await unit.inputValue(),"");};
const save=async()=>{
  const revision=(await saved())?.revision??0;
  await button("Save Assignment").tap();
  await page.waitForFunction(n=>JSON.parse(document.getElementById("root").dataset.saved||"null")?.revision===n+1,revision);
  await page.waitForFunction(()=>!document.querySelector(".icb-unit-cards button").disabled);
  if(await button("Dismiss").isVisible())await button("Dismiss").tap();
  return await saved();
};
const field=name=>dialog.getByRole(name==="Crew count"?"spinbutton":"combobox",{name,exact:true});
for(const [width,height] of [[820,1180],[1024,768],[768,1024],[1180,820],[1366,1024],[1440,721],[390,844],[320,680]]){
  await page.setViewportSize({width,height});
  for(const colorScheme of ["light","dark"]){
    await page.emulateMedia({colorScheme});
    await open(width===1440?"unknown":"");
    const measurements=await page.evaluate(()=>{
      const dims=s=>document.querySelector(s).getBoundingClientRect();
      const tabs=document.querySelector(".icb-floor-tabs");
      const panel=document.querySelector(".icb-building-panel");
      const stack=document.querySelector(".icb-building-stack");
      return [document.documentElement.scrollWidth-document.documentElement.clientWidth,tabs.scrollHeight-tabs.clientHeight,panel.scrollWidth-panel.clientWidth,panel.scrollHeight-panel.clientHeight,stack.scrollHeight-stack.clientHeight,Math.round(dims(".icb-floor-tabs button").height),Math.round(dims(".icb-building-panel").y),Math.round(dims(".icb-unit-cards").y)];
    });
    console.log(width,colorScheme,measurements.join(","));
    assert.deepEqual(measurements.slice(0,5),[0,0,0,0,0]);
    assert.ok(measurements[5]>=44);
    if(width>=768)assert.ok(Math.abs(measurements[6]-measurements[7])<100);
    if(colorScheme==="dark")await page.screenshot({path:out+"/"+(safari?"webkit-":"")+width+".png"});
    await card.tap();
    assert.equal(await unit.inputValue(),"Engine A");
    await floors.locator("button").first().tap();
    assert.equal(await field("Level").inputValue(),width===1440?"Level unknown":"Floor 3");
    await close();
    assert.equal(await saved(),null);
  }
}
await page.setViewportSize({width:1024,height:768});
await open();
await button("Floor 2").tap();
assert.equal(await dialog.count(),0);
await card.tap();
await page.locator(".icb-building-floor").nth(1).tap();
assert.equal(await field("Level").inputValue(),"Floor 2");
await field("Assignment").selectOption("Primary Search");
await field("Crew count").fill("21");
assert.ok(await button("Save Assignment").isDisabled());
await field("Crew count").fill("3");
let state=await save();
assert.equal(state.units["Engine A"].floor,"Floor 2");
assert.equal(state.searches["Floor 2"].primary,"in_progress");
for(const side of ["A","B","C","D"]){
  await unit.selectOption("Engine A");
  await page.locator('[data-side="'+side+'"] .icb-side').tap();
  assert.equal(await field("Level").inputValue(),"");
  assert.equal(await field("Side").inputValue(),side);
  if(side!=="A"){await close();continue;}
  state=await save();
  assert.equal(state.units["Engine A"].side,"A");
  assert.equal(state.units["Engine A"].crewStrength,3);
}
await card.tap();
await button("Rehab").tap();
state=await save();
assert.deepEqual(state.rehab.unitIds,["Engine A"]);
await card.tap();
await button("Floor 1").tap();
assert.ok(await button("Save Assignment").isDisabled());
await field("Assignment").selectOption("Fire Attack");
state=await save();
assert.deepEqual(state.rehab.unitIds,[]);
assert.equal(state.units["Engine A"].floor,"Floor 1");
await page.locator(".icb-floor-unit").first().tap();
await close();
await page.locator(".icb-search-row").nth(1).getByRole("button").first().tap();
await cancelAlert();
assert.equal((await saved()).searches["Floor 2"].primary,"in_progress");
await button("MAYDAY").tap();
await cancelAlert();
assert.equal((await saved()).mayday.active,false);
await button("End Call").tap();
await cancelAlert();
assert.ok(!(await saved()).closeout.endedAt);
console.log("Floor, crew count, sides, Rehab, search, MAYDAY and end call passed");
await open();
async function record(action) {
  const revision=(await saved())?.revision??0;
  await action();
  await page.waitForFunction(n=>JSON.parse(document.getElementById("root").dataset.saved||"null")?.revision===n+1,revision);
  await page.waitForFunction(()=>!document.querySelector(".icb-unit-cards button").disabled);
  if(await button("Dismiss").isVisible())await button("Dismiss").tap();
  return await saved();
}
await button("+ ADD UNIT").tap();
await page.getByLabel("Unit name or identifier").fill("Crew E");
state=await record(()=>button("ADD").tap());
assert.ok(state.manualUnits.includes("CREW E"));
await button("+ HAZARD").tap();
await page.locator(".icb-hazard-editor input").fill("Test hazard");
state=await record(()=>button("Place Hazard").tap());
assert.equal(state.hazards[0].label,"Test hazard");
await page.locator(".icb-hazard-chip").first().tap();
await dialog.getByText("Cancel",{exact:true}).tap();
const rit=page.locator(".icb-rit-fields select");
await rit.last().selectOption("ready");
assert.ok(await button("SAVE RIT").isDisabled());
await rit.nth(1).selectOption("Truck B");
await rit.last().selectOption("assembling");
state=await record(()=>button("SAVE RIT").tap());
assert.equal(state.rit.unitId,"Truck B");
assert.equal(state.rit.readiness,"assembling");
state=await record(()=>page.getByLabel("Water status",{exact:true}).selectOption("en_route"));
assert.equal(state.support.Water,"en_route");
await page.locator(".icb-search-panel header button").tap();
const expanded=page.locator(".icb-search-panel header button");
assert.equal(await expanded.getAttribute("aria-expanded"),"true");
await expanded.tap();
console.log("Manual unit, hazard, RIT readiness, support and expanded search passed");
await open("tower");
await card.tap();
await floors.getByText("Basement",{exact:true}).tap();
assert.equal(await field("Level").inputValue(),"Basement");
await close();
await floors.getByText("Floor 20",{exact:true}).tap();
if(!safari){
  await card.dragTo(page.locator(".icb-building-floor").first());
  assert.equal(await field("Level").inputValue(),"Floor 20");
  await close();
  console.log("Desktop drag passed");
}
await open("reader");
assert.equal(await unit.count(),0);
assert.ok(await card.isDisabled());
await button("Floor 2").tap();
assert.equal(await dialog.count(),0);
assert.equal(await saved(),null);
await open("retry");
await card.tap();
await button("Floor 3").tap();
await button("Save Assignment").tap();
await page.getByText(/Unsent command draft/).waitFor();
assert.equal(await saved(),null);
await button("Send reviewed draft").tap();
await page.waitForFunction(()=>document.querySelector("#root").dataset.saved);
assert.equal((await saved()).revision,1);
assert.equal(await page.locator("#root").getAttribute("data-requests"),"2");
await open();
await card.tap();
await button("Floor 2").tap();
await page.evaluate(()=>window.dispatchEvent(new Event("fixture-update")));
await dialog.getByText(/board changed/).waitFor({timeout:15000});
assert.ok(await button("Save Assignment").isDisabled());
await close();
assert.equal(await saved(),null);
assert.deepEqual(errors,[]);
console.log("Tall building, read-only, failed save, retry and concurrent update passed");
} catch (error) {for(const p of browser.contexts().flatMap(c=>c.pages())) await p.screenshot({path:out+(safari?"/webkit-failure.png":"/failure.png")}); throw error;} finally {await browser.close();await server.close()}
