// Run after starting Vite with tests/fixtures/inventory-review-vite.config.mjs --port 5298 --strictPort.
// The local fixture uses fictional data. Block external requests and require fixture markers before writing.
import { chromium } from "playwright";
import assert from "node:assert/strict";
(async () => {
  const browser = await chromium.launch();
  try {
    async function open(width, colorScheme) {
      const p = await browser.newPage({
        viewport: { width, height: 860 },
        colorScheme,
      });
      p.setDefaultTimeout(13000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.route("**/*", (r) =>
        r.request().url().startsWith("http://127.0.0.1:5298")
          ? r.continue()
          : r.abort(),
      );
      await p.goto(
        "http://127.0.0.1:5298/tests/fixtures/inventory-air-audit.html?view=setup",
      );
      const menu = p.getByRole("button", { name: /Air packs & bottles/i });
      await p.locator("#audit-writes").waitFor();
      await p.locator(".apparatus-admin-layout").waitFor();
      if (await menu.isVisible()) await menu.click();
      else {
        const sel = p.getByLabel("Setup section");
        await sel.selectOption({ label: "Air packs & bottles" });
      }
      await p.locator(".air-systems").waitFor();
      return { p, errors };
    }
    for (const width of [1440, 390, 820, 320])
      for (const scheme of ["light", "dark"]) {
        const { p, errors } = await open(width, scheme),
          root = p.locator(".air-systems");
        const selectRig = async (rig) =>
          root.locator(".air-rig-picker select").selectOption(rig);
        const button = (name) => root.getByRole("button", { name });
        const inspect = async (label) => {
          const result = await root.evaluate((e) => {
            const lum = (rgb) => {
              const v = rgb
                .match(/[\d.]+/g)
                .slice(0, 3)
                .map((n) => n / 255)
                .map((n) =>
                  n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4,
                );
              return v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722;
            };
            const issues = [];
            for (const node of e.querySelectorAll(
              "h2,h3,summary,label,p,span,strong,small,dt,dd,b,legend,button,select,a",
            )) {
              if (!node.getClientRects().length || !node.innerText.trim())
                continue;
              let parent = node;
              while (
                parent &&
                getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)"
              )
                parent = parent.parentElement;
              if (!parent) continue;
              let fg = lum(getComputedStyle(node).color),
                bg = lum(getComputedStyle(parent).backgroundColor);
              let ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
              if (ratio < 4.5)
                issues.push([
                  node.innerText.slice(0, 28),
                  ratio.toFixed(2),
                  node.className,
                ]);
            }
            return [
              document.documentElement.scrollWidth > innerWidth + 1,
              e.scrollWidth - e.clientWidth,
              issues,
            ];
          });
          assert.ok(
            !result[0] && result[1] <= 2 && !result[2].length,
            JSON.stringify({ width, scheme, label, result }),
          );
        };
        await inspect("start");
        await selectRig("fixture-engine");
        assert.equal(await root.locator(".air-record:visible").count(), 1);
        await root
          .getByText(/Customize weekly/)
          .first()
          .click();
        await root
          .locator(".scba-position-editor input:visible")
          .first()
          .fill("Driver draft");
        await inspect("expanded");
        await selectRig("fixture-ambulance");
        assert.match(
          await root.locator(".air-record:visible h3").first().innerText(),
          /Ambulance/,
        );
        await button(/Air bottles/).click();
        assert.match(await button(/Air bottles/).innerText(), /\(0\)/);
        await button(/Weekly checks/).click();
        await selectRig("fixture-engine");
        assert.equal(
          await root
            .locator(".scba-position-editor input:visible")
            .first()
            .inputValue(),
          "Driver draft",
        );
        await button(/Air packs/).click();
        await inspect("cards");
        await root.locator(".air-asset-card").first().click();
        await inspect("record");
        await button(/Edit record/).click();
        assert.equal(
          await root.getByLabel("Assigned rig").inputValue(),
          "fixture-engine",
        );
        await root.getByLabel("Assigned rig").selectOption("fixture-ambulance");
        assert.equal(
          await root.locator("[name=compartment_id]").inputValue(),
          "",
        );
        assert.equal(
          await root.locator("[name=compartment_id] option").count(),
          2,
        );
        await button("Cancel").first().click();
        await button(/Back to air packs/).click();
        await selectRig("fixture-ambulance");
        await button(/Air bottles/).click();
        await button(/Add pack or bottle to Preview Ambulance/).click();
        assert.equal(
          await root.getByLabel("Assigned rig").inputValue(),
          "fixture-ambulance",
        );
        assert.equal(
          await root.locator("[name=scba_asset_kind]").inputValue(),
          "bottle",
        );
        await inspect("add");
        assert.equal(
          await p.locator("#audit-writes").innerText(),
          "Test writes: 0",
        );
        if (width === 1440 && scheme === "light") {
          await root
            .locator("[name=compartment_id]")
            .selectOption("fixture-cab2");
          await root.locator("[name=asset_number]").fill("FICTIONAL-42");
          await root.locator("[name=name]").fill("Fixture bottle");
          await p.locator("#fail-save").check();
          await button(/Save & view/).click();
          await p
            .getByText(/Simulated save failure/)
            .first()
            .waitFor();
          assert.equal(
            await root.locator("[name=asset_number]").inputValue(),
            "FICTIONAL-42",
          );
          await button(/Save & view/).click();
          await root.getByText("ID FICTIONAL-42", { exact: true }).waitFor();
          assert.match(
            await root.locator(".air-note").first().innerText(),
            /Preview Ambulance.*Rear equipment cabinet/,
          );
        }
        assert.deepEqual(errors, []);
        console.log("OK", width, scheme);
        await p.close();
      }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
