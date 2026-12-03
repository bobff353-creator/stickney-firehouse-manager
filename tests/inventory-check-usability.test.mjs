import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const operations = await readFile(new URL("../app/inventory-operations.tsx", import.meta.url), "utf8");
const reports = await readFile(new URL("../app/inventory-reports.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/operations/route.ts", import.meta.url), "utf8");
const styles = await readFile(new URL("../app/inventory/inventory.css", import.meta.url), "utf8");
const usabilityStyles = await readFile(new URL("../app/inventory/usability.css", import.meta.url), "utf8");

test("starting or resuming a check clears the prior submission notice", () => {
  assert.match(operations, /if \(payload.action === "start_check"\) \{\s*setSelectedCheckId\(result.checkId!\);\s*setSubmittedCheck\(false\)/);
  assert.match(operations, /if \(inProgress\) \{\s*setSubmittedCheck\(false\);\s*setMessage\(""\)/);
  assert.match(operations, /setSelectedCheckId\(result.checkId\);\s*setSubmittedCheck\(false\)/);
  assert.match(operations, /record_scba_entry: "Air-pack entry saved/);
});

test("opening a report moves it into view and gives it keyboard focus", () => {
  assert.match(reports, /reportDetailRef.current\?\.scrollIntoView\(\{ block: 'start', behavior: 'auto' \}\)/);
  assert.match(reports, /reportDetailRef.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(reports, /ref=\{reportDetailRef\} tabIndex=\{-1\} aria-label="Selected check report"/);
});

test("due-date navigation targets the schedule editor after it renders", () => {
  assert.match(operations, /task === "schedules" \? scheduleEditorRef.current : builderTopRef.current/);
  assert.match(operations, /ref=\{scheduleEditorRef\} className="ops-card inspection-scheduler-card"/);
});

test("active checks are grouped, searchable, filterable, and show progress", () => {
  assert.match(operations, /check-progress-summary/);
  assert.match(operations, /Find an item/);
  assert.match(operations, /All locations/);
  assert.match(operations, /groupedActiveItems\.map/);
  assert.match(operations, /check-location-group/);
  assert.match(operations, /No items match these filters/);
});

test("individual item results update locally instead of reloading the dashboard", () => {
  const helper = operations.slice(
    operations.indexOf("async function recordCheckItems"),
    operations.indexOf("async function uploadEvidence"),
  );
  assert.match(helper, /setData\(\(current\)/);
  assert.match(helper, /savedById/);
  assert.doesNotMatch(helper, /await load\(/);
  assert.match(operations, /recordCheckItems\(`item-/);
  assert.match(operations, /recordCheckItems\("deficiency"/);
});

test("bulk location review keeps numeric readings separate and requires individual decisions", async () => {
  const bulk = await readFile(new URL("../app/inventory-bulk-review.tsx", import.meta.url), "utf8");
  assert.match(operations, /pendingStandardItems = items.filter\(\(item\) => value\(item, "result"\) === "pending" && visibleCheckItemIds.has\(value\(item, "id"\)\) && !item.drug_schema && !item.meter_template && !isNumericReadingItem\(item\) && !isFluidLevelItem\(item\)\)/);
  assert.match(operations, /Review results for this location/);
  assert.match(bulk, /result:''/);
  assert.match(bulk, /Nothing starts as passed/);
  assert.match(bulk, /bulkDecisionReady\(d\)/);
  assert.match(bulk, /Save reviewed items \/ retry unconfirmed/);
  assert.match(operations, /action:'record_check_item',checkItemId:d.id,result:d.result,notes:d.notes/);
  assert.match(route, /\(mileage\|odometer\)/);
  assert.match(route, /if \(action === "bulk_record_check_items"\) \{\s*return privateJson\(\{ error: "[^"]*confirm each item separately\." \}, 409\)/);
});

test("check controls remain touch-friendly on phones", () => {
  assert.match(usabilityStyles, /@media \(max-width:820px\)/);
  assert.match(usabilityStyles, /\.inventory-app-shell \.inventory-ops \.check-row \{ display:grid!important; \}/);
  assert.match(usabilityStyles, /\.inventory-app-shell\.inventory-portal-refresh \.inventory-ops \.check-row\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(usabilityStyles, /\.check-actions button\s*\{\s*width:100%; min-width:0; min-height:48px/);
  assert.match(styles, /\.check-actions button\{min-height:40px/);
  assert.match(styles, /@media\(max-width:820px\)\{\.check-worklist-tools\{grid-template-columns:1fr/);
  assert.match(styles, /\.check-actions button\{min-height:50px/);
  assert.match(styles, /\.check-completion-bar\{bottom:74px/);
});

test("repair recipient selection stays compact and searchable", () => {
  assert.match(operations, /function EmployeeNotifyPicker/);
  assert.match(operations, /Search by name or rank/);
  assert.match(operations, /Select matching/);
  assert.match(operations, /No employees selected/);
  assert.match(operations, /employee-notify-selected/);
  assert.match(styles, /\.employee-notify-roster\{[^}]*max-height:240px[^}]*overflow-y:auto/);
  assert.match(styles, /@media\(max-width:680px\)\{\.employee-notify-tools,\.employee-notify-roster\{grid-template-columns:1fr/);
});
