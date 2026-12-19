# System Design Simulator

[**Try the live demo**](https://simulator.mikhaelabdallah.com.br/) · [Run locally](#running-the-simulator) · [Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md)

Draw a system, introduce a failure and replay the same traffic against two
designs. The simulator pairs a Go discrete-event engine with a TypeScript
and Next.js editor. No account or installation is required for the demo.

![URL shortener under a tenfold spike. Four redirect instances reach 1,134 ms p99 and eight reach 609 ms.](docs/replay.svg)

## Learn from a replay

Open [Learn](https://simulator.mikhaelabdallah.com.br/learn/) to compare one larger database with three or six shards or a replicated monolith with
two microservices. The database track models vertical scaling with six
query slots instead of three at twice the standard hourly compute rate.
[Database pricing and capacity](docs/price-sharing.md) use Amazon RDS
PostgreSQL in us-east-1. The workload and latency are simulated.
The services track divides 10 ms of work between catalog and pricing, adds
a 2 ms network hop and lets you compare equal worker counts before and
after scaling catalog. Cache and API worker studies are also available. Pick a latency goal and select one of eight
loads from 30 to 500 requests/s. The first qualifying sample depends on
the workload and seed. Check unfinished work and test nearby rates before
choosing a design. These runs use engine da5be72.

The component guide follows a request from client to database. Each of the six additional case studies
changes one decision across two operating conditions. Try
[hedged reads](https://simulator.mikhaelabdallah.com.br/learn/hedged-reads/)
at 240 and 600 requests/s to see the cost of duplicating a slow request.

The reference plots use the Go engine at revision b381174, seed 42, 20 s
and no warmup. Choose **Run in Compare A/B** to rerun the selected condition
on the current engine. It opens in **Study**, leaving your canvas, example
and imported fork intact. Repeat with another seed before generalizing.

## Try one change

1. In **Design**, load **URL shortener** under **Start from**. Keep the preset
   workload of 300 requests/s for 60 seconds, 20% warmup and seed 1.
2. Open **Compare A/B**. Both variants start with your design. Check that
   the two results match before changing anything.
3. Select **Edit B**, open **Redirect service**, change its instances from 4
   to 8 and choose **Apply to B**. The original canvas stays intact.
4. Choose **Run comparison**. Repeat with **Traffic spike** from 25% to 60%
   of the measured window. Inspect the charts to follow the queue.

Measured with [engine revision 1deff60](https://github.com/mikhael-abdallah/agentic-development/tree/1deff601816c822f4fa7ec68bf24337857b87cc6/engine).
The chart shows the p99 for each interval. The table uses the whole window.

| Workload | Redirect instances | Completions/s | p99 (ms) | Failed |
| --- | ---: | ---: | ---: | ---: |
| Steady | 4 | 301.4 | 89.6 | 0 |
| Steady | 8 | 301.4 | 87.0 | 0 |
| Spike | 4 | 383.5 | 1,134.1 | 41,101 |
| Spike | 8 | 560.2 | 609.5 | 32,616 |

At steady load, doubling the pool barely changes p99. During the spike it
helps considerably, yet both designs still fail thousands of requests.
The seed fixes one traffic sample. Try another before generalizing.

## Share an experiment

In **Compare A/B**, open **Share / import**. Save a named snapshot in this
browser, download either diagram as SVG, or send both variants together with
**Copy link** or **Export JSON**. A link carries the settings in its URL
fragment. Everyone with the link can read them. Use JSON for large designs.

Opening a link or importing a file shows a preview. **Open as fork** loads an
independent, editable comparison. It leaves your original canvas and **My
design** intact. Choose **Run comparison** to compute fresh results. Check
the revision warning before comparing measurements across deployments.

Links and JSON include the active [price assumptions](docs/price-sharing.md).
Use **Use as browser default** to keep your own rates for future sessions.

## Test a hypothesis

- [Architecture review](docs/reviewer.md) checks up to five changes to A,
  then validates the leading edit on two more seeds. Inspect the rejected
  alternatives and monthly estimates before choosing whether to replace B.
- [Replication and consistency](docs/consistency.md) follows one write
  through a partition. Compare W = 1 and W = 2 and watch which version
  survives an election.

## What to explore

- Connect clients, load balancers, services, caches and databases. Model
  endpoint costs, finite queues, indexes and read replicas.
- Change one policy at a time, including consistent hashing, retry backoff,
  request coalescing, circuit breakers and hedged reads.
- Open **Examples** for guided experiments with cache expiry, a slow service
  or a primary outage. **My design** returns to your own comparison.

## Find the breaking point

In **Compare A/B**, expand **Capacity planning**, select A or B and set
limits for p99 in milliseconds, loss in percent and queue growth in waiting
requests. The search uses steady traffic with your workload and policies.
It keeps the duration, warmup and operation mix. It starts at the base rate
or the replay ceiling, whichever is smaller.

Each load gets three seeds. All three must meet the targets. The search
doubles or halves the rate and then bisects toward a 5% interval. It tests
the endpoints with five additional seeds and widens the interval to earlier
observations if necessary. A confirmed interval has a passing lower endpoint
and a failing upper endpoint on every confirmation seed. The interior may be
noisy. These are finite trials, not a production capacity guarantee.

A two-second drain counts unfinished arrivals as losses alongside failed
requests. Queue growth is the change in mean depth from the third to the
fourth quarter. Require at least 1,000 successes to pass. Searches run
sequentially for up to 57 simulations, with a stop button. Reaching a
resource limit does not count as an SLO violation.

For A, if all five failing confirmation runs point to the same service or
database, test one additional instance or read replica when available.
The candidate uses the same five seeds at the failing rate. Only a passing
candidate offers to replace B and set the tested traffic. This measures the
change at one load. Run a new search on B to estimate its own range.

## Engine and validation

The engine advances a simulated clock from event to event. Paired runs
share arrivals and operations even when routing diverges. Keep component
IDs stable so corresponding service-time samples stay paired.

The [M/M/1 sweep](engine/internal/sim/oracle_test.go) checks mean latency
at several loads. [Erlang C and Little’s law](engine/internal/sim/cohort_test.go)
check the single and three-server models and the replay occupancy accounting.
The [paired worker experiment](docs/paired-worker.md) measures the gap between
simulated time and a real Go queue under the same arrivals and service demand.
It includes commands and per-seed observations.

Replay charts count successful completions for latency within the window,
including requests that arrived during warmup. A fast response among survivors
can hide overload. For an arrival-based measurement, set `experiment.drainMs`
to 1–10,000. The separate `cohort` reports completed, failed and pending
requests that arrived after warmup. Drain completions do not inflate the
window's throughput. Tail latency and multi-stage failures need separate checks.

## Agentic development and quality gates

AI agents contribute through the [repository workflow](AGENTS.md). The
guardrails enforce architecture, test coverage, security and review rules.

`main` is protected: changes land only through pull requests, no direct pushes,
no force pushes, squash merges only. Auto-merge is on — a green PR merges
itself, a red one goes back to the agent. **21 status checks** are required
before that can happen.

They exist in four groups, each answering a different question.

**Does the change work?** — `go-test` and `web-test` run the suites (race
detector and shuffled ordering on the Go side) and hold **patch coverage at 80%
of changed lines**. `web-build` builds the app and caps each route's first-load
JavaScript at 250 kB gzipped, because no complexity limit stops a 2 MB chart
import. Coverage measures which lines *ran*, though, not whether anything was
checked — so `expect-expect`, `thelper` and a ban on skipped tests cover the
difference. A test that executes the code and asserts nothing is the most common
way an AI-written suite reports health it has not earned.

**Is it readable a year from now?** — `go-lint` and `web-lint` enforce function
length, cyclomatic and cognitive complexity, nesting depth, parameter counts and
file length, plus dead-code detection. Every suppression needs a written reason,
enforced by the linter itself.

**Does it still fit the design?** — `structure-check` holds the tree to
[ARCHITECTURE.md](ARCHITECTURE.md): package and feature-slice allowlists, routes
only in `app/`, tests beside the modules they test. `depguard` and ESLint enforce
the import direction, so the boundaries are checks rather than conventions.
`hygiene-check` answers the neighbouring question of what a file may *be*: no
binaries, nothing too large to read, no conflict markers, no CRLF. If checks
replace reading the code, a file nothing can read is a hole in the premise.

**Can it be trusted?** — `secret-scan` reads the full history, `dep-scan` and
`go-vuln` scan for vulnerable *and* malicious packages, `dependency-review`
blocks new ones and refuses copyleft licences, `unicode-check` rejects invisible
characters (this repository is read by agents, so its text is a delivery
surface), and `workflow-security` audits the CI itself. `npm audit signatures`
verifies every installed package against the registry's signing key — advisory
scanners only know a package is bad once someone has said so, while a broken
signature is what fails first when a tarball is replaced after publication.
Every pinned tool is verified by checksum on **every** run, because the runner's
tool cache outlives the job.

And two that guard the rest. `parity-check` proves every CI job runs its own
guard script and has a local pre-push counterpart — job names are what the
ruleset requires, so without it a job could keep its name, lose its body, and
pass. `ratchet-check` proves the guards still demand something: every limit,
enabled linter and suppression count is recorded in
[`ratchet.baseline`](scripts/guards/ratchet.baseline), and any movement fails,
in either direction. Raising `funlen` to 200 or adding an `eslint-disable` is
the cheapest way to turn a red check green, and it looks exactly like a fix.
Now it costs a line in the baseline, next to the reason.

Every guard is a script in `scripts/guards/`, run identically by CI and by the
pre-push hook, so a doomed push never reaches the runner. The guards have their
own test suites — they share a failure mode where a broken check and a passing
one look exactly alike.

The exception is `docker-build`, which builds the image and runs it: no shell
in it, not running as root, the page served, the shipped scenario simulated
through the API the image serves. It cannot have a local counterpart — the
self-hosted runner has no Docker — so it lives in its own workflow rather than
making `parity-check` carry an exception. It earned its place on its first run,
by failing: twenty checks had passed on a Dockerfile that could not build.

## Running the simulator

```
docker build -t simulator .
docker run --rm -p 8080:8080 simulator
```

Then open <http://localhost:8080>: drag components onto the canvas, or start
from the URL shortener under **Start from**, set the load, and run it. The same
process answers the API:

```
curl -s localhost:8080/healthz
curl -s localhost:8080/scenarios | jq '.[0].id'
```

One image, one process, no Node in it. `next build` exports the app to static
files and `engined` serves them beside `/simulate`, so the page and the API
share an origin. To run the two halves separately while developing:

```
scripts/web-npm.sh run dev                        # the app, on :3000
cd engine && go run ./cmd/engined -addr :8080     # the API, on :8080
```

with `NEXT_PUBLIC_ENGINE_URL=http://localhost:8080` in `web/.env.local` so the
app knows where the engine went.

### Paired incident replays over HTTP

To compare designs through the API, POST each to `/simulate` with the same workload, seed and optional `experiment` field. Map the target to the corresponding component ID in each design.

For example, use `{"incident":"slow","target":"api","start":25,"end":60,"policy":{"balance":"leastConnections","shards":2,"breaker":true,"hedgeMs":20}}`.

- Times are percentages after warmup. Use `none`, `surge` (10× traffic), `slow` (10× service time), `outage` (primary of shard zero down) or `expiry` (flush once, refill per key, then resume the configured hit ratio). A quarter of requests target a hot key.
- Use `roundRobin`, `leastConnections`, `random`, `hash` (64 virtual nodes per target) or omit the override. Reads can use replicas. Each of 1–16 shards has its own primary and read pools.
- Allow two retries with `immediate` or jittered `backoff`. The breaker trips after five failures and probes after 1 s. A hedge duplicates a pending read once. Late responses consume capacity.
- Each of 40 frames counts events by time, including completions of warmup work. Work stops at the horizon. Latency percentiles (ms) cover successful completions only. Rate is completions/s. Queue depth averages all waiting work. Utilization is the highest mean occupancy of any pool over the selected interval or measurement window.
- Routing cannot change the arrival and operation stream. Keep IDs stable for paired service draws. Replays support up to 64 components, 256 operations and 256-byte IDs and operation names.

### Following arrivals beyond the window

Set `experiment.drainMs` to 1–10,000 to track the requests that arrived
after warmup and before the horizon. The default of zero keeps the original
replay contract. The optional drain admits no new requests. It allows work
in progress to finish up to, but excluding, the cutoff. Event limits still
apply. The original 40 frames and rate exclude drain completions.

- `cohort.pendingAtHorizon` counts unresolved arrivals when traffic stops.
- `cohort.completed + cohort.failed + cohort.pending` equals `total.arrivals`
  after the drain. A retry or hedge is part of the same logical request.
- `cohort.meanMs` and `cohort.p99Ms` cover successful cohort outcomes only.
  With zero completions, both fields are zero and latency is unknown.
- `cohort.pools` gives each component's busiest pool utilization in percent,
  combined mean queue depth and queue-full rejections during measurement.

[Queue checks](engine/internal/sim/cohort_test.go) exercise both simulation
paths at 40% and 75% load for one and three servers. Four seeded runs per
point compare mean response time to Erlang C within 10%. For the replay,
time-integrated occupancy must also agree with arrival rate times mean
response time within 2% in these stable, lossless scenarios.

## Security

Report vulnerabilities privately — see [SECURITY.md](SECURITY.md). The
guardrails are in scope, and are the most interesting target: a way to make a
gate pass without enforcing anything is the defect this repository most wants
to hear about.

## License

[MIT](LICENSE).
