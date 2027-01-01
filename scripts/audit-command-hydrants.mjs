import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

// Use the real board and map with a local drawing. No provider or department requests.
const server = await createServer({configFile:false,plugins:[react()],server:{host:"127.0.0.1",port:0}});
await server.listen();
const origin = "http://127.0.0.1:"+server.httpServer.address().port;
const safari = process.argv.includes("--webkit");
const browser = safari ? await webkit.launch() : await chromium.launch({
  ...(process.argv.includes("--chrome") ? {channel:"chrome"} : {}),
  ignoreDefaultArgs:["--hide-scrollbars"],
});

async function installFixture(page) {
  await page.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (url.origin!==origin) return route.abort();
    if (url.pathname==="/api/arrival/map/aerial") return route.fulfill({
      contentType:"image/svg+xml",
      body:'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="700"><rect width="100%" height="100%" fill="#bec9ce"/></svg>',
    });
    return route.continue();
  });
  await page.goto(origin+"/tests/fixtures/command-layout.html?touch&plan");
  await page.locator(".icb-building-floor").first().waitFor();
  await page.evaluate(()=>{
    const localFetch = window.fetch;
    window.fetch = async(input,opts)=>{
      const path = String(input);
      if (path==="/api/maps-config") return Response.json({configured:true,apiKey:"fixture"});
      if (path==="/api/arrival/roof-hydrants") return Response.json({
        hydrants:[0.0006,0.0009,-0.001].map((offset,i)=>({
          id:"h"+i, number:"T"+i, address:"Training "+i, latitude:41.81, longitude:-87.78+offset, status:"in_service",
        })),
      });
      if (!path.startsWith("/api/arrival/brief/")) return localFetch(input,opts);
      const data = await (await localFetch(input,opts)).json();
      Object.assign(data.plan,{latitude:"41.81",longitude:"-87.78",footprint:{
        checked:true,source:"area-map",sourceId:"training",
        rings:[[[-87.7801,41.8101],[-87.7799,41.8101],[-87.7799,41.8099],[-87.7801,41.8099],[-87.7801,41.8101]]],
      }});
      return Response.json(data);
    };
    class MapLayer {
      constructor(el,opts){ this.el=el; this.opts=opts; }
      setCenter(center){ this.opts.center=center; }
      setZoom(z){ this.opts.zoom=z; }
      getZoom(){ return this.opts.zoom; }
      getTilt(){ return 0; }
      getHeading(){ return 0; }
      getBounds(){
        if(this.pending) return null;
        const {lat,lng}=this.opts.center;
        const scale=360/256/2**this.opts.zoom;
        const point=sign=>({
          lng:()=>lng+sign*this.el.clientWidth*scale/2,
          lat:()=>lat+sign*this.el.clientHeight*scale*Math.cos(lat*Math.PI/180)/2,
        });
        return {getSouthWest:()=>point(-1),getNorthEast:()=>point(1)};
      }
      addListener(key,fn){
        if (key==="tilesloaded") {
          const timer=setTimeout(fn,110);
          return {remove:()=>clearTimeout(timer)};
        }
        if (key==="bounds_changed" && this.el.closest('[aria-label="Nearby Stickney hydrants"]')) {
          // Bounds alternate during setup and settle on the final valid view.
          let i=0;
          const timer=setInterval(()=>{
            this.pending=++i%2===1;
            fn();
            if(i>=12) clearInterval(timer);
          },100);
          return {remove:()=>clearInterval(timer)};
        }
        return {remove(){}};
      }
    }
    window.google={maps:{MaxZoomService:class{getMaxZoomAtLatLng(c,cb){cb({status:"OK",zoom:22});}},Map:MapLayer}};
  });
}

try {
  for(const [width,height,theme] of [[916,721,"light"],[390,844,"dark"],[1440,675,"dark"],[820,1180,"light"]]) {
    const page=await browser.newPage({viewport:{width,height},hasTouch:true,colorScheme:theme});
    page.setDefaultTimeout(16000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.addInitScript(value=>localStorage.setItem("stickney-arrival-theme",value),theme);
    await installFixture(page);
    await page.locator("button:has-text('Preplan')").first().click();
    const open=page.getByRole("button",{name:"Show 3 within 500 ft"});
    await open.click();
    const area=page.getByRole("dialog",{name:"Nearby Stickney hydrants"});
    await area.waitFor();
    const layer=area.locator(".crew-google-roof");
    await layer.evaluate(el=>{
      const observer=new MutationObserver(()=>{
        if(el.style.visibility==="visible") el.dataset.switched="yes";
      });
      observer.observe(el,{attributes:true,attributeFilter:["style"]});
    });
    await area.getByRole("button",{name:"Google satellite"}).waitFor();
    assert.equal(await layer.getAttribute("data-switched"),null);
    assert.equal(await area.locator("button.roof-hydrant").count(),3);
    await area.locator("button.roof-hydrant").first().tap();
    await area.locator(".roof-water-selected").waitFor();
    await area.getByRole("button",{name:"Google satellite"}).tap();
    await area.getByRole("button",{name:"Other aerial"}).tap();
    await area.getByRole("button",{name:"Google satellite"}).waitFor();
    await area.getByRole("button",{name:"Back to roof"}).tap();
    await open.tap();
    await area.getByRole("button",{name:"Back to roof"}).tap();
    await page.getByRole("button",{name:/Back to Command Board/}).tap();
    await page.locator(".icb-building-floor").first().waitFor();
    assert.deepEqual(errors,[]);
    console.log(width,theme,"stable hydrant imagery, selection, source switching and return passed");
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
