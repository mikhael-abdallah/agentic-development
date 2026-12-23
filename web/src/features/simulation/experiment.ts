import { validRates } from "./prices";
import { type Design, layoutOf, whyNotConnect, whyNotOffer, whyNotRun } from "@/lib/design";
import { type DatabaseParams, type DesignNode, ALGORITHMS, OPERATION_KINDS, WRITE_POLICIES } from "@/lib/topology";
import { incidents, targets, type Arm, type Pair } from "./replay";

export const maxBytes = 512 * 1024;
const maxFragment = 16_000;
const prefix = "#compare=";

type Rule = (input: unknown) => boolean;
const string: Rule = value => typeof value === "string" && value.length <= 1024;
const id: Rule = value => typeof value === "string" && !!value.trim() && new TextEncoder().encode(value).length <= 256;
const bool: Rule = value => typeof value === "boolean";
const real: Rule = value => typeof value === "number" && value >= 0 && Number.isFinite(value);
const natural: Rule = value => typeof value === "number" && value >= 0 && Number.isSafeInteger(value);
const positive: Rule = value => typeof value === "number" && value > 0 && real(value);
const duration: Rule = value => real(value) && Number(value) < 2 ** 63 / 1e6;
const serviceTime: Rule = value => positive(value) && duration(value);
const count: Rule = value => positive(value) && natural(value);
const ratio: Rule = value => typeof value === "number" && value >= 0 && value <= 1;
const choice = (...names: readonly string[]): Rule => value => typeof value === "string" && names.includes(value);
const optional = (rule: Rule): Rule => value => value === undefined || rule(value);
const list = (rule: Rule, limit = 256): Rule => value =>
  Array.isArray(value) && value.length <= limit && value.every(item => rule(item));

// Check only the fields in the wire format. In particular, never pass an
// arbitrary nested object on to the recursive settings diff or to React.
function shape(fields: Record<string, Rule>): Rule {
  const schema = new Map(Object.entries(fields));
  return value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const entries = new Map<string, unknown>(Object.entries(value));
    for (const key of entries.keys()) if (!schema.has(key)) return false;
    for (const [key, test] of schema) if (!test(entries.get(key))) return false;
    return true;
  };
}

const base = { id, label: optional(string) };
const column = shape({ name: id, indexed: bool });
const table = shape({ name: id, rows: count, columns: list(column) });
const query = shape({ operation: id, table: id, by: id, rowsMatched: count });
const endpoint = shape({ name: id, operation: id, meanServiceMs: serviceTime });
const nodes = [
  shape({ ...base, kind: choice("client") }),
  shape({ ...base, kind: choice("loadBalancer"), loadBalancer: shape({
    algorithm: choice(...ALGORITHMS), overheadMs: duration,
  }) }),
  shape({ ...base, kind: choice("service"), service: shape({
    instances: count, meanServiceMs: serviceTime, queueCapacity: natural, endpoints: optional(list(endpoint)),
  }) }),
  shape({ ...base, kind: choice("queue"), queue: shape({ capacity: count, maxInFlight: count }) }),
  shape({ ...base, kind: choice("cache"), cache: shape({
    hitRatio: ratio, hitLatencyMs: duration, writePolicy: choice(...WRITE_POLICIES),
  }) }),
  shape({ ...base, kind: choice("database"), database: shape({
    replicas: value => natural(value) && Number(value) <= 32, poolSize: count, meanReadMs: serviceTime, meanWriteMs: serviceTime,
    tables: optional(list(table)), queries: optional(list(query)), scanPerMillionRowsMs: optional(serviceTime),
  }) }),
];
const edge = shape({ from: id, to: id, transport: optional(string), perCallMs: optional(duration) });
const policy = shape({
  uniform: optional(bool), balance: choice("", "leastConnections", "random", "roundRobin", "hash"), retry: choice("", "immediate", "backoff"),
  breaker: bool, coalesce: bool, hedgeMs: natural, inflight: natural, shards: count,
});
const coordinate: Rule = value => typeof value === "number" && Math.abs(value) <= 1_000_000;
const armShape = shape({
  largeDatabase: optional(bool),
  policy, target: string, label: string,
  positions: list(shape({ id, x: coordinate, y: coordinate }), 64),
  topology: shape({ nodes: list(value => nodes.some(test => test(value)), 64), edges: list(edge, 4096) }),
});
const priceCard = shape({ version: value => value === 1, currency: choice("USD"), rates: validRates });
const pairShape = shape({
  pricing: optional(priceCard),
  format: value => value === 1, revision: string, incident: string, a: armShape, b: armShape,
  start: natural, end: natural,
  workload: shape({ rateRps: positive, durationMs: count, warmupFraction: ratio, seed: natural,
    operations: list(shape({ name: id, kind: choice(...OPERATION_KINDS), share: ratio })) }),
});

