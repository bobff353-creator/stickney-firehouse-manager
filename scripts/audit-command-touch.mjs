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
await page.setViewportSize({width:1440,height:721});
await open("stickney");
await page.evaluate(()=>{
  const send=window.fetch;
  window.fetch=async(input,options)=>{
    if(String(input)==="/api/incident-command" && options?.method==="POST")
      await new Promise(resolve=>{window.releaseMove=resolve;});
    return send(input,options);
  };
});
const recovery=page.getByRole("region",{name:"Unsent command update"});
const checkMove=async(assignment,revision)=>{
  const before=await floors.boundingBox();
  await button("Save Assignment").tap();
  await page.waitForFunction(()=>window.releaseMove);
  await page.getByText("Saving…",{exact:true}).first().waitFor();
  const pending=await page.evaluate(()=>JSON.parse(sessionStorage.getItem("firehouse:command-draft:v1:fixture-layout")));
  assert.equal(pending.mutation.unitId,"STIF");
  assert.equal(pending.mutation.assignment,assignment);
  const after=await floors.boundingBox();
  console.log(assignment, "raw code blocks",await recovery.locator("pre").count(),"floor movement",after.y-before.y);
  assert.equal(await recovery.count(),0);
  assert.equal(after.y,before.y);
  await page.evaluate(()=>{window.releaseMove();delete window.releaseMove;});
  await page.waitForFunction(n=>JSON.parse(document.getElementById("root").dataset.saved||"null")?.revision===n && !document.querySelector(".icb-unit-cards button").disabled,revision);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem("firehouse:command-draft:v1:fixture-layout")),null);
  if(await button("Dismiss").isVisible())await button("Dismiss").tap();
};
await card.tap();
await button("Floor 2").tap();
await field("Assignment").selectOption("Primary Search");
await checkMove("Primary Search",1);
assert.equal((await saved()).units.STIF.floor,"Floor 2");
await button("Expand Building Profile").tap();
assert.equal(await unit.locator('option[value="STIF"]').textContent(),"STIF — Primary Search");
await unit.selectOption("STIF");
assert.equal(await unit.inputValue(),"STIF");
await button("Deselect").tap();
await button("Minimize Building Profile").tap();
await card.tap();
await button("Rehab").tap();
await checkMove("Rehab",2);
assert.equal(await unit.locator('option[value="STIF"]').textContent(),"STIF — Rehab");
assert.deepEqual((await saved()).rehab.unitIds,["STIF"]);
assert.equal((await saved()).units.STIF.floor,"");
const radio=page.locator(".icb-radio input");
const review=page.getByRole("region",{name:"Review command edits"});
await radio.fill("Red ");
assert.equal(await review.count(),0);
await radio.blur();
await page.waitForFunction(()=>window.releaseMove);
assert.equal(await review.count(),0);
assert.equal(await recovery.count(),0);
await page.evaluate(()=>{window.releaseMove();delete window.releaseMove;});
await page.waitForFunction(()=>JSON.parse(document.getElementById("root").dataset.saved).revision===3 && !document.querySelector(".icb-radio input").disabled);
assert.equal((await saved()).radioChannel,"Red");
assert.equal(await radio.inputValue(),"Red");
assert.equal(await review.count(),0);
await radio.fill(" Red ");
await radio.blur();
assert.equal(await radio.inputValue(),"Red");
assert.equal(await review.count(),0);
assert.equal(await page.locator("#root").getAttribute("data-requests"),"3");
assert.equal(await page.evaluate(()=>!!window.releaseMove),false);
console.log("Radio channel trimmed, confirmed and unchanged on second blur");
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
const names=dialog.getByLabel("Crew names (optional)",{exact:true});
await names.fill("Test One, Test Two");
let state=await save();
assert.equal(state.units["Engine A"].floor,"Floor 2");
assert.equal(state.units["Engine A"].crewNames,"Test One, Test Two");
assert.match(await page.locator(".icb-assignment-list").innerText(),/Test One, Test Two/);
assert.equal(state.searches["Floor 2"].primary,"in_progress");
for(const side of ["A","B","C","D"]){
  await unit.selectOption("Engine A");
  await page.locator('[data-side="'+side+'"] .icb-side').tap();
  assert.equal(await field("Level").inputValue(),"");
  assert.equal(await field("Side").inputValue(),side);
  assert.equal(await names.inputValue(),"Test One, Test Two");
  if(side!=="A"){await close();continue;}
  state=await save();
  assert.equal(state.units["Engine A"].side,"A");
  assert.equal(state.units["Engine A"].crewStrength,3);
}
await card.tap();
await button("Rehab").tap();
state=await save();
assert.deepEqual(state.rehab.unitIds,["Engine A"]);
assert.equal(state.units["Engine A"].crewNames,"Test One, Test Two");
const provider=page.locator("#icb-rehab-fields select");
assert.ok(await provider.locator('option[value="Engine A"]').isDisabled());
assert.equal(await page.locator(".icb-building-instruction").count(),0);
await provider.selectOption("Medic C");
state=await record(()=>button("SAVE REHAB").tap());
assert.equal(state.rehab.providerUnitId,"Medic C");
assert.deepEqual(state.rehab.unitIds,["Engine A"]);
assert.equal(await page.locator(".icb-rehab-list article").count(),1);
await card.tap();
await button("Floor 1").tap();
assert.ok(await button("Save Assignment").isDisabled());
await field("Assignment").selectOption("Fire Attack");
state=await save();
assert.deepEqual(state.rehab.unitIds,[]);
assert.equal(state.rehab.providerUnitId,"Medic C");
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
await button("+ HAZARD").tap();
await page.locator(".icb-hazard-editor input").fill("Solar panels");
await page.locator(".icb-hazard-editor select").selectOption({label:"Roof"});
state=await record(()=>button("Place Hazard").tap());
assert.equal(state.hazards[1].floor,"Roof");
assert.equal(await floors.getByText("Roof").count(),0);
assert.equal(await page.locator(".icb-search-row").count(),3);
const roof=page.getByRole("region",{name:"Roof hazards"}).getByRole("button",{name:/Solar panels/});
for(const width of [390,820,1440,1024]){
  await page.setViewportSize({width,height:768});
  const box=await roof.boundingBox();
  assert.ok(box.height>=44 && box.x>=0 && box.x+box.width<=width);
}
await roof.tap();
assert.match(await dialog.locator(".icb-hazard-location").innerText(),/^Roof · Added/);
await dialog.getByText("Cancel",{exact:true}).tap();
console.log("Roof hazard shown, reopened and kept separate from search floors");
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
await open("stickney");
await card.tap();
await button("Floor 2").tap();
await field("Assignment").selectOption("Primary Search");
await save();
await button("+ ADD UNIT").tap();
await page.getByLabel("Unit name or identifier").fill("FV ENG 8");
await record(()=>button("ADD").tap());
const fv=page.locator(".icb-unit-cards button").filter({hasText:"FV ENG 8"});
await fv.tap();
await button("Floor 1").tap();
await save();
await fv.tap();
await button("Edit").tap();
await field("Status").selectOption("Released");
await close();
assert.ok(await fv.isVisible());
await fv.tap();
await button("Edit").tap();
await field("Status").selectOption("Released");
const release=async()=>{
  const n=(await saved()).revision;
  await button("Release Unit").tap();
  await page.waitForFunction(rev=>JSON.parse(document.querySelector("#root").dataset.saved).revision===rev+1, n);
  if(await button("Dismiss").isVisible())await button("Dismiss").tap();
};
await release();
assert.equal(await fv.count(),0);
assert.equal(await page.locator(".icb-assignment-list,.icb-building-stack,.icb-stage-strip,.icb-rehab-units").filter({hasText:"FV ENG 8"}).count(),0);
assert.equal((await saved()).units.STIF.floor,"Floor 2");
await button("+ ADD UNIT").tap();
await page.getByLabel("Return a released unit").selectOption("FV ENG 8");
await record(()=>button("RETURN").tap());
assert.equal((await saved()).units["FV ENG 8"].assignment,"Staging");
assert.ok(await fv.isVisible());
await card.tap();
await button("Rehab").tap();
await save();
await card.tap();
await button("Edit").tap();
await field("Status").selectOption("Released");
await release();
assert.equal((await saved()).units.STIF.status,"Released");
assert.deepEqual((await saved()).rehab.unitIds,[]);
assert.equal((await saved()).searches["Floor 2"].primary,"in_progress");
assert.equal(await page.locator(".icb-unit-cards button").count(),1);
console.log("Released manual and dispatch units, retained searches and restored unit");
const panels={"command-positions":"Command Positions","onscene":"Units on Scene","assignment-panel":"Assignment Status","building-panel":"Building Profile","rehab-sector":"Rehab Sector","rit-team":"RIT Team","search-panel":"Search Progress","rehab-list":"Units in Rehab","utilities":"Utilities & Support"};
const large=page.locator("[data-large-panel]");
// The board itself stays still. Long incidents can scroll inside their lists.
const fitBoard=page.locator(".icb-reference[data-fit-screen]");
const checkFit=async(checkPanels=true)=>{
  const overflow=await fitBoard.evaluate((root,all)=>{
    const broken=[];
    const targets=[root,root.querySelector(".icb-reference-grid")];
    if(all)targets.push(...root.querySelectorAll(".icb-dark-panel,.icb-building-stack,.icb-search-grid,.icb-unit-cards,.icb-assignment-list"));
    for(const el of targets){
      if(!el.clientHeight)continue;
      const r=el.getBoundingClientRect();
      if(el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1 || r.left<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1)
        broken.push([el.className,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight]);
    }
    for(const el of [root,root.querySelector(".icb-reference-footer"),root.querySelector(".icb-fullscreen"),root.querySelector(".icb-mayday")]){
      const r=el.getBoundingClientRect();
      if(!r.height || r.top<0 || r.bottom>innerHeight+1 || r.left<0 || r.right>innerWidth+1 || (el===root && (r.width<innerWidth-1 || r.height<innerHeight-1)))broken.push([el.className,r.toJSON()]);
    }
    return broken;
  },checkPanels);
  assert.deepEqual(overflow,[],JSON.stringify({viewport:page.viewportSize(),overflow}));
};
const enterFit=async()=>{await button("FULL SCREEN").tap();await fitBoard.waitFor();};
const leaveFit=async()=>{await button("EXIT FULL SCREEN").tap();await fitBoard.waitFor({state:"detached"});};
await page.setViewportSize({width:1440,height:721});
await open();
await enterFit();
console.log("Native full screen",await page.evaluate(()=>Boolean(document.fullscreenElement)));
await checkFit();
await leaveFit();
// Chromium disallows resizing native full-screen windows. Exercise rotation
// with the in-page viewport, including tablets without the Fullscreen API.
await page.evaluate(()=>Object.defineProperty(document,"fullscreenEnabled",{value:false}));
await enterFit();
for(const [width,height] of [[1440,721],[1280,720],[1180,820],[1024,768],[768,1024],[820,1180],[390,844],[320,640]]){
  await page.setViewportSize({width,height});
  await page.emulateMedia({colorScheme:width%3?"light":"dark"});
  await checkFit();
  if(width>=768){
    assert.equal(await page.locator(".icb-dark-panel:visible").count(),9);
    assert.equal(await unit.isVisible(),false);
  }
  else {
    const picker=page.getByLabel("Board section",{exact:true});
    for(const [id,name] of Object.entries(panels)){
      await picker.selectOption({label:name});
      assert.ok(await page.locator(".icb-"+id).isVisible());
      await checkFit(false);
    }
    await picker.selectOption({label:"Building Profile"});
  }
}
await page.setViewportSize({width:1024,height:768});
assert.equal(await unit.isVisible(),false);
await card.tap();
await button("Floor 2").tap();
assert.equal(await field("Level").inputValue(),"Floor 2");
await dialog.getByText("Cancel",{exact:true}).tap();
assert.equal(await card.getAttribute("aria-pressed"),"false");
await card.tap();
await button("Move Engine A to Rehab").tap();
assert.equal(await field("Status").inputValue(),"Rehab");
await dialog.getByText("Cancel",{exact:true}).tap();
await button("Expand Building Profile").tap();
assert.ok(await unit.isVisible());
await button("Minimize Building Profile").tap();
await page.locator(".icb-rehab-sector .icb-panel-toggle").tap();
await large.locator("#icb-rehab-fields select").selectOption("Medic C");
await button("Minimize Rehab Sector").tap();
await button("Expand Rehab Sector").tap();
assert.equal(await large.locator("#icb-rehab-fields select").inputValue(),"Medic C");
await button("Minimize Rehab Sector").tap();
await button("MAYDAY").tap();
await cancelAlert();
await leaveFit();
assert.equal(await provider.inputValue(),"Medic C");
assert.equal(await saved(),null);
await open("retained");
await enterFit();
await page.getByText(/Recorded crews, hazards/).waitFor();
await checkFit();
await leaveFit();
await page.setViewportSize({width:1440,height:721});
await page.evaluate(()=>Object.defineProperty(document,"fullscreenEnabled",{value:false}));
await enterFit();
await checkFit();
await page.keyboard.press("Escape");
await fitBoard.waitFor({state:"detached"});
await open("tower");
await enterFit();
await checkFit(false);
await button("Expand Search Progress").tap();
await large.locator(".icb-search-row").last().scrollIntoViewIfNeeded();
await button("Minimize Search Progress").tap();
await leaveFit();
console.log("Full-screen layout, rotation, drafts, exit, retained levels, fallback and tower passed");

