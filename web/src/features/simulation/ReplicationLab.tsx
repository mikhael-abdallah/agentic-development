import { useEffect, useRef, useState } from "react";
import type { Arm, Pair } from "./replay";
import { ask, together } from "./client";
import "./replication.css";

interface Protocol { copies: number; write: number; read: number; session: boolean }
interface Clock { lag: number; readAt: number; cut: number; repair: number; election: number; timeout: number }
interface Moment { at: number; label: string; term: number; leader: number; values: number[] }
interface Outcome { ack: number; stale: number; unavailable: number; lost: boolean; events: Moment[] }

const labels: Record<keyof Clock, string> = {
  lag: "Lag per follower", readAt: "First reads at", timeout: "Timeout",
  cut: "Isolate at", election: "Election delay", repair: "Reconnect at",
};
const defaults = { lag: 80, readAt: 20, timeout: 100, cut: 40, election: 30, repair: 240 };

const fields = new Map(Object.entries(labels));

function count(arm: Arm) {
  const database = arm.topology.nodes.find(n => n.database)?.database;
  return database ? database.replicas + 1 : undefined;
}

function controls(n: number, safe: boolean): Protocol {
  return { copies: n, write: safe ? Math.floor(n / 2) + 1 : 1, read: 1, session: safe };
}

function Quorum({ side, value, set }: Readonly<{ side: string; value: Protocol; set: (v: Protocol) => void }>) {
  return <div className="rep-control">
    <strong>Design {side}</strong>
    <div className="cap-form">
      {([["copies", "Copies", value.copies], ["write", "Write quorum", value.write],
        ["read", "Read quorum", value.read]] as const).map(([key, label, val], index) => <label key={key}>
        {side} · {label}
        <input type="number" min={1} max={index ? value.copies : 33} step={1}
          value={Number.isFinite(val) ? val : ""}
          onChange={e => { set({ ...value, [key]: e.target.valueAsNumber }); }} />
      </label>)}
    </div>
    <label className="rp-check"><input type="checkbox" checked={value.session}
      onChange={e => { set({ ...value, session: e.target.checked }); }} />{side} · Read your writes</label>
  </div>;
}

