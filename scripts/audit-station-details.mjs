import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
const server = await createServer({
  configFile: false,
  envFile: false,
  plugins: [react()],
  cacheDir: "node_modules/.vite-st-verify",
  server: {
    host: "127.0.0.1",
    port: 0,
    watch: { ignored: ["**/outputs/**", "**/.next/**"] },
  },
});
await server.listen();
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch();
try {
  for (const width of [722, 390, 820, 1388])
    for (const colorScheme of ["dark", "light"]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 722 ? 721 : 910 },
        colorScheme,
        serviceWorkers: "block",
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.setDefaultTimeout(7000);
      await page.route("**/*", (r) =>
        new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
      );
      const url =
        origin +
        "/tests/fixtures/board-feeds-audit.html?configuration&station&busy";
      await page.goto(url);
      const open = page.getByRole("button", {
        name: "Details & links",
        exact: true,
      });
      await open.click();
      const panel = page.locator("#station-details");
      const picker = panel.getByRole("combobox", { name: "View details" });
      await picker.waitFor();
      const values = await picker
        .locator("option")
        .evaluateAll((ns) => ns.map((n) => n.value));
      assert.equal(values.length, 10);
      for (const value of values) {
        await picker.selectOption(value);
        const visible = await panel.locator(".board-panel:visible").count();
        const excess = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        assert.equal(
          await page
            .locator(".st-live .st-warning:visible")
            .filter({ hasText: "Fixture Road" })
            .count(),
          1,
        );
        assert.equal(visible, 1, "panel " + value + " " + width);
        assert(excess <= 2, "overflow " + excess + " " + value + " " + width);
        assert.equal(await page.locator(".st-mast:visible").count(), 1);
        assert.equal(await page.locator(".board-header:visible").count(), 0);
      }
      await panel.getByRole("button", { name: "Close details" }).click();
      assert(!(await panel.isVisible()));
      assert(await open.evaluate((el) => el === document.activeElement));
      await page.goto(url + "&tv");
      await page.locator(".st-tv .st-mast").waitFor();
      assert(!(await open.isVisible()));
      assert(!(await panel.isVisible()));
      assert.deepEqual(errors, []);
      console.log(width, colorScheme, values.length, "PASS");
      await page.close();
    }
} finally {
  await browser.close();
  await server.close();
}
