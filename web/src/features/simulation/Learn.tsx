"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useState } from "react";
import { kindLabel } from "@/lib/describe";
import { NODE_KINDS, type NodeKind } from "@/lib/topology";
import { StudyContext } from "./StudyContext";
import { Tradeoff } from "./Tradeoff";
import { TrafficLab } from "./TrafficLab";
import { guide } from "./guide";
import { lessonPair, studies, topics, type Topic } from "./lessons";
import { reference, type Snapshot } from "./reference";
import "./learn.css";

const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const indexURL = "/learn/";

function Path() {
  const [kind, select] = useState<NodeKind>("client");
  const step = guide(kind);
  return <section className="learn-guide" aria-labelledby="path-title">
    <div>
      <div className="learn-key">Component guide</div>
      <h2 id="path-title">Follow a request</h2>
      <p>Select a component to see how it handles a read.</p>
    </div>
    <div className="learn-path">
      {NODE_KINDS.map(node =>
        <button type="button" key={node} aria-pressed={kind === node} onClick={() => { select(node); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6"
            strokeLinejoin="round" strokeLinecap="round"><path d={guide(node).icon} /></svg>
          {kindLabel(node)}
        </button>)}
    </div>
    <div className="learn-step" aria-live="polite">
      <h3>{kindLabel(kind)}</h3>
      <p>{step.purpose}</p>
      <p><strong>AWS · us-east-1</strong> {step.price}</p>
      <p><strong>Try it.</strong> {step.control}</p>
      <Link href={indexURL + step.study + "/"}>{studies(step.study).category} case study →</Link>
    </div>
  </section>;
}

function Curve({ run, incident }: Readonly<{ run: Snapshot; incident?: string }>) {
  const peak = Math.max(...run.a.curve, ...run.b.curve);
  const points = (curve: number[]) => curve.map((value, i) =>
    [400 * (i + .5) / curve.length, 100 - value / peak * 96].join(",")).join(" ");
  return <div className="learn-curve" aria-hidden="true">
    {incident && <span>p99 latency · scale 0–{num.format(peak)} ms</span>}
    <svg viewBox="0 0 400 100" preserveAspectRatio="none">
      {incident && incident !== "none" && <g>
        {incident !== "expiry" && <rect x="100" width="140" height="100" fill="#efc16e" opacity=".08" />}
        <path d="M100 0V100" stroke="#efc16e" strokeDasharray="4 3" />
      </g>}
      <path d="M0 0H400M0 50H400M0 100H400" stroke="#363b47" strokeDasharray="3 3" />
      <polyline vectorEffect="non-scaling-stroke" points={points(run.a.curve)} stroke="#91b9ff" strokeDasharray="5 3" />
      <polyline vectorEffect="non-scaling-stroke" points={points(run.b.curve)} stroke="#65e2ba" />
    </svg>
    {incident && <div><span>0 s</span><span>10 s</span><span>20 s</span></div>}
  </div>;
}

export function Learn() {
  return <div className="learn"><div className="learn-inner">
    <TrafficLab />
    <Path />
    <div className="learn-key">02 / Case studies</div>
    <h2>Outages, spikes and slow requests</h2>
    <p>Compare two designs on identical traffic. Change the conditions to see when the trade-off shifts.</p>
    <div className="learn-grid">
      {topics.map(topic => {
        const study = studies(topic);
        const [run] = reference(topic);
        return <Link className="learn-card" key={topic} href={indexURL + topic + "/"}>
          <div className="learn-key">{study.category}<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
            <path d="M3 15 15 3M4 3h11v11" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg></div>
          <h3>{study.title}</h3>
          <p>{study.conditions[0]} · p99 latency</p>
          <Curve run={run} />
          <div className="learn-values">
            <span className="rp-a">A · {num.format(run.a.p99)} ms</span>
            <span className="rp-b">B · {num.format(run.b.p99)} ms</span>
          </div>
        </Link>;
      })}
    </div>
  </div></div>;
}

function Measures({ run }: Readonly<{ run: Snapshot }>) {
  const { a, b, arrivals } = run;
  const rows: [string, number, number][] = [
    ["Completed / s", a.completed / 20, b.completed / 20],
    ["Failed", a.failed, b.failed],
    ["Unfinished", arrivals - a.completed - a.failed, arrivals - b.completed - b.failed],
    ["Total attempts", a.attempts, b.attempts],
    ["Database calls", a.db, b.db],
  ];
  return <table>
    <thead><tr><th>Full window</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
    <tbody>{rows.map(([metric, x, y]) =>
      <tr key={metric}><th scope="row">{metric}</th><td>{num.format(x)}</td><td>{num.format(y)}</td></tr>)}</tbody>
  </table>;
}

export function Lesson({ topic }: Readonly<{ topic: Topic }>) {
  const router = useRouter();
  const play = useContext(StudyContext);
  const [mode, change] = useState<0 | 1>(0);
  const study = studies(topic);
  const pair = lessonPair(topic, mode === 1);
  const samples = reference(topic);
  const run = mode === 0 ? samples[0] : samples[1];
  const { workload, incident } = pair;
  const next = topics.at(topics.indexOf(topic) + 1) ?? topics[0];
  return <div className="learn"><article className="learn-inner">
    <Link href={indexURL}>← All case studies</Link>
    <div className="learn-columns">
      <div className="learn-story">
        <div className="learn-key">{study.category}</div>
        <h2>{study.title}</h2>
        <p>{study.intro}</p>
      </div>
      <section className="learn-results" aria-label="Reference experiment">
        <div className="learn-toggle">
          {([0, 1] as const).map(i => <button key={i} type="button" aria-pressed={mode === i}
            onClick={() => { change(i); }}>{study.conditions.at(i)}</button>)}
        </div>
        <div aria-live="polite">
          <p>{workload.rateRps} req/s base · {Math.round((workload.operations.at(0)?.share ?? 0) * 100)}% reads
            {" · "}{num.format(run.arrivals)} arrivals · Seed {workload.seed}</p>
          <strong>{incident.title}{incident.id !== "none" && (incident.id === "expiry" ? " at 5 s" : " from 5–12 s")}</strong>
          <div className="learn-values">
            <span className="rp-a">A · {study.variants[0]}</span>
            <span className="rp-b">B · {study.variants[1]}</span>
          </div>
          <Curve run={run} incident={incident.id} />
          <Tradeoff pair={pair} arrivals={run.arrivals} readings={[
            [run.a.p99, run.a.failed, run.a.completed], [run.b.p99, run.b.failed, run.b.completed],
          ]} />
          <Measures run={run} />
        </div>
        <button className="learn-run" type="button" disabled={!play}
          onClick={() => { play?.(pair); router.push("/"); }}>Run in Compare A/B →</button>
        <small>{play ? "Opens an editable Study with this workload. Replaces the previous Study only." : "Finish editing in Compare A/B before starting a study."}</small>
      </section>
      <div className="learn-body">
        <h3>What changed?</h3>
        <p aria-live="polite">{study.observations.at(mode)}</p>
        <h3>When to use it</h3>
        <p>{study.tradeoff}</p>
        <aside><strong>Try it yourself</strong><p>{study.tryNext}</p></aside>
        <details>
          <summary>Architecture and measurement</summary>
          <p>Client → round-robin balancer by default → East (3 workers, 9 ms mean) or West (4 workers, 6 ms) → 82% hit cache → primary (3 connections). Each service queue holds 32 calls. A and B differ only in the labeled setting.</p>
          <p>The p99 is the time by which 99% of successful requests finished. Each line shows p99 for successful requests in half-second intervals. The table uses the entire 20 s window with no warmup or drain. Unfinished requests have no outcome at 20 s.</p>
          <p>Reference simulation on <a href="https://github.com/mikhael-abdallah/agentic-development/tree/b381174305178f3a1e0e53a89b4e72435faef263/engine">engine b381174</a>. This is one seed. Repeat with others before generalizing.</p>
        </details>
        <Link href={indexURL + next + "/"}>Next · {studies(next).category} →</Link>
      </div>
    </div>
  </article></div>;
}