function Timeline({ result, side }: Readonly<{ result: Outcome; side: string }>) {
  return <div className="rep-log">
    <strong>Design {side} · {result.ack < 0 ? "Write aborted" : "Acknowledged at " + String(result.ack) + " ms"}</strong>
    <p>{result.stale} stale reads · {result.unavailable} read timeouts · {result.lost
      ? <strong className="cap-fail">Acknowledged write lost</strong> : "No acknowledged write lost"}</p>
    <div className="cap-history">
      <table>
        <caption>Timeline {side} · committed versions from N1 onwards</caption>
        <thead><tr><th>ms</th><th>Event</th><th>Term</th><th>Leader</th><th>Copies</th></tr></thead>
        <tbody>{result.events.map((e,i) => <tr key={String(i) + e.label}>
          <td>{e.at}</td><td>{e.label}</td><td>{e.term}</td><td>{e.leader ? "N" + String(e.leader) : "—"}</td>
          <td>{e.values.map((v,j) => <span key={String(j) + String(v)} className={v ? "cap-pass" : ""}> v{v}</span>)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

function valid(protocol: Protocol) {
  const { copies, write, read } = protocol;
  return [copies, write, read].every(Number.isInteger) && copies >= 1 && copies <= 33 &&
    Math.min(read, write) >= 1 && Math.max(read,write) <= copies;
}

function request(plan: Protocol & Clock & {fault: string}, signal: AbortSignal) {
  return ask("/simulate", { method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ consistency: plan }) }) as Promise<Outcome>;
}

function useRun() {
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  const [outcomes, save] = useState<Outcome[]>([]);
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { active.current?.abort(); }, []);
  function reset() { active.current?.abort(); wait(false); fail(""); save([]); }
  async function run(plans: Protocol[], clock: Clock, fault: string) {
    reset();
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    try {
      const reports = await together(signal => Promise.all(plans.map(p => request({ ...p, ...clock, fault }, signal))), controller.signal);
      if (!controller.signal.aborted) save(reports);
    } catch (e) {
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : "Replication interrupted.");
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return { pending, error, outcomes, reset, run };
}

function Session({ left, right }: Readonly<{ left: number; right: number }>) {
  const [a, setA] = useState(controls(left, false));
  const [b, setB] = useState(controls(right, true));
  const [fault, incident] = useState("none");
  const [clock, change] = useState(defaults);
  const job = useRun();
  const badTime = Object.values(clock).some(n => !Number.isInteger(n) || n < 0 || n > 60000)
    || clock.repair <= clock.cut || Math.min(clock.election,clock.cut,clock.timeout) < 1;
  const badCopies = !valid(a) || !valid(b);
  return <>
    <p>One key on one shard. First database in each design, including the leader. Overrides stay in this lab.
      W = 1 acknowledges locally, W = copies waits for all. R reads the newest version from the last R copies.</p>
    <div className="rep-columns">
      <Quorum side="A" value={a} set={p => { job.reset(); setA(p); }} />
      <Quorum side="B" value={b} set={p => { job.reset(); setB(p); }} />
    </div>
    <p>Alice writes at 0 ms. Alice and Bob read at the same time. Only Alice can wait for her acknowledged write.
      Each next follower receives it one lag interval later. All times in ms.</p>
    <div className="cap-form">
      <label>Leader fault<select value={fault} onChange={e => { job.reset(); incident(e.target.value); }}>
        <option value="none">No fault</option><option value="partition">Network partition</option><option value="crash">Leader crash</option>
      </select></label>
      {Object.entries(clock).map(([key, val]) => <label key={key}>{fields.get(key)}
        <input type="number" value={Number.isFinite(val) ? val : ""} min={0} max={60000}
          onChange={e => { job.reset(); change({ ...clock, [key]: e.target.valueAsNumber }); }} />
      </label>)}
    </div>
    <p>On a fault, N1 is fenced. A connected majority can promote the freshest survivor.
      Bob probes at election or just before repair. Alice reads again after repair.</p>
    {badCopies && <p role="alert">Use 1–33 copies and quorums between 1 and the number of copies.</p>}
    {badTime && <p role="alert">Use integer times up to 60,000 ms. Cut, election and timeout must be positive. Reconnect after isolation.</p>}
    <div className="rep-actions">
      <button type="button" disabled={badTime || badCopies || job.pending}
        onClick={() => { void job.run([a,b], clock, fault); }}>{job.pending ? "Replaying versions…" : "Compare consistency"}</button>
      <button type="button" onClick={() => {
        job.reset(); setA(controls(3,false)); setB(controls(3,true)); incident("partition"); change(defaults);
      }}>Three-copy partition</button>
      <button type="button" onClick={() => {
        job.reset(); setA(controls(left,false)); setB(controls(right,true)); incident("none"); change(defaults);
      }}>Reset from designs</button>
    </div>
    {job.error && <p role="alert">{job.error}</p>}
    {job.outcomes.map((o,i) => <Timeline key={String(i) + String(o.ack)} side={i ? "B" : "A"} result={o} />)}
  </>;
}

export function ReplicationLab({ pair }: Readonly<{ pair: Pair }>) {
  const [open, expand] = useState(false);
  const left = count(pair.a);
  const right = count(pair.b);
  return <details className="cap-panel" onToggle={e => { expand(e.currentTarget.open); }}>
    <summary>Replication &amp; consistency</summary>
    {open && <>{(!left || !right) && <p>A design without a database starts with three example copies.</p>}
      <Session key={String(left) + "/" + String(right)} left={left ?? 3} right={right ?? 3} /></>}
  </details>;
}
