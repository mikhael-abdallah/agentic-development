# URL shortener challenge · rubric 1

Open **Compare A/B → Challenge · URL shortener**. The server builds a fresh
URL shortener preset for each submission. Size the API pool, number of DB
read replicas and concurrency slots per DB. The primary is always present.
Keep the monthly teaching budget at or below $600. Each API worker adds
$30 to a $60 base. Each DB including the primary costs $80 plus $10 per
slot. These fixed rates are independent of editable estimates in Compare.

| Scenario | Practice load | Practice successes/s | Submission successes/s | Maximum loss |
| --- | ---: | ---: | ---: | ---: |
| Steady | 520/s | 470 | 540 | 0% |
| Burst | 75 → 750/s | 280 | 310 | 0% |
| Primary down | 300/s | 260 | 300 | 3% |

Each simulation starts cold, warms up for 2 seconds and measures for 8.
The incident spans 25–60% of the measurement period. Throughput counts
successful completions during measurement. For requests arriving during
measurement, failures and unfinished work after a 2 s drain count as loss.
Successful requests in this cohort must have p99 at or below 200 ms.
A case with no successful cohort requests fails. The engine compares
unrounded values. Every case and the budget must pass.

Practice and submission use different workloads and fixed seeds. Reserved
parameters are server-side and visible in the open-source implementation.
This is a reproducible learning exercise. No identity or leaderboard is
required. POST /simulate accepts only a versioned sizing object for this
mode and runs three bounded simulations. To investigate a result, create
an A/B link for the steady practice load. This opens the starting design
and your sizing in an independent tab. Regular charts use their usual
measurement window, while grading includes the extra cohort drain.
