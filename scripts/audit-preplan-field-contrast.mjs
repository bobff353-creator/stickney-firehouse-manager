import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const capture = process.env.PREPLAN_CONTRAST_CAPTURE;
const baseline = process.argv.includes("--baseline");
const server = await createServer({configFile:false,plugins:[react()],server:{host:"127.0.0.1",port:0}});
let browser;
const findings=[];
const widths = process.argv.includes("--phone-only") ? [390] : [390, 1388];
try {
  await server.listen();
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch();
  if (capture) await mkdir(capture,{recursive:true});
  for (const width of widths) for (const theme of ["light","dark"]) {
    const page = await browser.newPage({viewport:{width,height:844},colorScheme:theme,timezoneId:"America/Chicago"});
    await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const fixture = origin + "/tests/fixtures/";
    async function scan(stage) {
      const result = await page.evaluate(() => {
        const parse = color => color.match(/[\d.]+/g)?.map(Number) || [];
        const blend = (fg,bg) => fg.length < 4 ? fg : fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
        const luma = rgb => rgb.slice(0,3).reduce((sum,v,i)=>{
          const n=v/255;
          return sum+(n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4)*[0.2126,0.7152,0.0722][i];
        },0);
        const visible = el => el.getBoundingClientRect().width > 4 && getComputedStyle(el).visibility === "visible" && getComputedStyle(el).opacity !== "0";
        const notes = ".field-help, .field > small, .field > span:first-child, .search-caption";
        const fields = 'input:not([type="hidden"],[type="checkbox"],[type="radio"],[type="range"]), textarea, select';
        const elements = [...document.querySelectorAll(".arrival-app :is("+ fields + ", " + notes + ")")].filter(visible).filter(el=>el.textContent.trim() || el.matches(fields));
        return elements.flatMap(el=>{
          const css = getComputedStyle(el);
          const colors=[];
          for(let p=el;p;p=p.parentElement) colors.unshift(parse(getComputedStyle(p).backgroundColor));
          const bg=colors.reduce((current,color)=>color.length ? blend(color,current) : current,[255,255,255]);
          const label=(el.getAttribute("aria-label") || el.labels?.[0]?.querySelector("span")?.textContent || el.placeholder || el.textContent.trim() || el.type || el.className).slice(0,110);
          function report(kind, fg, surface=bg){
            const reds=[luma(blend(fg,surface)),luma(surface)].sort((a,b)=>a-b);
            return {kind,label,ratio:(reds[1]+0.05)/(reds[0]+0.05)};
          }
          const records=[report("text",parse(css.webkitTextFillColor || css.color))];
          if (el.placeholder) {
            const p=getComputedStyle(el,"::placeholder");
            const fg=parse(p.webkitTextFillColor || p.color);
            fg[3]=(fg[3] ?? 1) * Number(p.opacity);
            records.push(report("placeholder",fg));
          }
          if (el.tagName === "SELECT") for(const option of el.options) {
            const s=getComputedStyle(option);
            records.push(report("option",parse(s.webkitTextFillColor || s.color),blend(parse(s.backgroundColor),bg)));
          }
          if (el.type === "file") {
            const s=getComputedStyle(el,"::file-selector-button");
            records.push(report("file button",parse(s.webkitTextFillColor || s.color),blend(parse(s.backgroundColor),bg)));
          }
          return records;
        });
      });
      assert.ok(result.length > 0, `${stage} must render at least one field or note`);
      const failures=result.filter(row=>!Number.isFinite(row.ratio)||row.ratio<4.5);
      console.log(`${width} ${theme} ${stage}: ${result.length} samples; ${failures.length} below 4.5:1`);
      if(failures.length) findings.push({width,theme,stage,failures});
      if(capture && width===390 && ["observation","details-Building","full-2"].includes(stage)) {
        await page.screenshot({path:`${capture}/${theme}-${stage}.png`});
      }
    }
    try {
      await page.goto(fixture + `preplan-usability.html?phone-overview&theme=${theme}`);
      await page.getByRole("searchbox",{name:"Search map and list"}).waitFor();
      await scan("overview");
      await page.getByRole("button",{name:"Add observation",exact:true}).first().click();
      await page.getByRole("dialog",{name:"Add an observation"}).waitFor();
      await scan("observation");
      const address=page.getByLabel("Address / location",{exact:true});
      await address.evaluate(el=>{el.value="100 Fictional Avenue";el.readOnly=true;});
      await scan("observation-read-only");
      await address.evaluate(el=>{el.readOnly=false;el.disabled=true;});
      await scan("observation-disabled");
      await page.goto(fixture + `arrival-edit-navigation.html?contrast=details&theme=${theme}`);
      const tabs=page.getByRole("navigation",{name:"Building detail sections"});
      for(const label of ["Building","Building outline","Fire systems","Floors & occupants","HazMat","Photos & plans"]){
        await tabs.getByRole("button",{name:label,exact:true}).click();
        if (label==="Photos & plans") continue; // Photo editing is checked separately in the full editor.
        if (label==="Fire systems") {
          const yes=await page.locator(".system-question").getByRole("button",{name:"Yes",exact:true}).all();
          for(const answer of yes) await answer.click();
        } else if(label==="Floors & occupants") {
          await page.getByRole("button",{name:"Add level"}).click();
          await page.getByRole("button",{name:"Add occupant / suite"}).click();
        } else if(label==="HazMat") {
          await page.getByRole("button",{name:"Add hazardous material"}).click();
        }
        await scan("details-"+label);
      }
      for(const [editor,steps] of [["quick",[0,2,5]],["full",[0,1,2,3,4,5]]]) for(const step of steps) {
        await page.goto(fixture + `arrival-edit-navigation.html?contrast=${editor}&theme=${theme}&step=${step}`);
        await page.locator(".editor-main h1, .editor-main h2").first().waitFor();
        if(!await page.locator(".arrival-app :is(input:not([type=hidden],[type=radio],[type=checkbox]),textarea,select,.field-help,.field>small)").count()) continue;
        await scan(editor+"-"+step);
      }
      assert.equal(await page.locator("#fixture-writes").textContent(),"");
    } finally {await page.close();}
  }
  console.log(JSON.stringify(findings,null,2));
  if(!baseline) assert.equal(findings.length,0,"Preplan fields and help must be readable in light and dark themes");
} finally {if(browser) await browser.close();await server.close();}
