import type { Topology } from "@/lib/topology";
import { fifo } from "./aws";
import { monthly, type Rates } from "./cost";
import { demo, steady, type Pair } from "./replay";

function pipeline(queued: boolean): Topology {
  const nodes: Topology["nodes"] = [
    { id: "client", kind: "client" },
    { id: "producer", kind: "service", label: "Webhook API",
      service: { instances: 1, meanServiceMs: 1, queueCapacity: 32 } },
    { id: "consumer", kind: "service", label: "Workers",
      service: { instances: 2, meanServiceMs: 20, queueCapacity: 100 } },
  ];
  if (queued) nodes.splice(2, 0, { id: "jobs", kind: "queue", label: "FIFO",
    queue: { capacity: 100, maxInFlight: 2 } });
  const edges = [{ from: "client", to: "producer" },
    { from: "producer", to: queued ? "jobs" : "consumer", perCallMs: 1 }];
  if (queued) edges.push({ from: "jobs", to: "consumer", perCallMs: 1 });
  return { nodes, edges };
}

export function processingPair(rate: number, rates: Rates): Pair {
  const pair = demo(steady);
  const policy = { ...pair.a.policy, balance: "" };
  return { ...pair, customTopology: true,
    workload: { ...pair.workload, rateRps: rate, durationMs: 60000, operations: [{ name: "publish", kind: "write", share: 1 }] },
    prices: { ...rates, volume: rate * rates.hours * 3600 / 1e6 },
    a: { topology: pipeline(false), policy, label: "Synchronous", target: "" },
    b: { topology: pipeline(true), policy, label: "Queued", target: "" } };
}

// Go Replay, processingPair, seed 42. Times are p99 ms. All dispatched jobs that
// finish succeed, so each completed job produces one receive and one delete.
export const loads = [
  { rate: 30, arrivals: 1745, sync: 94.691665, done: 1745, failed: 0,
    ack: 5.222528, finish: 95.691665, processed: 1745, rejected: 0, waiting: 0, active: 0 },
  { rate: 50, arrivals: 2919, sync: 98.727232, done: 2917, failed: 0,
    ack: 5.683222, finish: 102.423037, processed: 2917, rejected: 0, waiting: 0, active: 2 },
  { rate: 60, arrivals: 3475, sync: 112.348419, done: 3473, failed: 0,
    ack: 5.793727, finish: 117.070778, processed: 3473, rejected: 0, waiting: 0, active: 2 },
  { rate: 70, arrivals: 4092, sync: 132.553172, done: 4091, failed: 0,
    ack: 5.814016, finish: 142.321752, processed: 4091, rejected: 0, waiting: 0, active: 1 },
  { rate: 75, arrivals: 4375, sync: 142.792061, done: 4371, failed: 0,
    ack: 5.86501, finish: 160.28018, processed: 4371, rejected: 0, waiting: 2, active: 2 },
  { rate: 80, arrivals: 4678, sync: 161.552976, done: 4677, failed: 0,
    ack: 5.86501, finish: 185.043525, processed: 4677, rejected: 0, waiting: 0, active: 1 },
  { rate: 85, arrivals: 4997, sync: 188.260727, done: 4994, failed: 0,
    ack: 5.86501, finish: 228.810574, processed: 4994, rejected: 0, waiting: 1, active: 2 },
  { rate: 90, arrivals: 5265, sync: 231.877403, done: 5263, failed: 0,
    ack: 5.878647, finish: 290.872011, processed: 5263, rejected: 0, waiting: 0, active: 2 },
  { rate: 95, arrivals: 5576, sync: 290.775197, done: 5566, failed: 0,
    ack: 5.879328, finish: 390.291116, processed: 5559, rejected: 0, waiting: 15, active: 2 },
  { rate: 100, arrivals: 5878, sync: 394.420571, done: 5851, failed: 0,
    ack: 5.885676, finish: 1069.149546, processed: 5767, rejected: 14, waiting: 95, active: 2 },
  { rate: 120, arrivals: 7126, sync: 1189.443753, done: 6005, failed: 1029,
    ack: 6.059065, finish: 1266.239793, processed: 5735, rejected: 1294, waiting: 94, active: 2 },
] as const;

export interface Goals { reply: number; finish: number; premium: number }

export function compareJobs(row: typeof loads[number], goals: Goals, rates: Rates) {
  const pair = processingPair(row.rate, rates);
  const volume = row.rate * rates.hours * 3600 / 1e6;
  const baseline = monthly(pair.a, { ...rates, volume }).total;
  const sends = row.processed + row.active + row.waiting;
  const fee = fifo((sends + row.processed * 2 + row.active) * (volume / row.arrivals));
  const sync = row.failed === 0 && row.done >= row.arrivals * 0.99 && row.sync <= Math.min(goals.reply, goals.finish);
  const queued = row.rejected === 0 && row.processed >= row.arrivals * 0.99 &&
    row.ack <= goals.reply && row.finish <= goals.finish;
  return { ...row, pair, volume, baseline, fee, choice: decision(sync, queued, fee <= goals.premium) };
}

function decision(sync: boolean, queued: boolean, fits: boolean) {
  if (sync) return "Sync";
  if (!queued) return "Neither";
  return fits ? "Queue" : "Over budget";
}
