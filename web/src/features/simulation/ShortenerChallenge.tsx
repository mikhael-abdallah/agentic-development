import { useEffect, useRef, useState } from "react";
import { designOf } from "@/lib/design";
import { ask, scenarios } from "./client";
import { shareURL, writeExperiment } from "./experiment";
import { fromCanvas } from "./replay";

interface Sizing { workers: number; replicas: number; slots: number }
interface Trial {
  name: string; p99: number; loss: number; maxLoss: number; rate: number; minRate: number;
  arrivals: number; failed: number; pending: number; issues: string[];
}
interface Grade { monthly: number; budget: number; passed: boolean; cases: Trial[] }

function bounds(size: Sizing) {
  return [
    { key:"workers", label:"API workers", min:1, max:16, value:size.workers },
    { key:"replicas", label:"Read replicas", min:0, max:4, value:size.replicas },
    { key:"slots", label:"Slots per DB", min:1, max:10, value:size.slots },
  ];
}

async function comparison(size: Sizing, signal: AbortSignal) {
  const preset = (await scenarios(signal)).find(s => s.id === "url-shortener");
  if (!preset) throw new Error("URL shortener preset unavailable.");
  const pair = fromCanvas(designOf(preset), { ...preset.workload, durationMs: 10000, rateRps: 520, seed: 16 });
  pair.a.label = "Starter";
  pair.b.label = "Challenge sizing";
  pair.b.topology = structuredClone(pair.a.topology);
  for (const node of pair.b.topology.nodes) {
    if (node.service) node.service.instances = size.workers;
    if (node.database) {
      node.database.replicas = size.replicas;
      node.database.poolSize = size.slots;
    }
  }
  return shareURL(writeExperiment(pair, ""));
}

function Feedback({ result, practice }: Readonly<{ result: Grade; practice: boolean }>) {
  const cost = result.monthly > result.budget;
  return <>
    <p role="status"><strong className={result.passed ? "cap-pass" : "cap-fail"}>
      {practice ? "Practice" : "Submission"} · {result.passed ? "Passed" : "Try again"}</strong>
      {" · $"}{result.monthly} / ${result.budget}{cost && " · Over budget"}</p>
    <div className="cap-history"><table>
      <caption>Measured / target · Loss includes failures and unfinished requests after a 2 s drain.</caption>
      <thead><tr><th>Scenario</th><th>p99 (ms)</th><th>Successes/s</th><th>Loss</th><th>Lost / arrivals</th><th>Missed goals</th></tr></thead>
      <tbody>{result.cases.map(t => <tr key={t.name}><td>{t.name}</td>
        <td>{t.arrivals > t.pending + t.failed ? t.p99.toFixed(2) : "—"} / 200</td>
        <td>{t.rate.toFixed(1)} / {t.minRate}</td><td>{t.loss.toFixed(2)}% / {t.maxLoss}%</td>
        <td>{t.pending + t.failed} / {t.arrivals}</td>
        <td className={t.issues.length ? "cap-fail" : "cap-pass"}>{t.issues.join(", ") || "Passed"}</td>
      </tr>)}</tbody>
    </table></div>
  </>;
}

function Task() {
  const [size, change] = useState<Sizing>({ workers: 4, replicas: 1, slots: 2 });
  const [verdict, show] = useState<{ result: Grade; practice: boolean }>();
  const [link, share] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); }, []);
  const limits = bounds(size);
  const valid = limits.every(({ value, min, max }) => Number.isInteger(value) && value >= min && value <= max);
  const bill = 60 + size.workers * 30 + (1 + size.replicas) * (80 + size.slots * 10);
  async function run(mode: "practice" | "submit" | "link") {
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    fail("");
    wait(true);
    try {
      if (mode === "link") {
        share(await comparison(size, signal));
      } else {
        show(undefined);
        const practice = mode === "practice";
        const body = JSON.stringify({ challenge: { version: 1, ...size, practice } });
        const result = await ask("/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body }) as Grade;
        show({ result, practice });
      }
    } catch (e) {
      if (!signal.aborted) fail(e instanceof Error ? e.message : "Try again.");
    } finally { wait(false); }
  }
  return <>
    <p>Size the URL shortener within $600/month. Keep p99 ≤ 200 ms and lose zero requests in steady traffic
      and a 10× burst. During primary failure, keep loss ≤ 3%. Practice targets are 470, 280 and 260
      successes/s. Submission targets are 540, 310 and 300 on separate workloads.</p>
    <p>Fixed preset · 95% reads · 85% cache hit rate · 10 s runs with 2 s warmup.
      Practice uses 520 req/s, a burst from 75 to 750 and an outage at 300 req/s.</p>
    <div className="cap-form">{limits.map(({ key, label, min, max, value }) => <label key={key}>{label}
      <input type="number" disabled={busy} min={min} max={max} step={1} value={Number.isFinite(value) ? value : ""}
        onChange={e => { change({ ...size, [key]: e.target.valueAsNumber }); show(undefined); fail(""); share(""); }} />
    </label>)}</div>
    <p>{valid ? "$" + String(bill) + "/month" : "Check sizing limits"} · $60 base + $30 per worker + $80 and $10 per slot
      for each DB including the primary. These prices are fixed for scoring.</p>
    <div className="challenge-actions">
      <button type="button" disabled={!valid || busy} onClick={() => { void run("practice"); }}>Practice</button>
      <button type="button" disabled={!valid || busy} onClick={() => { void run("submit"); }}>Submit solution</button>
      {verdict && !link && <button type="button" disabled={busy} onClick={() => { void run("link"); }}>Create A/B link</button>}
      {link && <a href={link} target="_blank" rel="noreferrer">Open steady practice vs starter ↗</a>}
    </div>
    {busy && <p role="status">Preparing experiment…</p>}
    {error && <p role="alert">{error}</p>}
    {verdict && <Feedback {...verdict} />}
  </>;
}

export function ShortenerChallenge() {
  const [started, start] = useState(false);
  return <details className="cap-panel" onToggle={e => { if (e.currentTarget.open) start(true); }}>
    <summary>Challenge · URL shortener</summary>
    {started && <Task />}
  </details>;
}
