import {
  project,
  unproject,
  mapBounds,
  inCookCounty,
  type Coordinate,
  type Footprint,
} from "./footprint.ts";
import { maxRoofScale } from "./roof-camera.ts";
import type { PlanData } from "./preplan.ts";

export type SketchPin = PlanData["pins"][number];
export type Position = { x: number; y: number };
export const bearings = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export function buildingSides(front: PlanData["frontFacing"]) {
  if (!front) return [];
  // Facing a south front from outside puts B on the west and D on the east.
  return ["A", "B", "C", "D"].map((side, i) => ({
    side,
    direction: bearings[(bearings.indexOf(front) + 2 * i) % 8],
  }));
}

// Use the same Web Mercator bounds and 10:7 aspect as the county aerial.
// Map coordinates stay fixed even if a later outline edit changes the view.
export function sketchFrame(outline?: Footprint, minimumSpan = 40) {
  if (!outline || !outline.rings[0] || outline.rings[0].length < 3) return null;
  const points = outline.rings.flat().map(project);
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    bottom = Math.min(...ys);
  const width = Math.max(...xs) - left,
    height = Math.max(...ys) - bottom;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height)))
    return null;
  const [lng, lat] = unproject([left + width / 2, bottom + height / 2]);
  const roofSpan = Math.max(40, width * 1.5, (height * 1.5) / 0.7);
  const span = Math.max(minimumSpan, roofSpan);
  const [west, , , north] = mapBounds(lng, lat, span);
  function position(point: Coordinate): Position {
    const [x, y] = project(point);
    return {
      x: ((x - west) * 100) / span,
      y: ((north - y) * 100) / (span * 0.7),
    };
  }
  function coordinate({ x, y }: Position) {
    return unproject([west + (x * span) / 100, north - (y * span * 0.7) / 100]);
  }
  const path = outline.rings
    .map(
      (ring) =>
        ring
          .map((point, i) => {
            const { x, y } = position(point);
            return (i ? "L" : "M") + x * 10 + "," + y * 7;
          })
          .join(" ") + " Z",
    )
    .join(" ");
  const aerial =
    inCookCounty(lng, lat) && span <= 5000
      ? "/api/arrival/map/aerial?" +
        new URLSearchParams({
          lng: String(lng),
          lat: String(lat),
          span: String(span),
        })
      : null;
  return { path, position, coordinate, aerial, center: { lat, lng }, span, maxSpan: roofSpan * maxRoofScale };
}
export type SketchFrame = ReturnType<typeof sketchFrame>;
// A zoom-limited satellite view can show more of the street than the roof
// alone. Keep nearby pins in the backup aerial and offline drawing as well.
// Ignore old diagram marks and distant points from unrelated outlines.
export function siteFrame(plan: Pick<PlanData, "footprint" | "pins">) {
  const roof = sketchFrame(plan.footprint);
  if (!roof) return null;
  let span = roof.span;
  for (const pin of plan.pins) {
    if (!pin.point) continue;
    const { x, y } = roof.position(pin.point);
    const extent = Math.max(Math.abs(x - 50), Math.abs(y - 50)) / 50;
    if (extent > 1.00000001 && extent <= maxRoofScale + 1e-8)
      span = Math.max(span, Math.min(roof.maxSpan, roof.span * extent * 1.06));
  }
  return span > roof.span ? sketchFrame(plan.footprint, span) : roof;
}

export function visiblePosition(frame: SketchFrame, mark: SketchPin) {
  if (!mark.point) return frame ? null : { x: mark.x, y: mark.y };
  if (!frame) return null;
  const { x, y } = frame.position(mark.point);
  if (x < -1e-6 || x > 100.000001 || y < -1e-6 || y > 100.000001) return null;
  return { x, y };
}
export function positionPin(
  mark: SketchPin,
  frame: SketchFrame,
  position: Position,
): SketchPin {
  return { ...mark, ...position, point: frame?.coordinate(position) };
}
