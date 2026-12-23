"use client";

import { useEffect, useRef, useState } from "react";
import { dailySections, dailySectionId, dailyLevels, dailyTool, type DailySection, type ToolSetup } from "./inventory-daily";
import "./inventory/daily-check.css";

export default function DailyEditor({ item, initial, specialized = false }: {
  item?: Record<string, unknown>; initial: boolean; specialized?: boolean;
}) {
  const field = useRef<HTMLFieldSetElement>(null);
  const original = dailySectionId(item || {});
  const saved = dailyTool(item || {}, "daily");
  const initialCustom = Boolean(saved) || !initial || original !== "tools";
  const [enabled, setEnabled] = useState(initial);
  const [section, setSection] = useState(original);
  const [level, setLevel] = useState<ToolSetup["level"]>(saved?.level ?? "none");
  const [question, setQuestion] = useState(saved?.question ?? "Working properly");
  const [custom, setCustom] = useState(initialCustom);
  useEffect(() => {
    const form = field.current?.form;
    function reset() {
      setEnabled(initial);
      setSection(original);
      setLevel(saved?.level ?? "none");
      setQuestion(saved?.question ?? "Working properly");
      setCustom(initialCustom);
    }
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [initial, initialCustom, original, saved?.level, saved?.question]);

  const tool = section === "tools" && custom && !specialized;
  return <fieldset ref={field} className="daily-editor ops-span-2">
    <legend>Daily check</legend>
    <label className="daily-toggle"><input type="checkbox" name="checkTypes" value="daily" checked={enabled}
      onChange={event => setEnabled(event.target.checked)} /> Include on this rig’s daily check</label>
    {enabled && <>
      <input type="hidden" name="dailySetup" value={JSON.stringify(tool ? {section, level, question} : {section})} />
      <label>Daily section<select value={section} onChange={event => setSection(event.target.value as DailySection)}>
        {Object.entries(dailySections).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      {section === "tools" && !specialized && <label className="daily-toggle">
        <input type="checkbox" checked={custom} onChange={event => setCustom(event.target.checked)} /> Ask a tool question with Pass / Fail
      </label>}
      {tool && <>
        <label>Power check<select value={level} onChange={event => setLevel(event.target.value as ToolSetup["level"])}>
          <option value="none">No level reading</option>
          <option value="fuel">Motor · Fuel level</option>
          <option value="battery">Electronics · Battery charge</option>
        </select></label>
        <label>Pass / Fail question<input maxLength={90} required value={question} onChange={event => setQuestion(event.target.value)} /></label>
        {level !== "none" && <small>{dailyLevels[level].label} · {dailyLevels[level].choices.join(" / ")}. Select a level before passing.</small>}
      </>}
      {!tool && <small>Uses the item’s existing check response.</small>}
    </>}
    <small>Applies to new daily checks on this apparatus. Other checklists are separate.</small>
  </fieldset>;
}
