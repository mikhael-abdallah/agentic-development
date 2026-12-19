import { exampleRates, type Rates } from "./cost";

export function RdsReference({ rates }: Readonly<{ rates: Rates }>) {
  const custom = rates.database !== exampleRates.database || rates.storage !== exampleRates.storage;
  return <div className="rds-reference">
    <small>{custom ? "Custom DB rates in use." : "DB rates and hardware based on AWS."} RDS for PostgreSQL · Single-AZ · us-east-1.
      Other prices are examples. Latency and throughput are simulated.</small>
    <details>
      <summary>AWS capacity and price sources</summary>
      <p>US East (N. Virginia), On-Demand · December 18, 2026</p>
      <ul>
        <li>db.m6g.large · 2 vCPUs · 8 GiB · $0.159/hour</li>
        <li>db.m6g.xlarge · 4 vCPUs · 16 GiB · $0.318/hour</li>
        <li>gp3 · $0.115 per provisioned GB/month per instance</li>
      </ul>
      <p>Each shard runs on a separate instance. The estimate excludes backups, extra IOPS, discounts and tax.
        AWS does not specify a fixed query rate for these sizes. Benchmark your queries before choosing a tier.</p>
      <a href="https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.DBInstanceClass.Summary.html">AWS instance specifications</a>
      {" · "}<a href="https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/us-east-1/index.csv">AWS price list (CSV, 20 MB)</a>
    </details>
  </div>;
}
