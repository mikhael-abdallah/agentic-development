import type { Position } from "@/lib/design";

// Nodes are 180 × 72. Work in centre coordinates with the common (+90,+36)
// translation deferred until serialization. Allow another 4 px around a box.
function interval(a: number, b: number, centre: number, radius: number) {
  if (a === b) return Math.abs(centre - a) <= radius ? [0,1] as const : [2,-1] as const;
  const t = (centre - a) / (b - a);
  const half = radius / Math.abs(b - a);
  return [t - half, t + half] as const;
}

function hits(a: Position,b: Position,p: Position) {
  const [x0,x1] = interval(a.x,b.x,p.x,94);
  const [y0,y1] = interval(a.y,b.y,p.y,40);
  return Math.max(0,x0,y0) <= Math.min(1,x1,y1);
}

export function crosses(a: Position,b: Position,points: Position[]) {
  return points.some(p => p !== a && p !== b && hits(a,b,p));
}

interface Lane { vertical: boolean; coordinate: number }

function exit(node: Position, lane: Lane, points: Position[]) {
  const { vertical, coordinate } = lane;
  const turn = (value: number) => vertical ? { x: node.x, y: value } : { x: value, y: node.y };
  const reach = (value: number) => vertical ? { x: coordinate, y: value } : { x: value, y: coordinate };
  const origin = vertical ? node.y : node.x;
  const other = points.filter(p => p !== node);
  if (!other.some(p => hits(node, reach(origin), p))) return [node, reach(origin)];
  // Try gaps just outside the boundaries of the other boxes. A bend needs
  // room for an arrowhead between the corner and the destination.
  const margin = vertical ? 54 : 108;
  const options = points.flatMap(p => {
    const v = vertical ? p.y : p.x;
    return [v - margin,v + margin];
  }).sort((a,b) => Math.abs(a - origin) - Math.abs(b - origin));
  for (const v of options) {
    if (Math.abs(v - origin) < margin) continue;
    const bend = turn(v);
    if (!other.some(p => hits(node,bend,p) || hits(bend,reach(v),p))) return [node,bend,reach(v)];
  }
  return undefined;
}

function command(p: Position, previous?: Position) {
  if (!previous) return "M " + String(p.x + 90) + " " + String(p.y + 36);
  return previous.x === p.x ? "V " + String(p.y + 36) : "H " + String(p.x + 90);
}

export function bypass(a: Position,b: Position,points: Position[],offset: number) {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const vertical = [
    { vertical: true, coordinate: Math.min(...xs) - 90 - offset },
    { vertical: true, coordinate: Math.max(...xs) + 90 + offset },
  ];
  const horizontal = [
    { vertical: false, coordinate: Math.min(...ys) - 36 - offset },
    { vertical: false, coordinate: Math.max(...ys) + 36 + offset },
  ];
  const lanes = Math.abs(b.x - a.x) < 180 ? [...vertical,...horizontal] : [...horizontal,...vertical];
  for (const lane of lanes) {
    const start = exit(a,lane,points);
    const end = exit(b,lane,points);
    const near = end?.at(1);
    if (!start || !end || !near) continue;
    const path = [...start,...end.toReversed()];
    const d = path.map((p,i) => command(p,i ? path.at(i - 1) : undefined)).join(" ");
    return { d, dx: b.x - near.x, dy: b.y - near.y, path };
  }
  throw new Error("No clear SVG route. Move overlapping components apart or export JSON.");
}
