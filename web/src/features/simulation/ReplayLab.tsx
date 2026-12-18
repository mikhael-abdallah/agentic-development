"use client";

import { Activity, type ComponentType, type PropsWithChildren, useEffect, useRef, useState } from "react";
import { layoutOf, type Design, whyNotOffer, whyNotRun } from "@/lib/design";
import type { Topology, Workload } from "@/lib/topology";
import { capture, choose, compare, demo, fromCanvas, incidents, steady, targets, type Arm, type Pair, type Policy } from "./replay";
import { CapacityPanel } from "./CapacityPanel";
import { ReplayCharts } from "./ReplayCharts";
import { Differences } from "./Differences";
import "./replay.css";

export interface VariantProps {
  initial: Design;
  workload: Workload;
  side: string;
  apply: (design: Design) => void;
  cancel: () => void;
}

interface Props {
  topology: Topology;
  positions?: Design["positions"];
  workload: Workload;
  editor?: ComponentType<VariantProps>;
}

function snapshot({ topology, positions }: Pick<Props, "topology" | "positions">): Design {
  return { topology, positions: positions ?? layoutOf(topology), selected: null };
}

function Numeric({ name, value, change, min = 0, max, step = 1 }: Readonly<{
  name: string; value: number; change: (n: number) => void; min?: number; max: number; step?: number | "any";
}>) {
  return <label>{name}<input type="number" value={Number.isNaN(value) ? "" : value}
    min={min} max={max} step={step} required onChange={e => { change(e.target.valueAsNumber); }} /></label>;
}

function Strategies({ policy, edit }: Readonly<{ policy: Policy; edit: (p: Partial<Policy>) => void }>) {
  return <>
    <label>Load balancing
      <select value={policy.balance} onChange={e => { edit({ balance: e.target.value }); }}>
        <option value="">From design</option><option value="roundRobin">Round robin</option>
        <option value="leastConnections">Least connections</option>
        <option value="random">Random</option><option value="hash">Consistent hashing</option>
      </select>
    </label>
    <label>Retries
      <select value={policy.retry} onChange={e => { edit({ retry: e.target.value }); }}>
        <option value="">Off</option><option value="immediate">Immediate · 2 retries</option>
        <option value="backoff">Backoff + jitter · 2 retries</option>
      </select>
    </label>
    <div className="rp-group">
      <Numeric name="DB shards" value={policy.shards} min={1} max={16} change={shards => { edit({ shards }); }} />
      <Numeric name="In-flight cap" value={policy.inflight} max={100000} change={inflight => { edit({ inflight }); }} />
      <Numeric name="Hedge (ms)" value={policy.hedgeMs} max={5000} change={hedgeMs => { edit({ hedgeMs }); }} />
    </div>
    <label className="rp-check"><input type="checkbox" checked={policy.breaker}
      onChange={e => { edit({ breaker: e.target.checked }); }} />Circuit breaker</label>
    <label className="rp-check"><input type="checkbox" checked={policy.coalesce}
      onChange={e => { edit({ coalesce: e.target.checked }); }} />Coalesce cache misses</label>
  </>;
}

type Side = "a" | "b";
interface FormProps extends Props {
  pair: Pair;
  set: (p: Pair) => void;
  examples: boolean;
  side: Side;
  pick: (side: Side) => void;
}

function componentName(node: Topology["nodes"][number]) {
  return node.label && node.label !== node.id ? node.label + " (" + node.id + ")" : node.id;
}

