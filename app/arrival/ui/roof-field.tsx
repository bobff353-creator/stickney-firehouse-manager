"use client";

import { useState } from "react";
import { Field } from "./ui";

const roofGroups = {
  Shape: ["Flat", "Low slope", "Pitched", "Gable", "Hip", "Gambrel", "Mansard", "Shed", "Arched", "Sawtooth"],
  "Construction / support": ["Wood frame", "Wood truss", "Steel truss", "Bowstring truss", "Open-web steel joist", "Metal deck", "Concrete"],
};
const presets = ["Unknown", ...Object.values(roofGroups).flat()];

export default function RoofField({
  value,
  onChange,
  detail,
}: {
  value: string;
  onChange: (roof: string) => void;
  detail?: string;
}) {
  // Keep imported descriptions verbatim. Entering custom mode alone never changes the plan.
  const [mode, setMode] = useState<"select" | "empty" | "edit">("select");
  const custom = mode !== "select" || (value !== "" && !presets.includes(value));
  return (
    <>
      <Field label="Roof construction / features" detail={detail} help="Only record what you can verify.">
        <select
          aria-label="Roof construction / features"
          value={custom ? "custom" : value || "Unknown"}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "custom") {
              setMode(value === "Unknown" ? "empty" : "edit");
              return;
            }
            setMode("select");
            onChange(next);
          }}
        >
          <option>Unknown</option>
          {Object.entries(roofGroups).map(([label, options]) => (
            <optgroup key={label} label={label}>
              {options.map((option) => <option key={option}>{option}</option>)}
            </optgroup>
          ))}
          <option value="custom">Other / add details</option>
        </select>
      </Field>
      {custom && (
        <Field label="Roof details">
          <input
            value={mode === "empty" && value === "Unknown" ? "" : value}
            maxLength={150}
            placeholder="Describe the roof and its features"
            onChange={(event) => {
              setMode("edit");
              onChange(event.target.value);
            }}
          />
        </Field>
      )}
    </>
  );
}
