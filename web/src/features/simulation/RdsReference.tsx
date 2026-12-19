import { exampleRates, type Rates } from "./cost";

const catalog = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/";
const sources = [
  ["Fargate", "AmazonECS/20261210175500"],
  ["ALB", "AWSELB/20261210175411"],
  ["ElastiCache", "AmazonElastiCache/20261210175511"],
  ["SQS", "AWSQueueService/20261210175425"],
  ["Data transfer", "AWSDataTransfer/20261216201215"],
  ["RDS", "AmazonRDS/20261218175724"],
] as const;

function description(rates: Rates) {
  if (rates.database !== exampleRates.database || rates.storage !== exampleRates.storage) return "Custom DB rates in use.";
  const defaults = new Map(Object.entries(exampleRates));
  const prices = new Set(["service", "balancer", "cache", "transfer", "requests"]);
  const custom = Object.entries(rates).some(([k, v]) => prices.has(k) && defaults.get(k) !== v);
  return custom || !rates.tiered ? "Custom rates in use." : "AWS On-Demand rates.";
}

export function RdsReference({ rates }: Readonly<{ rates: Rates }>) {
  return <div className="rds-reference">
    <small>{description(rates)} AWS reference · us-east-1. Latency and throughput are simulated.</small>
    <details>
      <summary>AWS capacity and price sources</summary>
      <p>US East (N. Virginia) · December 2026 · USD. These reference prices stay visible when you edit rates.</p>
      <ul>
        <li>Service or consumer · one Linux x86 Fargate task per instance, 1 vCPU + 2 GB at $0.04937/hour.</li>
        <li>Application Load Balancer · $0.0225/hour plus one assumed capacity unit at $0.008/hour. Actual usage varies with connections, bytes and rules.</li>
        <li>ElastiCache for Valkey · one cache.t4g.small node at $0.0256/hour per cache.</li>
        <li>RDS PostgreSQL Single-AZ · db.m6g.large (2 vCPUs, 8 GiB) at $0.159/hour or db.m6g.xlarge (4 vCPUs, 16 GiB) at $0.318/hour. gp3 costs $0.115/GB per month per instance.</li>
        <li>SQS FIFO · first million requests free across all queues in one design. Then $0.50/million up to 100 billion, $0.40 up to 200 billion and $0.35 above that.</li>
        <li>Internet egress · enter GB after any shared free allowance. Default 150 billable GB assumes 250 GB sent and 100 GB free. Rates per GB drop from $0.09 to $0.085, $0.07 and $0.05 at 10, 50 and 150 TB. Other rates and legacy cards use flat pricing unless AWS tiers are enabled at $0.09/GB.</li>
      </ul>
      <p>Client traffic has no default API fee. Each shard uses a separate instance. Excludes backups, extra IOPS, public IPv4, cross-zone traffic, discounts and tax. Benchmark your queries before choosing a tier.</p>
      <a href="https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.DBInstanceClass.Summary.html">RDS specifications</a>
      {" · "}<a href="https://aws.amazon.com/sqs/pricing/">SQS billing rules</a>
      <p>AWS price lists (CSV){sources.map(([name, path]) => <span key={name}> · <a href={catalog + path + "/us-east-1/index.csv"}>{name}</a></span>)}</p>
    </details>
  </div>;
}