function Architecture({ pair, set, topology, positions, workload, examples, side, pick }: Readonly<FormProps>) {
  const arm = side === "a" ? pair.a : pair.b;
  const refusal = whyNotRun(topology);
  const change = (patch: Partial<Arm>) => { set({ ...pair, [side]: { ...arm, ...patch } }); };
  const options = targets(arm.topology, pair.incident);
  const useCanvas = () => {
    const label = "Canvas · " + String(topology.nodes.length) + " nodes";
    set({ ...pair, workload, customTopology: true, [side]: capture(arm, snapshot({ topology, positions }), pair.incident, label) });
  };
  return <div className="rp-section">
    <div className="rp-switch">
      <button type="button" aria-pressed={side === "a"} onClick={() => { pick("a"); }}>Architecture A</button>
      <button type="button" aria-pressed={side === "b"} onClick={() => { pick("b"); }}>Architecture B</button>
    </div>
    <div className="rp-row"><strong>{arm.label}</strong>
      {!examples && <button type="button" className="rp-link" onClick={useCanvas} disabled={!!refusal}
        title={refusal ?? "Capture the current topology and share its workload across both runs"}>Use canvas</button>}
    </div>

    <details>
      <summary>View design · {arm.topology.nodes.length} nodes</summary>
      {arm.topology.nodes.map(n => <p key={n.id}>{componentName(n)} · {n.kind}
        {n.database && " · " + String(n.database.replicas) + " read replicas"}
        {n.service && " · " + String(n.service.instances) + " workers"}
        {n.cache && " · " + String(n.cache.hitRatio * 100) + "% hits"}</p>)}
      {!examples && <p>Use canvas replaces this version and updates the shared traffic for both sides.</p>}
    </details>
    {"kind" in pair.incident && <label>Incident target
      <select required value={arm.target} onChange={e => { change({ target: e.target.value }); }}>
        {options.length === 0 && <option value="">Missing {pair.incident.kind}</option>}
        {options.map(n => <option key={n.id} value={n.id}>{componentName(n)}</option>)}
      </select>
    </label>}
    <Strategies policy={arm.policy} edit={patch => { change({ policy: { ...arm.policy, ...patch } }); }} />
    <p>Zero disables the in-flight cap or read hedge. The breaker opens for 1 s after five failures.</p>
    <button type="button" className="rp-link" onClick={() => { set({ ...pair, customTopology: true, b: pair.a }); }}>Copy A to B</button>
  </div>;
}

function LoadControls({ pair, set, examples }: Readonly<Pick<FormProps, "pair" | "set" | "examples">>) {
  const w = pair.workload;
  const patch = (changes: Partial<Workload>) => { set({ ...pair, workload: { ...w, ...changes } }); };
  return <div className="rp-section">
    <div className="rp-row"><h2>Experiment</h2>
      {examples && <button type="button" className="rp-link" onClick={() => { set(demo(pair.incident)); }}>Reset example</button>}
    </div>
    <label>Scenario
      <select value={pair.incident.id} onChange={e => {
        const incident = incidents.find(x => x.id === e.target.value) ?? incidents[0];
        if (pair.customTopology) set(choose(pair, incident));
        else set({ ...demo(incident), workload: w, start: pair.start, end: pair.end });
      }}>
        {incidents.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
      </select>
    </label>
    <p>{pair.incident.hint}{!pair.customTopology && " Switching examples resets both policies."}</p>
    <div className="rp-group">
      <Numeric name="Base req/s" value={w.rateRps} min={0.001} step="any" max={1_000_000_000} change={rateRps => { patch({ rateRps }); }} />
      <Numeric name="Time (ms)" value={w.durationMs} min={100} max={120000} change={durationMs => { patch({ durationMs }); }} />
      <Numeric name="Seed" value={w.seed} max={Number.MAX_SAFE_INTEGER} change={seed => { patch({ seed }); }} />
    </div>
    {pair.incident.id !== "none" && <div className="rp-group">
      <Numeric name="Start (%)" value={pair.start} max={99} change={start => { set({ ...pair, start }); }} />
      {pair.incident.id !== "expiry" && <Numeric name="End (%)" value={pair.end} min={1} max={100}
        change={end => { set({ ...pair, end }); }} />}
    </div>}
    <p>{w.operations.map(o => o.name + " " + String(Math.round(o.share * 100)) + "%").join(" · ")}
      {" · "}{Math.round(w.warmupFraction * 100)}% warmup</p>
  </div>;
}

function useComparison() {
  const [pair, set] = useState<Pair>(() => demo());
  const [result, save] = useState<Awaited<ReturnType<typeof compare>>>();
  const [busy, running] = useState(false);
  const [error, fail] = useState("");
  const active = useRef<AbortController | null>(null);
  async function run(value: Pair) {
    if (invalid(value)) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    running(true);
    fail("");
    try {
      const report = await compare(value, controller.signal);
      if (!controller.signal.aborted) save(report);
    } catch (e) {
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : "Replay failed");
    } finally {
      if (!controller.signal.aborted) running(false);
    }
  }
  useEffect(() => () => { active.current?.abort(); }, []);
  return { run, pair, set, result, busy, error };
}

