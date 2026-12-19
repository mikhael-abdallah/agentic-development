import type { Report } from "./replay";

// us-east-1 On-Demand. The price lists and sizing assumptions are linked in Learn.
export const aws = {
  task: 0.04048 + 2 * 0.004445,
  alb: 0.0225 + 0.008,
  valkey: 0.0256,
  transfer: 0.09,
};

function band(amount: number, start: number, end: number) {
  return Math.max(0, Math.min(amount, end) - start);
}

// The outbound field is billable GB after any account-wide allowance.
export function egress(gb: number, rate: number) {
  if (rate !== aws.transfer) return gb * rate;
  return band(gb, 0, 10240) * rate + band(gb, 10240, 51200) * 0.085
    + band(gb, 51200, 153600) * 0.07 + Math.max(0, gb - 153600) * 0.05;
}

// Volumes are in millions. Pool all FIFO queues before applying the shared allowance.
export function fifo(millions: number) {
  return band(millions, 1, 100000) * 0.5 + band(millions, 100000, 200000) * 0.4
    + Math.max(0, millions - 200000) * 0.35;
}

export function sqsUsage(report: Report, volume: number) {
  // Queue snapshots include warmup. The usual total.arrivals excludes it.
  if (volume > 0 && report.queues && !report.queueArrivals) return undefined;
  const scale = report.queueArrivals ? volume / report.queueArrivals : 0;
  let sends = 0;
  let receives = 0;
  let deletes = 0;
  for (const q of Object.values(report.queues ?? {})) {
    sends += q.accepted;
    receives += q.processed + q.failed + q.inFlight;
    deletes += q.processed;
  }
  const operations = (sends + receives + deletes) * scale;
  return { sends: sends * scale, receives: receives * scale, deletes: deletes * scale,
    operations, fee: fifo(operations) };
}
