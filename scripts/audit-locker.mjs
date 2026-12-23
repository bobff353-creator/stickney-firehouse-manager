import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const folder = "outputs/locker";
await mkdir(folder, { recursive: true });
const vite = await createServer({
  configFile: false,
  root: resolve("tests/fixtures"),
  publicDir: resolve("public"),
  plugins: [react()],
  cacheDir: resolve("node_modules/.vite-locker"),
  server: { host: "127.0.0.1", port: 0, fs: { allow: [process.cwd()] } },
  optimizeDeps: { entries: ["locker.html"] },
});
let browser;
try {
  await vite.listen();
  const url =
    "http://127.0.0.1:" + vite.httpServer.address().port + "/locker.html";
  browser = await chromium.launch();
  const failures = [];
  for (const width of [390, 820, 1388])
    for (const colorScheme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width, height: 860 },
        colorScheme,
        timezoneId: "America/Chicago",
      });
      page.setDefaultTimeout(13000);
      page.on("pageerror", (e) => failures.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") console.log(m.text().slice(0, 190));
      });
      const check = async (name) => {
        const overflow = await page.evaluate(() => [
          document.documentElement.scrollWidth - innerWidth, ...Array.from(document.querySelectorAll('.gearBody'),e=>e.scrollWidth-e.clientWidth),
          ...Array.from(
            document.querySelectorAll("dialog[open]"),
            (e) => e.scrollWidth - e.clientWidth,
          ),
        ]);
        if (overflow.some((x) => x > 2)) failures.push([width, name, overflow]);
        await page.screenshot({
          path: folder + "/" + width + colorScheme + name + ".png",
        });
      };
      const btn = (name) => page.getByRole("button", { name, exact: true });

      await page.goto(url);
      await btn("+ Add gear").click();
      await page.getByLabel("Gear type or custom name").fill("Turnout coat");
      await page.getByLabel("Asset tag").fill("TEST");
      await page.getByLabel("Last inspection").fill("2024-02-29");
      await page.getByText(/Next inspection .*2025-02-28/).waitFor();
      await check("Add");
      await btn("+ Add custom field").click();
      await page.getByLabel("Field name").fill("Liner");
      await page.getByLabel("Value",{exact:true}).fill("Example");
      await btn("Save gear").click();
      await page.getByText(/Save not confirmed/).waitFor();
      assert.equal(await page.getByLabel("Asset tag").inputValue(),"TEST");
      await btn("Save gear").click();
      await btn("Edit / log service").waitFor();
      await check("Locker");
      await btn("Edit / log service").click();
      await page.getByLabel("Last wash").fill("2026-01-31");
      await btn("Save gear").click();
      await btn("History (2)").click();
      await page.getByText(/Issued .*v2/).waitFor();
      await check("History");
      await btn("Back").click();
      await btn("Gear group reminders").click();
      assert.equal(await page.getByRole("switch",{checked:true}).count(),4);
      await page.getByRole("switch",{name:"Annual washing"}).click();
      await check("Reminders");
      await btn("Save department reminders").click();
      await btn("Gear group reminders").click();
      assert.equal(await page.getByRole("switch",{checked:true}).count(),3);
      await btn("Cancel").click();
      await page.goto(url+"?manager");
      await btn("+ Add gear").waitFor();
      assert.equal(await btn("Gear group reminders").count(),0);
      await page.close();
      console.log(width, colorScheme);
    }
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  await vite.close();
}
