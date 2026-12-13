import type { Coordinate } from "./footprint.ts";
import type { PlanData } from "./preplan.ts";
import {
  bearings,
  buildingSides,
  type Position,
  type SketchFrame,
} from "./site-sketch.ts";

type Point = Position;
type Wall = {
  endpoints: [Coordinate, Coordinate];
  start: Point;
  end: Point;
  normal: Point;
  length: number;
};
function dot(a: Point, b: Point) {
  return a.x * b.x + a.y * b.y;
}
function minus(a: Point, b: Point) {
  return { x: a.x - b.x, y: a.y - b.y };
}
function along(w: Wall, t: number) {
  return {
    x: w.start.x + t * (w.end.x - w.start.x),
    y: w.start.y + t * (w.end.y - w.start.y),
  };
}

// Work in the SVG's 1000 x 700 grid, where y increases toward the south.
// Only the exterior ring can be the building front.
export function exteriorWalls(
  ring: Coordinate[],
  frame: NonNullable<SketchFrame>,
) {
  const points = ring.map((c) => {
    const p = frame.position(c);
    return { x: p.x * 10, y: p.y * 7 };
  });
  const area = points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
  const winding = Math.sign(area);
  const walls: Wall[] = [];
  if (!winding) return walls;
  points.forEach((start, i) => {
    const j = (i + 1) % points.length,
      end = points[j];
    const { x, y } = minus(end, start);
    const length = Math.hypot(x, y);
    if (length > 0)
      walls.push({
        endpoints: [ring[i], ring[j]],
        start,
        end,
        length,
        normal: { x: (winding * y) / length, y: (-winding * x) / length },
      });
  });
  return walls;
}
function facing(normal: Point) {
  const angle = Math.atan2(normal.x, -normal.y);
  return bearings[(Math.round((angle * 4) / Math.PI) + 8) % 8];
}

export function pickFront(walls: Wall[], tap: Position, width: number) {
  const point = { x: tap.x * 10, y: tap.y * 7 };
  const candidates = walls
    .map((wall) => {
      const t =
        dot(minus(point, wall.start), minus(wall.end, wall.start)) /
        wall.length ** 2;
      const d = minus(point, along(wall, Math.max(0, Math.min(1, t))));
      return { wall, distance: (Math.hypot(d.x, d.y) * width) / 1000 };
    })
    .sort((a, b) => a.distance - b.distance);
  const first = candidates[0];
  if (!first || first.distance > 24) return null;
  // A corner shared by different faces is ambiguous. Ask for a clearer tap.
  if (
    candidates.some(
      (c) =>
        c.distance <= first.distance + 2 &&
        dot(first.wall.normal, c.wall.normal) < 0.96,
    )
  )
    return null;
  return {
    frontWall: first.wall.endpoints,
    frontFacing: facing(first.wall.normal),
  };
}

function matches(wall: Wall, pair: NonNullable<PlanData["frontWall"]>) {
  const same = (a: Coordinate, b: Coordinate) => a[0] === b[0] && a[1] === b[1];
  const [a, b] = wall.endpoints;
  return (
    (same(a, pair[0]) && same(b, pair[1])) ||
    (same(a, pair[1]) && same(b, pair[0]))
  );
}

// Prefer outward-facing perimeter runs over small recesses and short returns.
// Project onto the actual edge, including on angled and stepped roofs.
function sideAnchor(walls: Wall[], direction: Point) {
  const tangent = { x: -direction.y, y: direction.x };
  const depth = walls.map((w) => dot(w.start, direction));
  const across = walls.map((w) => dot(w.start, tangent));
  const outer = Math.max(...depth),
    range = outer - Math.min(...depth);
  const left = Math.min(...across),
    right = Math.max(...across);
  const middle = (left + right) / 2;
  let best = -Infinity,
    anchor = walls[0].start;
  for (const w of walls) {
    const alignment = dot(w.normal, direction);
    if (alignment <= 0) continue;
    const start = dot(w.start, tangent),
      end = dot(w.end, tangent);
    const t = Math.max(0.2, Math.min(0.8, (middle - start) / (end - start)));
    const point = along(w, t);
    const score =
      alignment -
      (outer - dot(point, direction)) / range -
      Math.abs(dot(point, tangent) - middle) / (right - left);
    if (score > best) {
      best = score;
      anchor = point;
    }
  }
  return anchor;
}

export function roofSides(
  walls: Wall[],
  plan: Pick<PlanData, "frontWall" | "frontFacing">,
) {
  const pair = plan.frontWall;
  const front = pair && walls.find((w) => matches(w, pair));
  // A redrawn outline must never silently reassign the old wall to a different edge.
  if (!walls.length || (pair && !front)) return { stale: !!pair, labels: [] };
  const compass = front ? facing(front.normal) : plan.frontFacing;
  if (!compass) return { stale: false, labels: [] };
  const angle = (bearings.indexOf(compass) * Math.PI) / 4;
  let direction = front?.normal || { x: Math.sin(angle), y: -Math.cos(angle) };
  const labels = buildingSides(compass).map((side, i) => {
    const point =
      i === 0 && front ? along(front, 0.5) : sideAnchor(walls, direction);
    // Clockwise on the screen. B is left when looking at A from the street.
    direction = { x: -direction.y, y: direction.x };
    return { ...side, x: point.x / 10, y: point.y / 7 };
  });
  return { stale: false, front, labels };
}
