"use client";
import { useState, useRef } from "react";
import {
  crewMatches,
  type CrewWorkspace,
  type CrewRoute,
  type CrewGroup,
} from "./crew-groups-model";
import { useUnsavedWork } from "./use-unsaved-work";

function key(i: CrewRoute) {
  return i.kind + i.id;
}
function describe(data: CrewWorkspace, i: CrewRoute) {
  const owners = data.groups.filter(
    (g) => crewMatches(g, [i.topic]) && (g.active || i.owner === g.id),
  );
  const flags: string[] = [];
  if (!owners.length) flags.push("No active group");
  if (owners.length > 1) flags.push("Multiple groups");
  for (const g of owners) {
    if (!g.active) flags.push("Group paused");
    if (!data.employees.some((e) => g.members.includes(e.id)))
      flags.push("No current members");
    if (!g.events.includes("deficiency")) flags.push("Deficiency alerts off");
    if (!g.events.includes("repair")) flags.push("Repair alerts off");
  }
  return { item: i, owners, warning: [...new Set(flags)].join(" · ") };
}
export function inventoryCoverage(data: CrewWorkspace) {
  const rows = (data.routes || []).map((i) => describe(data, i));
  return { rows, review: rows.filter((r) => r.warning).length };
}
export default function InventoryAssignments({
  data,
  coverage,
  disabled,
  busy,
  save,
  edit,
  error,
}: {
  data: CrewWorkspace;
  coverage: ReturnType<typeof inventoryCoverage>;
  disabled: boolean;
  busy: boolean;
  save: (body: object) => Promise<boolean>;
  edit: (g: CrewGroup) => void;
  error: string;
}) {
  const [query, setQuery] = useState(""),
    [rig, setRig] = useState(""),
    [filter, setFilter] = useState(""),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<CrewRoute[]>([]),
    [target, setTarget] = useState(""),
    [review, setReview] = useState(false);
  const request = useRef("");
  useUnsavedWork(selected.length > 0, busy && selected.length > 0);
  const { rows, review: attention } = coverage;
  const chosen = data.groups.find((g) => g.id === target);
  const selectedIds = new Set(selected.map(key));
  const rigs = [
    ...new Set(rows.map((r) => r.item.apparatus || "Unlisted")),
  ].sort();
  const search = query
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const matches = rows.filter(
    ({ item: i, owners, warning }) =>
      (!rig || (i.apparatus || "Unlisted") === rig) &&
      (!filter ||
        (filter === "attention" && warning) ||
        (filter === "manual" && i.owner) ||
        (filter === "issues" && i.issues > 0) ||
        owners.some((g) => g.id === filter)) &&
      [
        i.name,
        i.location,
        i.identifier,
        i.apparatus,
        i.id,
        ...(i.checks || []),
      ].some((t) =>
        t
          ?.toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .includes(search),
      ),
  );
  const pages = Math.max(1, Math.ceil(matches.length / 25)),
    current = Math.min(page, pages - 1);
  const visible = review
    ? rows.filter((r) => selectedIds.has(key(r.item)))
    : matches.slice(current * 25, current * 25 + 25);
  const add = (items: CrewRoute[]) => {
    request.current = "";
    setSelected([
      ...selected,
      ...items.filter((i) => !selectedIds.has(key(i))),
    ]);
  };
  const reset = () => {
    request.current = "";
    setSelected([]);
    setReview(false);
    setTarget("");
  };
  const batch = matches.length <= 200 ? matches : visible;
  const extra = batch.filter((r) => !selectedIds.has(key(r.item)));
  const canEdit = data.canSetupInventory && !disabled;
  if (!data.routes)
    return (
      <p role="alert">
        Inventory assignments are unavailable. Refresh to try again.
      </p>
    );
  return (
    <section className="cg-assign" aria-label="Inventory assignments">
      <h3>{review ? "Confirm assignment" : "Inventory assignments"}</h3>
      {!review && (
        <>
          <p>
            {rows.length.toLocaleString()} active items · {attention} need
            review · {rows.filter((r) => r.item.owner).length} assigned by hand
          </p>
          <details className="cg-rules">
            <summary>How automatic assignments work</summary>
            <p>
              Radios go to Radios. SCBA, air packs and RIT bags go to Airpacks.
              Vehicle checks go to Vehicle maintenance. Drug checks, medical
              supplies and items in medical compartments go to EMS. Remaining
              items go to Tool maintenance. Assign any item directly to change
              its group, including Gear.
            </p>
            <p>
              Group members see matching work. Alerts depend on group settings,
              employee preferences and device setup.
            </p>
          </details>
          {!data.canSetupInventory && (
            <p className="cg-callout">
              Inventory setup permission is required to change assignments.
            </p>
          )}
          <div className="cg-route-filters">
            <label>
              Find an item
              <input
                type="search"
                placeholder="Name, location, ID or check"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            <label>
              Apparatus
              <select
                value={rig}
                onChange={(e) => {
                  setRig(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All apparatus</option>
                {rigs.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <label>
              Group or status
              <select
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All items</option>
                <option value="attention">Needs review ({attention})</option>
                <option value="issues">Open deficiencies</option>
                <option value="manual">Assigned by hand</option>
                {data.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({rows.filter((r) => r.owners.includes(g)).length})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="cg-row">
            <strong>{matches.length} matching</strong>
            {data.canSetupInventory && (
              <button
                className="cg-secondary"
                disabled={
                  !canEdit ||
                  !extra.length ||
                  extra.length + selected.length > 200
                }
                onClick={() => add(batch.map((r) => r.item))}
              >
                {matches.length <= 200
                  ? "Select all matching"
                  : "Select this page"}
              </button>
            )}
            <button
              className="cg-secondary"
              onClick={() => {
                setQuery("");
                setFilter("");
                setRig("");
                setPage(0);
              }}
            >
              Clear filters
            </button>
          </div>
        </>
      )}
      {selected.length > 0 && (
        <div className="cg-batch">
          {review ? (
            <>
              <p>
                <b>
                  {selected.length} selected →{" "}
                  {chosen?.name || "Automatic rules"}
                </b>
              </p>
              <p>
                Review every selected item below. This changes access to open
                work and future alerts. Earlier reports and employee assignments
                are preserved.
              </p>
              {chosen && (
                <p>
                  {chosen.members.length}{" "}
                  {chosen.members.length === 1 ? "member" : "members"} ·
                  Deficiency alerts{" "}
                  {chosen.events.includes("deficiency") ? "on" : "off"} · Repair
                  alerts {chosen.events.includes("repair") ? "on" : "off"}
                </p>
              )}
              {chosen &&
                !data.employees.some(
                  (e) => chosen.members.includes(e.id) && e.eligible !== false,
                ) && (
                  <p className="cg-callout">
                    No eligible alert recipients. Check group members and
                    account access.
                  </p>
                )}
              {error && (
                <p role="alert" className="cg-error">
                  {error}
                </p>
              )}
              <div className="cg-row">
                <button
                  className="cg-secondary"
                  disabled={busy}
                  onClick={() => setReview(false)}
                >
                  Back to selection
                </button>
                <button
                  disabled={!canEdit || (!chosen && target !== "auto")}
                  onClick={async () => {
                    if (!request.current) request.current = crypto.randomUUID();
                    if (
                      await save({
                        action: "assign",
                        requestId: request.current,
                        groupId: chosen?.id ?? null,
                        groupVersion: chosen?.version ?? null,
                        items: selected.map(({ kind, id, version }) => ({
                          kind,
                          id,
                          version,
                        })),
                      })
                    )
                      reset();
                  }}
                >
                  {busy ? "Saving…" : "Confirm and save"}
                </button>
              </div>
            </>
          ) : (
            <>
              <label>
                Assign {selected.length} selected across all pages (up to 200)
                <select
                  disabled={!canEdit}
                  value={target}
                  onChange={(e) => {
                    request.current = "";
                    setTarget(e.target.value);
                  }}
                >
                  <option value="">Choose a group</option>
                  {data.groups
                    .filter((g) => g.active)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.members.length}{" "}
                        {g.members.length === 1 ? "member" : "members"}
                      </option>
                    ))}
                  <option value="auto">Restore automatic rules</option>
                </select>
              </label>
              <div className="cg-row">
                <button
                  className="cg-secondary"
                  disabled={busy}
                  onClick={reset}
                >
                  Clear selection
                </button>
                <button
                  disabled={!target || !canEdit}
                  onClick={() => setReview(true)}
                >
                  Review selection
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="cg-route-list">
        {visible.map(({ item: i, owners, warning }) => (
          <div key={key(i)} className="cg-route">
            <label className="cg-check">
              {!review && data.canSetupInventory && (
                <input
                  type="checkbox"
                  disabled={
                    !canEdit ||
                    (selected.length >= 200 && !selectedIds.has(key(i)))
                  }
                  checked={selectedIds.has(key(i))}
                  onChange={(e) => {
                    request.current = "";
                    if (e.target.checked) add([i]);
                    else setSelected(selected.filter((x) => key(x) !== key(i)));
                  }}
                />
              )}
              <span>
                <b>{i.name}</b>
                <small>
                  {[
                    i.apparatus,
                    i.location,
                    i.identifier || "ID " + i.id.slice(-8),
                    ...(i.checks || []),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {i.issues > 0 && (
                  <small>
                    {i.issues} open{" "}
                    {i.issues === 1 ? "deficiency" : "deficiencies"}
                  </small>
                )}
              </span>
            </label>
            <div>
              <b>{owners.map((g) => g.name).join(", ") || "Unassigned"}</b>
              <small>{i.owner ? "Assigned by hand" : "Automatic"}</small>
              {warning && <strong>{warning}</strong>}
              {warning &&
                !selected.length &&
                owners.map((g) => (
                  <button
                    key={g.id}
                    className="cg-secondary"
                    onClick={() => edit(g)}
                  >
                    Edit {g.name}
                  </button>
                ))}
            </div>
          </div>
        ))}
        {!visible.length && (
          <p className="cg-empty">
            No items match. Clear filters to see all inventory.
          </p>
        )}
      </div>
      {!review && pages > 1 && (
        <div className="cg-row">
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            Previous
          </button>
          <span>
            Page {current + 1} of {pages}
          </span>
          <button
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
