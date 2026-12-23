import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { estimate, exampleRates, type Rates } from "./cost";
import { PriceContext, validRates } from "./prices";
import { RdsReference } from "./RdsReference";
import { StudyContext } from "./StudyContext";
import { compare, type Pair } from "./replay";
import { EndpointTable } from "./EndpointTable";
import { growthPair, stages, type Stage } from "./growth";
import { Compute } from "./Compute";
import "./growth.css";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
type Run = Awaited<ReturnType<typeof compare>>;

function Results({ run, prices }: Readonly<{ run: Run; prices: Rates }>) {
  const { a, b, pair } = run;
  const left = estimate(pair.a, a, prices);
  const right = estimate(pair.b, b, prices);
  const jobs = b.queues?.jobs;
  return <>
    <div className="learn-cost-pair">
      {[left, right].map((c, i) => <div key={i} className={i ? "rp-b" : "rp-a"}>
        {i ? pair.b.label : pair.a.label}<b>{c.total === undefined ? "No sample" : usd.format(c.total) + "/mo"}</b>
      </div>)}
    </div>
    <EndpointTable a={a} b={b} />
    {jobs && <aside>
      <b>Reports · completion p99 {jobs.completionP99Ms?.toFixed(1) ?? "—"} ms</b>
      <p>{jobs.processed} finished · {jobs.waiting} waiting · {jobs.inFlight} in flight · {jobs.failed} failed after acceptance.</p>
      <p>SQS FIFO adds {usd.format(right.sqs?.fee ?? 0)}/mo at this delivery mix. Pending work can defer charges.</p>
    </aside>}
    <small>Go replay · {a.total.arrivals} arrivals per design · {pair.workload.durationMs / 1000} s · seed 42.
      Projected at {prices.volume.toFixed(2)} million requests/month over {prices.hours} hours with fixed outbound GB.</small>
  </>;
}

function Replay({ pair }: Readonly<{ pair: Pair }>) {
  const play = useContext(StudyContext);
  const router = useRouter();
  const [run, save] = useState<Run>();
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void compare(pair, controller.signal).then(result => {
      if (!controller.signal.aborted) save(result);
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : "Simulation failed");
    });
    return () => { controller.abort(); };
  }, [pair]);
  const rates = useContext(PriceContext)?.rates ?? exampleRates;
  const prices = { ...rates, volume: pair.workload.rateRps * rates.hours * 3600 / 1e6 };
  if (error) return <p role="alert">{error}</p>;
  if (!run) return <p role="status">Running both designs…</p>;
  if (!validRates(prices)) return <p role="alert">Fix the rates in Study to compare costs.</p>;
  return <>
    <Results run={run} prices={prices} />
    <button className="learn-run" type="button" disabled={!play} onClick={() => {
      play?.({ ...pair, prices });
      router.push("/");
    }}>Edit this run in Compare A/B →</button>
    <small>Replaces Study with this workload and monthly volume. Change the seed there to check whether the result holds.</small>
    <RdsReference rates={prices} />
  </>;
}

function Trial({ stage }: Readonly<{ stage: Stage }>) {
  const mixed = stage.kind === "services";
  const [rate, setRate] = useState<number>(stage.rate);
  const [share, setShare] = useState(mixed ? 2 : 10);
  const pair = useMemo(() => growthPair(stage, rate, share), [stage, rate, share]);
  return <div className="learn-results">
    <div className="growth-fields">
      <label>Requests / s<select value={rate} onChange={e => { setRate(Number(e.target.value)); }}>
        {(mixed ? [25, 75, 100, 150, 200, 300] : [30, 100, 220, 400, 500, 650]).map(n => <option key={n}>{n}</option>)}
      </select></label>
      <label>{mixed ? "Reports" : "Writes"}<select value={share} onChange={e => { setShare(Number(e.target.value)); }}>
        {(mixed ? [0.5, 1, 2, 4, 8] : [5, 10, 30, 60, 90]).map(n => <option key={n} value={n}>{n}%</option>)}
      </select></label>
    </div>
    <p>{mixed ? `Catalog ${String(92 - share)}% · Checkout 8% · Reports ${String(share)}%` :
      `Lookup ${String(100 - share)}% · Purchase ${String(share)}%`}</p>
    <Replay key={String(rate) + "/" + String(share)} pair={pair} />
  </div>;
}

export function Growth({ children }: Readonly<{ children: ReactNode }>) {
  const [stage, choose] = useState<Stage>(stages[4]);
  const [compute, show] = useState(false);
  return <section className="learn-columns traffic growth" aria-label="Architecture evolution">
    <div className="learn-story">
      <div className="learn-key">01 / Architecture evolution</div>
      {children}
      <h2>Growing an online store</h2>
      <p>Follow the store from product lookups to competing workloads. Each step isolates one decision. Start with the simpler design and check what fails as traffic grows.</p>
      <div className="growth-stages">{stages.map((item, i) =>
        <button type="button" key={item.title} aria-pressed={!compute && item === stage}
          onClick={() => { choose(item); show(false); }}>{i + 1} · {item.title}</button>)}
        <button type="button" aria-pressed={compute} onClick={() => { show(true); }}>8 · Autoscaling &amp; compute</button>
      </div>
      {!compute && <div className="traffic-path"><div className="rp-a">A · {stage.a}</div><div className="rp-b">B · {stage.b}</div></div>}
    </div>
    {compute ? <Compute /> : <>
      <Trial key={stage.title} stage={stage} />
      <div className="learn-body">
        <h3>{stage.question}</h3><p>{stage.hint}</p>
        <aside><strong>What stays the same?</strong>
          <p>{stage.kind === "services" ? "Eight Fargate tasks. Mean work per request is 5 ms for catalog, 50 ms for checkout and 2 s for reports. The queue adds a 1 ms publisher and two 1 ms hops. The same requests enter both paths. Different service IDs draw different processing times. Watch report losses and unfinished jobs alongside catalog p99." :
            "Twelve API workers. Each database has three slots with mean read and write times of 16 and 26 ms. Count costs per physical instance. RAM limits, index builds and cross-shard joins are outside the simulation."}</p>
        </aside>
      </div>
    </>}
  </section>;
}
