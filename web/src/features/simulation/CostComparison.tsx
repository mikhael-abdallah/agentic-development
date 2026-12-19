import { RdsReference } from "./RdsReference";
import { useContext, useState } from "react";
import { PriceContext, remember, usePrices, validRates } from "./prices";
import { estimate, exampleRates, numericRates, units, type Rates } from "./cost";
import type { Pair, Report } from "./replay";
import "./cost.css";

interface Comparison { pair: Pair; a: Report; b: Report }
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fraction = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 4 });
const hourly = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const digits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const missing = "—";

function queueRows(sqs: ReturnType<typeof estimate>["sqs"]) {
  return [
    ["SQS sends (M)", sqs ? digits.format(sqs.sends) : missing],
    ["Receives (M)", sqs ? digits.format(sqs.receives) : missing],
    ["Deletes (M)", sqs ? digits.format(sqs.deletes) : missing],
    ["SQS FIFO", sqs ? money.format(sqs.fee) : missing],
  ] as const;
}

function column(arm: Pair["a"], report: Report, rates: Rates, showQueues: boolean) {
  const c = estimate(arm, report, rates);
  return [
    ["Service instances", digits.format(c.workers)],
    ["DB primaries + replicas", digits.format(c.databases)],
    ["DB class reference", c.databases ? c.tier.name : missing],
    ["DB vCPUs / GiB total", String(c.databases * c.tier.cpu) + " / " + String(c.databases * c.tier.memory)],
    ["Hourly rate per DB", c.databases ? hourly.format(c.hourly) : missing],
    ["Balancers / caches", String(c.balancers) + " / " + String(c.caches)],
    ["Fargate", money.format(c.workers * rates.service * rates.hours)],
    ["Load balancing", money.format(c.balancers * rates.balancer * rates.hours)],
    ["ElastiCache", money.format(c.caches * rates.cache * rates.hours)],
    ["RDS compute", money.format(c.databases * c.hourly * rates.hours)],
    ["Storage", money.format(c.storage)],
    ["Requests + egress", money.format(c.traffic)],
    ...(showQueues ? queueRows(c.sqs) : []),
    ["Estimated monthly cost", c.total === undefined ? "No sample" : money.format(c.total)],
    ["Completed per second", digits.format(report.total.rate)],
    ["p99 (ms)", report.total.completed ? digits.format(report.total.p99) : missing],
    ["Success among outcomes", c.success === undefined ? missing : fraction.format(c.success)],
    ["Cost per million successes", c.perMillion === undefined ? missing : money.format(c.perMillion)],
  ] as const;
}


function Breakdown({ inputs, rates }: Readonly<{ inputs: Comparison; rates: Rates }>) {
  const hasQueues = !!(inputs.a.queues ?? inputs.b.queues);
  const a = column(inputs.pair.a, inputs.a, rates, hasQueues);
  const b = new Map<string, string>(column(inputs.pair.b, inputs.b, rates, hasQueues));
  return <table>
    <caption>Monthly scenario · USD</caption>
    <thead><tr><th>Measure</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
    <tbody>{a.map(([label, value]) =>
      <tr key={label} className={label === "Estimated monthly cost" ? "cost-total" : undefined}><th>{label}</th><td>{value}</td><td>{b.get(label)}</td></tr>)}</tbody>
  </table>;
}

const labels = new Map(Object.entries(units));
export function CostComparison(inputs: Readonly<Comparison>) {
  const local = usePrices();
  const { rates, change } = useContext(PriceContext) ?? local;
  const [note, message] = useState<{ text: string; saved: Rates }>();
  const valid = validRates(rates);
  return <details className="cost">
    <summary>Compare monthly costs</summary>
    <RdsReference rates={rates} />
    <p>Prices in USD. The xlarge tier uses twice the base DB hourly rate. Change the shared assumptions for the displayed run.
      The monthly volume and outbound data are independent of the short replay.</p>
    <div className="cost-fields">
      {Object.entries(numericRates(rates)).map(([key, value]) => <label key={key}>{labels.get(key)}
        <input type="number" min="0" step="any" value={Number.isFinite(value) ? value : ""}
          onChange={e => { message(undefined); change({ ...rates, [key]: e.target.valueAsNumber }); }} />
      </label>)}
    </div>
    {rates.transfer === exampleRates.transfer && <label><input type="checkbox" checked={rates.tiered ?? false}
      onChange={e => { change({ ...rates, tiered: e.target.checked }); }} /> Apply AWS egress volume tiers</label>}
    <button type="button" onClick={() => { message(undefined); change(exampleRates); }}>Reset AWS rates</button>
    <button type="button" disabled={!valid} onClick={() => { message({ saved: rates, text: remember(rates) }); }}>Use as browser default</button>
    {note?.saved === rates && <p role="status">{note.text}</p>}
    {valid ? <Breakdown inputs={inputs} rates={rates} /> :
      <p role="alert">Enter 1–744 hours and nonnegative amounts up to one trillion.</p>}
    {(inputs.a.queues ?? inputs.b.queues) && <p>SQS FIFO projects the replay mix, including warmup, onto monthly client demand. Each accepted message costs one send,
      each delivery one receive and each success one delete. Rejected publishes stop before SQS. Assumes up to 64 KB,
      no batching, empty polls, redelivery or KMS charges. M = million operations. If there is no arrival sample, increase the simulation duration. A backlog can defer charges beyond the replay. Check rejections and waiting messages before choosing a cheaper design.</p>}
    <p>Counts one primary plus read replicas per shard. Storage is per physical database instance.
      Success uses completed and failed outcomes, excluding unfinished work. Cost per million successes
      assumes this fraction persists across the entered demand. Zero volume or no successes gives no estimate.</p>
    <p>Excludes tax, discounts and unmodeled services. Sharing the comparison includes these assumptions. Only saving a browser default changes future visits.</p>
  </details>;
}
