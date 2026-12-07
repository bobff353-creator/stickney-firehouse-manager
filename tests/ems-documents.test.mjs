import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("EMS is a permission-gated Documents page for administrators and employees", async () => {
  const [portal, menu, pdf, component] = await Promise.all([
    readFile(new URL("../app/payroll-app.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/portal-menu-items.ts", import.meta.url), "utf8"),
    readFile(new URL("../public/ems/stickney-refusal-of-medical-advice.pdf", import.meta.url)),
    readFile(new URL("../app/ems-documents.tsx", import.meta.url), "utf8"),
  ]);
  const app = portal + component;
  assert.match(menu, /label: "Documents"[\s\S]*label: "EMS", page: "EMS"/);
  assert.match(app, /portalNavigationForPermissions\(permissions, canTestMember\)/);
  assert.match(app, /portalToolGroups\(visibleNav\)/);
  assert.match(app, /PortalToolDirectory groups=\{toolGroups\}/);
  assert.match(menu, /EMS: "documents\.view"/);
  assert.match(app, /activeNav === "EMS"/);
  assert.match(component, /const canSetup=canAdd&&!readOnly/);
  assert.match(component, /setupOpen&&canSetup&&deleted.length>0/);
  assert.match(app, /Refusal of Medical Advice/);
  assert.match(app, /href="\/ems\/stickney-refusal-of-medical-advice\.pdf"/);
  assert.doesNotMatch(app, /No EMS documents have been added yet\./);
  assert.doesNotMatch(app, /Important Documents/);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 20_000);
});
