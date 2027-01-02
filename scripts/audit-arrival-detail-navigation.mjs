import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const output = "outputs/preplan-detail-phone";
await mkdir(output, { recursive: true });
const server = await createServer({
  configFile: false, plugins: [react()],
  server: { host: "127.0.0.1", port: 0, watch: { ignored: ["**/.next/**"] } },
});
async function checkContrast(locator, label) {
  const ratio = await locator.evaluate(element => {
    const rgb = color => color.match(/[\d.]+/g).map(Number);
    const luminance = color => rgb(color).slice(0, 3).reduce((sum, value, index) => {
      const channel = value / 255;
      const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index];
    }, 0);
    let surface = element;
    while (getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
    const shades = [luminance(getComputedStyle(element).color), luminance(getComputedStyle(surface).backgroundColor)];
    return (Math.max(...shades) + 0.05) / (Math.min(...shades) + 0.05);
  });
  assert.ok(ratio >= 4.5, `${label} must reach 4.5:1, got ${ratio.toFixed(2)}:1`);
  return ratio.toFixed(2);
}
function mockGoogleMaps(satelliteLoads) {
  class Events {
    events = new Map();
    addListener(name, listener) {
      const group = this.events.get(name) ?? new Set();
      this.events.set(name, group);
      group.add(listener);
      return { remove: () => group.delete(listener) };
    }
    emit(name) { this.events.get(name)?.forEach(listener => listener()); }
  }
  class MockMap extends Events {
    constructor(element, {center, zoom, mapTypeId}) {
      super();
      this.element = element;
      this.center = center;
      this.zoom = zoom;
      this.setMapTypeId(mapTypeId);
      queueMicrotask(() => { this.emit("tilesloaded"); this.emit("idle"); });
    }
    setMapTypeId(value) {
      this.element.dataset.mockMapType = value;
      if (value !== "satellite" || satelliteLoads) queueMicrotask(() => this.emit("tilesloaded"));
    }
    getCenter() { return { lat: () => this.center.lat, lng: () => this.center.lng }; }
    getZoom() { return this.zoom; }
    setCenter(value) { this.center = value; queueMicrotask(() => this.emit("idle")); }
    setZoom(value) { this.zoom = value; queueMicrotask(() => this.emit("idle")); }
    fitBounds() { this.element.dataset.mockFit = "true"; this.setZoom(15); }
  }
  class Marker extends Events {
    constructor({map, title}) {
      super();
      this.button = document.createElement("button");
      this.button.textContent = title;
      this.button.addEventListener("click", () => this.emit("click"));
      map.element.append(this.button);
    }
    setMap() { this.button.remove(); }
  }
  class Polygon {
    constructor({map}) {
      this.outline = document.createElement("span");
      this.outline.dataset.mockOutline = "true";
      map.element.append(this.outline);
    }
    setMap() { this.outline.remove(); }
  }
  window.google = { maps: { Map: MockMap, Marker, Polygon, LatLngBounds: class { extend() {} }, Size: class {}, Point: class {} } };
  window.__stickneyGoogleMapsReady();
}
let browser;
const editorsOnly = process.argv.includes("--editors-only");
const readOnly = process.argv.includes("--read-only");
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const fixture = `${origin}/tests/fixtures/arrival-edit-navigation.html`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  for (const width of [390, 820, 1388]) for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme });
    page.setDefaultTimeout(8500);
    try {
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      if (!readOnly) {
      await page.goto(fixture + "?contrast=full&retry&step=5&theme=" + theme);
      const notes = page.getByPlaceholder("Follow-up needs", { exact: false });
      const draftButton = page.getByRole("button", { name: "Save draft", exact: true });
      const reviewButton = page.getByRole("button", { name: "Send for review", exact: true });
      await notes.fill("Fixture field notes");
      assert.ok(await reviewButton.isEnabled());
      await draftButton.click();
      await page.getByRole("alert").getByText(/Fictional save failed/).waitFor();
      assert.equal(await notes.inputValue(), "Fixture field notes");
      await draftButton.click();
      await page.getByRole("button", { name: "Draft saved", exact: true }).waitFor();
      assert.equal(await notes.inputValue(), "Fixture field notes");
      assert.ok(await reviewButton.isEnabled());
      await checkContrast(page.locator(".editor-footer [data-saved]"), "Saved draft confirmation");
      await notes.fill("Revised field notes");
      await draftButton.click();
      await page.getByRole("button", { name: "Draft saved", exact: true }).waitFor();
      assert.equal(await page.locator("#fixture-writes").textContent(), "PUT,PUT,PUT");
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("fixture-preplan-edit-navigation")).data.notes), "Revised field notes");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: `${output}/${width}-${theme}-review-save.png` });
      const publish = page.getByRole("button", {name:"Publish",exact:true});
      const writes = page.locator("#fixture-writes");
      const approval = page.getByRole("dialog");
      const confirm = approval.getByRole("button",{name:"Approve & publish"});
      assert.equal(await publish.count(),0);
      await reviewButton.click();
      await page.locator('#fixture-writes[data-confirmed="review"]').waitFor();
      assert.equal(await writes.textContent(),"PUT,PUT,PUT,submit");
      await page.goto(fixture + "?contrast=full&publisher&step=5&theme="+theme);
      await publish.click();
      await approval.getByText("Publish this preplan?").waitFor();
      assert.match(await approval.innerText(), /Main entrance/);
      assert.match(await approval.innerText(), /Water supply/);
      assert.ok(await confirm.isDisabled());
      await approval.getByRole("button",{name:"Cancel"}).click();
      assert.equal(await writes.textContent(),"");
      await reviewButton.click();
      await page.locator('#fixture-writes[data-confirmed="review"]').waitFor();
      assert.equal(await writes.textContent(),"PUT,submit");
      for (const conflict of [true,false]) {
        await page.goto(fixture + "?contrast=full&publisher&step=5&theme="+theme+(conflict?"&conflict&ready":""));
        await notes.fill("Field visit");
        await publish.scrollIntoViewIfNeeded();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        if(!conflict) await page.screenshot({path:output+"/"+width+"-"+theme+"-editor-footer.png"});
        await publish.click();
        await confirm.waitFor();
        assert.ok(await confirm.isDisabled());
        const ack = approval.getByRole("checkbox");
        await ack.check();
        await approval.getByRole("button",{name:"Cancel"}).click();
        assert.equal(await writes.textContent(),"");
        await publish.click();
        assert.ok(await confirm.isDisabled());
        await ack.check();
        if(!conflict) await page.screenshot({path:output+"/"+width+"-"+theme+"-publish.png"});
        await confirm.click();
        if(conflict) {
          await page.getByRole("alert").getByText(/newer version/).waitFor();
          assert.equal(await notes.inputValue(),"Field visit");
          assert.equal(await writes.getAttribute("data-confirmed"),null);
        } else {
          await page.locator('#fixture-writes[data-confirmed="published"]').waitFor();
        }
        assert.equal(await writes.textContent(),"PUT,submit-and-publish");
      }
      console.log(width, theme, "Partial publication, submission, permission, cancel, approval, conflict and draft retry passed");
      for (const kind of ["full", "details"]) {
        await page.goto(fixture + "?contrast=" + kind + "&step=1&theme=" + theme + "&roof=Legacy%20description");
        const details = page.getByRole("textbox", { name: "Roof details" });
        assert.equal(await details.inputValue(), "Legacy description");
        const list = page.getByRole("combobox", { name: "Roof construction / features" });
        await list.selectOption("Wood truss");
        assert.equal(await details.count(), 0);
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("fixture-preplan-edit-navigation"))?.data.roof === "Wood truss");
        await list.selectOption("Unknown");
        await list.selectOption({ label: "Other / add details" });
        assert.equal(await details.inputValue(), "");
        await details.pressSequentially("Unknown material");
        assert.equal(await details.inputValue(), "Unknown material");
      }
      await page.goto(fixture + "?outline-exit");
      if (theme === "dark") await page.getByRole("button", { name: "Toggle theme" }).click();
      await page.getByText("Device draft saved", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Trace roof corners" }).click();
      const outlineNotice = page.getByText("Choose what to do with your outline edits", { exact: true });
      await outlineNotice.waitFor();
      await checkContrast(outlineNotice, "Outline exit instructions");
      const exit = page.getByRole("button", { name: "Keep on this device & exit" });
      await exit.click();
      assert.ok(await outlineNotice.evaluate(node => node.parentElement === document.activeElement));
      await page.getByRole("button", { name: "Go to outline choices" }).click();
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Outline edit choices");
      await page.getByRole("button", { name: "Discard outline changes", exact: true }).click();
      await outlineNotice.waitFor({ state: "hidden" });
      await exit.click();
      await page.getByText("Exited to the preplan", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("fixture-preplan-edit-navigation")).data.notes), "Keep this device note");
      assert.equal(await page.locator("#fixture-writes").textContent(), "");
      await page.goto(fixture + "?retry");
      await page.getByText(/details still unknown/).waitFor();
      if (theme === "dark") await page.getByRole("button", { name: "Toggle theme" }).click();
      await page.getByText(/details still unknown/).click();
      async function openDetail(label, fromQuick = false) {
        const card = page.locator(fromQuick ? ".quick-card" : ".unknown-box");
        await card.getByRole("button", { name: label + " Edit", exact: false }).click();
        await page.waitForFunction(expected => document.activeElement?.getAttribute("data-preplan-detail") === expected, label);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
      await openDetail("Roof", true);
      const picker = page.getByRole("combobox", { name: "Roof construction / features" });
      assert.equal(await picker.inputValue(), "Unknown");
      await picker.selectOption("Flat");
      await picker.selectOption({ label: "Other / add details" });
      const roof = page.getByRole("textbox", { name: "Roof details" });
      assert.equal(await roof.inputValue(), "Flat");
      await roof.fill("Fictional verified roof");
      if (width === 390) await page.screenshot({ path: `${output}/${theme}-field.png` });
      const save = page.getByRole("button", { name: "Save draft & return to review" });
      if (width <= 760) assert.ok(await save.evaluate(button => {
        const bounds = button.getBoundingClientRect();
        const tabs = document.querySelector(".mobile-bottom-tabs").getBoundingClientRect();
        return bounds.bottom <= tabs.top && button.contains(document.elementFromPoint(
          bounds.left + bounds.width / 2, bounds.top + bounds.height / 2,
        ));
      }), "The mobile portal navigation must leave the Save button fully tappable");
      await save.click();
      await page.getByRole("alert").getByText(/Fictional save failed/).waitFor();
      assert.equal(await roof.inputValue(), "Fictional verified roof");
      await save.click();
      await page.getByText("Saved to department", { exact: true }).waitFor();
      assert.equal(await page.locator(".unknown-box").getByRole("button", { name: /^Roof Edit/ }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "Send for review", exact: true }).count(), 1);
      for (const label of ["Gas shutoff", "Emergency contact", "A-side photo", "B-side photo", "C-side photo", "D-side photo"]) {
        await openDetail(label);
        if (width === 390 && label === "C-side photo") await page.screenshot({ path: `${output}/${theme}-photo.png` });
        await page.getByRole("button", { name: "Back to review", exact: true }).click();
      }
      assert.equal(await page.locator("#fixture-writes").textContent(), "PUT,PUT");
      await page.goto(fixture + "?no-photos");
      await page.getByText(/details still unknown/).click();
      assert.equal(await page.locator(".quick-card").getByRole("button", { name: /side photo Edit/ }).count(), 0);
      assert.ok(await page.locator(".quick-card").getByText("C-side photo", { exact: true }).isVisible());
      console.log(`${width} ${theme}: exact fields, photo slots, draft save retry, and attachment permissions`);
      }

      if (editorsOnly) continue;
      await page.goto(`${origin}/tests/fixtures/preplan-usability.html?phone-overview&theme=${theme}`);
      await page.getByRole("button", { name: "Map", exact: true }).click();
      const search = page.getByRole("searchbox", { name: "Search map and list" });
      await search.waitFor();
      assert.equal(await page.getByRole("region", { name: "Start, save and next step" }).count(), 0);
      assert.equal(await page.getByLabel("Help: next steps, saving and notifications").count(), 0);
      if (width === 390) {
        assert.ok(await search.evaluate(input => input.getBoundingClientRect().bottom < document.querySelector(".mobile-bottom-tabs").getBoundingClientRect().top));
      }
      const filters = page.getByRole("combobox", { name: "Filter map and list" });
      await filters.selectOption("draft");
      await page.getByRole("button", { name: "Clear filters", exact: true }).click();
      assert.equal(await filters.inputValue(), "all");
      assert.ok(await search.evaluate(input => input === document.activeElement));
      await search.fill("Fictional review building");
      const list = page.getByRole("button", { name: "List", exact: true });
      if (width === 390) assert.equal(await list.getAttribute("aria-pressed"), "true");
      else await list.click();
      await filters.selectOption("review");
      await page.getByLabel("Overview view").getByRole("button", { name: "Map", exact: true }).click();
      assert.equal(await search.inputValue(), "Fictional review building");
      assert.equal(await filters.inputValue(), "review");
      await list.click();
      await page.getByRole("button", { name: /^Fictional review building/ }).click();
      const selection = page.getByRole("complementary", { name: "Selected record" });
      const open = selection.getByRole("button", { name: "Open preplan" });
      assert.ok(await selection.getByText(/Working draft/).isVisible());
      assert.ok(await selection.getByText(/Fictional hazard note/).isVisible());
      if (width === 390) {
        await checkContrast(selection.getByRole("heading", { name: "Fictional review building" }), "Selected building name");
        await checkContrast(page.locator(".overview-list-row.selected b"), "Selected search result name");
        assert.ok(await open.evaluate(button => {
          const r = button.getBoundingClientRect();
          const nav = document.querySelector(".mobile-bottom-tabs").getBoundingClientRect();
          return r.top >= 0 && r.bottom < nav.top && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), "Open preplan is tappable immediately, even with a long hazard note");
        await page.screenshot({ path: `${output}/${theme}-overview.png` });
      }
      await open.click();
      await page.locator(".record-page").getByRole("heading", { name: "Fictional review building" }).waitFor();
      await page.getByRole("button", { name: "Back to overview", exact: true }).click();
      assert.equal(await search.inputValue(), "Fictional review building");
      assert.equal(await filters.inputValue(), "review");
      assert.equal(await list.getAttribute("aria-pressed"), "true");
      await open.click();
      if (width === 390) {
        await page.locator(".page-actions").getByRole("button", { name: "More", exact: true }).click();
        const tabs = page.getByRole("navigation", { name: "Preplan views" });
        assert.equal(await tabs.getByRole("button").count(), 4);
        assert.ok(await tabs.evaluate(nav => [...nav.querySelectorAll("button")].every(button => {
          const row = button.getBoundingClientRect();
          const bounds = nav.getBoundingClientRect();
          return row.left >= bounds.left && row.right <= bounds.right;
        })), "All four record tabs fit without sideways scrolling");
        await page.locator(".crew-fold > summary").filter({ hasText: "Field observations" }).click();
        const note = page.locator(".record-observations > .field-help");
        const observationRatio = await checkContrast(note, "Arrival brief observation status");
        await page.screenshot({ path: `${output}/${theme}-arrival-contrast.png` });
        for (const label of ["Arrival brief", "Building & systems", "Photos & plans", "Revision history"]) {
          const tab = tabs.getByRole("button", { name: label, exact: true });
          // Arrival brief is already selected. Selecting it again closes More.
          if (label !== "Arrival brief") await tab.click();
          assert.equal(await tab.getAttribute("aria-current"), "page");
          await checkContrast(tab, `${label} selected tab`);
          await checkContrast(page.locator(".record-page h1"), `${label} building name`);
        }
        await page.getByText("No revisions have been recorded for this preplan.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Back to overview", exact: true }).click();
        const tools = page.locator(".sfm-header").getByRole("button", { name: "Tools", exact: true });
        const menu = page.getByRole("navigation", { name: "Preplan tools" });
        const importLink = menu.getByRole("button", { name: "Data & imports", exact: true });
        await tools.click();
        await menu.waitFor();
        assert.equal(await importLink.count(), 0, "Review permission alone must not allow imports");
        assert.equal(await page.locator("#fixture-writes").textContent(), "0");
        await page.goto(`${origin}/tests/fixtures/preplan-usability.html?phone-overview&role=manager&theme=${theme}`);
        await tools.click();
        await importLink.click();
        const imports = page.locator(".import-upload");
        const importButton = imports.getByRole("button", { name: "Import checked records" });
        assert.equal(await importButton.isEnabled(), false);
        const importRatio = await checkContrast(imports.getByText(/^Copies stay private/), "Import instructions");
        const disabledRatio = await checkContrast(importButton, "Disabled import label");
        await page.screenshot({ path: `${output}/${theme}-imports-contrast.png` });
        console.log(`${theme} phone contrast: observations ${observationRatio}, import instructions ${importRatio}, disabled import ${disabledRatio}`);
      }
      assert.equal(await page.locator("#fixture-writes").textContent(), "0");
      console.log(`${width} ${theme}: find and open a saved preplan without a write`);
    } finally {
      await page.close();
    }
  }
  if (!editorsOnly) for (const scenario of ["network error", "authorization failure", "manual backup", "imagery timeout"]) {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    try {
      let scriptLoads=0;
      await page.route("**/*", route => {
        const url=new URL(route.request().url());
        if(url.origin===origin) return route.continue();
        if(url.origin==="https://maps.googleapis.com"&&url.pathname==="/maps/api/js") {
          scriptLoads++;
          assert.equal(url.searchParams.get("key"),"fictional-maps-test-key");
          if(scenario==="network error") return route.abort();
          return route.fulfill({contentType:"application/javascript",body:`(${mockGoogleMaps.toString()})(${scenario!=="imagery timeout"});`});
        }
        return route.abort();
      });
      if(scenario==="imagery timeout") await page.clock.install();
      await page.goto(`${origin}/tests/fixtures/preplan-usability.html?phone-overview&google-map`);
      await page.getByRole("button", { name: "Map", exact: true }).click();
      if(scenario!=="network error") {
        const map=page.getByRole("region",{name:"Buildings and hydrants map"});
        await page.getByRole("button",{name:"Hydrant 101 · Out of service",exact:true}).waitFor();
        assert.equal(await map.locator("[data-mock-outline]").count(),1);
        await page.getByRole("button",{name:"Satellite",exact:true}).click();
        assert.equal(await map.getAttribute("data-mock-map-type"),"satellite");
        await page.getByRole("button",{name:"Fictional training market · Published",exact:true}).click();
        await page.getByRole("complementary",{name:"Selected record"}).getByRole("heading",{name:"Fictional training market"}).waitFor();
        if(scenario==="authorization failure") await page.evaluate(()=>window.gm_authFailure());
        else if(scenario==="manual backup") await page.getByRole("button",{name:"Use backup map"}).click();
        else await page.clock.fastForward(12500);
        await page.getByText(/Backup map · Cook County aerials/).waitFor();
        await page.getByRole("complementary",{name:"Selected record"}).getByRole("heading",{name:"Fictional training market"}).waitFor();
      } else await page.getByText(/Backup map · OpenStreetMap/).waitFor();
      await page.waitForFunction(()=>{
        const button=document.querySelector('.overview-map-wrap .map-fit');
        return button && !button.disabled;
      });
      assert.equal(await page.locator("#fixture-writes").textContent(),"0");
      assert.equal(scriptLoads,1);
      console.log(`Google map (simulated ${scenario}): saved overlays and selectable backup, no writes or external API calls`);
    } finally {await page.close();}
  }
} finally {
  await browser?.close();
  await server.close();
}
