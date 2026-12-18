import { useEffect, useRef, useState } from "react";
import { invalid, shareURL, writeExperiment } from "./experiment";
import type { Pair } from "./replay";
import { type Rates } from "./cost";
import { validRates } from "./prices";
import { ready } from "./forecast";
import { review, type Review } from "./review";
import "./review.css";

interface Props {
  pair: Pair; rates: Rates; disabled: boolean; accept: (pair: Pair) => void;
}
interface Completed extends Review { seconds: number }
const money = new Intl.NumberFormat("en-US", { style:"currency", currency:"USD" });

function Hypothesis({ record }: Readonly<{ record: Completed }>) {
  const p = record.prediction;
  if (!p) return null;
  if ("error" in p) return <p>{p.error}</p>;
  const test = record.rows.find(r => r.name === p.name);
  if (!test) return null;
  return <p><strong>On-device AI hypothesis · {p.name}</strong><br/>{p.why}<br/>
    Initial test · {test.reason || "Passed"}. Only the best qualifying change receives validation.</p>;
}

function Result({ record, take, disabled }: Readonly<{ record: Completed; take: (p: Pair) => void; disabled: boolean }>) {
  const { pressure, winner, rows } = record;
  return <div>
    <p role="status"><strong>{record.message}</strong></p>
    <Hypothesis record={record} />
    <p>{record.calls} simulations · {record.seconds.toFixed(1)} s elapsed
      {pressure && <> · Highest measured pressure on A at {pressure.id} ({pressure.util.toFixed(1)}% busy,
        {" "}{pressure.queue.toFixed(1)} queued, {pressure.rejected} rejected)</>}</p>
    {rows.length > 0 && <div className="cap-history"><table>
      <caption>Design A → trial · Measured after warmup. Loss includes pending requests after a 2 s drain.</caption>
      <thead><tr><th>Single change</th><th>Seed</th><th>p99 ms</th><th>Lost</th><th>Done/s</th><th>Monthly cost</th><th>Verdict</th></tr></thead>
      <tbody>{rows.map(({ name, seed, holdout, a, b, reason }) =>
        <tr key={name + "/" + String(seed)}>
          <td>{name}</td><td>{holdout ? "Check " : "Search "}{seed}</td>
          <td>{a.completed ? a.p99.toFixed(2) : "—"} → {b.completed ? b.p99.toFixed(2) : "—"}</td>
          <td>{a.lost} → {b.lost} / {a.arrivals}</td><td>{a.rate.toFixed(1)} → {b.rate.toFixed(1)}</td>
          <td>{money.format(a.monthly)} → {money.format(b.monthly)}</td>
          <td className={reason ? "cap-fail" : "cap-pass"}>{reason || "Passed"}</td>
        </tr>)}</tbody>
    </table></div>}
    {winner && <div className="review-actions">
      <button type="button" disabled={disabled} onClick={() => { take(winner); }}>Replace B with verified change</button>
      <Preview winner={winner} />
    </div>}
  </div>;
}

function Preview({ winner }: Readonly<{ winner: Pair }>) {
  let href: string;
  try { href = shareURL(writeExperiment(winner, "")); }
  catch { return <p>Link unavailable. Apply to B and use the JSON export.</p>; }
  return <a href={href} target="_blank" rel="noreferrer">Open A/B in a new tab ↗</a>;
}

function Experiment({ pair, rates, disabled, accept }: Readonly<Props>) {
  const [available, enable] = useState(false);
  const [predict, choose] = useState(false);
  useEffect(() => { void ready().then(enable); }, []);
  const [status, say] = useState("");
  const [running, wait] = useState(false);
  const [report, save] = useState<Completed>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
    wait(false);
    say("");
    save(undefined);
  }, [pair,rates]);
  function cancel() {
    active.current?.abort();
    active.current = null;
    wait(false);
    say("Review stopped. No design changed.");
  }
  async function run() {
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    wait(true);
    save(undefined);
    const start = performance.now();
    const progress = (n: number) => { say("Running simulation " + String(n) + " of at most 10…"); };
    try {
      const data = await review({ pair, rates, signal, progress, predict });
      if (!signal.aborted) {
        save({ ...data, seconds: (performance.now() - start) / 1000 });
        say("");
      }
    } catch (e) {
      if (!signal.aborted) say(e instanceof Error ? e.message : "Review unavailable.");
    } finally { if (!signal.aborted) { active.current = null; wait(false); } }
  }
  return <>
    <p>Test up to five single changes to A using the current incident and traffic. Check the best p99 on
      two more seeds. Require at least 1,000 successes, ≥5% lower p99, no extra loss and at most 1%
      lower throughput on every seed. Monthly estimates use your rates. Additional DB slots are unpriced.</p>
    {available ? <label className="rp-check"><input type="checkbox" checked={predict} disabled={running}
      onChange={e => { choose(e.target.checked); save(undefined); }} />Ask on-device AI for a hypothesis before testing</label>
      : <p>Deterministic search · No installed browser model detected for optional AI hypotheses.</p>}
    {running ? <button type="button" onClick={cancel}>Stop review</button> :
      <button type="button" disabled={disabled || !validRates(rates) || !!invalid({ ...pair, b: pair.a })} onClick={() => { void run(); }}>Review A</button>}
    {status && <p role="status">{status}</p>}
    {report && <Result record={report} disabled={disabled} take={accept} />}
  </>;
}

export function ArchitectureReview(props: Readonly<Props>) {
  const [open, show] = useState(false);
  return <details className="cap-panel review" onToggle={e => { if (e.currentTarget.open) show(true); }}>
    <summary>Architecture review · Test alternatives</summary>
    {open && <Experiment {...props} />}
  </details>;
}
