import type { Workload } from "@/lib/topology";
import { ask, pause } from "./client";
import type { Arm, Report } from "./replay";

interface Pool { id: string; queue: number; util: number; rejected: number }
interface Cohort {
  failed: number; completed: number; pending: number; pendingAtHorizon: number; p99Ms: number; pools: Pool[];
}
export interface Target { latency: number; losses: number; growth: number }
export interface Scan { arm: Arm; workload: Workload; target: Target }
export interface Trial {
  seed: number; rate: number; checking: boolean; throughput: number; p99?: number;
  losses: number; pending: number; growth: number; pressure?: Pool; cause: string;
}
interface Range { low?: number; high?: number }
export interface Bounds extends Range { confirmed: boolean; message: string }
type Log = (trial: Trial) => void;

const average = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;

function limiting(pools: Pool[]) {
  return pools.toSorted((a, b) => b.rejected - a.rejected || b.queue - a.queue || b.util - a.util).at(0);
}

function summarize(report: Report & { cohort?: Cohort }, input: Workload, target: Target, checking: boolean): Trial {
  const { total, cohort, frames } = report;
  if (!cohort || frames.length !== 40 || !total.arrivals
    || cohort.completed + cohort.failed + cohort.pending !== total.arrivals) {
    throw new Error("Arrival accounting unavailable. Check the engine version and sample size.");
  }
  const losses = (cohort.failed + cohort.pending) * 100 / total.arrivals;
  const depths = frames.map(f => f.queue);
  const growth = average(depths.slice(30)) - average(depths.slice(20, 30));
  const p99 = cohort.completed ? cohort.p99Ms : undefined;
  const cause = reason({ p99, losses, growth, completed: cohort.completed }, target);
  return { rate: input.rateRps, seed: input.seed, checking, throughput: total.rate,
    p99, losses, growth, pending: cohort.pending, pressure: limiting(cohort.pools), cause };
}

function reason(point: { p99?: number; losses: number; growth: number; completed: number }, target: Target) {
  if (point.losses > target.losses) return "Loss";
  if (point.growth > target.growth) return "Queue";
  if (point.completed < 1000) return "Small sample";
  if (point.p99 === undefined || point.p99 > target.latency) return "p99";
  return "";
}

async function testRate(scan: Scan, input: Workload, signal: AbortSignal, checking: boolean) {
  const { topology, policy } = scan.arm;
  const experiment = { policy, incident: "none", target: "", start: 0, end: 100, drainMs: 2000 };
  const report = await ask("/simulate", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topology, workload: input, experiment }),
  }) as Report & { cohort?: Cohort };
  return summarize(report, input, scan.target, checking);
}

interface Search { scan: Scan; signal: AbortSignal; log: Log; count: number }

async function probe(job: Search, rateRps: number, checking: boolean) {
  const { scan, signal, log } = job;
  const step = scan.workload.seed > Number.MAX_SAFE_INTEGER - 8 ? -1 : 1;
  let failures = 0;
  for (let i = checking ? 3 : 0; i < (checking ? 8 : 3); i++) {
    signal.throwIfAborted();
    if (job.count++) await pause(220, signal);
    const trial = await testRate(scan, { ...scan.workload, rateRps, seed: scan.workload.seed + i * step }, signal, checking);
    signal.throwIfAborted();
    log(trial);
    if (trial.cause === "Small sample") throw new Error("Fewer than 1,000 successes. Increase the duration or starting load.");
    if (trial.cause) failures++;
  }
  return failures;
}

function nextRate({ low, high }: Range, rate: number) {
  if (low === undefined) return rate / 2;
  if (high === undefined) return rate * 2;
  return (low + high) / 2;
}

interface Candidates { passed: number[]; failed: number[] }

async function boundary(job: Search, candidates: number[], failures: number) {
  // Widen to a previously explored point when confirmation is noisy.
  // Never turn mixed outcomes into a precise capacity estimate.
  for (const rate of candidates.slice(-3).reverse()) {
    if (await probe(job, rate, true) === failures) return rate;
  }
  return undefined;
}

async function confirm(job: Search, points: Candidates): Promise<Bounds> {
  const low = await boundary(job, points.passed, 0);
  const high = await boundary(job, points.failed, 5);
  if (low === undefined || high === undefined) {
    return { confirmed: false, message: "Inconclusive. Additional seeds disagree near the boundary. Try a longer run." };
  }
  const message = high > low * 1.05
    ? "Wider interval because seeds disagreed. Five confirmation seeds agree at each displayed endpoint."
    : "Both endpoints agree across five additional seeds.";
  return { low, high, confirmed: true, message };
}

// At most nine exploratory loads × three seeds plus six five-seed confirmations.
export async function search(scan: Scan, signal: AbortSignal, log: Log): Promise<Bounds> {
  const job = { scan, signal, log, count: 0 };
  const range: Range = {};
  const points: Candidates = { passed: [], failed: [] };
  const ceiling = Math.floor(200_000_000 / scan.workload.durationMs);
  let rate = Math.min(ceiling, scan.workload.rateRps);
  for (let point = 0; point < 9; point++) {
    const failures = await probe(job, rate, false);
    if (failures) {
      range.high = rate;
      points.failed.push(rate);
    } else {
      range.low = rate;
      points.passed.push(rate);
    }
    if (range.low && range.high && range.high <= range.low * 1.05) {
      return confirm(job, points);
    }
    const next = Math.min(ceiling, nextRate(range, rate));
    if (rate === next || next < 0.001) break;
    rate = next;
  }
  return { ...range, confirmed: false, message: "Exploration limit reached. Only the tested points are known." };
}

// Re-test one change at the failed load using exactly the same five seeds.
// Confirmation at one point cannot measure the new capacity ceiling.
export async function checkChange(scan: Scan, rate: number, signal: AbortSignal) {
  const samples: Trial[] = [];
  const job = { scan, signal, log: (t: Trial) => samples.push(t), count: 0 };
  const failed = await probe(job, rate, true);
  return { failed, p99: Math.max(...samples.map(t => t.p99 ?? 0)),
    throughput: average(samples.map(t => t.throughput)) };
}
