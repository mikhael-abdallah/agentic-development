import { layoutOf, type Position } from "@/lib/design";
import { kindLabel } from "@/lib/describe";
import type { DesignEdge, Topology } from "@/lib/topology";
import type { Arm, Pair } from "./replay";

interface Change { key: string; name: string; before: string; after: string }

function title(field: string) {
  const words = field.replaceAll(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function fields(input: object, prefix = "", values = new Map<string, string>()) {
  for (const [name, value] of Object.entries(input) as [string, unknown][]) {
    const label = prefix + title(name);
    if (value && typeof value === "object") fields(value, label + " · ", values);
    else if (typeof value === "number" && !Number.isFinite(value)) values.set(label, "Invalid value");
    else if (value !== undefined) values.set(label, typeof value === "string" ? value : JSON.stringify(value));
  }
  return values;
}

function settings(arm: Arm) {
  const p = arm.policy;
  return {
    dbPriceMultiplier: arm.largeDatabase ? 2 : 1,
    shardTraffic: p.uniform ? "Uniform" : "25% hot key",
    loadBalancing: title(p.balance || "fromDesign"), retries: title(p.retry || "off"),
    circuitBreaker: p.breaker, coalesceMisses: p.coalesce, dbShards: p.shards,
    inFlightCap: p.inflight, hedgeMs: p.hedgeMs, incidentTarget: arm.target,
  };
}

function edgeKey(edge: DesignEdge) {
  return JSON.stringify([edge.from, edge.to]);
}

// The engine traverses destinations in edge order. Reconnecting the same
// peers can change the first round-robin request without changing any link.
function destinationsBySource(edges: DesignEdge[]) {
  const routes = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const list = routes.get(from) ?? [];
    list.push(to);
    routes.set(from, list);
  }
  return routes;
}

function components(arm: Arm) {
  const { topology } = arm;
  const routes = destinationsBySource(topology.edges);
  const items = new Map<string, { name: string; value: object }>();
  items.set("policy", { name: "", value: settings(arm) });
  for (const node of topology.nodes) {
    const { id, ...value } = node;
    const destinations = routes.get(id);
    const routingOrder = destinations && destinations.length > 1 ? destinations.join(", ") : undefined;
    items.set("node/" + id, { name: id, value: { ...value, routingOrder } });
  }
  for (const edge of topology.edges) {
    items.set(edgeKey(edge), { name: edge.from + " → " + edge.to, value: edge });
  }
  return items;
}

function changedFields(key: string, left: { name: string; value: object }, right: { value: object }) {
  const from = fields(left.value);
  const to = fields(right.value);
  const changes: Change[] = [];
  for (const field of new Set([...from.keys(), ...to.keys()])) {
    const before = from.get(field);
    const after = to.get(field);
    if (before === after) continue;
    const name = left.name ? left.name + " · " + field : field;
    changes.push({ key: JSON.stringify([key, field]), name, before: before ?? "—", after: after ?? "—" });
  }
  return changes;
}

function differences(pair: Pair) {
  const a = components(pair.a);
  const b = components(pair.b);
  const changes: Change[] = [];
  const marked = new Set<string>();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(key);
    const right = b.get(key);
    if (!left || !right) {
      changes.push({ key, name: left?.name ?? right?.name ?? "", before: left ? "Present" : "Absent", after: right ? "Present" : "Absent" });
      marked.add(key);
      continue;
    }
    const updates = changedFields(key, left, right);
    if (updates.length) marked.add(key);
    changes.push(...updates);
  }
  return { marked, changes };
}

function wire(a: Position, b: Position) {
  const start = a.x + 135;
  const end = b.x - 50;
  // A direct call can bypass a whole layer. Use the gap above the row so
  // the shortcut stays visible alongside the multi-hop path.
  const route = end - start > 184
    ? ["H", start + 24, "V", Math.min(a.y, b.y) - 50, "H", end - 24, "V", b.y, "H", end]
    : ["L", end, b.y];
  return ["M", start, a.y, ...route].join(" ");
}

function Diagram({ topology, marked }: Readonly<{ topology: Topology; marked: Set<string> }>) {
  const positions = layoutOf(topology);
  const points = [...positions.values()];
  const width = Math.max(180, ...points.map(p => p.x + 144));
  const height = Math.max(120, ...points.map(p => p.y + 60));
  return <svg aria-hidden="true" className="rp-scheme" viewBox={[0, 0, width, height].join(" ")}>
    {topology.edges.map(edge => {
      const a = positions.get(edge.from);
      const b = positions.get(edge.to);
      if (!a || !b) return null;
      return <path key={edgeKey(edge)} d={wire(a, b)} fill="none"
        stroke={marked.has(edgeKey(edge)) ? "#efc16e" : "#727988"} strokeWidth="5" />;
    })}
    {topology.nodes.map(node => {
      const at = positions.get(node.id);
      const name = node.label ?? kindLabel(node.kind);
      const changed = marked.has("node/" + node.id);
      return <g key={node.id} transform={"translate(" + [at?.x, at?.y].join(",") + ")"}>
        <title>{name}</title>
        <rect x="-50" y="-32" width="184" height="64" rx="13" fill={changed ? "#382e20" : "#222734"}
          stroke={changed ? "#efc16e" : "currentColor"} strokeWidth="3" />
        <text x="42" y="8" fill="#f7f7fa" textAnchor="middle" fontSize="24">
          {name.length > 11 ? name.slice(0,10) + "…" : name}
        </text>
      </g>;
    })}
  </svg>;
}

interface Props {
  pair: Pair;
  examples: boolean;
  studying?: boolean;
  edit: ((side: "a" | "b") => void) | undefined;
}

export function Differences({ pair, examples, edit, studying }: Readonly<Props>) {
  const { changes, marked } = differences(pair);
  const source = pair.forked ? "FORK" : "MY DESIGN";
  const label = studying ? "CASE STUDY" : source;
  return <div className="rp-comparison">
    <div className="rp-kicker">{examples ? "EXAMPLE" : label} · SHARED TRAFFIC</div>
    <div className="rp-pair">
      {(["a", "b"] as const).map(side => {
        const arm = side === "a" ? pair.a : pair.b;
        const label = side.toUpperCase();
        return <div key={side} className={"rp-arm rp-" + side}>
          <div className="rp-row">
            <strong>{label} · {arm.label}</strong>
            {edit && <button type="button" onClick={() => { edit(side); }}>Edit {label}</button>}
          </div>
          <Diagram topology={arm.topology} marked={marked} />
        </div>;
      })}
    </div>
    {changes.length ? <details className="rp-diff" open={changes.length <= 4}>
      <summary>{changes.length} {changes.length === 1 ? "difference" : "differences"} between A and B</summary>
      <table>
        <thead><tr><th>Setting</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
        <tbody>{changes.map(c => <tr key={c.key}>
          <th scope="row">{c.name}</th><td className="rp-a">{c.before}</td><td className="rp-b">{c.after}</td>
        </tr>)}</tbody>
      </table>
    </details> : <p className="rp-same">A and B match. Edit B or change its settings to test one difference at a time.</p>}
  </div>;
}
