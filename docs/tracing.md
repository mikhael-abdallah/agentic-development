# Inspect a slow arrival

1. Run **Compare A/B** and expand **Request traces** below the charts.
2. Select **Trace p99 A**. Both diagrams use the same arrival number.
   B shows what happened to that request, even if it failed or fell
   outside the window. **Trace p99 B** starts from B's tail instead.
3. Read the shared time axis from left to right. Look for queue time,
   cache misses, retries, parallel attempts and late work. A gold bar
   belongs to the winning attempt. A retry can depend on a previous
   failed attempt. Summing overlapping bars double-counts elapsed time.

The selection uses the whole replay window, independent of the chart
cursor. The engine selects the lowest arrival ordinal among successful
completions with the nearest-rank p99 latency. Arrival numbers start at
one, include warmup and are local to the traffic stream and seed.
A completion during measurement can originate in warmup.

## API

Read `p99Request` from a replay response, or choose another positive
arrival number. Repeat the original request with `experiment.traceRequest`
set to that number. Replay the other architecture with the same workload,
seed, incident timing and ordinal. No trace is returned if the arrival does
not exist. The engine retains no per-user state across HTTP requests.

Times are simulated milliseconds relative to arrival. The elapsed time is
the logical outcome or the cutoff for a pending request. An unfinished bar
ends at that cutoff. Each attempt serializes its own stages. A winning
attempt can finish while a duplicate is still using resources. A shared
cache fill can belong to another attempt of this same request or to a
different request. Only attempts of the selected request appear in this
trace. Captures are limited to 256 spans and report truncation.
