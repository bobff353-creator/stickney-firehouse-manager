import { vehicleReadingResult, type Reading } from "./inventory-vehicle-readings";

export default function FuelButtons({ spec, value, disabled, choose }: {
  spec: Reading;
  value: string;
  disabled: boolean;
  choose: (level: string) => void;
}) {
  const options = spec.options ?? [];
  const low = options.slice(3);
  const expanded = value === "Under 3/4" || low.includes(value);
  const refill = expanded || vehicleReadingResult(spec, value) === "failed";
  function button(level: string) {
    return <button key={level} type="button" aria-pressed={value === level}
      className={vehicleReadingResult(spec, level) === "failed" ? "fuel-refill" : ""}
      onClick={() => choose(level)}>{level}</button>;
  }
  return <fieldset className="fuel-level" disabled={disabled}>
    <legend>Fuel level</legend>
    <div className="fuel-choices">
      {options.slice(0, 3).map(button)}
      <button type="button" className="fuel-refill" aria-expanded={expanded}
        onClick={() => choose(expanded ? "" : "Under 3/4")}>Under 3/4</button>
    </div>
    {refill ? <div className="fuel-warning" role="status">
      <b>Go fill it up</b>
      {expanded && <span>Choose the observed fuel level.</span>}
    </div> : <small>{spec.instruction}</small>}
    {expanded && <div className="fuel-choices fuel-low">{low.map(button)}</div>}
  </fieldset>;
}
