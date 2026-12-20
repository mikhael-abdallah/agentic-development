import { type ReactNode, useContext, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { exampleRates } from "./cost";
import { PriceContext, validRates } from "./prices";
import { RdsReference } from "./RdsReference";
import { StudyContext } from "./StudyContext";
import { compareJobs, loads, type Goals } from "./processing";

type Job = ReturnType<typeof compareJobs>;
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const ms = (n: number) => n.toFixed(1);
const subscribe = () => () => undefined;

function Limits({ goals, set }: Readonly<{ goals: Goals; set: (g: Goals) => void }>) {
  return <div className="job-limits">
    <label>Reply p99<select value={goals.reply} onChange={e => { set({ ...goals, reply: Number(e.target.value) }); }}>
      {[100, 150, 200, 300].map(n => <option key={n} value={n}>{n} ms</option>)}
    </select></label>
    <label>Finish p99<select value={goals.finish} onChange={e => { set({ ...goals, finish: Number(e.target.value) }); }}>
      {[150, 200, 300, 500].map(n => <option key={n} value={n}>{n} ms</option>)}
    </select></label>
    <label>Extra / mo<select value={goals.premium} onChange={e => { set({ ...goals, premium: Number(e.target.value) }); }}>
      {[100, 250, 350, 500].map(n => <option key={n} value={n}>${n}</option>)}
    </select></label>
  </div>;
}

function Details({ row }: Readonly<{ row: Job }>) {
  const results = [
    ["Reply p99", ms(row.sync) + " ms", ms(row.ack) + " ms"],
    ["Finish p99", ms(row.sync) + " ms", ms(row.finish) + " ms"],
    ["Finished", row.done, row.processed],
    ["Rejected", row.failed, row.rejected],
    ["Unfinished", row.arrivals - row.done - row.failed, row.arrivals - row.processed - row.rejected],
    ["SQS / mo", "$0.00", money.format(row.fee)],
  ] as const;
  return <div className="learn-cost" aria-live="polite">
    <div className="learn-cost-pair">
      <div className="rp-a">A · Sync<b>{money.format(row.baseline)}/mo</b></div>
      <div className="rp-b">B · Queue<b>{money.format(row.baseline + row.fee)}/mo</b></div>
    </div>
    <table aria-label="Response and job completion">
      <thead><tr><th>{row.rate} req/s</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
      <tbody>{results.map(([label, a, b]) => <tr key={label}><th>{label}</th><td>{a}</td><td>{b}</td></tr>)}</tbody>
    </table>
    <p>{explain(row.choice)}</p>
    <small>{row.arrivals} arrivals in 60 s · {row.waiting} waiting in FIFO · {row.active} in flight.
      Monthly projection at {row.volume.toFixed(2)} million requests.</small>
  </div>;
}

function explain(choice: Job["choice"]) {
  switch (choice) {
    case "Sync": return "Sync meets both deadlines. Keep it to avoid queue fees and return the final result immediately.";
    case "Queue": return "Only the queue fits all limits. Return a receipt and let the caller check the result later.";
    case "Over budget": return "The queue meets both deadlines but exceeds the extra monthly budget.";
    case "Neither": return "Neither option meets all service goals. Try more workers before increasing the buffer.";
  }
}

export function Processing({ children }: Readonly<{ children: ReactNode }>) {
  const [goals, set] = useState<Goals>({ reply: 150, finish: 300, premium: 350 });
  const [rate, select] = useState(80);
  const prices = useContext(PriceContext);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const rates = ready && prices ? prices.rates : exampleRates;
  const play = useContext(StudyContext);
  const router = useRouter();
  const rows = loads.map(item => compareJobs(item, goals, rates));
  const row = rows.find(item => item.rate === rate);
  const first = rows.find(item => item.choice === "Queue");
  return <section className="learn-columns traffic" aria-label="Steady traffic">
    <div className="learn-story">
      <div className="learn-key">01 / Steady traffic</div>
      {children}
      <h2>When is a queue worth it?</h2>
      <p>A store receives webhooks. Should it finish the job before replying, or acknowledge it and process it later?</p>
      <div className="traffic-path">
        <div className="rp-a">A · API → workers → final response</div>
        <div className="rp-b">B · API → FIFO (receipt) → workers</div>
      </div>
    </div>
    <div className="learn-results">
      <Limits goals={goals} set={set} />
      {row && validRates(rates) ? <>
        <p aria-live="polite">{first ? <><b>{first.rate} req/s</b> is the first tested load where a queue is worth its extra cost.</>
          : "No tested load favors the queue within these limits."}</p>
        <div className="traffic-loads">
          <div><span>Req/s</span><span>A finish</span><span>B finish</span><span>Choice</span></div>
          {rows.map(item => <button type="button" key={item.rate} aria-pressed={item.rate === rate}
            aria-label={String(item.rate) + " req/s, finish p99 in ms, sync " + ms(item.sync) + ", queue " + ms(item.finish) + ". " + item.choice}
            onClick={() => { select(item.rate); }}>
            <span>{item.rate}</span><span>{ms(item.sync)}</span><span>{ms(item.finish)}</span>
            <span data-result={item.choice}>{item.choice}</span>
          </button>)}
        </div>
        <small>Finish p99 in ms from request arrival. Select a load for reply times and cost.</small>
        <Details row={row} />
        <button type="button" className="learn-run" disabled={!play} onClick={() => {
          play?.(row.pair);
          router.push("/");
        }}>Run {rate} req/s in Compare A/B →</button>
        <small>{play ? "Replaces Study and sets its monthly volume using this rate and your hours." : "Finish editing in Compare A/B to run this study."}</small>
        <RdsReference rates={rates} />
      </> : <p role="alert">Fix the prices in Compare A/B → Study to see this comparison.</p>}
    </div>
    <div className="learn-body">
      <h3>What counts as a win?</h3>
      <p>Choose sync if it meets both p99 limits. Prefer a queue only if sync misses a goal, the caller can accept a receipt and the extra cost fits your budget. Both options must reject zero requests and finish at least 99% of arrivals.</p>
      <aside><strong>A fast receipt can hide a backlog</strong>
        <p>Two workers averaging 20 ms each can process about 100 jobs/s before delivery overhead. A queue buys time during a burst. Sustained overload still needs more workers or less work.</p>
      </aside>
      <details><summary>Simulation and billing assumptions</summary>
        <p>Same arrivals and service draws, seed 42, no warmup. One API task averages 1 ms. Both paths have a 1 ms hop and room for 100 waiting jobs. FIFO adds a 1 ms delivery hop and holds two delivery slots through processing.</p>
        <p>Reply p99 covers successful responses. Finish p99 covers completed jobs only, including time waiting. A single run gives a sample threshold for these settings. Real workloads vary.</p>
        <p>Study rates apply. Monthly traffic assumes this load for {rates.hours} hours. Outbound GB stay fixed. SQS FIFO fees project observed sends, receives and deletes. Unfinished work can defer charges.</p>
      </details>
    </div>
  </section>;
}