await open();
await enterFit();
const callPar=button("Call for PAR");
const newRound=button("Start new PAR round");
const checks=page.locator(".icb-assignment-list .confirmed");
await record(()=>button("Start").tap());
await record(()=>button("PAR").first().tap());
const timed=await record(()=>button("PAR").last().tap());
await callPar.tap();
await cancelAlert();
assert.equal(await checks.count(),2);
await callPar.tap();
const cleared=await record(()=>newRound.tap());
assert.deepEqual(cleared.par,{...timed.par,confirmations:{}});
assert.equal(await checks.count(),0);
await record(()=>button("PAR").first().tap());
assert.equal(await checks.count(),1);
await callPar.tap();
await page.evaluate(()=>window.dispatchEvent(new Event("fixture-update")));
await page.locator('.icb-reference-footer [title^="Revision 6"]').waitFor({timeout:15000});
await newRound.tap();
await page.getByText(/PAR was not cleared/).waitFor();
assert.equal(await checks.count(),1);
assert.equal((await saved()).revision,5);
await leaveFit();
await open("retry");
await callPar.tap();
await newRound.tap();
await page.getByText(/Simulated failure/).waitFor();
assert.equal(await saved(),null);
assert.equal(await recovery.count(),0);
await open("reader");
assert.ok(await callPar.isDisabled());
console.log("PAR round cancel, clear, running timer, recheck and read-only controls passed");

