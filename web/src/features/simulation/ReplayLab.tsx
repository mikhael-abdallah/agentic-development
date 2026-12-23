"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { QueueResults } from "./Results";
import { StudyContext } from "./StudyContext";
import { Activity, memo, type ComponentType, type PropsWithChildren, useEffect, useRef, useState } from "react";
import { layoutOf, type Design, whyNotRun } from "@/lib/design";
import type { Topology, Workload } from "@/lib/topology";
import { capture, choose, compare, demo, fromCanvas, incidents, steady, targets, type Arm, type Pair, type Policy } from "./replay";
import { ArchitectureReview } from "./ArchitectureReview";
import { CapacityPanel } from "./CapacityPanel";
import { ReplicationLab } from "./ReplicationLab";
import { ReplayCharts } from "./ReplayCharts";
import { PriceContext, usePrices } from "./prices";
import { exampleRates } from "./cost";
import { Differences } from "./Differences";
import { ShortenerChallenge } from "./ShortenerChallenge";
import { invalid } from "./experiment";
import { Transfer } from "./Transfer";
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
  lessons?: React.ReactNode;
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
    set({ ...pair, workload, customTopology: true, [side]: capture({ ...arm, largeDatabase: false }, snapshot({ topology, positions }), pair.incident, label) });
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
        {n.queue && " · buffer " + String(n.queue.capacity) + " · max in flight " + String(n.queue.maxInFlight)}
        {n.cache && " · " + String(n.cache.hitRatio * 100) + "% hits"}</p>)}
      {!examples && <p>Use canvas replaces this version and updates the shared traffic for both sides.</p>}
    </details>
    {"kind" in pair.incident && <label>Incident target
      <select required value={arm.target} onChange={e => { change({ target: e.target.value }); }}>
        {options.length === 0 && <option value="">Missing {pair.incident.kind}</option>}
        {options.map(n => <option key={n.id} value={n.id}>{componentName(n)}</option>)}
      </select>
    </label>}
    {arm.topology.nodes.some(n => n.database) && <label><input type="checkbox" checked={!!arm.largeDatabase}
      onChange={e => { change({ largeDatabase: e.target.checked }); }} /> db.m6g.xlarge pricing (2× rate, no automatic speed change)</label>}
    {arm.topology.nodes.some(n => n.loadBalancer?.algorithm === "byOperation") && <p>Operation routes take priority over load balancing.</p>}
    {arm.policy.shards > 1 && <label><input type="checkbox" checked={arm.policy.uniform ?? false} onChange={e => { change({policy:{...arm.policy,uniform:e.target.checked}}); }} /> Uniform shard traffic (otherwise 25% favor one key)</label>}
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
    <p>{w.operations.map(o => o.name + " " + String(Math.round(o.share * 1000000) / 10000) + "%").join(" · ")}
      {" · "}{Math.round(w.warmupFraction * 100)}% warmup</p>
  </div>;
}

function useComparison() {
  const prices = usePrices();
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
  function replace(next: Pair, keepPrices = false) {
    active.current?.abort();
    running(false);
    save(undefined);
    fail("");
    if (!keepPrices) prices.change(next.prices ?? exampleRates);
    set(next);
  }
  return { run, pair, set, result, busy, error, replace, prices };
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
  const imported = useComparison();
  const [forked, focusFork] = useState<boolean>();
  const lesson = useComparison();
  const [studying, focusStudy] = useState<boolean>();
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
  function study(next?: Pair) {
    if (next) {
      lesson.replace(next, !next.prices);
      void lesson.run(next);
    }
    focusStudy(true);
  }
  function leaveStudy() {
    focusStudy(current => current === undefined ? undefined : false);
  }
  function switchTo(example: boolean) {
    leaveStudy();
    focusFork(current => current === undefined ? undefined : false);
    select(example);
    if (!example && available && (!source || (changed && mine.pair === source.original))) {
      refresh();
      return;
    }
    const next = example ? samples : mine;
    if (!next.result && !next.busy) void next.run(next.pair);
  }
  function fork(next?: Pair) {
    leaveStudy();
    if (next) imported.replace({ ...next, forked: true });
    focusFork(true);
    select(false);
  }
  const designs = examples ? samples : mine;
  const current = forked ? imported : designs;
  return {
    current: studying ? lesson : current, studyPrices: lesson.prices,
    resume: () => { if (!forked && !studying) switchTo(!available && !source); },
    study, studying, fork, forked, examples: !studying && examples, switchTo, refresh, changed, available,
    canCompare: available || !!source,
  };
}

