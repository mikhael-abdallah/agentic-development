import { catalog } from "./catalog";
import type { Topology } from "@/lib/topology";
import { demo, steady, type Pair } from "./replay";

export const changes = ["Sharding", "Cache", "API workers"] as const;
export type Change = typeof changes[number];

export const lessons = catalog<Change, { question: string; a: string; b: string; why: string; cost: string }>({
  Sharding: {
    question: "When should you split a database?",
    a: "4 workers → 1 database",
    b: "4 workers → 3 shards",
    why: "Each key maps to one shard. Three pools give you nine connections instead of three. A hot key can still overload one pool.",
    cost: "Before splitting the data, try a larger pool on one database. Sharding adds routing, rebalancing and cross-shard query costs that this simulation leaves out.",
  },
  Cache: {
    question: "Can a cache buy time before sharding?",
    a: "4 workers → 1 database",
    b: "4 workers → cache → 1 database",
    why: "The cache answers 82% of reads in 0.8 ms. Writes still reach the database. Compare database calls to see how much work disappears.",
    cost: "A warm cache helps a read-heavy catalog. Try 200 req/s in Compare A/B. Weigh the drop in database calls against cache costs and the risk of stale reads.",
  },
  "API workers": {
    question: "Will more workers clear the queue?",
    a: "1 worker → cache → 1 database",
    b: "4 workers → cache → 1 database",
    why: "One worker takes 6 ms on average, so it can handle about 167 requests per second. Bursts can fill the 32 waiting slots even before that average.",
    cost: "Extra workers cost compute. They can also move the bottleneck downstream. Check failures alongside latency because rejected requests never enter p99.",
  },
});

function topology(workers: number, cache: boolean): Topology {
  const nodes: Topology["nodes"] = [
    { id: "client", kind: "client" },
    { id: "lb", kind: "loadBalancer", loadBalancer: { algorithm: "roundRobin", overheadMs: 0.4 } },
    { id: "api", kind: "service", service: { instances: workers, meanServiceMs: 6, queueCapacity: 32 } },
  ];
  if (cache) nodes.push({ id: "cache", kind: "cache",
    cache: { hitLatencyMs: 0.8, hitRatio: 0.82, writePolicy: "writeThrough" } });
  nodes.push({ id: "db", kind: "database", database: { poolSize: 3, meanReadMs: 16, meanWriteMs: 26, replicas: 0 } });
  const edges = [{ from: "client", to: "lb" }, { from: "lb", to: "api" }];
  if (cache) edges.push({ from: "api", to: "cache" });
  edges.push({ from: cache ? "cache" : "api", to: "db" });
  return { nodes, edges };
}

export function trafficPair(change: Change, rate: number): Pair {
  const pair = demo(steady);
  const workers = change === "API workers";
  const policy = { ...pair.a.policy, balance: "" };
  pair.customTopology = true;
  pair.workload.rateRps = rate;
  pair.a = { label: "Baseline · " + change, target: "", topology: topology(workers ? 1 : 4, workers), policy };
  pair.b = { label: "Alternative · " + change, target: "", topology: topology(4, change !== "Sharding"),
    policy: { ...policy, shards: change === "Sharding" ? 3 : 1 } };
  return pair;
}

// Go 0cd50fd, replayArm(trafficPair(...)), seed 42, 20 s. DB calls include in-flight work.
type Reading = [p99Ms: number, failed: number, completed: number, dbCalls: number];
function sample(rate: number, arrivals: number, ...runs: [Reading, Reading, Reading, Reading]) {
  const [direct, cached, split, single] = runs;
  const read = catalog<Change, [Reading, Reading]>({
    Sharding: [direct, split], Cache: [direct, cached], "API workers": [single, cached],
  });
  return { rate, arrivals, read };
}

export const samples = [
  sample(30, 591, [94.8, 0, 591, 591], [75.8, 0, 591, 147], [91.8, 0, 591, 591], [77.0, 0, 591, 147]),
  sample(110, 2125, [91.8, 0, 2123, 2124], [68.1, 0, 2124, 553], [86.8, 0, 2123, 2124], [92.8, 0, 2124, 553]),
  sample(130, 2518, [98.9, 0, 2516, 2518], [71.5, 0, 2517, 649], [92.4, 0, 2516, 2518], [118.0, 0, 2516, 649]),
  sample(150, 2919, [131.4, 0, 2916, 2918], [76.7, 0, 2917, 753], [92.4, 0, 2916, 2918], [157.1, 0, 2903, 748]),
  sample(200, 3891, [1947.7, 0, 3478, 3889], [78.3, 0, 3888, 1001], [97.2, 0, 3887, 3889], [271.6, 561, 3297, 849]),
  sample(320, 6319, [8587.9, 0, 3487, 6319], [86.0, 0, 6313, 1614], [226.7, 0, 6286, 6319], [289.1, 2925, 3363, 844]),
  sample(500, 9883, [12610.5, 0, 3490, 9882], [163.2, 0, 9874, 2522], [6002.3, 0, 8365, 9882], [295.7, 6488, 3363, 898]),
] as const;
