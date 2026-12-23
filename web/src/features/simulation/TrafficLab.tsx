"use client";

import { Growth } from "./Growth";
import { Processing } from "./Processing";
import { useContext, useState } from "react";
import { useRouter } from "next/navigation";
import { Tradeoff, outcome } from "./Tradeoff";
import { StudyContext } from "./StudyContext";
import { databaseChoices, serviceChoices, lessons, samples, trafficPair, type Change } from "./traffic";

type Sample = typeof samples[number];

function Summary({ row, change }: Readonly<{ row: Sample; change: Change }>) {
  const [a, b] = row.read(change);
  const metrics = [
    ["Completed / s", a[2] / 20, b[2] / 20],
    ["Failed", a[1], b[1]],
    ["Unfinished", row.arrivals - a[1] - a[2], row.arrivals - b[1] - b[2]],
    ["Database calls", a[3], b[3]],
  ] as const;
  return <table aria-label={"Results at " + String(row.rate) + " req/s"}>
    <thead><tr><th>{row.rate} req/s</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
    <tbody>{metrics.map(([name, left, right]) =>
      <tr key={name}><th>{name}</th><td>{left}</td><td>{right}</td></tr>)}</tbody>
  </table>;
}

function Loads({ change, limit, row, select }: Readonly<{
  change: Change; limit: number; row: Sample; select: (sample: Sample) => void;
}>) {
  return <div className="traffic-loads">
    <div><span>Req/s</span><span className="rp-a">A · p99</span><span className="rp-b">B · p99</span><span>Meets goal</span></div>
    {samples.map(item => {
      const [a, b] = item.read(change);
      const result = outcome(item.read(change), limit);
      return <button type="button" key={item.rate}
        aria-label={`${String(item.rate)} req/s, p99 A ${String(a[0])} ms, B ${String(b[0])} ms. Meets goal: ${result}`}
        aria-pressed={row === item} onClick={() => { select(item); }}>
        <span>{item.rate}</span><span>{a[0]}</span><span>{b[0]}</span>
        <span data-result={result}>{result}</span>
      </button>;
    })}
  </div>;
}

const tracks = [
  { name: "Database", options: databaseChoices },
  { name: "Services", options: serviceChoices },
  { name: "Cache", options: ["Cache"] },
  { name: "API workers", options: ["API workers"] },
  { name: "Queues", options: ["Queues"] },
  { name: "Evolution", options: ["Evolution"] },
] as const;

type Topic = Change | "Queues" | "Evolution";

function Choices({ change, choose }: Readonly<{ change: Topic; choose: (key: Topic) => void }>) {
  const track = tracks.find(t => t.options.some(key => key === change));
  return <>
    <div className="learn-toggle traffic-topics">{tracks.map(t =>
      <button type="button" key={t.name} aria-label={"Compare " + t.name}
        aria-pressed={t === track} onClick={() => { choose(t.options[0]); }}>{t.name}</button>)}</div>
    {track && track.options.length > 1 && <div className="traffic-options">{track.options.map(key =>
      <button type="button" key={key} aria-label={"Compare " + key} aria-pressed={key === change}
        onClick={() => { choose(key); }}>{key}</button>)}</div>}
  </>;
}

export function TrafficLab() {
  const [change, choose] = useState<Topic>("Scale up vs out");
  const [limit, setLimit] = useState(100);
  const [row, select] = useState<Sample>(samples[3]);
  const play = useContext(StudyContext);
  const router = useRouter();
  if (change === "Evolution") return <Growth><Choices change={change} choose={choose} /></Growth>;
  if (change === "Queues") return <Processing><Choices change={change} choose={choose} /></Processing>;
  const lesson = lessons(change);
  const pair = trafficPair(change, row.rate);
  const services = serviceChoices.some(key => key === change);
  const first = samples.find(item => outcome(item.read(change), limit) === "B only");
  return <section className="learn-columns traffic" aria-label="Steady traffic">
    <div className="learn-story">
      <div className="learn-key">01 / Steady traffic</div>
      <Choices change={change} choose={choose} />
      <h2>{lesson.question}</h2>
      <p>A product catalog grows from 30 to 500 requests per second. Both designs receive the same traffic, with 90% reads and 10% writes.</p>
      <div className="traffic-path"><div className="rp-a">A · {lesson.a}</div><div className="rp-b">B · {lesson.b}</div></div>
    </div>
    <div className="learn-results">
      <label>Goal · zero failures and p99 ≤ <select value={limit} onChange={e => { setLimit(Number(e.target.value)); }}>
        {[100, 150, 250].map(ms => <option key={ms} value={ms}>{ms} ms</option>)}
      </select></label>
      <p>Select a load. Latency is in ms for completed requests.</p>
      <Loads change={change} limit={limit} row={row} select={select} />
      <div aria-live="polite">
        {first ? <p><b>{first.rate} req/s</b> is the first tested load where only B meets the goal.</p> : <p>There is no tested load where only B meets the goal.</p>}
        <Tradeoff pair={pair} readings={row.read(change)} limit={limit} arrivals={row.arrivals} />
        <Summary change={change} row={row} />
      </div>
      <button type="button" className="learn-run" disabled={!play} onClick={() => {
        play?.(pair);
        router.push("/");
      }}>Run {row.rate} req/s in Compare A/B →</button>
      <small>{play ? "Replaces the current Study only. Open “Compare monthly costs” in the results to edit prices for each component type." : "Finish editing in Compare A/B to run this study."}</small>
    </div>
    <div className="learn-body">
      {services && <p className="traffic-note">Monolith vs microservices · Each request does 10 ms of work on average. Splitting it adds a 2 ms hop between catalog (8 ms) and pricing (2 ms). Both designs share the same cache and database setup.</p>}
      <h3>Where does the work go?</h3><p>{lesson.why}</p>
      <aside><strong>Before you switch</strong><p>{lesson.cost}</p></aside>
      <details><summary>How to read the results</summary>
        <p>p99 is the time by which 99% of successful requests finish. Check unfinished work too. A growing queue can hide slow requests when the run ends.</p>
        <p>Each simulated run lasts 20 seconds with seed 42 and no warmup. Request rate counts incoming traffic. Database QPS is database calls divided by 20.</p>
        <p>A round-robin balancer adds 0.4 ms. Each service queue holds 32 calls. {services ? "Catalog releases its worker before calling pricing." : "API workers average 6 ms."} We model three concurrent queries per two vCPUs, with 16 ms reads and 26 ms writes on both tiers. These workload assumptions are independent of AWS connection limits. RAM and disk I/O are not simulated. The write-through cache has an 82% read hit rate when present.</p>
      </details>
    </div>
  </section>;
}
