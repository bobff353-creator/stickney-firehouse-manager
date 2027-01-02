import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { reloadPortal } from "../app/portal-reload.ts";

const require = createRequire(import.meta.url);

function loadComponent(path, mocks = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } });
  const target = { exports: {} };
  const resolve = name => name.startsWith(".") ? mocks[name] ?? {} : require(name);
  new Function("require", "module", "exports", outputText)(resolve, target, target.exports);
  return target.exports;
}

test("session changes and recovery return to the same origin without carrying the old route", t => {
  const origin = "https://fixture.invalid:8181";
  const destinations = [];
  globalThis.window = { location: { origin, href: origin + "/accept-invite?code=fixture#old", assign: url => destinations.push(url) } };
  t.after(() => { delete globalThis.window; });
  reloadPortal();
  reloadPortal("portal");
  reloadPortal("field-preplans");
  assert.deepEqual(destinations, [origin + "/", origin + "/?display=portal", origin + "/?display=portal&page=field-preplans"]);
});

test("preplan images keep private API and local preview URLs, alt text and loading behavior", () => {
  const { default: PreplanImage } = loadComponent("../app/arrival/ui/preplan-image.tsx");
  for (const [src, loading] of [
    ["/api/arrival/files/example", "lazy"],
    ["/api/arrival/observations/example/photo", "lazy"],
    ["/api/arrival/map/street-view?location=Example%20Street", undefined],
    ["blob:https://fixture.invalid/example", undefined],
  ]) {
    const html = renderToStaticMarkup(createElement(PreplanImage, { src, loading, width: 640, height: 400, alt: "Front of building" }));
    assert.ok(html.includes('src="' + src + '"'));
    assert.ok(html.includes('loading="' + (loading ?? "eager") + '"'));
    assert.match(html, /alt="Front of building"/);
    assert.doesNotMatch(html, /_next\/image|srcSet=/i);
  }
});

test("historical overtime controls still render independently of the live scheduler menus", () => {
  const { OvertimeScreen } = loadComponent("../app/station-scheduler.tsx", { "./schedule-time": { scheduleTimeBlocks: [] } });
  const rules = { priorityOrder: ["leastOT"], recentDays: 3, maxConsecutive: 2 };
  const data = {
    otTiming: { awardDaysOut: 7, completeByDaysOut: 2 }, otSettings: { voluntary: rules, mandatory: rules },
    roles: ["Officer"], slots: [], otStandings: { Officer: { voluntary: ["fixture"], mandatory: [] } },
  };
  const html = renderToStaticMarkup(createElement(OvertimeScreen, {
    data, act: () => assert.fail("Rendering must not save"), busy: false, employeeName: () => "Test member",
  }));
  for (const label of ["Voluntary rules", "Mandatory rules", "Least overtime worked", "Build call list", "Test member"]) {
    assert.ok(html.includes(label), label);
  }
});
