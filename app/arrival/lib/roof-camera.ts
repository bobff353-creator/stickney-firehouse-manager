import { project, type Coordinate } from "./footprint.ts";

export const maxRoofScale = 3;
const world = 2 * Math.PI * 6378137;

// Use the roof's existing projected width and the actual CSS width of the map.
// Never request a closer satellite layer than the provider offers here.
export function roofZoom(width: number, span: number, maximum: number) {
  return Math.min(maximum, Math.log2((width * world) / (256 * span)));
}

// Measure the rendered viewport. A provider may clamp or round fractional zoom.
// The overlay may widen to show more context but must never crop a saved pin.
export function alignedRoofSpan(
  center: Coordinate,
  span: number,
  width: number,
  height: number,
  southwest: Coordinate,
  northeast: Coordinate,
) {
  const [x, y] = project(center);
  const [west, south] = project(southwest);
  const [east, north] = project(northeast);
  const actual = east - west;
  const pixel = actual / width;
  if (
    !(
      width > 0 &&
      height > 0 &&
      actual > 0 &&
      actual <= span * maxRoofScale &&
      actual + pixel >= span &&
      Math.abs((east + west) / 2 - x) <= pixel &&
      Math.abs((north + south) / 2 - y) <= pixel &&
      Math.abs((north - south) / pixel - height) <= 2
    )
  )
    return null;
  return Math.max(span, actual);
}
