import { useContext, useState } from "react";
import { PriceContext, remember, usePrices, validRates } from "./prices";
import { estimate, exampleRates, units, type Rates } from "./cost";
import type { Pair, Report } from "./replay";
import "./cost.css";

interface Comparison { pair: Pair; a: Report; b: Report }
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const fraction = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 4 });
const digits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const missing = "—";

function column(arm: Pair["a"], report: Report, rates: Rates) {
  const c = estimate(arm, report, rates);
  return [
    ["Service instances", digits.format(c.workers)],
    ["DB primaries + replicas", digits.format(c.databases)],
    ["Hourly rate per DB", money.format(rates.database * (arm.largeDatabase ? 2 : 1))],
    ["Balancers / caches", String(c.balancers) + " / " + String(c.caches)],
    ["Compute", money.format(c.compute)],
    ["Storage", money.format(c.storage)],
    ["Requests + egress", money.format(c.traffic)],
    ["Estimated monthly cost", money.format(c.total)],
    ["Completed per second", digits.format(report.total.rate)],
    ["p99 (ms)", report.total.completed ? digits.format(report.total.p99) : missing],
    ["Success among outcomes", c.success === undefined ? missing : fraction.format(c.success)],
    ["Cost per million successes", c.perMillion === undefined ? missing : money.format(c.perMillion)],
  ] as const;
}

function Breakdown({ inputs, rates }: Readonly<{ inputs: Comparison; rates: Rates }>) {
  const a = column(inputs.pair.a, inputs.a, rates);
  const b = new Map<string, string>(column(inputs.pair.b, inputs.b, rates));
  return <table>
    <caption>Monthly scenario · USD</caption>
    <thead><tr><th>Measure</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
    <tbody>{a.map(([label, value]) =>
      <tr key={label}><th>{label}</th><td>{value}</td><td>{b.get(label)}</td></tr>)}</tbody>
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
    <p>Illustrative prices in USD. Change the shared assumptions for the displayed run.
      The monthly volume and outbound data are independent of the short replay.</p>
    <div className="cost-fields">
      {Object.entries(rates).map(([key, value]) => <label key={key}>{labels.get(key)}
        <input type="number" min="0" step="any" value={Number.isFinite(value) ? value : ""}
          onChange={e => { message(undefined); change({ ...rates, [key]: e.target.valueAsNumber }); }} />
      </label>)}
    </div>
    <button type="button" onClick={() => { message(undefined); change(exampleRates); }}>Reset example rates</button>
    <button type="button" disabled={!valid} onClick={() => { message({ saved: rates, text: remember(rates) }); }}>Use as browser default</button>
    {note?.saved === rates && <p role="status">{note.text}</p>}
    {valid ? <Breakdown inputs={inputs} rates={rates} /> :
      <p role="alert">Enter 1–744 hours and nonnegative amounts up to one trillion.</p>}
    <p>Counts one primary plus read replicas per shard. Storage is per physical database instance.
      Success uses completed and failed outcomes, excluding unfinished work. Cost per million successes
      assumes this fraction persists across the entered demand. Zero volume or no successes gives no estimate.</p>
    <p>Excludes tax, discounts and unmodeled services. Sharing the comparison includes these assumptions. Only saving a browser default changes future visits.</p>
  </details>;
}
