import { useEffect, useRef, useState } from "react";
import { search, type Bounds, type Target, type Trial } from "./capacity";
import { CapacityChange } from "./CapacityChange";
import "./capacity.css";
import type { Pair } from "./replay";

const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
function fmt(n?: number) { return n === undefined ? "—" : format.format(n); }
function inputValue(value: number) { return Number.isFinite(value) ? value : ""; }

interface RecordOfRun {
  pair: Pair; target: Target; side: "A" | "B"; trials: Trial[]; result?: Bounds;
}

function Summary({ result, trials }: Readonly<{ result: Bounds; trials: Trial[] }>) {
  const low = trials.filter(t => t.rate === result.low && t.checking);
  const limiting = trials.find(t => t.rate === result.high && t.checking);
  const pool = limiting?.pressure;
  if (!result.confirmed) return <p>{result.message}</p>;
  return <div className="cap-verdict">
    <strong>{fmt(result.low)} req/s passed · {fmt(result.high)} req/s failed</strong>
    <p>{result.message} Minimum completed rate at the passing load was {fmt(Math.min(...low.map(t => t.throughput)))} req/s.</p>
    {pool && <p>First failing confirmation · {limiting.cause} · highest pressure at {pool.id} ({fmt(pool.util)}% utilized,
      {" "}{fmt(pool.queue)} waiting, {pool.rejected} queue rejections). Verify with a one-change A/B run.</p>}
  </div>;
}

function History({ run }: Readonly<{ run: RecordOfRun }>) {
  return <>
    <div role="status">{run.result ? <Summary result={run.result} trials={run.trials} /> :
      <p>Testing {run.side} · {run.trials.length} of at most 57 simulations complete…</p>}</div>
    {!!run.trials.length && <div className="cap-history">
      <table>
        <caption>Architecture {run.side} · offered vs completed requests/s by seed</caption>
        <thead><tr>{["Phase", "Seed", "Offered", "Done/s", "p99 ms", "Loss %", "Pending", "Δ queue", "SLO"].map(label =>
          <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{run.trials.map(t => <tr key={[t.seed, t.rate].join("/")}>
          <td>{t.checking ? "Confirm" : "Search"}</td><td>{t.seed}</td>
          <td>{fmt(t.rate)}</td><td>{fmt(t.throughput)}</td><td>{fmt(t.p99)}</td>
          <td>{fmt(t.losses)}</td><td>{t.pending}</td><td>{fmt(t.growth)}</td>
          <td className={t.cause ? "cap-fail" : "cap-pass"}>{t.cause || "Pass"}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </>;
}

function useSearch(pair: Pair) {
  const [record, update] = useState<RecordOfRun>();
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { active.current?.abort(); update(undefined); }, [pair]);
  const cancel = () => {
    active.current?.abort();
    update(prev => prev && { ...prev, result: { confirmed: false, message: "Stopped. Partial results only." } });
  };
  async function run(side: "A" | "B", target: Target) {
    const arm = side === "A" ? pair.a : pair.b;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const trials: Trial[] = [];
    const snapshot = () => ({ pair, side, target, trials: [...trials] });
    update(snapshot());
    const log = (trial: Trial) => {
      trials.push(trial);
      update(snapshot());
    };
    try {
      const result = await search({ arm, target, workload: pair.workload }, controller.signal, log);
      if (!controller.signal.aborted) update({ ...snapshot(), result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Replay interrupted.";
      if (!controller.signal.aborted) update({ ...snapshot(), result: { confirmed: false, message: "Inconclusive. " + message } });
    }
  }
  return { record: record?.pair === pair ? record : undefined, run, cancel };
}

function invalidTarget(target: Target) {
  return !(target.latency > 0 && target.losses >= 0 && target.losses < 100 && target.growth >= 0);
}

interface PanelProps {
  pair: Pair; disabled: boolean; issueFor: (side: "A" | "B") => string; accept: (pair: Pair) => void;
}

function Results({ record, accept }: Readonly<{ record: RecordOfRun; accept: PanelProps["accept"] }>) {
  const failed = record.trials.filter(t => t.checking && t.rate === record.result?.high);
  return <>
    <History run={record} />
    {record.result?.confirmed && record.side === "A" &&
      <CapacityChange pair={record.pair} failed={failed} target={record.target} accept={accept} />}
  </>;
}

export function CapacityPanel({ pair, disabled, issueFor, accept }: Readonly<PanelProps>) {
  const [target, set] = useState<Target>({ latency: 200, losses: 1, growth: 2 });
  const [side, pick] = useState<"A" | "B">("A");
  const { record, run, cancel } = useSearch(pair);
  const pending = record && !record.result;
  const issue = issueFor(side);
  const invalid = invalidTarget(target);
  return <details className="cap-panel">
    <summary>Capacity planning · Find Breaking Point</summary>
    <p>Steady traffic only. Keep the operation mix, duration and warmup. Start at the base load, capped at 200,000 expected requests per replay.</p>
    <div className="cap-form">
      <label>Variant<select disabled={pending} value={side} onChange={e => { pick(e.target.value === "B" ? "B" : "A"); }}>
        <option>A</option><option>B</option>
      </select></label>
      <label>p99 limit (ms)<input type="number" min={0.001} step="any" value={inputValue(target.latency)} disabled={pending}
        onChange={e => { set({ ...target, latency: e.target.valueAsNumber }); }} /></label>
      <label>Max loss (%)<input type="number" min={0} max={99.999} step="any" value={inputValue(target.losses)} disabled={pending}
        onChange={e => { set({ ...target, losses: e.target.valueAsNumber }); }} /></label>
      <label>Max queue rise<input type="number" min={0} step="any" value={inputValue(target.growth)} disabled={pending}
        onChange={e => { set({ ...target, growth: e.target.valueAsNumber }); }} /></label>
    </div>
    <p>Count failures and requests still pending after a 2 s drain as loss. Compare average queue depth in the last two quarters.
      Require 1,000 successes per seed and all three seeds to pass. Confirm both bounds with five fresh seeds.</p>
    {issue && <p id="capacity-issue" className="cap-fail">{issue}</p>}
    {pending ? <button type="button" onClick={cancel}>Stop search</button> :
      <button type="button" aria-describedby="capacity-issue" disabled={disabled || invalid || !!issue} onClick={() => { void run(side, target); }}>Find Breaking Point</button>}
    {record?.target === target && record.side === side && <Results record={record} accept={accept} />}
  </details>;
}