function packed(arm: Arm) {
  const points = arm.positions ?? layoutOf(arm.topology);
  const positions = Array.from(points, ([key, point]) => ({ id: key, x: point.x, y: point.y }));
  return { ...arm, positions };
}

function unique(values: string[]) {
  if (new Set(values).size !== values.length) throw new Error("Duplicate endpoint, table, column or operation.");
}

function validateSettings(node: DesignNode) {
  const endpoints = node.service?.endpoints ?? [];
  unique(endpoints.map(e => e.name));
  unique(endpoints.map(e => e.operation));
  if (node.database) validateDatabase(node.database);
}

function validateDatabase(db: DatabaseParams) {
  const tables = db.tables ?? [];
  unique(tables.map(t => t.name));
  if (tables.length && !db.scanPerMillionRowsMs) throw new Error("Missing database scan rate.");
  for (const t of tables) {
    if (!t.columns.length) throw new Error("Table needs a column.");
    unique(t.columns.map(c => c.name));
  }
  validateQueries(db);
}

function validateQueries(db: DatabaseParams) {
  const tables = db.tables ?? [];
  const queries = db.queries ?? [];
  unique(queries.map(q => q.operation));
  for (const q of queries) {
    const table = tables.find(t => t.name === q.table);
    if (!table?.columns.some(c => c.name === q.by) || q.rowsMatched > table.rows) {
      throw new Error("Query needs a matching table, column and row count.");
    }
    const indexed = table.columns.find(c => c.name === q.by)?.indexed;
    const rows = indexed ? q.rowsMatched : table.rows;
    if (!duration(rows / 1e6 * Number(db.scanPerMillionRowsMs))) throw new Error("Scan exceeds simulation clock.");
  }
}

function validateWiring(arm: ReturnType<typeof packed>) {
  const { nodes, edges } = arm.topology;
  nodes.forEach(validateSettings);
  const design: Design = { topology: { nodes, edges: [] }, positions: new Map(), selected: null };
  for (const edge of edges) {
    const problem = whyNotConnect(design, edge.from, edge.to);
    if (problem) throw new Error(problem);
    design.topology.edges.push(edge);
  }
}

function unpack(arm: ReturnType<typeof packed>, incident: Pair["incident"]): Arm {
  const { topology, target } = arm;
  const ids = new Set(topology.nodes.map(n => n.id));
  const positions = new Map(arm.positions.map(({ id: key, x, y }) => [key, { x, y }]));
  if (ids.size !== topology.nodes.length || arm.positions.length !== ids.size || positions.size !== ids.size
    || topology.nodes.some(n => !positions.has(n.id))) throw new Error("Check component IDs and positions.");
  if (topology.edges.some(e => !ids.has(e.from) || !ids.has(e.to))) throw new Error("Unknown connection endpoint.");
  if ("kind" in incident && !targets(topology, incident).some(n => n.id === target)) throw new Error("Unknown incident target.");
  validateWiring(arm);
  const issue = whyNotRun(topology);
  if (issue) throw new Error(issue);
  return { ...arm, positions };
}

function documentOf(pair: Pair, revision: string) {
  const { a, b, incident, workload } = pair;
  // Inactive controls can still carry NaN from a field the user cleared.
  // Keep useful values when switching scenarios, never serialize NaN as null.
  const start = incident.id === "none" && !integerIn(pair.start, 0, 99) ? 0 : pair.start;
  const unused = incident.id === "none" || incident.id === "expiry";
  const end = unused && !integerIn(pair.end, 1, 100) ? 100 : pair.end;
  const pricing = pair.prices && { version: 1, currency: "USD", rates: pair.prices };
  return { format: 1, revision, pricing, incident: incident.id, start, end, workload, a: packed(a), b: packed(b) };
}

