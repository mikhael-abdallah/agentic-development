import { whyNotRun } from "@/lib/design";
import type { DesignNode } from "@/lib/topology";
import { pause } from "./client";
import { estimate, type Rates } from "./cost";
import { replayArm, type Arm, type Pair, type Report } from "./replay";
import { forecast } from "./forecast";
import { invalid } from "./experiment";

interface Pressure { id: string; rejected: number; queue: number; util: number }
interface Cohort { completed: number; failed: number; pending: number; p99Ms: number; pools: Pressure[] }
interface Measurement {
  p99: number; rate: number; lost: number; arrivals: number; completed: number; monthly: number;
}
interface Sample {
  frames: number[]; hot: Pressure[]; value: Measurement;
}
interface Evidence {
  name: string; seed: number; holdout: boolean; a: Measurement; b: Measurement; reason: string;
}
interface Option { name: string; arm: Arm; pool?: number }
export interface Review {
  prediction?: Awaited<ReturnType<typeof forecast>>;
  pressure?: Pressure; rows: Evidence[]; calls: number; winner?: Pair; message: string;
}
interface Job {
  predict?: boolean; pair: Pair; rates: Rates; signal: AbortSignal; progress: (n: number) => void;
}

function scale(node: DesignNode): DesignNode[] {
  const { service, database } = node;
  if (service && service.instances < 10000) {
    return [{ ...node, service: { ...service, instances: service.instances + 1 } }];
  }
  if (!database) return [];
  const choices: DesignNode[] = [];
  if (database.poolSize < 10000) choices.push({ ...node, database: { ...database, poolSize: database.poolSize + 1 } });
  if (database.replicas < 32) choices.push({ ...node, database: { ...database, replicas: database.replicas + 1 } });
  return choices;
}

function describe(node: DesignNode, next: DesignNode) {
  if (next.service) return node.id + " · Add one worker to reduce queuing";
  if (next.database?.poolSize !== node.database?.poolSize) return node.id + " · Add one slot per DB to reduce waits";
  return node.id + " · Add one read replica per shard to offload reads";
}

function ideas(pair: Pair, pressure: Pressure[]) {
  const a = pair.a;
  const { topology, policy } = a;
  const { nodes } = topology;
  const options: Option[] = [];
  const add = (name: string, arm: Arm, pool?: number) => {
    if (whyNotRun(arm.topology) || invalid({ ...pair, b: arm })) return;
    options.push({ name, pool, arm: { ...arm, label: name.slice(0, 512) } });
  };
  for (const [pool, point] of pressure.entries()) {
    const original = nodes.find(n => n.id === point.id);
    if (!original) continue;
    for (const next of scale(original)) {
      const changed = nodes.map(n => n === original ? next : n);
      add(describe(original, next), { ...a, topology: { ...topology, nodes: changed } }, pool);
    }
    if (options.length >= 3) break;
  }
  if (!policy.coalesce && nodes.some(n => n.cache)) {
    add("Coalesce misses to reduce duplicate reads", { ...a, policy: { ...policy, coalesce: true } });
  }
  if (policy.balance !== "leastConnections" && nodes.some(n => n.loadBalancer && n.loadBalancer.algorithm !== "byOperation" && (policy.balance || n.loadBalancer.algorithm !== "leastConnections"))) {
    add("Least connections to spread active traffic", { ...a, policy: { ...policy, balance: "leastConnections" } });
  }
  return options.slice(0, 5);
}

function measure(report: Report & { cohort?: Cohort }, arm: Arm, rates: Rates): Sample {
  const { cohort: c, frames, total } = report;
  if (!c || frames.length !== 40 || !total.arrivals || c.completed + c.failed + c.pending !== total.arrivals) {
    throw new Error("Missing arrival accounting. Increase the sample or check the engine version.");
  }
  const monthly = estimate(arm, report, rates).total;
  if (monthly === undefined) throw new Error("Missing SQS sample. Increase the run duration or check the engine version.");
  const hot = c.pools.toSorted((x,y) => y.rejected - x.rejected || y.queue - x.queue || y.util - x.util);
  return { frames: frames.map(f => f.arrivals), hot,
    value: { p99: c.p99Ms, lost: c.failed + c.pending, completed: c.completed,
      rate: total.rate, arrivals: total.arrivals, monthly } };
}

function judge(a: Sample, b: Sample) {
  const x = a.value;
  const y = b.value;
  if (x.arrivals !== y.arrivals || a.frames.some((n,i) => n !== b.frames.at(i))) {
    throw new Error("Arrival streams differ. No recommendation.");
  }
  if (y.lost > x.lost) return "More loss";
  if (y.rate < x.rate * 0.99) return "Throughput down >1%";
  if (Math.min(x.completed,y.completed) < 1000) return "Too few completions";
  if (x.p99 <= 0 || y.p99 > x.p99 * 0.95) return "p99 gain below 5%";
  return "";
}

function runner(job: Job, record: Review) {
  return async (arm: Arm, seed: number) => {
    const { signal, pair, progress, rates } = job;
    signal.throwIfAborted();
    if (record.calls) await pause(225, signal);
    const workload = { ...pair.workload, seed };
    progress(++record.calls);
    const report = await replayArm({ ...pair, workload }, arm, signal, { drainMs: 2000 });
    return measure(report, arm, rates);
  };
}

function row(option: Option, seed: number, a: Sample, b: Sample): Evidence {
  return { name: option.name, seed, a: a.value, b: b.value, reason: judge(a,b), holdout: false };
}

export async function review(job: Job): Promise<Review> {
  const { pair } = job;
  const { seed } = pair.workload;
  const result: Review = { rows: [], calls: 0, message: "No tested alternative met every goal." };
  const run = runner(job, result);
  const base = await run(pair.a, seed);
  result.pressure = base.hot.at(0);
  if (base.value.completed < 1000) {
    result.message = "Need 1,000 successful arrivals. Increase the run length or relieve overload.";
    return result;
  }
  const shortlist: { option: Option; value: Measurement }[] = [];
  const options = ideas(pair, base.hot);
  if (job.predict) {
    const pools = base.hot.map(({ id, ...load }, pool) => ({
      ...load, pool, type: pair.a.topology.nodes.find(n => n.id === id)?.kind ?? "unknown",
    }));
    result.prediction = await forecast({ pools, rate: base.value.rate, incident: pair.incident.id,
      latency: base.value.p99, lost: base.value.lost }, options, job.signal);
  }
  for (const option of options) {
    const b = await run(option.arm, seed);
    const evidence = row(option, seed, base, b);
    result.rows.push(evidence);
    if (!evidence.reason) shortlist.push({ option, value: b.value });
  }
  const leader = shortlist.toSorted((x,y) => x.value.p99 - y.value.p99 || x.value.monthly - y.value.monthly).at(0);
  if (!leader) return result;
  const { option } = leader;
  // Select only once on the original seed. Neither validation result is used
  // to select a second candidate or tune the thresholds.
  for (const offset of [104729, 130363]) {
    const reserved = (seed % 2147483647 + offset) % 2147483647;
    const a = await run(pair.a, reserved);
    const b = await run(option.arm, reserved);
    result.rows.push({ ...row(option, reserved, a, b), holdout: true });
  }
  if (result.rows.some(r => r.holdout && r.reason)) {
    result.message = "The leading change failed validation. Keep A.";
    return result;
  }
  result.winner = { ...pair, b: option.arm, customTopology: true, prices: job.rates };
  result.message = "Verified on three seeds · " + option.name;
  return result;
}
