import { Waterfall } from "./Waterfall";
import { EndpointTable } from "./EndpointTable";
import { useState } from "react";
import { CostComparison } from "./CostComparison";
import type { Arm, Pair, Report } from "./replay";

type Metric = "p50" | "p95" | "p99" | "rate" | "util" | "queue";
type Frame = Report["total"];
interface Results { pair: Pair; a: Report; b: Report }

const metrics: [Metric, string, string][] = [
  ["p99", "P99 latency", "ms"], ["rate", "Throughput", "req/s"], ["queue", "Queue depth", "waiting"],
  ["p50", "P50 latency", "ms"], ["p95", "P95 latency", "ms"], ["util", "Utilization", "%"],
];

const fmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const seconds = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function number(f: Frame, metric: Metric) {
  if (!f.completed && metric.startsWith("p")) return null;
  switch(metric) {
    case "p50": return f.p50;
    case "p95": return f.p95;
    case "p99": return f.p99;
    case "rate": return f.rate;
    case "queue": return f.queue;
    case "util": return f.util;
  }
}

function label(f: Frame, metric: Metric) {
  const value = number(f, metric);
  return value === null ? "—" : fmt.format(value);
}

const signed = new Intl.NumberFormat("en-US", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2 });

function Delta({ a, b }: Readonly<{ a: number | null; b: number | null }>) {
  const title = "Change from A to B";
  if (a === null || b === null) return <span title="No completed requests on at least one side">—</span>;
  if (a === 0 && b !== 0) return <span title="Percentage unavailable because A is zero">From zero</span>;
  const ratio = a === 0 ? 0 : (b - a) / a;
  return <span className="rp-delta" title={title}>{signed.format(ratio)}</span>;
}

function trace(report: Report, metric: Metric, peak: number) {
  let start = true;
  return report.frames.map((frame, index) => {
    const n = number(frame, metric);
    if (n === null) { start = true; return ""; }
    const x = 400 * (index + 0.5) / report.frames.length;
    const y = 100 - 100 * n / peak;
    const segment = (start ? "M" : "L") + String(x) + " " + String(y) + "h0.001";
    start = false;
    return segment;
  }).join(" ");
}

function Band({ pair }: Readonly<{ pair: Pair }>) {
  if (pair.incident.id === "none") return null;
  return <g fill="#fcbd64" stroke="#fcbd64">
    {pair.incident.id !== "expiry" && <rect x={pair.start * 4} width={(pair.end - pair.start) * 4}
      height="100" stroke="none" opacity=".08" />}
    <path d={"M" + String(pair.start * 4) + " 0V100"} strokeDasharray="4 4" opacity=".62" />
  </g>;
}

interface ChartProps extends Results {
  axis: [Metric, string, string];
  index: number | null;
  select: (index: number | null) => void;
}

function Chart({ a, b, pair, index, select, axis }: Readonly<ChartProps>) {
  const [metric, name, unit] = axis;
  const peak = metric === "util" ? 100 : Math.max(1, ...[...a.frames, ...b.frames].map(f => number(f, metric) ?? 0));
  const start = pair.workload.durationMs * pair.workload.warmupFraction / 1000;
  const last = a.frames.length - 1;
  const x = 400 * ((index ?? 0) + 0.5) / a.frames.length;
  const current = (report: Report) => index === null ? report.total : report.frames.at(index) ?? report.total;
  return <section className="rp-chart">
    <h3>{name} <small>{unit}</small></h3>
    <div className="rp-values">
      <span className="rp-a">A <b>{label(current(a), metric)}</b></span>
      <span className="rp-b">B <b>{label(current(b), metric)}</b></span>
      <Delta a={number(current(a), metric)} b={number(current(b), metric)} />
    </div>
    <div className="rp-plot">
      <span>{short.format(peak)}</span><span>0</span>
      <svg viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true">
        <Band pair={pair} />
        <path stroke="#373a40" d="M0 0H400 M0 50H400 M0 100H400" />
        {[a,b].map((report, n) => <path key={n === 0 ? "a" : "b"} d={trace(report, metric, peak)}
          className={n ? "rp-b" : "rp-a"} stroke="currentColor" strokeWidth="1.8"
          strokeDasharray={n ? undefined : "5 3"} vectorEffect="non-scaling-stroke"
          fill="none" strokeLinejoin="round" strokeLinecap="round" />)}
        {index !== null && <path d={"M" + String(x) + " 0V100"} stroke="white" />}
      </svg>
      <input aria-label={"Inspect " + name} type="range" min={0} max={last} value={index ?? 0}
        aria-valuetext={seconds.format(a.frames.at(index ?? 0)?.time ?? a.total.time) + " seconds"}
        onFocus={() => { select(index ?? 0); }}
        onChange={e => { select(e.target.valueAsNumber); }} onBlur={() => { select(null); }}
        onPointerMove={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          select(Math.min(last, Math.max(0, Math.floor(a.frames.length * (e.clientX - rect.left) / rect.width))));
        }} onPointerLeave={() => { select(null); }} />
    </div>
    <div className="rp-axis">{[0, 0.5, 1].map(t => <span key={t}>{seconds.format(start + t * a.total.time)}s</span>)}</div>
  </section>;
}

