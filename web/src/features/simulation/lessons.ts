import { catalog } from "./catalog";
import { demo, incidents, steady, type Pair } from "./replay";

export const topics = ["routing", "cache-stampede", "hedged-reads", "read-replicas", "scaling", "retries"] as const;
export type Topic = typeof topics[number];

function load(alternate: boolean, first: number, second: number) {
  return alternate ? second : first;
}

function addReplica(pair: Pair) {
  for (const node of pair.b.topology.nodes) if (node.database) node.database.replicas = 1;
}

function scaleEast(pair: Pair) {
  const east = pair.b.topology.nodes.find(n => n.id === "api");
  if (east?.service) east.service.instances = 6;
}

export function lessonPair(topic: Topic, alternate: boolean): Pair {
  const [spike, slow, expiry, outage, storm] = incidents;
  const pair = demo(steady);
  const { a, b, workload } = pair;
  pair.customTopology = true;
  a.policy = { ...a.policy };
  b.policy = { ...a.policy };
  // The settings remain editable after handoff, so the arm names describe
  // the question under study. The comparison displays the live differences.
  a.label = "Baseline · " + studies(topic).category;
  b.label = "Alternative · " + studies(topic).category;
  switch (topic) {
    case "routing":
      b.policy.balance = "leastConnections";
      if (!alternate) {
        pair.incident = slow;
        a.target = b.target = "api";
      }
      break;
    case "cache-stampede":
      pair.incident = expiry;
      a.target = b.target = "cache";
      b.policy.coalesce = true;
      workload.rateRps = load(alternate, 510, 80);
      break;
    case "hedged-reads":
      b.policy.hedgeMs = 35;
      workload.rateRps = load(alternate, 240, 600);
      break;
    case "read-replicas":
      pair.incident = outage;
      a.target = b.target = "db";
      addReplica(pair);
      if (alternate) workload.operations = [{ name:"read", kind:"read", share:0.1 }, { name:"write", kind:"write", share:0.9 }];
      break;
    case "scaling":
      if (!alternate) pair.incident = spike;
      scaleEast(pair);
      break;
    case "retries":
      pair.incident = storm;
      a.policy.retry = "immediate";
      b.policy.retry = "backoff";
      workload.rateRps = load(alternate, 82, 240);
      break;
  }
  return pair;
}

interface Study {
  category: string;
  title: string;
  intro: string;
  variants: [string, string];
  conditions: [string, string];
  observations: [string, string];
  tradeoff: string;
  tryNext: string;
}

