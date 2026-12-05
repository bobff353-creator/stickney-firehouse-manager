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
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const fixture = `${origin}/tests/fixtures/arrival-edit-navigation.html`;
  browser = await chromium.launch();
  for (const width of [390, 820, 1388]) for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme: theme });
    page.setDefaultTimeout(8500);
    try {
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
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
      const roof = page.getByLabel("Roof construction / features", { exact: false });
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

      await page.goto(`${origin}/tests/fixtures/preplan-usability.html?phone-overview&theme=${theme}`);
      const search = page.getByRole("searchbox", { name: "Search map and list" });
      await search.waitFor();
      if (width === 390) {
        const guide = page.getByRole("region", { name: "Start, save and next step" });
        assert.equal(await guide.count(), 0);
        assert.ok(await search.evaluate(input => input.getBoundingClientRect().bottom < document.querySelector(".mobile-bottom-tabs").getBoundingClientRect().top));
        const help = page.getByLabel("Help: next steps, saving and notifications");
        await help.click();
        assert.equal(await guide.count(), 1);
        await help.click();
      }
      await search.fill("Fictional review building");
      const list = page.getByRole("button", { name: "List", exact: true });
      if (width === 390) assert.equal(await list.getAttribute("aria-pressed"), "true");
      else await list.click();
      await page.getByRole("button", { name: /^Fictional review building/ }).click();
      const selection = page.getByRole("complementary", { name: "Selected record" });
      const open = selection.getByRole("button", { name: "Open preplan" });
      assert.ok(await selection.getByText(/Working draft/).isVisible());
      assert.ok(await selection.getByText(/Fictional hazard note/).isVisible());
      if (width === 390) {
        assert.ok(await open.evaluate(button => {
          const r = button.getBoundingClientRect();
          const nav = document.querySelector(".mobile-bottom-tabs").getBoundingClientRect();
          return r.top >= 0 && r.bottom < nav.top && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), "Open preplan is tappable immediately, even with a long hazard note");
        await page.screenshot({ path: `${output}/${theme}-overview.png` });
      }
      await open.click();
      await page.locator(".record-page").getByRole("heading", { name: "Fictional review building" }).waitFor();
      assert.equal(await page.locator("#fixture-writes").textContent(), "0");
      console.log(`${width} ${theme}: find and open a saved preplan without a write`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
