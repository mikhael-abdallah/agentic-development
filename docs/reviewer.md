# Reviewing a design with experiments

Under **Compare A/B → Architecture review**, select **Review A**. This
deterministic search uses A's graph, incident, target, policies and workload.
The other design stays untouched until you choose to replace B. Preview the
winning pair in an independent tab to preserve both originals. Rates travel
with that link. Keep private pricing assumptions out of public links.

One baseline supplies queue pressure, rejections and utilization. The search
considers up to five single edits in pressure order, including an extra
worker, a DB pool slot per instance, a read replica per shard, coalescing
cache misses and least-connections routing. The baseline is reused for the
initial comparisons. Changes run sequentially with the same arrival stream.
Among qualifying changes the lowest p99 wins, with estimated monthly cost
as the tie break. The current cost model has no separate charge for slots.

Require at least 1,000 successful arrivals per arm, at least a 5% improvement
in p99, no extra failed or unfinished arrivals and at least 99% of baseline
completion rate. Validate the selected edit against A again on two distinct
seeds derived from the original. Every seed must pass. The reviewer never
tries the runner-up on those validation seeds. Three seeds are a replication
check. They do not establish statistical confidence.

Latency and loss follow arrivals after warmup with a 2 s drain. Throughput
counts completions in the measurement window. The standard A/B charts use
the window alone. The review table shows every test, including regressions.
At most ten replays run per review, plus transport retries for refused
requests. Results are workload-specific.

## Optional AI hypothesis

When the browser reports an installed model through the Prompt API, opt in
to one on-device prediction after the baseline. The model receives numeric
pressure measurements, component types, the incident and a bounded menu
of edits. It gets no node labels, prices, editing tools or authority over
grading. It predicts an edit and explains its reasoning. Every candidate
still runs through the same measurement procedure. Missing models, invalid
responses and inference errors leave the deterministic test available.
The simulator does not request a model download or use an inference server.

## Reproduction examples

Starting with the embedded shortener and seed 1, use 14 s runs, 20% warmup,
steady traffic and default policies. These are simulated results, rounded to
milliseconds. Each qualifying change also passed on seeds 104730 and 130364.

| Workers | Slots | Replicas | Requests/s | Original p99 | Selected change | New p99 |
| ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 3 | 2 | 1 | 400 | 468 | Add a worker | 93 |
| 10 | 1 | 0 | 400 | 3451 | Add a slot | 134 |
| 10 | 2 | 1 | 110 | 79 | No qualifying change | — |

For the second setup, switch to cache expiry at 25% and 230 requests/s.
Coalescing alone improved p99 from 5200 to 3862 ms. Adding a slot instead
reduced it to 183 ms. This is a deliberately saturated database under a
cache incident. Recheck on the actual workload before sizing a system.
