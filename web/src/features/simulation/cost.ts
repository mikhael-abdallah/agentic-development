import { aws, egress, sqsUsage } from "./aws";
import type { Arm, Report } from "./replay";

export const units = {
  hours: "Hours / month",
  service: "Service instance / h",
  balancer: "Balancer / h",
  cache: "Cache / h",
  database: "DB instance / h",
  storage: "GB stored / month",
  transfer: "GB outbound",
  requests: "Extra fee per million requests",
  volume: "Million requests / month",
  gbStored: "GB per DB instance",
  outbound: "Billable outbound GB / month",
};

// RDS PostgreSQL, us-east-1, Single-AZ, 20261218175724.
// AWS SKUs NW6VUGAHAQ6UY55B, BR9ZXPSP744T8M8U and KYVYY29G957PKY3B.
export const rds = {
  standard: { name: "db.m6g.large", cpu: 2, memory: 8, hourly: 0.159 },
  large: { name: "db.m6g.xlarge", cpu: 4, memory: 16, hourly: 0.318 },
};
const defaults = {
  hours: 730, service: aws.task, balancer: aws.alb, cache: aws.valkey, database: rds.standard.hourly,
  storage: 0.115, transfer: aws.transfer, requests: 0, volume: 100, gbStored: 20, outbound: 150,
};
export type Rates = typeof defaults & { tiered?: boolean };
export const exampleRates: Rates = { ...defaults, tiered: true };

export function numericRates(book: Rates): typeof defaults {
  const copy = { ...book };
  delete copy.tiered;
  return copy;
}

export function monthly(arm: Arm, book: Rates) {
  const { nodes } = arm.topology;
  const workers = nodes.reduce((sum, n) => sum + (n.service?.instances ?? 0), 0);
  const databases = nodes.reduce((sum, n) =>
    sum + (n.database ? (1 + n.database.replicas) * arm.policy.shards : 0), 0);
  const caches = nodes.filter(n => n.kind === "cache").length;
  const balancers = nodes.filter(n => n.kind === "loadBalancer").length;
  const tier = arm.largeDatabase ? rds.large : rds.standard;
  const hourly = book.database * (tier.hourly / rds.standard.hourly);
  const compute = book.hours * (workers * book.service + databases * hourly
    + caches * book.cache + balancers * book.balancer);
  const storage = databases * book.gbStored * book.storage;
  const traffic = book.volume * book.requests + (book.tiered ? egress(book.outbound, book.transfer) : book.outbound * book.transfer);
  const total = compute + storage + traffic;
  return { tier, hourly, workers, databases, caches, balancers, compute, storage, traffic, total };
}

export function estimate(arm: Arm, report: Report, book: Rates) {
  const costs = monthly(arm, book);
  const sqs = sqsUsage(report, book.volume);
  const total = sqs ? costs.total + sqs.fee : undefined;
  const { completed, failed } = report.total;
  const success = completed + failed ? completed / (completed + failed) : undefined;
  const perMillion = success && book.volume && total !== undefined ? total / (book.volume * success) : undefined;
  return { ...costs, total, sqs, success, perMillion };
}