export function readExperiment(raw: string) {
  if (new TextEncoder().encode(raw).length > maxBytes) throw new Error("Experiments must fit in 512 KiB.");
  const input: unknown = JSON.parse(raw);
  if (!pairShape(input)) throw new Error("Invalid experiment or unsupported format. Use a v1 A/B export.");
  const doc = input as ReturnType<typeof documentOf>;
  const incident = incidents.find(i => i.id === doc.incident);
  if (!incident) throw new Error("Unknown scenario.");
  const { workload, start, end, revision } = doc;
  const pair = { a: unpack(doc.a, incident), b: unpack(doc.b, incident), customTopology: true,
    workload, start, end, incident, ...(doc.pricing && { prices: doc.pricing.rates }) };
  const issue = invalid(pair);
  if (issue) throw new Error(issue);
  const surge = incident.id === "surge" || incident.id === "storm";
  const factor = surge ? 1 + 9 * (end - start) / 100 * (1 - workload.warmupFraction) : 1;
  if (workload.rateRps * factor * (workload.durationMs / 1000) > 200000) {
    throw new Error("Replay exceeds 200,000 expected requests. Reduce traffic or duration.");
  }
  return { pair, revision };
}

export function writeExperiment(pair: Pair, revision: string) {
  if (pair.prices && !validRates(pair.prices)) throw new Error("Fix the monthly cost inputs before sharing.");
  const raw = JSON.stringify(documentOf(pair, revision));
  readExperiment(raw);
  return raw;
}

export function shareURL(raw: string) {
  const fragment = prefix + encodeURIComponent(raw);
  if (fragment.length > maxFragment) throw new Error("Too long for a link. Export JSON instead.");
  return location.origin + location.pathname + fragment;
}

export function fromLink() {
  const hash = location.hash;
  if (!hash.startsWith(prefix)) return undefined;
  if (hash.length > maxFragment) throw new Error("Link too long. Ask for a JSON export.");
  return readExperiment(decodeURIComponent(hash.slice(prefix.length)));
}

function integerIn(value: number, low: number, high: number) {
  return Number.isInteger(value) && value >= low && value <= high;
}

function policyIssue(arm: Arm, name: string) {
  const { shards, inflight, hedgeMs } = arm.policy;
  if (!integerIn(shards, 1, 16)) return name + " needs 1–16 database shards.";
  if (!integerIn(inflight, 0, 100000)) return name + " needs an integer in-flight cap from 0 to 100000.";
  if (!integerIn(hedgeMs, 0, 5000)) return name + " needs an integer hedge delay from 0 to 5000 ms.";
  return "";
}

export function invalid(pair: Pair) {
  const policy = policyIssue(pair.a, "Architecture A") || policyIssue(pair.b, "Architecture B");
  if (policy) return policy;
  const w = pair.workload;
  if (!Number.isFinite(w.rateRps) || w.rateRps < 0.001 || w.rateRps > 1e9) return "Enter a valid arrival rate.";
  if (!integerIn(w.durationMs, 100, 120000)) return "Enter a duration from 100 to 120000 ms.";
  if (!integerIn(w.seed, 0, Number.MAX_SAFE_INTEGER)) return "Enter a nonnegative integer seed.";
  if (w.warmupFraction > 0.95) return "Reduce warmup to at most 95% in Design.";
  return whyNotOffer(w) ?? incidentIssue(pair);
}

function incidentIssue(pair: Pair) {
  if (pair.incident.id === "none") return "";
  if (!integerIn(pair.start, 0, 99)) return "Enter a start percentage from 0 to 99.";
  if (pair.incident.id !== "expiry" && !integerIn(pair.end, 1, 100)) return "Enter an end percentage from 1 to 100.";
  if (pair.incident.id !== "expiry" && pair.start >= pair.end) return "Choose an end time after the start.";
  if ("kind" in pair.incident && (!pair.a.target || !pair.b.target)) {
    return "Both architectures need a " + pair.incident.kind + " target.";
  }
  return "";
}
