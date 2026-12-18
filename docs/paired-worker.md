# How much does the clock matter?

A single FIFO worker sleeps for the same requested service durations as
the simulated service. At 42.5 requests/s, its mean response time was
19.6% higher than the replay mean in this run. This experiment measures
timers, scheduling and queueing on one host. There is no network or
database, and the result is specific to this fixture.

## Reproduce

Use Go 1.26.12 from the repository root. The first command exercises a
fast deterministic check. The second takes about a minute and is opt-in.

```sh
go -C engine test ./internal/sim -run '^TestPairedWorkerSchedules$'
go -C engine test ./internal/sim -run '^$' -bench '^BenchmarkWallQueue$' -benchtime=1x -v
```

Each of the nine concurrent trials has its own open-loop producer and one
worker. Poisson arrivals span 60 seconds. The FIFO can hold the entire
schedule. The producer targets absolute arrival times without waiting for
responses. Both systems start empty, measure the arrivals in seconds
[12, 60) and include their completions during drain. Replay has a ten-second
drain limit. The check requires every measured arrival to complete.

Service demand is exponential with a 20 ms mean. The producer uses the
replay streams and a separate FIFO recurrence checks cohort size and
mean response against Replay for every seed. This pairs the timing
experiment on identical demand. Independent analytical checks live in
[cohort_test.go](../engine/internal/sim/cohort_test.go).

## One run

Engine base `7a13ae350a298c73d9d4da14d656332a1ab703fc` with the
[benchmark in this revision](../engine/internal/sim/wall_queue_test.go).
Linux 6.18.64 amd64, AMD EPYC 9V74, Go 1.26.12, GOMAXPROCS 9.
Each column shows the unweighted mean and sample standard deviation
across three seed means. The final column is 100 × (wall / replay − 1)
using the unrounded group means.

| Requests/s | Nominal load | Replay (ms) | Wall (ms) | Difference |
| ---: | ---: | ---: | ---: | ---: |
| 15 | 30% | 26.20 ± 1.53 | 27.76 ± 1.61 | +5.96% |
| 30 | 60% | 43.72 ± 7.82 | 47.17 ± 8.44 | +7.88% |
| 42.5 | 85% | 110.73 ± 32.81 | 132.40 ± 41.35 | +19.56% |

Wall response starts at the intended arrival. It includes generator
lateness, queueing and service. Service measures the sleep call.
Oversleep is measured service minus the requested duration. A delay of
about 0.6 ms per sleep can also delay requests behind that worker. The
gap grew with load here. Three seeds leave substantial uncertainty,
especially near saturation. Host load and timer resolution vary.
There is no wall-time threshold in CI.

```csv
rps,seed,arrivals,replay_ms,wall_ms,service_ms,oversleep_ms
15,1,723,24.6284,26.0957,18.8369,0.6147
15,2,727,26.2899,27.8877,19.6787,0.6080
15,3,728,27.6862,29.3074,19.9910,0.5770
30,1,1411,36.1993,38.9323,19.1088,0.6116
30,2,1444,51.8174,55.8025,21.0096,0.6282
30,3,1430,43.1519,46.7685,20.0649,0.6328
42.5,1,1998,83.4532,99.2418,19.4869,0.6141
42.5,2,2048,147.1456,178.7315,20.9324,0.6198
42.5,3,2014,101.6029,119.2126,20.2935,0.6497
```
