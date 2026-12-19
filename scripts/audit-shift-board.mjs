import { chromium } from "playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const folder = "outputs/board";
await mkdir(folder, { recursive: true });
const vite = await createServer({
  configFile: false,
  root: resolve("tests/fixtures"),
  publicDir: resolve("public"),
  plugins: [react()],
  cacheDir: resolve("node_modules/.vite-shift-board"),
  server: { host: "127.0.0.1", port: 0, fs: { allow: [process.cwd()] } },
  optimizeDeps: { entries: ["shift-board.html"] },
});
let browser;
try {
  await vite.listen();
  const url =
    "http://127.0.0.1:" + vite.httpServer.address().port + "/shift-board.html";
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
          document.documentElement.scrollWidth - innerWidth,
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
      await btn("Plan this month").waitFor();
      const patch = page.locator(".scheduleApp .brand img");
      await patch.evaluate((img) => img.decode());
      const box = await patch.boundingBox();
      assert.ok(box && box.width === box.height && box.width >= 36);
      assert.equal(await btn("Daily Log & Live Ops").count(), 0);
      await check("dashboard");
      await btn("Plan this month").click();
      await btn("Preview schedule").waitFor();
      await check("plan");
      await btn("Close").click();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      assert.equal(await btn("Handoff").count(), 0);
      await btn("Shift board").click();
      await btn("Add position").waitFor();
      await check("board");
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await btn("Setup").click();
      await btn("Shift Builder").click();
      assert.equal(await btn("Recurring crews").count(), 0);
      const assignments = page.getByText(/^Recurring assignments \(/);
      await assignments.focus();
      await page.keyboard.press("Enter");
      await page.getByText("No recurring assignments.", { exact: true }).waitFor();
      await btn("Add recurring assignment").click();
      await page.getByRole("dialog").getByText("Qualified member").first().waitFor();
      await btn("Close").click();
      await btn("Month setup").click();
      await btn("0 recurring assignments").click();
      await btn("Add recurring assignment").waitFor();
      await page.goto(url + "?adminTask=roster&withCrew");
      await btn("Add recurring assignment").waitFor();
      await check("shiftBuilder");
      await page.getByRole("button", { name: /Example Crew 0 .*Gold 2/ }).click();
      await btn("Stop repeating").waitFor();
      await btn("Close").click();
      await assignments.click();
      await page.getByRole("button", { name: /^Gold 2/ }).click();
      assert.equal(await page.getByLabel("Worker 1 member").inputValue(), "test0");
      await btn("Close").click();
      await btn("Reminders").click();
      await btn("Require push for all members").waitFor();
      await check("pushPolicy");
      const alerts = page.getByRole("button", { name: /My request alerts/ });
      const allNew = page.getByRole("checkbox", {
        name: "All new requests · Push",
      });
      const giveaway = page.getByRole("switch", {
        name: "Shift giveaway · Push",
      });
      const urgent = page.getByRole("switch", {
        name: "Any activity within 12 hours · Text",
      });
      await alerts.click();
      await allNew.click();
      assert.ok(await giveaway.isChecked());
      await giveaway.click();
      await check("requestAlerts");
      await urgent.click();
      await check("requestSoon");
      await btn("Save alerts").click();
      await page.getByText("Your alert settings were saved.").waitFor();
      await btn("Done").click();
      await alerts.click();
      await urgent.waitFor();
      assert.ok(await urgent.isChecked());
      assert.ok(!(await giveaway.isChecked()));
      await btn("Done").click();
      await btn("Require push for all members").click();
      await btn("Save changes").click();
      await btn("Let members choose").waitFor();
      await page.goto(url + "?member&required&adminTask=roster");
      await btn("Submit availability").waitFor();
      assert.equal(await btn("Shift Builder").count(), 0);
      assert.equal(await btn("Add recurring assignment").count(), 0);
      await btn("Reminders").click();
      await btn("Edit reminder preferences").click();
      const requiredPush = page.getByRole("checkbox", {
        name: /Receive push notifications/,
      });
      assert.ok(await requiredPush.isDisabled());
      assert.ok(await requiredPush.isChecked());
      assert.ok(
        await page
          .getByRole("checkbox", { name: /Receive text message alerts/ })
          .isEnabled(),
      );
      await check("lockedPush");
      await page.goto(url + "?member");
      await btn("Submit availability").waitFor();
      assert.equal(await btn("Plan this month").count(), 0);
      assert.equal(await alerts.count(), 0);
      await check("member");
      await btn("Shift calendar").click();
      await check("member-calendar");
      await page.goto(url + "?member");
      await btn("Trades & giveaways").click();
      const shift = page.getByLabel("Your shift to trade");
      await shift.selectOption("seat1800");
      const recipient = page.getByLabel("Offer to");
      await recipient.selectOption("test2");
      await page.getByLabel("Return shift").selectOption("seat1802");
      await check("trade");
      await btn("Review changes").click();
      await page
        .getByText(/Ask Example Crew 2 in Requests/)
        .first()
        .waitFor();
      await page.goto(url + "?member");
      await btn("Submit availability").waitFor();
      await btn("Submit availability").click();
      await btn("Add availability").first().click();
      await btn("Review changes").waitFor();
      await check("availability");
      await page.close();
      console.log(width, colorScheme);
    }
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  await vite.close();
}
