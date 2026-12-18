# What survives a leader change?

Open **Compare A/B → Replication & consistency**. The controls start from
the first database in each design. The count includes its primary. Local
overrides only affect this experiment. It isolates one key on one shard
from traffic, caches and latency charts.

1. Choose **Three-copy partition** and run **Compare consistency**.
   N1 acknowledges A immediately. At 40 ms it becomes isolated before N2
   receives the update. At 70 ms the remaining majority elects N2 with v0.
   The acknowledged write is lost. B requires two copies and aborts before
   acknowledging. Clients see different outcomes even after recovery.
2. Change the lag to 30 ms. N2 now has v1 before isolation. Its election
   preserves the write. Change R to 2 to include N2 while N3 is behind.
3. Disable the fault and choose W = 1 on both sides. With an 80 ms lag and
   three copies, the last follower needs 160 ms. Increase the timeout to
   200 ms. Alice's session read on B waits for v1. Bob can still see v0.

## Model

The write starts at zero. Follower i stages the value at i times the lag.
W is the number of deliveries needed to commit. The first W copies expose
v1 together. W = 1 is asynchronous, W = N is synchronous. A timeout or cut
before commit discards tentative writes. Deliveries win ties with faults and
deadlines. Clients probe the last R reachable copies and take their highest
version, waiting if fewer respond. A stale read is older than the last write
acknowledged when the read started. A session read also waits if it would
violate Alice's own acknowledgement. Waiting ends at the configured timeout.

N1 is inaccessible during either fault. A network partition also tests
rejection of an isolated write. If the election timer expires strictly
before repair, a connected majority promotes its freshest copy, breaking
ties by node order. Without a majority there is no replacement. Repair
copies the current leader's data atomically, retaining the original leader
and its durable state if nobody was elected. The timeline shows stored
versions, including offline copies. This single-write teaching model assumes
perfect fencing and centralized election. It does not implement a consensus
protocol or simulate writes concurrent with recovery.