// The perimeter and warning follow confirmed shared state, including
// cancellation, refresh, and a failed attempt to resolve the emergency.
await open();
await enterFit();
const mayday=button("MAYDAY");
const resolveMayday=button("RESOLVE MAYDAY");
const alertText=page.getByText("MAYDAY ACTIVE",{exact:true});
await mayday.tap();
await cancelAlert();
assert.equal(await alertText.count(),0);
await mayday.tap();
assert.equal(await alertText.count(),0);
await record(()=>button("Activate MAYDAY").tap());
await alertText.waitFor();
await checkFit(false);
const perimeter=await page.locator(".mayday-active").evaluate(board=>[...board.children].some(child=>{
  const s=getComputedStyle(child),r=child.getBoundingClientRect();
  return s.position==="fixed" && s.pointerEvents==="none" && parseFloat(s.borderTopWidth)>=4 &&
    r.top===0 && r.left===0 && r.width===innerWidth && r.height===innerHeight;
}));
assert.ok(perimeter);
assert.ok(await button("End Call").isDisabled());
await button("Expand Units on Scene").tap();
await large.getByText("MAYDAY ACTIVE",{exact:true}).waitFor();
await button("Minimize Units on Scene").tap();
await button("MAYDAY Details").tap();
const emergencyForm=page.getByRole("dialog",{name:"MAYDAY details",exact:true});
await emergencyForm.waitFor();
assert.equal(await emergencyForm.locator('button[aria-pressed="true"]').count(),2);
await emergencyForm.getByLabel("Firefighter name(s)").fill("Fixture One, Fixture Two");
await emergencyForm.getByLabel("Crew / unit").fill("Truck B");
await emergencyForm.getByLabel("MAYDAY channel").fill("Fixture 2");
await emergencyForm.getByRole("combobox",{name:"Floor",exact:true}).selectOption("Floor 2");
await emergencyForm.getByRole("group",{name:"Alarm upgraded?"}).getByText("Yes").tap();
await emergencyForm.getByRole("group",{name:"Extra ambulance obtained?"}).getByText("No",{exact:true}).tap();
await page.screenshot({path:out+(safari?"/webkit-details.png":"/details.png")});
const withDetails=await record(()=>button("Save MAYDAY details").tap());
await emergencyForm.waitFor({state:"detached"});
assert.equal(withDetails.mayday.details.floor,"Floor 2");
assert.equal(withDetails.mayday.details.extraAmbulance,"No");
assert.equal(await page.locator("[data-mayday-floor]").count(),3);
assert.equal(await page.locator(".icb-notice").count(),0);
await checkFit(false);
await button("MAYDAY Details").tap();
assert.equal(await emergencyForm.getByLabel("MAYDAY channel").inputValue(),"Fixture 2");
await emergencyForm.getByText("Close",{exact:true}).tap();
await page.screenshot({path:out+(safari?"/webkit-mayday.png":"/mayday.png")});
const exerciseMaydayPanel=async name=>{
  await button("Expand "+name).tap();
  const banner=large.getByText("MAYDAY ACTIVE · Floor 2",{exact:true});
  await banner.waitFor();
  const visible=await banner.evaluate(el=>{
    const rect=el.getBoundingClientRect(), header=el.closest("header");
    return rect.top>=0 && rect.bottom<=innerHeight && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)) &&
      [...header.querySelectorAll("button, select")].every(item=>!item.getClientRects().length || item.getBoundingClientRect().top>=rect.bottom-1);
  });
  assert.ok(visible,"MAYDAY warning overlaps controls or is obscured in "+name);
  if(name==="Units on Scene"){
    await large.getByText("+ ADD UNIT",{exact:true}).tap();
    await large.getByText("+ ADD UNIT",{exact:true}).tap();
  }
  await button("Minimize "+name).tap();
  assert.ok(await alertText.isVisible());
  assert.ok(await button("End Call").isDisabled());
  assert.equal((await saved()).revision,withDetails.revision);
};
for(const name of Object.values(panels))await exerciseMaydayPanel(name);
await resolveMayday.tap();
await cancelAlert();
assert.ok(await alertText.isVisible());
await leaveFit();
assert.ok(await alertText.isVisible());
for(const [width,height] of [[1440,721],[820,1180],[390,844]]){
  await page.setViewportSize({width,height});
  await exerciseMaydayPanel("Units on Scene");
  await exerciseMaydayPanel("RIT Team");
  await exerciseMaydayPanel("Building Profile");
}
await page.setViewportSize({width:1440,height:721});
console.log("MAYDAY panels expanded and minimized with a visible warning and no incident changes");
await page.evaluate(()=>{
  const send=window.fetch;
  window.fetch=async(input,options)=>{
    if(String(input)==="/api/incident-command" && options?.method==="POST"){
      window.fetch=send;
      return Response.json({error:"Test resolution failed"},{status:503});
    }
    return send(input,options);
  };
});
await resolveMayday.tap();
await page.getByRole("alertdialog").getByText("Resolve MAYDAY",{exact:true}).tap();
await page.getByText("Test resolution failed").waitFor();
assert.ok(await alertText.isVisible());
await button("Dismiss").tap();
await resolveMayday.tap();
await record(()=>page.getByRole("alertdialog").getByText("Resolve MAYDAY",{exact:true}).tap());
assert.equal(await alertText.count(),0);
assert.equal(await page.locator(".mayday-active").count(),0);
assert.equal(await page.locator("[data-mayday-floor]").count(),0);
await open("staging");
await button("Expand RIT Team").tap();
await large.locator(".icb-rit-fields select").nth(1).selectOption("Engine A");
const addRit=large.getByRole("button",{name:"+ Add unit",exact:true});
const stagedPicker=large.getByRole("combobox",{name:"Unit in staging"});
assert.equal(await stagedPicker.count(),0);
await addRit.tap();
assert.deepEqual(await stagedPicker.locator("option:enabled").allTextContents(),["Truck B","Engine D"]);
await stagedPicker.selectOption("Truck B");
await addRit.tap();
assert.deepEqual(await stagedPicker.locator("option:enabled").allTextContents(),["Engine D"]);
await stagedPicker.selectOption("Engine D");
await addRit.tap();
await large.getByText("No additional units in staging.").waitFor();
await large.getByText("Cancel",{exact:true}).tap();
assert.equal(await saved(),null);
const team=await record(()=>button("SAVE RIT").tap());
assert.deepEqual(team.rit.additionalUnitIds,["Truck B","Engine D"]);
await button("Minimize RIT Team").tap();
await button("Expand RIT Team").tap();
await large.getByRole("button",{name:"Remove Engine D from RIT"}).tap();
const smallerTeam=await record(()=>button("SAVE RIT").tap());
assert.deepEqual(smallerTeam.rit.additionalUnitIds,["Truck B"]);
await button("Minimize RIT Team").tap();
console.log("Added, saved and removed additional RIT units");
console.log("MAYDAY activation, cancel, failed resolution and confirmed resolution passed");