function integerIn(value: number, low: number, high: number) {
  return Number.isInteger(value) && value >= low && value <= high;
}

function policyIssue(arm: Arm, name: string) {
  const { shards, inflight, hedgeMs } = arm.policy;
  if (!integerIn(shards, 1, 16)) return name + " needs 1–16 database shards.";
  if (!integerIn(inflight, 0, 100000)) return name + " needs an integer in-flight cap from 0 to 100000.";
  if (!integerIn(hedgeMs, 0, 5000)) return name + " needs an integer hedge delay from 0 to 5000 ms.";
  return "";
}

function invalid(pair: Pair) {
  const policy = policyIssue(pair.a, "Architecture A") || policyIssue(pair.b, "Architecture B");
  if (policy) return policy;
  const w = pair.workload;
  if (!Number.isFinite(w.rateRps) || w.rateRps < 0.001 || w.rateRps > 1e9) return "Enter a valid arrival rate.";
  if (!integerIn(w.durationMs, 100, 120000)) return "Enter a duration from 100 to 120000 ms.";
  if (!integerIn(w.seed, 0, Number.MAX_SAFE_INTEGER)) return "Enter a nonnegative integer seed.";
  if (w.warmupFraction > 0.95) return "Reduce warmup to at most 95% in Design.";
  return whyNotOffer(w) ?? incidentIssue(pair);
}

function incidentIssue(pair: Pair) {
  if (pair.incident.id === "none") return "";
  if (!integerIn(pair.start, 0, 99)) return "Enter a start percentage from 0 to 99.";
  if (pair.incident.id !== "expiry" && !integerIn(pair.end, 1, 100)) return "Enter an end percentage from 1 to 100.";
  if (pair.incident.id !== "expiry" && pair.start >= pair.end) return "Choose an end time after the start.";
  if ("kind" in pair.incident && (!pair.a.target || !pair.b.target)) {
    return "Both architectures need a " + pair.incident.kind + " target.";
  }
  return "";
}

function Mark() {
  return <svg width="31" height="31" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M8 16h5q3 0 3-3V9q0-3 3-3h4M8 16h5q3 0 3 3v4q0 3 3 3h4" />
    <rect x="1" y="12" width="8" height="8" rx="2"/><rect x="23" y="2" width="8" height="8" rx="2"/>
    <rect x="23" y="22" width="8" height="8" rx="2"/>
  </svg>;
}

function useWorkspace(props: Props) {
  const [examples, select] = useState(false);
  const [source, track] = useState<{ original: Pair; positions: Props["positions"] }>();
  const mine = useComparison();
  const samples = useComparison();
  const available = !whyNotRun(props.topology);
  const changed = source && (source.original.a.topology !== props.topology
    || source.original.workload !== props.workload || source.positions !== props.positions);
  function refresh() {
    const original = fromCanvas(snapshot(props), props.workload);
    track({ original, positions: props.positions });
    mine.set(original);
    void mine.run(original);
  }
  function switchTo(example: boolean) {
    select(example);
    if (!example && available && (!source || (changed && mine.pair === source.original))) {
      refresh();
      return;
    }
    const next = example ? samples : mine;
    if (!next.result && !next.busy) void next.run(next.pair);
  }
  return {
    current: examples ? samples : mine, examples, switchTo, refresh, changed, available,
    canCompare: available || !!source,
  };
}

