import { RdsReference } from "./RdsReference";
import { useContext, useSyncExternalStore } from "react";
import { exampleRates, monthly } from "./cost";
import { PriceContext, validRates } from "./prices";
import type { Pair } from "./replay";

type Reading = readonly [p99: number, failed: number, completed: number, ...number[]];
type Readings = readonly [Reading, Reading];
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// Round at the same decimal boundary as the USD labels before subtracting.
const dollars = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 2 });
const ms = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function outcome(readings: Readings, limit: number) {
  const [a, b] = readings.map(([latency, failed, done]) => done > 0 && latency <= limit && failed === 0);
  if (a && b) return "Both";
  if (a) return "A only";
  return b ? "B only" : "Neither";
}

function guidance(readings: Readings, limit: number, extra: number) {
  switch (outcome(readings, limit)) {
    case "Both": return extra > 0 ? "Both meet the goal. Keep A to save money." : "Both meet the goal at the same cost.";
    case "A only": return "Only A meets the goal. Keep A.";
    case "B only": return "Only B meets the goal. Choose B if the monthly total fits your budget.";
    case "Neither": return "Neither meets the goal. Check the bottleneck before spending more.";
  }
}

function difference(a: Reading, b: Reading, extra: number) {
  const delta = a[0] - b[0];
  const cost = extra === 0 ? "the same monthly cost" : usd.format(extra) + " more per month";
  if (!a[2] || !b[2]) return "No comparable p99. B has " + cost + ".";
  const direction = delta > 0 ? "lower" : "higher";
  const latency = delta === 0 ? "unchanged" : ms.format(Math.abs(delta)) + " ms " + direction;
  return "With B, p99 is " + latency + " at " + cost + ".";
}

// Use the server's example prices until hydration can read the saved browser rates.
const subscribe = () => () => undefined;
export function Tradeoff({ pair, readings, limit, arrivals }: Readonly<{
  pair: Pair; readings: Readings; limit?: number; arrivals: number;
}>) {
  const prices = useContext(PriceContext);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const rates = ready && prices ? prices.rates : exampleRates;
  const [a, b] = readings;
  if (!validRates(rates)) return <div className="learn-cost">
    <p>p99 · A {ms.format(a[0])} ms · B {ms.format(b[0])} ms</p>
    <p role="alert">Fix the prices in Compare A/B → Study to see monthly costs.</p>
  </div>;
  const left = monthly(pair.a, rates).total;
  const right = monthly(pair.b, rates).total;
  const extra = Number(dollars.format(right)) - Number(dollars.format(left));
  const backlog = readings.some(([, failed, done]) => arrivals - failed - done > arrivals * 0.01);
  return <section className="learn-cost" aria-label="Latency and estimated monthly cost">
    <div className="learn-cost-pair">
      <div className="rp-a">A · {ms.format(a[0])} ms p99<b>{usd.format(left)}/mo</b></div>
      <div className="rp-b">B · {ms.format(b[0])} ms p99<b>{usd.format(right)}/mo</b></div>
    </div>
    <p>{difference(a, b, extra)} {limit !== undefined && guidance(readings, limit, extra)}</p>
    {b[1] > a[1] && <p className="learn-warning">B also fails {b[1] - a[1]} more requests. Failed requests do not count toward p99.</p>}
    {backlog && <p className="learn-warning">Over 1% of requests remain unfinished in at least one design. Their latency is missing from p99.</p>}
    <small>Estimated USD at Study rates. Monthly volume and outbound data stay fixed across loads.</small>
    <RdsReference rates={rates} />
  </section>;
}
