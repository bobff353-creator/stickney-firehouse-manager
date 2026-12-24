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
      const tiles = await page.locator(".deskMetric").evaluateAll((items) =>
        items.map((t) => t.getBoundingClientRect().top));
      assert.equal(tiles.length, 5);
      if (width >= 1000) assert.equal(new Set(tiles).size, 1);
      await page.getByRole("button", { name: /Off Acknowledgment/ }).click();
      await btn("Edit message").waitFor();
      await page.goto(url + "?withAck");
      await page.getByRole("button", { name: /49 Acknowledgment/ }).click();
      assert.equal(await page.getByText("Waiting", { exact: true }).count(), 49);
      await page.goto(url);
      await btn("Plan this month").click();
      await btn("Preview schedule").waitFor();
      await check("plan");
      await btn("Close").click();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      assert.equal(await btn("Handoff").count(), 0);
      await btn("Shift board").click();
      await btn("Add position").waitFor();
      await check("board");
      await btn("Next").click();
      const nightOfficer = page.locator("button.position").filter({ hasText: /Officer\/AO.*Example Crew 8.*18:00/ });
      await nightOfficer.click();
      const remove = btn("Remove from this shift");
      await remove.waitFor();
      await check("removeOneShift");
      const rig = page.getByPlaceholder("Type or pick a rig");
      await rig.fill("Engine");
      assert.equal(await remove.isEnabled(), false);
      await rig.fill("");
      await remove.click();
      await btn("Save draft").waitFor();
      await page.getByText(/Example Crew 8 → Open/).waitFor();
      await check("reviewOneShift");
      await btn("Back").click();
      await remove.click();
      await btn("Save draft").click();
      await page.getByText(/Draft saved/).first().waitFor();
      assert.equal(await nightOfficer.count(), 0);
      await page.locator("button.position").filter({ hasText: /Officer\/AO.*Fill opening.*18:00/ }).click();
      await page.getByText("Suggested replacements").waitFor();
      assert.equal(await remove.count(), 0);
      await btn("Close").click();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await page.goto(url + "?endedSeat");
      await btn("Plan this month").waitFor();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await btn("Setup").click();
      await page.getByRole("button", {name: /^Conflicts \(/}).click();
      await page.getByRole("textbox", {name: "Through", exact: true}).fill("2100-12-31");
      await btn("Review seats to reopen").scrollIntoViewIfNeeded();
      await check("endedSeats");
      await btn("Review seats to reopen").click();
      await btn("Save draft").waitFor();
      await check("endedPreview");
      await btn("Back").click();
      await btn("Review seats to reopen").click();
      await btn("Save draft").click();
      await page.getByText(/Draft saved/).first().waitFor();
      assert.equal(await btn("Review seats to reopen").count(), 0);
      await page.goto(url + "?withEndDates");
      await btn("Plan this month").waitFor();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await btn("Schedule roster").click();
      await page.getByText("48 active members").waitFor();
      const search = page.getByRole("textbox", { name: "Search crew" });
      await search.fill("Example Crew 48");
      await page.getByText("No matching members.").waitFor();
      await search.fill("Example Crew 49");
      await page.getByText("No matching members.").waitFor();
      await search.fill("");
      await check("scheduleRoster");
      await page.getByText("Manage last working days").click();
      await page.getByRole("button", { name: /Example Crew 49/ }).click();
      await page.getByText("Last working day (optional)").waitFor();
      await btn("Close").click();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await btn("Setup").click();
      await btn("Opening options").click();
      const interested = page.getByRole("switch", { name: "Interested" });
      await interested.click();
      await btn("Save changes").click();
      await page.getByRole("switch", { name: "Interested", checked: false }).waitFor();
      await page.getByRole("switch", { name: "Add to my availability" }).scrollIntoViewIfNeeded();
      await check("openingOptions");
      await btn("Smart trades & giveaways").click();
      const smartTrade = page.getByRole("switch", { name: "Smart Trade" });
      const smartGiveaway = page.getByRole("switch", { name: "Smart Giveaway" });
      assert.ok(!(await smartTrade.isChecked()) && !(await smartGiveaway.isChecked()));
      await smartTrade.click();
      await btn("Back").click();
      assert.ok(!(await smartTrade.isChecked()));
      await smartGiveaway.click();
      await btn("Save changes").click();
      await page.getByRole("switch", { name: "Smart Giveaway", checked: true }).waitFor();
      assert.ok(!(await smartTrade.isChecked()));
      await smartTrade.scrollIntoViewIfNeeded();
      await check("smartOffers");
      await smartGiveaway.click();
      await btn("Save changes").click();
      await page.getByRole("switch", { name: "Smart Giveaway", checked: false }).waitFor();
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
      const requestSettings = page.getByRole("button", { name: /^Shift requests/ });
      await requestSettings.click();
      await btn("Add due date · Monthly on the 15th").click();
      const block = page.getByLabel("Block late requests");
      const firstDue = page.getByLabel("First due date");
      const start = page.getByLabel("Start date", { exact:true });
      const end = page.getByLabel("End date", { exact:true });
      assert.ok((await firstDue.inputValue()).endsWith("-15"));
      assert.equal(await start.count(), 0);
      await block.check();
      await start.fill("2030-04-03");
      await end.fill("2030-04-18");
      await firstDue.fill("2030-03-15");
      await check("requestDates");
      await btn("Add another due date").click();
      await page.getByRole("combobox", { name: "Repeat", exact: true }).last().selectOption("fortnight");
      await btn("Review reminder").click();
      await page.getByText(/Shift start dates 2030-04-03 through 2030-04-18/).waitFor();
      await btn("Back").click();
      assert.equal(await start.inputValue(), "2030-04-03");
      await btn("Review reminder").click();
      await btn("Save changes").click();
      await requestSettings.click();
      assert.equal(await end.inputValue(), "2030-04-18");
      assert.equal(await page.getByRole("combobox", { name: "Repeat", exact: true }).last().inputValue(),"fortnight");
      await block.first().uncheck();
      assert.equal(await start.count(), 0);
      await btn("Review reminder").click();
      await btn("Save changes").click();
      await btn("Admin").click();
      await page.getByText("Shift requests due · Central").waitFor();
      await check("memberDueDates");
      await btn("Member").click();
      if (await btn("Navigation").isVisible()) await btn("Navigation").click();
      await btn("Setup").click();
      await btn("Reminders").click();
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
      const immediate = name => page.getByRole("switch", { name, exact: true });
      await immediate("Immediate shift alerts").click();
      await btn("Save changes").click();
      await immediate("Giveaway denied").waitFor();
      assert.ok(await immediate("Keep public giveaways open").isChecked());
      await check("immediate");
      await immediate("Trade invitation").click();
      await btn("Save changes").click();
      await page.getByRole("dialog").waitFor({state:"hidden"});
      assert.ok(!await immediate("Trade invitation").isChecked());
      assert.ok(await immediate("Trade approved").isChecked());
      assert.ok(await immediate("Trade denied").isChecked());
      assert.ok(await immediate("Giveaway accepted · awaiting approval").isChecked());
      assert.ok(await immediate("Awarded to someone else").isChecked());
      await alerts.click();
      assert.equal(await giveaway.count(), 0);
      await btn("Done").click();
      await page.goto(url + "?member&openingChoices");
      await btn("Open shifts").click();
      const opening = page.locator("button.personalRow.vacant").first();
      await opening.click();
      const requestType = page.getByRole("combobox", { name: "Request type" });
      assert.deepEqual(await requestType.locator("option").allTextContents(), ["Pickup", "Add to my availability"]);
      await requestType.selectOption({ label: "Add to my availability" });
      await check("addAvailability");
      await btn("Review availability").click();
      await page.getByRole("dialog").getByText(/Add availability 06:00.*12:00/).waitFor();
      await btn("Back").click();
      assert.equal(await requestType.inputValue(), "Availability");
      await btn("Review availability").click();
      await btn("Save changes").click();
      await opening.click();
      await requestType.selectOption("Availability");
      await btn("Review availability").click();
      await page.getByText(/already available for these hours/).first().waitFor();
      await page.goto(url + "?member&smartOffer&adminTask=myRequests");
      await btn("Accept").waitFor();
      await page.goto(url + "?member&smartOffer");
      await page.getByText(/Shift alerts .*offered a shift/).first().click();
      await check("shiftInbox");
      await page.getByRole("button", { name: /offered a shift/ }).click();
      await page.locator(".offerMoves small").filter({ hasText: /Your position .*FF\/Attendant/ }).waitFor();
      await check("smartPositions");
      await btn("Accept").click();
      await page.getByRole("dialog").getByText(/Proposed .*Officer\/AO/).waitFor();
      await btn("Save changes").click();
      await page.getByText(/Waiting for review/).waitFor();
      assert.equal(await page.getByText(/Shift alerts .*offered a shift/).count(), 0);
      await page.goto(url + "?member&closedRange");
      await btn("Open shifts").click();
      const closedRow = page.getByRole("button", { name: /Requests closed/ });
      await closedRow.first().waitFor();
      assert.equal(await closedRow.count(), 3);
      assert.ok(await closedRow.first().isDisabled());
      assert.ok(await page.locator("button.personalRow.vacant:enabled").first().isEnabled());
      await check("requestCutoff");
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
      await page.goto(url + "?member&calendarDay");
      await btn("Shift calendar").click();
      await btn("Next").click();
      const cells = page.locator(".calendar > button");
      const fourth = cells.nth(3);
      const details = page.locator(".calendarDay");
      assert.match(await fourth.innerText(), /2 shifts/);
      await fourth.click();
      assert.equal(await fourth.getAttribute("aria-expanded"), "true");
      assert.equal(await details.locator(".position").count(), 2);
      assert.ok(await details.evaluate((el) => {
        const grid = el.parentElement.getBoundingClientRect();
        const selected = el.parentElement.querySelector('[aria-expanded="true"]').getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.top - selected.bottom) < 2 && rect.width >= grid.width - 3;
      }));
      await check("expandedDay");
      await details.getByRole("button", {name:/Available.*All day/}).click();
      await page.getByRole("dialog").getByText(/available.*All day/).first().waitFor();
      await btn("Close").click();
      await page.getByLabel("Show entire crew").check();
      assert.equal(await details.locator(".position").count(), 4);
      assert.equal(await details.locator(".crewRead").count(), 1);
      await check("expandedCrew");
      await fourth.click();
      assert.equal(await details.count(), 0);
      await page.getByLabel("Show entire crew").uncheck();
      await cells.first().press("Enter");
      await details.getByText("No personal shifts starting this day.").waitFor();
      await cells.last().click();
      assert.equal(await details.count(), 1);
      assert.ok(await details.evaluate((el) => !el.nextElementSibling));
      await btn("Close day").click();
      assert.ok(await cells.last().evaluate((el) => el === document.activeElement));
      await fourth.click();
      await btn("Previous").click();
      assert.equal(await details.count(), 0);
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