function Sources({ space }: Readonly<{ space: ReturnType<typeof useWorkspace> }>) {
  const { examples, canCompare, available, changed, switchTo, refresh } = space;
  return <div className="rp-section rp-source">
    <div className="rp-switch">
      <button type="button" aria-pressed={!examples} disabled={!canCompare}
        onClick={() => { switchTo(false); }}>My design</button>
      <button type="button" aria-pressed={examples} onClick={() => { switchTo(true); }}>Examples</button>
    </div>
    {!canCompare && <p>Connect a design on the canvas to compare your own versions.</p>}
    {!examples && changed && <div className="rp-update">
      <p>The original design changed. Your comparison is preserved.</p>
      {available && <button className="rp-link" type="button" onClick={refresh}>Replace both from canvas</button>}
    </div>}
  </div>;
}

// Keep the selected policy in its named slot. A steady search ignores
// the incident and the other arm, even when that arm is being edited.
const neutral = demo(steady).a;
function capacityIssue(pair: Pair, side: "A" | "B") {
  const a = side === "A" ? pair.a : neutral;
  const b = side === "B" ? pair.b : neutral;
  return invalid({ ...pair, a, b, incident: steady });
}

export function ReplayLab(props: Readonly<PropsWithChildren<Props>>) {
  const [open, show] = useState(false);
  const [editing, edit] = useState<Side>();
  const [side, pick] = useState<Side>("a");
  const space = useWorkspace(props);
  const { examples, current } = space;
  const { pair, set, run, result, busy, error } = current;
  const issue = invalid(pair);
  const start = () => {
    if (!open) space.switchTo(!space.canCompare);
    show(true);
  };
  const Editor = props.editor;
  const arm = editing === "a" ? pair.a : pair.b;
  const finish = () => { edit(undefined); };
  const apply = (design: Design) => {
    if (!editing) return;
    const updated = capture(arm, design, pair.incident, "Edited · " + String(design.topology.nodes.length) + " nodes");
    pick(editing);
    set({ ...pair, customTopology: true, [editing]: updated });
    finish();
  };
  return <>
    <header className="rp-top">
      <h1><Mark />System Design Simulator</h1>
      {!editing && <div className="rp-switch">
        <button type="button" aria-pressed={!open} onClick={() => { show(false); }}>Design</button>
        <button type="button" aria-pressed={open} onClick={start}>Compare A/B</button>
      </div>}
    </header>
    <Activity mode={open ? "hidden" : "visible"}>{props.children}</Activity>
    {editing && Editor && <Editor initial={snapshot(arm)} workload={pair.workload}
      side={editing.toUpperCase()} cancel={finish} apply={apply} />}
    {open && !editing && <div className="rp-lab">
      <form onSubmit={e => { e.preventDefault(); void run(pair); }}>
        <Sources space={space} />
        <LoadControls pair={pair} set={set} examples={examples} />
        <Architecture {...props} side={side} pick={pick} pair={pair} set={set} examples={examples} />
        <div className="rp-submit">
          {issue && <p role="alert">{issue}</p>}
          <button type="submit" disabled={busy || !!issue}>{busy ? "Simulating…" : "Run comparison"}</button>
        </div>
      </form>
      <section className="rp-output" aria-label="Replay results" aria-busy={busy}>
        <Differences pair={pair} edit={Editor ? edit : undefined} examples={examples} />
        <CapacityPanel pair={pair} disabled={busy} issueFor={variant => capacityIssue(pair, variant)} accept={set} />
        <Output result={result} error={error} busy={busy} pair={pair} />
      </section>
    </div>}
  </>;
}

function Output({ result, error, busy, pair }: Readonly<Pick<ReturnType<typeof useComparison>, "result"|"error"|"busy"|"pair">>) {
  return (
      <>
        <div className="rp-heading">
          <div><div className="rp-kicker">SIMULATION RESULTS</div>
            <h2>{result?.pair.incident.title ?? pair.incident.title}</h2>
          </div>
          {result && <p>{result.a.total.arrivals.toLocaleString("en-US")} arrivals per design · Seed {result.pair.workload.seed}</p>}
        </div>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Replaying the shared workload…</p>}
        {result && result.pair !== pair && !busy && <p className="rp-changed" role="status">Showing the previous run. Run the comparison to apply changes.</p>}
        {result && <ReplayCharts {...result} />}
      </>
  );
}
