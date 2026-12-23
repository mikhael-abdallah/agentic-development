import type { Rates } from "./cost";
import type { Design } from "@/lib/design";
import type { Topology, Workload } from "@/lib/topology";
import { ask, together, type Queues } from "./client";

export const steady = { id: "none", title: "Steady traffic", hint: "Compare routing and request policies without a fault." } as const;

export const incidents = [
  { id: "surge", title: "Traffic spike", hint: "Traffic rises to 10× the base rate, then returns to normal." },
  { id: "slow", title: "Slow service", hint: "The selected service takes 10× longer on average.", kind: "service" },
  { id: "expiry", title: "Cache stampede", hint: "All keys expire together. Each successful fetch warms one key.", kind: "cache" },
  { id: "outage", title: "Database outage", hint: "The first shard loses its primary. Replicas can still serve reads.", kind: "database" },
  { id: "storm", title: "Retry storm", hint: "Traffic rises 10×. Enable retries to measure how they amplify rejections." },
  { id: "cascade", title: "Cascading failure", hint: "One service slows down 10×. Try retries across multiple destinations.", kind: "service" },
  steady,
] as const;

export type Incident = (typeof incidents)[number];
export interface Policy {
  uniform?: boolean;
  balance: string;
  retry: string;
  coalesce: boolean;
  breaker: boolean;
  hedgeMs: number;
  inflight: number;
  shards: number;
}

export interface Arm {
  largeDatabase?: boolean;
  positions?: Design["positions"];
  label: string;
  topology: Topology;
  target: string;
  policy: Policy;
}

export interface Pair {
  prices?: Rates;
  forked?: boolean;
  customTopology: boolean;
  a: Arm;
  b: Arm;
  start: number;
  end: number;
  incident: Incident;
  workload: Workload;
}

interface Frame {
  time: number;
  arrivals: number;
  completed: number;
  failed: number;
  p50: number;
  p95: number;
  p99: number;
  rate: number;
  util: number;
  queue: number;
}

export interface Trace {
  request: number;
  operation: string;
  elapsedMs: number;
  winner: number;
  outcome: string;
  truncated: boolean;
  spans: {
    attempt: number; component: string; phase: string;
    offsetMs: number; durationMs: number; open: boolean;
  }[];
}

export interface Report {
  endpoints?: Record<string, Pick<Frame, "arrivals" | "completed" | "failed" | "p99">>;
  queueArrivals?: number;
  queues?: Queues;
  trace?: Trace;
  p99Request?: number;
  total: Frame;
  frames: Frame[];
  attempts: number;
  retries: number;
  hedges: number;
  blocked: number;
  shed: number;
  misses: number;
  joined: number;
  calls: Record<string, number>;
}

function example(replicas: number): Topology {
  return {
    nodes: [
      { id: "client", kind: "client" },
      { id: "lb", kind: "loadBalancer", loadBalancer: { algorithm: "roundRobin", overheadMs: 0.4 } },
      { id: "api", kind: "service", label: "API East", service: { instances: 3, meanServiceMs: 9, queueCapacity: 32 } },
      { id: "worker", kind: "service", label: "API West", service: { instances: 4, meanServiceMs: 6, queueCapacity: 32 } },
      { id: "cache", kind: "cache", cache: { hitLatencyMs: 0.8, hitRatio: 0.82, writePolicy: "writeThrough" } },
      { id: "db", kind: "database", database: { poolSize: 3, meanReadMs: 16, meanWriteMs: 26, replicas } },
    ],
    edges: [
      { from: "client", to: "lb" }, { from: "lb", to: "api" }, { from: "lb", to: "worker" },
      { from: "api", to: "cache" }, { from: "worker", to: "cache" }, { from: "cache", to: "db" },
    ],
  };
}

export function targets(topology: Topology, incident: Incident) {
  return topology.nodes.filter(n => "kind" in incident && n.kind === incident.kind);
}

export function capture(arm: Arm, design: Design, incident: Incident, label: string): Arm {
  const { topology, positions } = design;
  const options = targets(topology, incident);
  const target = options.find(n => n.id === arm.target) ?? options[0];
  return { ...arm, topology, positions, label, target: target?.id ?? "" };
}

const base: Policy = { balance: "roundRobin", retry: "", coalesce: false, breaker: false, hedgeMs: 0, inflight: 0, shards: 1 };

function policies(id: Incident["id"]): [Policy, Policy] {
  const least = { ...base, balance: "leastConnections" };
  if (id === "storm" || id === "cascade") {
    return [{ ...base, retry: "immediate" }, { ...least, retry: "backoff", breaker: true, inflight: 48 }];
  }
  if (id === "expiry") return [base, { ...base, coalesce: true }];
  if (id === "outage") return [base, { ...base, shards: 2 }];
  if (id === "slow") return [base, { ...least, hedgeMs: 35 }];
  if (id === "surge") return [base, { ...least, shards: 3 }];
  return [base, least];
}

export function fromCanvas(design: Design, workload: Workload): Pair {
  const policy = { ...base, balance: "" };
  const arm = { topology: design.topology, positions: design.positions, target: "", label: "Canvas", policy };
  // The canvas applies immutable updates. Each edit replaces only its own arm.
  return { a: arm, b: { ...arm }, workload, customTopology: true, incident: steady, start: 25, end: 60 };
}

export function choose(pair: Pair, incident: Incident): Pair {
  function retarget(arm: Arm) {
    const options = targets(arm.topology, incident);
    return { ...arm, target: options.find(n => n.id === arm.target)?.id ?? options[0]?.id ?? "" };
  }
  return { ...pair, incident, a: retarget(pair.a), b: retarget(pair.b) };
}

export function demo(incident: Incident = incidents[0]): Pair {
  const [a, b] = policies(incident.id);
  const replicated = incident.id === "outage";
  const right = example(replicated ? 1 : 0);
  const left = example(0);
  return {
    incident, start: 25, end: 60, customTopology: false,
    workload: { rateRps: 240, seed: 42, durationMs: 20000, warmupFraction: 0,
      operations: [{ name: "read", kind: "read", share: 0.9 }, { name: "write", kind: "write", share: 0.1 }] },
    a: { topology: left, target: targets(left, incident)[0]?.id ?? "", policy: a, label: "Two API pools" },
    b: { topology: right, target: targets(right, incident)[0]?.id ?? "", policy: b, label: replicated ? "Two pools + replica" : "Two API pools" },
  };
}

export function replayArm(pair: Pair, arm: Arm, signal: AbortSignal, options: { traceRequest?: number; drainMs?: number }) {
  const { start, end, workload } = pair;
  const { topology, target, policy } = arm;
  const id = pair.incident.id;
  let incident: string = id;
  if (id === "storm") incident = "surge";
  if (id === "cascade") incident = "slow";
  return ask("/simulate", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topology, workload, experiment: { start: incident === "none" ? 0 : start, end: incident === "expiry" || incident === "none" ? 100 : end, incident, target, policy, ...options } }),
  }) as Promise<Report>;
}

export async function compare(pair: Pair, signal: AbortSignal, traceRequest?: number) {
  const [a, b] = await together(group =>
    Promise.all([replayArm(pair, pair.a, group, { traceRequest }), replayArm(pair, pair.b, group, { traceRequest })]), signal);
  if (!Array.isArray(a.frames) || !Array.isArray(b.frames) || !a.frames.length || a.frames.some((frame, i) => frame.arrivals !== b.frames.at(i)?.arrivals)
    || a.frames.length !== b.frames.length) {
    throw new Error("The engine did not return matching arrival streams. Check the replay API.");
  }
  return { a, b, pair };
}
