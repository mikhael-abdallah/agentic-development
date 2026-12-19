import { rds } from "./cost";
import { catalog } from "./catalog";
import type { Topology } from "@/lib/topology";
import { demo, steady, type Pair } from "./replay";

export const databaseChoices = ["Scale up vs out", "Scale up", "Sharding", "6 shards"] as const;
export const serviceChoices = ["3 vs 2+1", "3 vs 3+1", "4 vs 3+1"] as const;
export const changes = [...databaseChoices, ...serviceChoices, "Cache", "API workers"] as const;
export type Change = typeof changes[number];

export const lessons = catalog<Change, { question: string; a: string; b: string; why: string; cost: string }>({
  "Scale up vs out": {
    question: "One larger database or three shards?",
    a: "1 × db.m6g.xlarge · 4 vCPUs · 16 GiB",
    b: "3 × db.m6g.large · 6 vCPUs · 24 GiB total",
    why: "The larger instance pools six query slots across all keys. Shards have nine connections in total, but a busy key can only use its own shard. Compare at 320 req/s with a 150 ms goal. Then try six shards.",
    cost: "The xlarge instance costs twice the large hourly rate. Sharding pays for three instances and storage per instance. The model excludes migration, rebalancing and cross-shard queries.",
  },
  "6 shards": {
    question: "When do six shards earn their cost?",
    a: "1 × db.m6g.xlarge · 4 vCPUs · 16 GiB",
    b: "6 × db.m6g.large · 12 vCPUs · 48 GiB total",
    why: "Each shard owns three query slots. At 400 req/s, compare the unfinished work with a single queue on the larger instance. At 500 req/s, check whether either design still meets your goal.",
    cost: "Six shards triple the compute bill of one xlarge and provision six storage volumes. Test key skew and the cost of cross-shard transactions before committing.",
  },
  "Scale up": {
    question: "How far can one database go?",
    a: "1 × db.m6g.large · 2 vCPUs · 8 GiB",
    b: "1 × db.m6g.xlarge · 4 vCPUs · 16 GiB",
    why: "Vertical scaling gives one machine more capacity. We double vCPUs and memory, then model twice as many concurrent queries. A single query takes the same time on both tiers.",
    cost: "The larger instance doubles the hourly compute price and keeps one storage allocation. Try 200 req/s, then see whether either tier can keep up at 320.",
  },
  "3 vs 2+1": {
    question: "Should you split a replicated monolith?",
    a: "3 monolith replicas",
    b: "2 catalog replicas → 1 pricing service",
    why: "Each monolith replica handles the whole request. Splitting the same three workers dedicates two to catalog and one to pricing. Idle pricing capacity cannot help a full catalog queue.",
    cost: "Compare 200 req/s with a 100 ms goal. Both designs pay for three workers. The split adds a network hop and a second queue. Try adding one catalog replica next.",
  },
  "3 vs 3+1": {
    question: "What if only catalog scales out?",
    a: "3 monolith replicas",
    b: "3 catalog replicas → 1 pricing service",
    why: "One extra catalog worker increases capacity while pricing stays at one. At 320 req/s, compare successful completions and failures as well as p99.",
    cost: "B pays for a fourth worker. Switch to 4 vs 3+1 to see whether a fourth monolith replica buys the same improvement.",
  },
  "4 vs 3+1": {
    question: "Where should the fourth worker go?",
    a: "4 monolith replicas",
    b: "3 catalog replicas → 1 pricing service",
    why: "All four monolith replicas can handle either part of a request. The two microservices scale independently, but every request still needs both. Check the result at 320 req/s with a 150 ms goal.",
    cost: "Equal worker counts give equal compute prices here. Independent deployments, network billing, failure isolation and the cost of operating two services are outside this estimate.",
  },
  Sharding: {
    question: "When should you split a database?",
    a: "1 × db.m6g.large · 2 vCPUs · 8 GiB",
    b: "3 × db.m6g.large · 6 vCPUs · 24 GiB total",
    why: "Each key maps to one shard. Three pools give you nine connections instead of three. A hot key can still overload one pool.",
    cost: "Compare with Scale up before splitting the data. Sharding adds routing, rebalancing and cross-shard query costs that this simulation leaves out.",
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

type Setup = "six" | "standard" | "large" | "sharded" | "cached" | "single" | "mono3" | "mono4" | "split2" | "split3";
const designs = catalog<Change, [Setup, Setup]>({
  "6 shards": ["large", "six"], Sharding: ["standard", "sharded"], "Scale up": ["standard", "large"], "Scale up vs out": ["large", "sharded"],
  Cache: ["standard", "cached"], "API workers": ["single", "cached"],
  "3 vs 2+1": ["mono3", "split2"], "3 vs 3+1": ["mono3", "split3"], "4 vs 3+1": ["mono4", "split3"],
});

function services(setup: Setup): Topology {
  const split = setup === "split2" || setup === "split3";
  const workers = setup === "mono4" ? 4 : 3;
  const design = topology(setup === "split2" ? 2 : workers, true);
  for (const node of design.nodes) {
    if (!node.service) continue;
    node.label = split ? "Catalog" : "Monolith";
    node.service.meanServiceMs = split ? 8 : 10;
  }
  if (split) {
    design.nodes.push({ id: "pricing", label: "Pricing", kind: "service",
      service: { instances: 1, meanServiceMs: 2, queueCapacity: 32 } });
    design.edges = design.edges.filter(e => e.from !== "api");
    design.edges.push({ from: "api", to: "pricing", perCallMs: 2 }, { from: "pricing", to: "cache" });
  }
  return design;
}

function build(setup: Setup): Topology {
  switch (setup) {
    case "cached": return topology(4, true);
    case "single": return topology(1, true);
    case "six": case "standard": case "sharded": return topology(4, false);
    case "large": {
      const design = topology(4, false);
      for (const node of design.nodes) {
        if (node.database) node.database.poolSize *= rds.large.cpu / rds.standard.cpu;
      }
      return design;
    }
    case "mono3": case "mono4": case "split2": case "split3": return services(setup);
  }
}

export function trafficPair(change: Change, rate: number): Pair {
  const pair = demo(steady);
  const [a, b] = designs(change);
  function arm(setup: Setup, label: string): Pair["a"] {
    const partitions = setup === "six" ? 6 : 1;
    return { label: label + " · " + change, target: "", topology: build(setup),
      ...(setup === "large" && { largeDatabase: true }),
      policy: { ...pair.a.policy, balance: "", shards: setup === "sharded" ? 3 : partitions } };
  }
  return { ...pair, customTopology: true, workload: { ...pair.workload, rateRps: rate },
    a: arm(a, "Baseline"), b: arm(b, "Alternative") };
}

// Go da5be72, replayArm(trafficPair(...)), seed 42, 20 s. DB calls include in-flight work.
type Reading = [p99Ms: number, failed: number, completed: number, dbCalls: number];
function sample(rate: number, arrivals: number, runs: Record<Setup, Reading>) {
  const get = catalog<Setup, Reading>(runs);
  function read(change: Change): [Reading, Reading] {
    const [a, b] = designs(change);
    return [get(a), get(b)];
  }
  return { rate, arrivals, read };
}

export const samples = [
  sample(30, 591, {
    standard: [94.8, 0, 591, 591], large: [91.8, 0, 591, 591], six: [91.8, 0, 591, 591], sharded: [91.8, 0, 591, 591],
    cached: [75.8, 0, 591, 147], single: [77.0, 0, 591, 147],
    mono3: [81.1, 0, 591, 147], mono4: [81.1, 0, 591, 147], split2: [82.4, 0, 591, 147], split3: [82.4, 0, 591, 147],
  }),
  sample(110, 2125, {
    standard: [91.8, 0, 2123, 2124], large: [83.5, 0, 2123, 2124], six: [86.1, 0, 2123, 2124], sharded: [86.8, 0, 2123, 2124],
    cached: [68.1, 0, 2124, 553], single: [92.8, 0, 2124, 553],
    mono3: [75.7, 0, 2123, 553], mono4: [73.4, 0, 2123, 553], split2: [79.0, 0, 2124, 553], split3: [74.3, 0, 2124, 553],
  }),
  sample(130, 2518, {
    standard: [98.9, 0, 2516, 2518], large: [84.3, 0, 2516, 2518], six: [86.8, 0, 2516, 2518], sharded: [92.4, 0, 2516, 2518],
    cached: [71.5, 0, 2517, 649], single: [118.0, 0, 2516, 649],
    mono3: [80.9, 0, 2517, 649], mono4: [78.5, 0, 2517, 649], split2: [85.3, 0, 2516, 649], split3: [80.1, 0, 2517, 649],
  }),
  sample(150, 2919, {
    standard: [131.4, 0, 2916, 2918], large: [84.6, 0, 2916, 2918], six: [86.8, 0, 2916, 2918], sharded: [92.4, 0, 2916, 2918],
    cached: [76.7, 0, 2917, 753], single: [157.1, 0, 2903, 748],
    mono3: [82.9, 0, 2915, 753], mono4: [81.5, 0, 2915, 753], split2: [89.7, 0, 2913, 753], split3: [84.8, 0, 2915, 753],
  }),
  sample(200, 3891, {
    standard: [1947.7, 0, 3478, 3889], large: [86.8, 0, 3887, 3889], six: [93.5, 0, 3887, 3889], sharded: [97.2, 0, 3887, 3889],
    cached: [78.3, 0, 3888, 1001], single: [271.6, 561, 3297, 849],
    mono3: [89.5, 0, 3888, 1001], mono4: [83.5, 0, 3888, 1001], split2: [111.0, 0, 3887, 1001], split3: [88.9, 0, 3887, 1001],
  }),
  sample(320, 6319, {
    standard: [8587.9, 0, 3487, 6319], large: [136.5, 0, 6291, 6319], six: [100.7, 0, 6314, 6319], sharded: [226.7, 0, 6286, 6319],
    cached: [86.0, 0, 6313, 1614], single: [289.1, 2925, 3363, 844],
    mono3: [177.5, 382, 5916, 1510], mono4: [101.0, 0, 6312, 1613], split2: [218.5, 1337, 4947, 1248], split3: [114.0, 0, 6312, 1613],
  }),
  sample(400, 7931, {
    standard: [10819.1, 0, 3489, 7930], large: [2476.5, 0, 6940, 7930], six: [144.8, 0, 7924, 7930], sharded: [2604.4, 0, 7400, 7930],
    cached: [101.9, 0, 7929, 2027], single: [298.6, 4554, 3344, 881],
    mono3: [196.8, 1874, 6023, 1524], mono4: [153.0, 122, 7779, 1996], split2: [225.1, 2906, 4992, 1304], split3: [171.2, 493, 7396, 1891],
  }),
  sample(500, 9883, {
    standard: [12610.5, 0, 3490, 9882], large: [5932.5, 0, 6945, 9882], six: [1203.2, 0, 9656, 9882], sharded: [6002.3, 0, 8365, 9882],
    cached: [163.2, 0, 9874, 2522], single: [295.7, 6488, 3363, 898],
    mono3: [201.5, 3797, 6051, 1563], mono4: [174.1, 1819, 8028, 2017], split2: [224.3, 4768, 5078, 1298], split3: [186.8, 2300, 7548, 1909],
  }),
] as const;
