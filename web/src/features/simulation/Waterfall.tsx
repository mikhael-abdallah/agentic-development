import { useEffect, useRef, useState } from "react";
import { compare, type Pair, type Report, type Trace } from "./replay";
import "./waterfall.css";

const ms = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
interface Selection { a: Trace; b: Trace; pair: Pair }

function duration(t: Trace) {
  return Math.max(t.elapsedMs, ...t.spans.map(s => s.offsetMs + s.durationMs));
}

function Lane({ side, trace, extent }: Readonly<{ side: string; trace: Trace; extent: number }>) {
  const percent = (n: number) => String(100 * n / extent) + "%";
  return <div className="wf-lane">
    <strong>{side} · {trace.operation} · {trace.outcome} · {ms.format(trace.elapsedMs)} ms</strong>
    {trace.truncated && <p>Trace truncated at the span limit.</p>}
    {!trace.spans.length && <p>No component reached.</p>}
    {trace.spans.map((s, index) => <div className="wf-span" key={[s.attempt, index].join("/")}>
      <span>#{s.attempt} · {s.component} · {s.phase}</span>
      <div className="wf-track" title={"Starts at " + ms.format(s.offsetMs) + " ms"}>
        <i style={{ left: percent(s.offsetMs), width: percent(s.durationMs) }}
          className={trace.winner === s.attempt ? "wf-winning" : "wf-other"} />
        <b style={{ left: percent(trace.elapsedMs) }} />
      </div>
      <span>{ms.format(s.durationMs)} ms{s.open && " · unfinished"}</span>
    </div>)}
  </div>;
}

function Timeline({ a, b }: Readonly<Selection>) {
  const extent = Math.max(duration(a), duration(b), 0.000001);
  return <div className="wf-timeline">
    <p>Request {a.request} · shared scale 0–{ms.format(extent)} ms. Gold marks the winning attempt.
      The vertical line marks the outcome or observation cutoff. Parallel attempts can outlive the response.</p>
    <Lane side="A" trace={a} extent={extent} />
    <Lane side="B" trace={b} extent={extent} />
  </div>;
}

async function inspect(pair: Pair, request: number, signal: AbortSignal) {
  const { a, b } = await compare(pair, signal, request);
  if (a.trace?.request !== request || b.trace?.request !== request) {
    throw new Error("This request was not found in both runs. Use an arrival number from this replay.");
  }
  return { a: a.trace, b: b.trace, pair };
}

interface Controls { pair: Pair; a: Report; b: Report }

export function Waterfall({ pair, a, b }: Readonly<Controls>) {
  const [id, choose] = useState("");
  const [result, save] = useState<Selection>();
  const [error, fail] = useState("");
  const [busy, loading] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => {
    active.current?.abort();
    loading(false);
    save(undefined);
    fail("");
    choose("");
  }, [pair]);
  async function open(request: number) {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    loading(true);
    choose(String(request));
    fail("");
    save(undefined);
    try {
      const data = await inspect(pair, request, controller.signal);
      if (!controller.signal.aborted) save(data);
    } catch (e) {
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : "Trace unavailable.");
    } finally {
      if (!controller.signal.aborted) loading(false);
    }
  }
  const valid = Number.isSafeInteger(Number(id)) && Number(id) > 0;
  return <details className="wf">
    <summary>Request traces · inspect p99</summary>
    <p>Replay one arrival across both designs. Each p99 selects an actual successful request from the full run.
      Request numbers include warmup.</p>
    <div className="wf-controls">
      {([a, b]).map((report, i) => <button type="button" disabled={!report.p99Request || busy}
        key={i === 0 ? "left" : "right"} onClick={() => { if (report.p99Request) void open(report.p99Request); }}>
        Trace p99 {i === 0 ? "A" : "B"}</button>)}
      <input type="number" aria-label="Arrival number" min="1" step="1" placeholder="Request #" value={id}
        onChange={e => { choose(e.target.value); }} />
      <button type="button" disabled={!valid || busy} onClick={() => { void open(Number(id)); }}>Trace request</button>
    </div>
    {busy && <p role="status">Replaying the selected arrival…</p>}
    {error && <p role="alert">{error}</p>}
    {result?.pair === pair && <Timeline {...result} />}
  </details>;
}