function Sources({ space }: Readonly<{ space: ReturnType<typeof useWorkspace> }>) {
  const { examples, forked, studying, canCompare, available, changed, switchTo, refresh } = space;
  return <div className="rp-section rp-source">
    <div className="rp-switch">
      <button type="button" aria-pressed={!examples && !forked && !studying} disabled={!canCompare}
        onClick={() => { switchTo(false); }}>My design</button>
      <button type="button" aria-pressed={examples} onClick={() => { switchTo(true); }}>Examples</button>
      {forked !== undefined && <button type="button" aria-pressed={forked && !studying} onClick={() => { space.fork(); }}>Fork</button>}
      {studying !== undefined && <button type="button" aria-pressed={studying} onClick={() => { space.study(); }}>Study</button>}
    </div>
    {!canCompare && <p>Connect a design on the canvas to compare your own versions.</p>}
    {!studying && !examples && !forked && changed && <div className="rp-update">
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

interface HeaderProps {
  current: ReturnType<typeof useComparison>;
  editing: boolean;
  learning: boolean;
  open: boolean;
  start: () => void;
  design: () => void;
  fork: (next: Pair) => void;
}

function WorkspaceHeader({ current, editing, learning, open, start, design, fork }: Readonly<HeaderProps>) {
  return <header className="rp-top">
      <h1><Mark />System Design Simulator</h1>
      <div className="rp-switch" hidden={editing && !learning}>
        <Transfer pair={{ ...current.pair, prices: current.prices.rates }} editing={editing || learning} visible={open && !learning} fork={fork} />
        {learning && editing && <Link href="/">Resume editing A/B</Link>}
        {learning && !editing && <>
          <Link href="/" onNavigate={design}>Design</Link>
          <Link href="/" onNavigate={start}>Compare A/B</Link>
        </>}
        {!learning && !editing && <><button type="button" aria-pressed={!open} onClick={design}>Design</button>
        <button type="button" aria-pressed={open} onClick={start}>Compare A/B</button></>}
        <Link href="/learn/" aria-current={learning ? "page" : undefined}>Learn</Link>
      </div>
    </header>;
}

function RunButton({ issue, busy }: Readonly<{ issue: string; busy: boolean }>) {
  return <div className="rp-submit">
          {issue && <p role="alert">{issue}</p>}
          <button type="submit" disabled={busy || !!issue}>{busy ? "Simulating…" : "Run comparison"}</button>
        </div>;
}

export function ReplayLab(props: Readonly<PropsWithChildren<Props>>) {
  const learning = /^\/learn(?:\/|$)/.test(usePathname());
  const [open, show] = useState(false);
  const [editing, edit] = useState<Side>();
  const [side, pick] = useState<Side>("a");
  const space = useWorkspace(props);
  const { examples, current } = space;
  const { pair, set, run, result, busy, error } = current;
  const issue = invalid(pair);
  const start = () => {
    if (!open) space.resume();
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
  function study(next: Pair) {
    finish();
    space.study(next);
    pick("a");
    show(true);
  }
  return <>
    <WorkspaceHeader current={current} editing={!!editing} learning={learning} open={open} start={start}
      design={() => { show(false); }} fork={next => { space.fork(next); pick("a"); finish(); show(true); }} />
    <PriceContext.Provider value={space.studyPrices}>
      <StudyContext.Provider value={editing ? null : study}>{props.lessons}</StudyContext.Provider>
    </PriceContext.Provider>
    <Activity mode={learning ? "hidden" : "visible"}>
    <Activity mode={open ? "hidden" : "visible"}>{props.children}</Activity>
    {editing && Editor && <Editor initial={snapshot(arm)} workload={pair.workload}
      side={editing.toUpperCase()} cancel={finish} apply={apply} />}
    {open && !editing && <div className="rp-lab">
      <form onSubmit={e => { e.preventDefault(); void run(pair); }}>
        <Sources space={space} />
        <LoadControls pair={pair} set={set} examples={examples} />
        <Architecture {...props} side={side} pick={pick} pair={pair} set={set} examples={examples} />
        <RunButton issue={issue} busy={busy} />
      </form>
      <section className="rp-output" aria-label="Replay results" aria-busy={busy}>
        <ShortenerChallenge />
        <Differences pair={pair} edit={Editor ? edit : undefined} examples={examples} studying={space.studying} />
        <CapacityPanel pair={pair} disabled={busy} issueFor={variant => capacityIssue(pair, variant)} accept={set} />
        <ReplicationLab pair={pair} />
        <ArchitectureReview pair={pair} rates={current.prices.rates} disabled={busy} accept={set} />
        <PriceContext.Provider value={current.prices}>
          <Output result={result} error={error} busy={busy} pair={pair} />
        </PriceContext.Provider>
      </section>
    </div>}
    </Activity>
  </>;
}

const LastCharts = memo(ReplayCharts);

function Output({ result, error, busy, pair }: Readonly<Pick<ReturnType<typeof useComparison>, "result"|"error"|"busy"|"pair">>) {
  return (
      <>
        <div className="rp-heading">
          <div><div className="rp-kicker">SIMULATION RESULTS</div>
            <h2>{result?.pair.incident.title ?? pair.incident.title}</h2>
          </div>
          {result && <p>{result.a.total.arrivals.toLocaleString("en-US")} arrivals per design · Seed {result.pair.workload.seed}</p>}
        </div>
        {result && <><QueueResults side="A" queues={result.a.queues} /><QueueResults side="B" queues={result.b.queues} /></>}
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Replaying the shared workload…</p>}
        {result && result.pair !== pair && !busy && <p className="rp-changed" role="status">Showing the previous run. Run the comparison to apply changes.</p>}
        {result && <LastCharts {...result} />}
      </>
  );
}