export const studies = catalog<Topic, Study>({
  routing: {
    category: "Load balancing",
    title: "When equal traffic creates unequal queues",
    variants: ["Round robin", "Least connections"],
    conditions: ["Slow East pool", "Healthy pools"],
    intro: "Two API pools serve the same endpoint. At second 5, East takes ten times longer per request. Should the balancer keep giving it half the traffic?",
    observations: [
      "Round robin sends 2,339 requests to East. Its queue fills and 497 requests fail. Counting outstanding calls steers more work to West, leaving East with 1,674 requests and no failures.",
      "Without the slowdown, both pools keep up. Tracking outstanding calls saves only a few milliseconds at the tail. Neither policy rejects a request.",
    ],
    tradeoff: "Round robin works well when both destinations finish work at similar speeds. Least connections helps when one falls behind and the other has spare capacity. It counts a call until the downstream response, so a shared database delay can make both pools look busy.",
    tryNext: "Double the base rate. Can West still absorb the work that moves away from East?",
  },
  "cache-stampede": {
    category: "Caching",
    title: "One database fetch for a crowd of readers",
    variants: ["Separate fetches", "Coalesced misses"],
    conditions: ["510 req/s", "80 req/s"],
    intro: "Every cache key expires at second 5. While one reader refills a key, a second reader asks for the same object. Should both requests reach the database?",
    observations: [
      "In B, 954 readers join an in-flight fetch. Faster refills also make keys available sooner. The queue shrinks, yet 134 requests still have no outcome at the cutoff. Zero failures alone would hide that backlog.",
      "Only six reads join a pending fetch. The database handles six fewer calls and both designs complete the same number of requests. There is little overlap to exploit.",
    ],
    tradeoff: "Coalescing helps when readers want the same data at the same time. Each follower shares the first fetch’s outcome, including failure. Use a key that captures every input that changes the answer. This model gives one hot key roughly a quarter of traffic.",
    tryNext: "In Edit B, raise the database pool size. Check whether outstanding requests fall even further.",
  },
  "hedged-reads": {
    category: "Tail latency",
    title: "When a second read makes the first one slower",
    variants: ["Single attempt", "Hedge at 35 ms"],
    conditions: ["240 req/s", "600 req/s"],
    intro: "A read is still running after 35 ms. A second copy could finish first. What happens to everyone else waiting for the same workers?",
    observations: [
      "With idle capacity, 274 extra attempts trim about 7 ms from p99. Only two more requests complete in the window. The benefit here is a shorter wait for the slowest readers.",
      "The delay triggers 5,089 extra attempts. Longer queues push more reads past the threshold, which triggers more copies. B fails 1,364 requests while A fails none.",
    ],
    tradeoff: "Hedge safe, repeatable reads when there is spare capacity and delays vary across attempts. In this model the first success wins, but the other attempt still consumes resources. Both paths share a database. A second copy can add pressure to the same bottleneck.",
    tryNext: "Set the hedge delay in B to 80 ms. Compare attempts, failures and p99 before picking a threshold.",
  },
  "read-replicas": {
    category: "Replication",
    title: "What survives a primary outage?",
    variants: ["Primary only", "One read replica"],
    conditions: ["90% reads", "90% writes"],
    intro: "The primary is unavailable between seconds 5 and 12. A replica can serve reads that miss the cache. What happens to writes during those seven seconds?",
    observations: [
      "The replica cuts failures from 422 to 158. Cache hits already bypass the database in both designs. The replica covers additional reads, while writes still need the primary.",
      "With writes dominating, the replica prevents only 44 failures. Hundreds of calls remain outstanding on each side. More read capacity does little for a saturated write path.",
    ],
    tradeoff: "Read replicas help when the application can use another copy. This replay leaves the write leader down for the whole outage and does not model replica lag. Explore elections and stale reads separately in the replication lab.",
    tryNext: "Add another read replica to B. Do any more writes succeed during the outage?",
  },
  scaling: {
    category: "Service capacity",
    title: "More workers, a slower response",
    variants: ["3 East workers", "6 East workers"],
    conditions: ["10× spike", "Steady load"],
    intro: "A traffic surge fills the East service queue. Doubling its workers lets more requests reach a database with only three connections. Where does the waiting move?",
    observations: [
      "B completes 1,605 more requests and fails fewer, but sends 609 extra calls to the database. Its p99 jumps above eight seconds and 803 requests are still in flight when measurement ends.",
      "At 240 req/s both designs complete exactly 4,673 requests. Doubling East barely changes p99. The extra workers mostly sit idle.",
    ],
    tradeoff: "When downstream capacity is scarce, admitting more work can trade early rejections for long queues. Decide how many requests must finish within a deadline. A higher completion rate and a worse p99 can coexist.",
    tryNext: "Keep six East workers and increase B’s database pool from three to six. Inspect queue depth during recovery.",
  },
  retries: {
    category: "Resilience",
    title: "Can waiting before a retry save a request?",
    variants: ["Immediate retries", "Backoff + jitter"],
    conditions: ["82 → 820 req/s", "240 → 2,400 req/s"],
    intro: "Each rejected request gets up to two more tries. One client retries immediately. The other waits a randomized interval that grows with each retry.",
    observations: [
      "Waiting gives workers a chance to free up. B records 19 failures against 43 in A, with 25 fewer attempts. The delay also increases p99 among successful requests.",
      "Both designs fail over 9,500 requests. B spends 1,112 extra attempts to finish 62 more requests in the window. The offered load overwhelms both pools for too long.",
    ],
    tradeoff: "Use bounded retries for transient failures when the operation is safe to repeat. A persistent overload calls for admission control or extra capacity. Real clients also need deadlines and idempotency for writes. This replay measures work and timing only.",
    tryNext: "Turn retries off in B. Check the number of attempts saved per additional failure.",
  },
});
