import { useEffect, useRef, useState } from "react";
import { whyNotRun } from "@/lib/design";
import { checkChange, type Target, type Trial } from "./capacity";
import { choose, steady, type Arm, type Pair } from "./replay";

interface ChangeProps {
  pair: Pair;
  target: Target;
  failed: Trial[];
  accept: (pair: Pair) => void;
}

function alternative(arm: Arm, id: string) {
  const node = arm.topology.nodes.find(n => n.id === id);
  if (!node) return undefined;
  const next = { ...node };
  let label: string;
  if (node.service) {
    next.service = { ...node.service, instances: node.service.instances + 1 };
    label = id + " · " + String(next.service.instances) + " instances";
  } else if (node.database && node.database.replicas < 32) {
    next.database = { ...node.database, replicas: node.database.replicas + 1 };
    label = id + " · " + String(next.database.replicas) + " read replicas";
  } else return undefined;
  const topology = { ...arm.topology, nodes: arm.topology.nodes.map(n => n === node ? next : n) };
  if (whyNotRun(topology)) return undefined;
  return { ...arm, label, topology };
}

function candidate(pair: Pair, failed: Trial[]) {
  const first = failed.at(0);
  const id = first?.pressure?.id;
  if (!first || !id || failed.some(t => t.pressure?.id !== id)) return undefined;
  const b = alternative(pair.a, id);
  if (!b) return undefined;
  const workload = { ...pair.workload, rateRps: first.rate, seed: first.seed };
  return choose({ ...pair, b, customTopology: true, workload }, steady);
}

export function CapacityChange({ pair, target, failed, accept }: Readonly<ChangeProps>) {
  const [busy, setBusy] = useState(false);
  const [note, say] = useState("");
  const [tested, save] = useState<Pair>();
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { active.current?.abort(); }, []);
  const next = candidate(pair, failed);
  if (!next) return null;
  async function test(change: Pair) {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    say("");
    try {
      const result = await checkChange({ arm: change.b, workload: pair.workload, target },
        change.workload.rateRps, controller.signal);
      if (controller.signal.aborted) return;
      if (result.failed) {
        say("The change still missed the target in " + String(result.failed) + " of 5 runs.");
        return;
      }
      const before = failed.reduce((sum, t) => sum + t.throughput, 0) / failed.length;
      say("All 5 passed. Worst p99 " + result.p99.toFixed(1) + " ms. Mean completions/s changed from "
        + before.toFixed(1) + " to " + result.throughput.toFixed(1) + " at the same offered load.");
      save(change);
    } catch (error) {
      if (!controller.signal.aborted) say(error instanceof Error ? error.message : "Verification interrupted.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="cap-change">
    <p>Try one change to A at {next.workload.rateRps} req/s using the five confirmation seeds.</p>
    {tested
      ? <button type="button" onClick={() => { accept(tested); }}>Replace B and set tested traffic</button>
      : <button type="button" disabled={busy} onClick={() => { void test(next); }}>{busy ? "Verifying…" : "Test " + next.b.label}</button>}
    {note && <p role="status">{note}</p>}
  </div>;
}
