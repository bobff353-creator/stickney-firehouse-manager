"use client";
import { useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import homes from "../lib/housing.json";
import { streetKey } from "../lib/roof-lookup";
import type { PlanRecord } from "../lib/preplan";
import type { ImportSummary } from "../lib/imports";
import type { Draft } from "./editor";

type Props = {
  records: PlanRecord[];
  pending: ImportSummary[];
  drafts: Draft[];
  onBack: () => void;
  onRoof: (plan: PlanRecord) => void;
  onSource: (source: ImportSummary) => void;
  onStart: (address: string, local?: Draft) => void;
};
const addresses = Object.entries(homes).map(([key, home]) => ({
  key,
  address: home.address,
  type: home.code === "299" ? "Condo" : "Apartment",
}));
const keyOf = (address: string) => streetKey({ address, city: "", region: "" });

export default function HousingDirectory({
  records,
  pending,
  drafts,
  onBack,
  onRoof,
  onSource,
  onStart,
}: Props) {
  const [query, search] = useState("");
  const [kind, setKind] = useState("All");
  // Mixed-use tax classes alone cannot establish apartments. Only link
  // existing plans with explicit occupancy evidence and a reviewed roof.
  const mixed = ["6719 W Pershing Rd", "6731-6733 Pershing Rd"].flatMap(
    (address) => {
      const key = keyOf(address);
      return records.some(
        (r) =>
          keyOf(r.working.address) === key &&
          r.working.footprint &&
          /\bapartments above\b/i.test(r.working.name),
      )
        ? [{ key, address, type: "Apartment" }]
        : [];
    },
  );
  const visible = [...addresses, ...mixed].filter(
    ({ address, type }) =>
      (kind === "All" || kind === type) &&
      query
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((word) => address.toLowerCase().includes(word)),
  );
  return (
    <section>
      <button className="sfm-button" onClick={onBack}>
        <ArrowLeft size={18} />
        All preplans
      </button>
      <h1>Apartments &amp; condos</h1>
      <p>
        2026 Cook County records and Stickney preplans. Verify the building on
        site, then tap the front wall for Side A.
      </p>
      <label className="sfm-search">
        <Search size={21} />
        <input
          type="search"
          aria-label="Find apartment or condo"
          placeholder="Street number or name"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="sfm-actions housing-filter">
        {["All", "Apartment", "Condo"].map((k) => (
          <button
            key={k}
            className={"sfm-button" + (kind === k ? " sfm-primary" : "")}
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
          >
            {k === "All" ? k : k + "s"}
          </button>
        ))}
        <span role="status">
          {visible.length} {visible.length === 1 ? "address" : "addresses"}
        </span>
      </div>
      {visible.map(({ key, address, type }) => {
        const saved = records.filter((r) =>
          [r.working.address, r.published?.address, r.address].some(
            (a) => a && keyOf(a) === key,
          ),
        );
        const sources = pending.filter((s) => keyOf(s.address) === key);
        const local = drafts.filter(
          (d) =>
            keyOf(d.data.address) === key &&
            !saved.some((r) => r.id === d.id) &&
            !sources.some((s) => "plan-" + s.id === d.id),
        );
        const record = saved[0],
          source = sources[0],
          draft = local[0];
        const conflict =
          saved.length + sources.length + local.length > 1 ||
          source?.kind === "held" ||
          (key === "6421 PERSHING" && !record?.working.footprint) ||
          (record && keyOf(record.working.address) !== key);
        return (
          <div className="housing-row" key={key}>
            <div>
              <strong>{address}</strong>
              <small>
                {mixed.some((m) => m.key === key) ? "Apartments above" : type}
                {record
                  ? " · Department plan"
                  : source
                    ? " · Imported address"
                    : draft
                      ? " · Device draft"
                      : " · County listing"}
              </small>
            </div>
            {conflict ? (
              <span>Check records</span>
            ) : (
              <button
                className="sfm-button"
                onClick={() =>
                  record
                    ? onRoof(record)
                    : source
                      ? onSource(source)
                      : onStart(address, draft)
                }
              >
                {record?.working.footprint?.checked
                  ? "View roof"
                  : draft
                    ? "Resume"
                    : "Verify roof"}
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
