import { useState } from "react";
import { forecast } from "./compute";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const count = new Intl.NumberFormat("en-US");

function Field({ name, choices, state }: Readonly<{
  name: string; choices: number[]; state: [number, (value: number) => void];
}>) {
  return <label>{name}<select value={state[0]} onChange={e => { state[1](Number(e.target.value)); }}>
    {choices.map(n => <option key={n}>{n}</option>)}
  </select></label>;
}

export function Compute() {
  const peak = useState(100);
  const duration = useState(100);
  const hours = useState(4);
  const delay = useState(5);
  const cost = forecast(peak[0], duration[0], hours[0], delay[0]);
  const bills = [
    ["Fargate fixed", cost.fixed, 0],
    ["Fargate auto", cost.scaled, cost.excess],
    ["EC2 auto", cost.server, cost.vmExcess],
    ["Lambda", cost.lambda, undefined],
  ] as const;
  return <>
    <div className="learn-results">
      <h3>What does a daily peak cost?</h3>
      <div className="growth-fields">
        <Field name="Peak req/s" choices={[1, 10, 50, 100, 250, 500]} state={peak} />
        <Field name="Work (ms)" choices={[20, 50, 100, 200, 500]} state={duration} />
        <Field name="Peak hours / day" choices={[1, 2, 4, 8, 12, 20]} state={hours} />
        <Field name="Scale delay (min)" choices={[0, 1, 5, 10, 15]} state={delay} />
      </div>
      <div aria-live="polite">
        <p>Quiet {peak[0] / 10} req/s → peak {peak[0]} req/s · {cost.average.toFixed(1)} average req/s.</p>
        <p>{cost.low} → {cost.high} tasks at 70% target utilization.</p>
        <table><thead><tr><th>Compute</th><th>USD / mo</th><th>Excess / peak</th></tr></thead>
          <tbody>{bills.map(([name, price, excess]) => <tr key={name}>
            <th>{name}</th><td>{money.format(price)}</td><td>{excess === undefined ? "—" : count.format(excess)}</td>
          </tr>)}</tbody>
        </table>
        <p>Autoscaling saves {money.format(cost.fixed - cost.scaled)}/mo on Fargate.
          During scale-out, {count.format(cost.excess)} requests exceed immediate capacity each day.</p>
        <aside><b>{cost.cheapest} has the lowest compute bill.</b>
          <p>At the selected task and VM hours, Lambda matches the cheaper fleet at {cost.crossover.toFixed(2)} average req/s.
            Below that, Lambda costs less. Changing the fleet moves this threshold.</p>
        </aside>
      </div>
    </div>
    <div className="learn-body">
      <h3>Plan for the scale-out delay</h3>
      <p>One daily peak, 730 hours/month. Both scale-out and scale-in lag by the same interval. Extra capacity runs after the peak, so delay changes the work that must wait or fail while billed hours stay constant.</p>
      <p>Capacity estimate assuming one concurrent request per task and two per VM. Verify throughput with a benchmark. Lambda concurrency limits, cold starts and its ramp-up are outside the model.</p>
      <details><summary>AWS pricing assumptions · us-east-1</summary>
        <p>December 2026, Linux x86. Fargate 1 vCPU and 2 GB at $0.04937/hour. EC2 m6i.large at $0.096/hour. Lambda 2 GB at $0.0000166667/GB-second plus $0.20 per million calls. Excludes free allowances, disks, networking, discounts and taxes.</p>
        <a href="https://aws.amazon.com/lambda/pricing/">Lambda</a> · <a href="https://aws.amazon.com/fargate/pricing/">Fargate</a> · <a href="https://aws.amazon.com/ec2/pricing/on-demand/">EC2</a>
      </details>
    </div>
  </>;
}
