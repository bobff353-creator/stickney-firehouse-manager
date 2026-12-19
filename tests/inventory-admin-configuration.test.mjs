import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const shell = await readFile(new URL("../app/inventory-live.tsx", import.meta.url), "utf8");
const operations = await readFile(new URL("../app/inventory-operations.tsx", import.meta.url), "utf8");
const layout = await readFile(new URL("../app/inventory/layout.tsx", import.meta.url), "utf8");
const portal = await readFile(new URL("../app/payroll-app.tsx", import.meta.url), "utf8");
const menu = await readFile(new URL("../app/portal-menu-items.ts", import.meta.url), "utf8");
const styles = await readFile(new URL("../app/inventory/inventory.css", import.meta.url), "utf8");
const adminStyles = await readFile(new URL("../app/inventory/apparatus-admin.css", import.meta.url), "utf8");
const adminNavigation = await readFile(new URL("../app/inventory-admin-navigation.tsx", import.meta.url), "utf8");

test("crew apparatus navigation is distinct from Live Operations without changing Inventory routes", () => {
  assert.match(layout, /Inventory & Apparatus Checks/);
  assert.match(shell, /Inventory &amp; Apparatus Checks/);
  assert.match(portal, /import \{ featuredNavItems, portalToolGroups, portalNavigationForPermissions \}/);
  assert.match(menu, /label: "Apparatus & checks", page: "Inventory"/);
  assert.match(shell, /canSetup.+Setup/);
});

test("admin configuration exposes vehicle, check, and equipment location controls", () => {
  for (const label of ["Apparatus & locations", "Checklists & schedules", "Equipment & kits", "Air packs & bottles", "Medication & stock", "Work orders", "Preventive maintenance", "Fleet settings"]) {
    assert.ok(adminNavigation.includes(label), label);
  }
  assert.match(shell, /<label>VIN \(optional\)<input name="vin"/);
  assert.match(shell, /\+ Add apparatus/);
  assert.match(operations, /\+ Add supply location/);
  assert.match(operations, /Check schedules/);
  assert.match(operations, /Read-only member checklist preview/);
  assert.match(operations, /Apparatus and compartment/);
  assert.match(operations, /Include on these checklists/);
});

test("administrator setup avoids a single scroll-of-death workspace", () => {
  assert.match(shell, /const \[setupWorkspace, setSetupWorkspace\]/);
  assert.match(shell, /setupWorkspace === "apparatus" &&/);
  assert.match(shell, /setupWorkspace !== "apparatus" &&/);
  assert.match(shell, /key=\{setupWorkspace \+ setupCompartment\}/);
  assert.match(shell, /const \[builderStep, setBuilderStep\]/);
  assert.match(shell, /className="builder-section-nav"/);
  assert.match(shell, /hidden=\{builderStep !== "identity"\}/);
  assert.match(shell, /hidden=\{builderStep !== "compartments"\}/);
  assert.match(shell, /hidden=\{builderStep !== "photos"\}/);
  assert.match(shell, /hidden=\{builderStep !== "hotspots"\}/);
  assert.match(adminStyles, /\.apparatus-admin-layout/);
  assert.match(styles, /\.builder-section\[hidden\]\{display:none!important\}/);
});

test("crew landing page exposes a short operational workflow", () => {
  assert.match(operations, /Choose a rig/);
  assert.match(operations, /Due checks/);
  assert.match(operations, /Unfinished checks/);
  assert.match(shell, /canCheck \|\| canManageRepairs \? "Report a problem"/);
  assert.match(shell, /\["reports", "Reports"\]/);
});

test("equipment directory opens a safe summary before administrator editing", () => {
  assert.match(operations, /Selected equipment record/);
  assert.match(operations, /Assigned vehicle/);
  assert.match(operations, /Exact location/);
  assert.match(operations, /Edit complete asset record/);
  assert.match(operations, /canSetup \? <button className="ops-primary"/);
});