for(const [width,height] of [[1440,721],[820,1180],[390,844],[320,680],[1024,768]]){
  await page.setViewportSize({width,height});
  await open();
  const space=await page.evaluate(()=>{
    const grid=document.querySelector(".icb-search-grid");
    const rows=[...grid.querySelectorAll(".icb-search-row")];
    const rehab=document.querySelector(".icb-rehab-list");
    return [grid.clientHeight-rows.reduce((sum,row)=>sum+row.offsetHeight,0),rehab.clientHeight];
  });
  console.log(width,"search gap and Rehab height",space);
  assert.ok(Math.abs(space[0])<=4);
  if(width===1440)assert.ok(space[1]>200);
  for(const [id,name] of Object.entries(panels)){
    const expand=button("Expand "+name);
    await expand.tap();
    await large.waitFor();
    const box=await large.boundingBox();
    const dims=await large.evaluate(el=>[el.clientWidth,el.scrollWidth]);
    assert.ok(box.x===0 && box.y===0 && box.width>=width-20 && box.height>=height-2 && dims[1]<=dims[0]+1, JSON.stringify({name,width,box,dims}));
    if(width===1440||width===390)await page.screenshot({path:out+"/"+(safari?"safari-":"")+id+width+".png"});
    if(name==="Assignment Status" && width===820){
      await large.locator(".icb-edit-assignment").first().tap();
      await close();
      await large.waitFor();
    }
    await button("Minimize "+name).tap();
    assert.equal(await large.count(),0);
  }
  console.log(width,"expanded and minimized all panels");
}
await button("Expand Search Progress").tap();
await record(()=>large.locator(".icb-search-row button").first().tap());
await large.locator(".icb-search-row button").first().tap();
await cancelAlert();
await button("Minimize Search Progress").tap();
await button("Expand Units on Scene").tap();
await card.tap();
await page.keyboard.press("Escape");
assert.equal(await large.count(),0);
assert.equal(await unit.inputValue(),"Engine A");
await button("Expand Building Profile").tap();
await button("Floor 2").tap();
await field("Assignment").selectOption("Primary Search");
await save();
await button("Minimize Building Profile").tap();
await button("Expand Assignment Status").tap();
await large.locator(".icb-edit-assignment").first().tap();
await field("Status").selectOption("Released");
await release();
assert.equal(await large.locator(".icb-edit-assignment").count(),3);
await button("Minimize Assignment Status").tap();
console.log("Moved selected unit between sections and released from expanded assignments");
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
assert.equal(await recovery.locator("pre").count(),0);
assert.match(await recovery.innerText(),/Engine A .*Floor 3/);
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
await open("radioConflict");
await radio.fill("Red");
await page.evaluate(()=>window.dispatchEvent(new Event("fixture-update")));
await button("Use saved radio").waitFor({timeout:15000});
await radio.blur();
assert.match(await review.innerText(),/Your draft: Red · Saved: Blue/);
await button("Use saved radio").tap();
assert.equal(await radio.inputValue(),"Blue");
assert.equal(await review.count(),0);
assert.equal(await saved(),null);
assert.deepEqual(errors,[]);
console.log("Tall building, read-only, failed save, retry and concurrent update passed");
} catch (error) {for(const p of browser.contexts().flatMap(c=>c.pages())) await p.screenshot({path:out+(safari?"/webkit-failure.png":"/failure.png")}); throw error;} finally {await browser.close();await server.close()}
