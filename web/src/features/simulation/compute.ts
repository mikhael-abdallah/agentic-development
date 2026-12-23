import { aws } from "./aws";

const hours = 730;
const ec2 = 0.096;
const perSlot = (ms: number) => 1000 / ms;
const tasks = (rate: number, ms: number) => Math.max(1, Math.ceil(rate / (perSlot(ms) * 0.7)));

// Linux x86, us-east-1. The largest selectable workload stays in Lambda tier 1.
export function forecast(peak: number, ms: number, highHours: number, delay: number) {
  const quiet = peak / 10;
  const low = tasks(quiet, ms);
  const high = tasks(peak, ms);
  const duty = highHours / 24;
  const average = quiet + (peak - quiet) * duty;
  const volume = average * hours * 3600;
  const taskHours = hours * (low + (high - low) * duty);
  const instances = (n: number) => Math.ceil(n / 2);
  const vmHours = hours * (instances(low) * (1 - duty) + instances(high) * duty);
  const invocation = 0.2 / 1e6 + 2 * ms / 1000 * 0.0000166667;
  const fixed = high * hours * aws.task;
  const scaled = taskHours * aws.task;
  const lambda = volume * invocation;
  const server = vmHours * ec2;
  const excess = (slots: number) => Math.round(Math.max(0, peak - slots * perSlot(ms)) * delay * 60);
  const below = Math.min(scaled, server);
  const fleet = scaled < server ? "Fargate" : "EC2";
  return { low, high, average, volume, fixed, scaled, lambda, server,
    excess: excess(low), vmExcess: excess(instances(low) * 2),
    crossover: below / invocation / hours / 3600,
    cheapest: lambda < below ? "Lambda" : fleet };
}
