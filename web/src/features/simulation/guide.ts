import { catalog } from "./catalog";
import type { NodeKind } from "@/lib/topology";
import type { Topic } from "./lessons";

interface Step {
  price: string; purpose: string; control: string; study: Topic; icon: string;
}

export const guide = catalog<NodeKind, Step>({
  queue: {
    price:"SQS FIFO · 1 million messages sent, received and deleted individually use 3 million requests. With the free million available, that costs $1.",
    icon:"M2 7h20v10H2zM7 7v10m5-10v10m5-10v10",
    purpose:"A FIFO queue acknowledges accepted messages before a worker finishes. A full buffer rejects new messages. Consumer failures are counted separately.",
    control:"In Design, open Webhook queue and raise traffic to 120 req/s. Compare the backlog before and after doubling workers and max in flight.",
    study:"scaling",
  },
  client: {
    price:"No client charge. Internet egress starts at $0.09 per billable GB.",
    icon:"M3 4h18v13H3zM12 17v4m-5 0h10",
    purpose:"The client generates the requests that enter your system. A retry creates another attempt for the same request, so a fixed arrival rate can hide growing work.",
    control:"Change the base rate or read/write mix. Compare arrivals with attempts.",
    study:"retries",
  },
  loadBalancer: {
    price:"Application Load Balancer · $0.0305/hour assuming one capacity unit.",
    icon:"M3 9h6v6H3zM16 3h6v6h-6zM16 15h6v6h-6zM9 12h3V6h4m-4 6v6h4",
    purpose:"The balancer chooses a destination for each call. Round robin rotates through pools. Least connections checks how many calls are still waiting for a response.",
    control:"Slow one pool and compare how many calls reach each service.",
    study:"routing",
  },
  service: {
    price:"Fargate · $0.04937/hour for each 1 vCPU, 2 GB task, including consumers.",
    icon:"M3 3h18v7H3zM3 14h18v7H3zM7 6.5h1m-1 11h1",
    purpose:"Each worker handles one call at a time. When every worker is busy, the service queues new arrivals. Once a bounded queue fills, the next call fails.",
    control:"Change instances or queue capacity. Zero means an unlimited queue here.",
    study:"scaling",
  },
  cache: {
    price:"ElastiCache for Valkey · $0.0256/hour per cache.t4g.small node.",
    icon:"M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5",
    purpose:"A cache answers some reads locally. A miss continues to the database. If many readers miss the same key at once, they can share a single fetch.",
    control:"Vary the hit ratio. Watch database calls after all keys expire together.",
    study:"cache-stampede",
  },
  database: {
    price:"RDS PostgreSQL · db.m6g.large starts at $0.159/hour per instance plus gp3 storage.",
    icon:"M3 6c0-5 18-5 18 0S3 11 3 6v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0",
    purpose:"Database connections limit how many queries run at once. Reads may use a replica. Writes use the primary for their shard, even when a replica is idle.",
    control:"Change pool size or read replicas. Track failures and waiting work separately.",
    study:"read-replicas",
  },
});
