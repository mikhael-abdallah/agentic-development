import type { DesignNode, Endpoint, Topology } from "@/lib/topology";
import { demo, steady, type Pair } from "./replay";
import { trafficPair } from "./traffic";

export const stages = [
  { kind: "data", title: "Index", rate: 100, a: "Table scan", b: "Indexed lookup",
    question: "Can a better query delay a database upgrade?",
    hint: "A product lookup matches one row in a million. A scan adds 80 ms per million rows. An index reads just the match. Index maintenance and extra storage are outside this model." },
  { kind: "data", title: "Read replica", rate: 220, a: "One primary", b: "Primary + replica",
    question: "How much traffic can a reader take off the primary?",
    hint: "Reads can use the replica. Writes still need the primary. Raise the write share to see when another reader stops helping. Replication lag is outside this test." },
  { kind: "data", title: "Partitions", rate: 400, a: "One primary", b: "Four shards",
    question: "When does splitting writes pay off?",
    hint: "Four independent primaries each have three slots. Both sides distribute keys uniformly. Look at failed and unfinished requests alongside latency and storage cost." },
  { kind: "data", title: "Hot keys", rate: 500, a: "Even distribution", b: "One popular key",
    question: "Can four shards still overload one database?",
    hint: "Both designs pay for four shards. B directs about 25% of all requests to one key, plus the shard’s share of remaining keys. Splitting the other keys cannot spread that hot item." },
  { kind: "services", title: "Microservices", rate: 150, a: "Monolith", b: "Microservices",
    question: "Do slow reports delay checkout?",
    hint: "Eight shared workers vs dedicated pools of two for catalog, two for checkout and four for reports. Isolation can protect fast requests and strand capacity elsewhere. Compare report failures too." },
  { kind: "services", title: "Modular", rate: 150, a: "Monolith", b: "Modular + FIFO",
    question: "Can a modular monolith isolate reports?",
    hint: "B keeps three shared foreground workers, one publisher and four background workers. Reports get an early receipt. Check their finish time and backlog before celebrating a faster reply." },
  { kind: "services", title: "Head-to-head", rate: 150, a: "Microservices", b: "Modular + FIFO",
    question: "Which design protects the store at the same worker count?",
    hint: "Both reserve four workers for reports. A waits for completion. B pays for SQS, returns a receipt and shares foreground capacity between catalog and checkout." },
] as const;
export type Stage = typeof stages[number];

function endpoint(operation: string, meanServiceMs: number): Endpoint {
  return { name: operation, operation, meanServiceMs };
}

function pool(id: string, instances: number, ...endpoints: Endpoint[]): DesignNode {
  return { id, kind: "service", service: { instances, queueCapacity: 32, meanServiceMs: 1, endpoints } };
}

function pools(label: string) {
  const catalog = endpoint("catalog", 5);
  const checkout = endpoint("checkout", 50);
  const reports = endpoint("reports", 2000);
  if (label === "Monolith") return [pool("shop", 8, catalog, checkout, reports)];
  return label === "Microservices"
    ? [pool("catalog", 2, catalog), pool("checkout", 2, checkout), pool("reports", 4, reports)]
      : [pool("shop", 3, catalog, checkout), pool("publisher", 1, endpoint("reports", 1))];
}

function shop(label: string): Topology {
  const targets = pools(label);
  const nodes: DesignNode[] = [{ id: "client", kind: "client" },
    { id: "router", kind: "loadBalancer", loadBalancer: { algorithm: "byOperation", overheadMs: 0.4 } }, ...targets];
  const edges = [{ from: "client", to: "router", perCallMs: 0 },
    ...targets.map(n => ({ from: "router", to: n.id, perCallMs: 1 }))];
  if (label === "Modular + FIFO") {
    nodes.push({ id: "jobs", kind: "queue", queue: { capacity: 100, maxInFlight: 4 } }, pool("reports", 4, endpoint("reports", 2000)));
    edges.push({ from: "publisher", to: "jobs", perCallMs: 1 }, { from: "jobs", to: "reports", perCallMs: 1 });
  }
  return { nodes, edges };
}

function mixed(stage: Stage, rate: number, share: number): Pair {
  const pair = demo(steady);
  const policy = { ...pair.a.policy, balance: "" };
  return { ...pair, customTopology: true,
    workload: { ...pair.workload, rateRps: rate, durationMs: 60000, operations: [
      { name: "catalog", kind: "read", share: (92 - share) / 100 },
      { name: "checkout", kind: "write", share: 0.08 },
      { name: "reports", kind: "read", share: share / 100 },
    ] },
    a: { ...pair.a, policy, label: stage.a, topology: shop(stage.a) },
    b: { ...pair.b, policy, label: stage.b, topology: shop(stage.b) } };
}

export function growthPair(stage: Stage, rate: number, share: number): Pair {
  if (stage.kind === "services") return mixed(stage, rate, share);
  const pair = trafficPair("Sharding", rate);
  pair.workload.operations = [{ name: "lookup", kind: "read", share: 1 - share / 100 },
    { name: "purchase", kind: "write", share: share / 100 }];
  for (const side of [pair.a, pair.b]) {
    const b = side === pair.b;
    side.label = b ? stage.b : stage.a;
    side.policy.shards = stage.title === "Hot keys" || (b && stage.title === "Partitions") ? 4 : 1;
    side.policy.uniform = !(stage.title === "Hot keys" && b);
    for (const node of side.topology.nodes) configure(node, stage, b);
  }
  return pair;
}

function configure(node: DesignNode, stage: Stage, b: boolean) {
  if (node.service) node.service.instances = 12;
  if (!node.database) return;
  if (stage.title === "Read replica" && b) node.database.replicas = 1;
  if (stage.title === "Index") {
    node.database.tables = [{ name: "products", rows: 1e6, columns: [{ name: "sku", indexed: b }] }];
    node.database.queries = [{ operation: "lookup", table: "products", by: "sku", rowsMatched: 1 }];
    node.database.scanPerMillionRowsMs = 80;
  }
}