function Counters({ a, b }: Readonly<Pick<Results,"a"|"b">>) {
  const rows: [string, number, number][] = [
    ["Completed", a.total.completed, b.total.completed], ["Failed", a.total.failed, b.total.failed],
    ["Attempts", a.attempts, b.attempts], ["Retries", a.retries, b.retries],
    ["Hedged reads", a.hedges, b.hedges], ["Breaker rejections", a.blocked, b.blocked],
    ["Shed at ingress", a.shed, b.shed], ["Cache misses", a.misses, b.misses], ["Shared fetches", a.joined, b.joined],
  ];
  const left = new Map(Object.entries(a.calls));
  const right = new Map(Object.entries(b.calls));
  return <div className="rp-counts">
    <table>
      <thead><tr><th>Request outcomes</th><th className="rp-a">A</th><th className="rp-b">B</th><th>B vs A</th></tr></thead>
      <tbody>{rows.map(([name,x,y]) => <tr key={name}><td>{name}</td><td>{fmt.format(x)}</td><td>{fmt.format(y)}</td><td><Delta a={x} b={y} /></td></tr>)}</tbody>
    </table>
    <div>
      <table>
        <thead><tr><th>Component calls</th><th className="rp-a">A</th><th className="rp-b">B</th><th>B vs A</th></tr></thead>
        <tbody>{Array.from(new Set([...left.keys(), ...right.keys()]), id =>
          <tr key={id}><td>{id}</td><td>{fmt.format(left.get(id) ?? 0)}</td><td>{fmt.format(right.get(id) ?? 0)}</td>
            <td><Delta a={left.get(id) ?? 0} b={right.get(id) ?? 0} /></td></tr>)}</tbody>
      </table>
      <p>Latency covers successful requests. A gap means none finished in that interval. Queue depth averages all waiting requests. Utilization is the highest average occupancy of any pool over the selected interval or the full run.</p>
      <p>Outcomes count when they finish. They can include warmup traffic and exclude requests still pending at the end.</p>
    </div>
  </div>;
}

function description(arm: Arm) {
  const p = arm.policy;
  const algorithm = new Map([["roundRobin","Round robin"],["leastConnections","Least connections"],
    ["random","Random"],["hash","Consistent hash"]]).get(p.balance) ?? "Design routing";
  const details = [arm.label, algorithm];
  if (arm.topology.nodes.some(n => n.database)) details.push(p.shards === 1 ? "1 shard" : String(p.shards) + " shards");
  if (p.retry) details.push(p.retry + " retries");
  if (p.coalesce) details.push("coalescing");
  if (p.hedgeMs) details.push(String(p.hedgeMs) + " ms hedge");
  if (p.breaker) details.push("breaker");
  if (p.inflight) details.push(String(p.inflight) + " in flight");
  return details.join(" · ");
}

export function ReplayCharts(results: Readonly<Results>) {
  const [index, select] = useState<number | null>(null);
  const { a, pair } = results;
  const time = index === null ? undefined : a.frames.at(index)?.time;
  return <>
    {a.endpoints && <details className="cost"><summary>Results by operation</summary><EndpointTable a={a} b={results.b} /></details>}
    <div className="rp-legend">
      <span className="rp-a">A · {description(pair.a)}</span>
      <span className="rp-b">B · {description(pair.b)}</span>
      {pair.incident.id !== "none" && <span className="rp-event">{pair.incident.title}</span>}
      <small>Percent change from A to B</small>
      <strong>{time === undefined ? "Full run" : seconds.format(time) + " s"}</strong>
    </div>
    <div className="rp-plots">
      {metrics.map(axis => <Chart {...results} index={index} select={select} key={axis[0]} axis={axis} />)}
    </div>
    <Waterfall {...results} />
    <Counters a={a} b={results.b} />
    <CostComparison {...results} />
  </>;
}
