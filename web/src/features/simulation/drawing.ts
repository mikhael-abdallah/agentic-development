import { kindLabel } from "@/lib/describe";
import { layoutOf, type Position } from "@/lib/design";
import type { Arm } from "./replay";

// A long edge on one row can disappear underneath the shorter edges
// through an intermediate component. Give bypasses a separate lane.
function crosses(a: Position, b: Position, points: Position[]) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return points.some(p => {
    if (p === a || p === b) return false;
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
    return t > 0 && t < 1 && Math.abs(a.x + t * dx - p.x) < 94 && Math.abs(a.y + t * dy - p.y) < 40;
  });
}

// Approach the destination along the final segment. Place the triangle
// outside its 180 × 72 box so the node cannot paint over the arrow.
function arrow(b: Position, dx: number, dy: number) {
  const scale = Math.max(Math.abs(dx) / 90, Math.abs(dy) / 36);
  if (!scale) return "";
  const x = b.x + 90 - dx / scale;
  const y = b.y + 36 - dy / scale;
  const length = Math.hypot(dx, dy);
  const u = dx / length;
  const v = dy / length;
  return [x, y, x - 13 * u - 6 * v, y - 13 * v + 6 * u,
    x - 13 * u + 6 * v, y - 13 * v - 6 * u].join(" ");
}

// Only create fixed SVG elements. All user labels are plain text nodes.
export function drawing(arm: Arm) {
  const ns = "http://www.w3.org/2000/svg";
  const root = document.createElementNS(ns, "svg");
  const positions = arm.positions ?? layoutOf(arm.topology);
  const points = Array.from(positions.values());
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  let x = Math.min(...xs) - 18;
  const y = Math.min(...ys) - 18;
  let lane = y;
  function add(tag: string, attrs: Record<string, string | number>) {
    const child = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, String(value));
    root.append(child);
    return child;
  }
  function connect(a: Position, b: Position) {
    const line = { stroke: "#9a854c", "stroke-width": 3 };
    let tip = arrow(b, b.x - a.x, b.y - a.y);
    if (crosses(a, b, points)) {
      const left = Math.abs(b.x - a.x) < 180;
      if (left) x -= 16;
      else lane -= 16;
      tip = left ? arrow(b, 1, 0) : arrow(b, 0, 1);
      const bypass = left
        ? ["H", x, "V", b.y + 36]
        : ["V", lane, "H", b.x + 90];
      const d = ["M", a.x + 90, a.y + 36, ...bypass, "L", b.x + 90, b.y + 36].join(" ");
      add("path", { d, fill: "none", ...line });
    } else {
      add("line", { x1: a.x + 90, y1: a.y + 36, x2: b.x + 90, y2: b.y + 36, ...line });
    }
    if (tip) add("polygon", { points: tip, fill: line.stroke });
  }
  for (const edge of arm.topology.edges) {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (a && b) connect(a, b);
  }
  for (const node of arm.topology.nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    add("rect", { ...at, width: 180, height: 72, rx: 12, fill: "#20232b" });
    const text = { x: at.x + 12, "font-family": "sans-serif" };
    const name = node.label ?? node.id;
    const label = add("text", { ...text, y: at.y + 30, fill: "white", "font-size": 15 });
    if (name.length > 16) {
      label.setAttribute("textLength", "156");
      label.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
    label.textContent = name;
    add("text", { ...text, y: at.y + 54, fill: "#efc16e", "font-size": 13 }).textContent = kindLabel(node.kind);
  }
  root.setAttribute("viewBox", [x - 8, lane - 8, Math.max(...xs) - x + 206, Math.max(...ys) - lane + 98].join(" "));
  return new XMLSerializer().serializeToString(root);
}
