package sim_test

import (
	"reflect"
	"strings"
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func replayOf(t *testing.T, top model.Topology, w model.Workload, p sim.Plan) sim.Report {
	t.Helper()
	res, err := sim.Replay(top, w, p)
	if err != nil {
		t.Fatal(err)
	}
	var meanPeak float64
	for _, f := range res.Frames {
		meanPeak += f.Util / float64(len(res.Frames))
		if f.P50 > f.P95 || f.P95 > f.P99 || f.Queue < 0 || f.Util > 100.000001 {
			t.Fatalf("invalid sample %+v", f)
		}
	}
	if res.Total.Util > meanPeak+1e-6 || (meanPeak > 0 && res.Total.Util == 0) {
		t.Fatal("window utilization must be bounded by the mean of frame peaks")
	}
	return res
}

func TestReplayPairedArrivals(t *testing.T) {
	t.Parallel()
	top := chain(1, 20, 2)
	w := load(24, 941)
	p := sim.Plan{Incident: "surge", Start: 25, End: 60, Policy: sim.Policy{Shards: 1}}
	a := replayOf(t, top, w, p)
	if len(a.Frames) != 40 || a.Total.Failed == 0 || a.Total.Queue == 0 || a.Frames[11].Arrivals < 5*a.Frames[1].Arrivals {
		t.Fatal("missing surge")
	}
	p.Policy.Retry = "immediate"
	b := replayOf(t, top, w, p)
	if b.Retries == 0 || b.Attempts <= a.Attempts {
		t.Fatal("no amplification")
	}
	p.Policy = sim.Policy{Retry: "backoff", HedgeMS: 15, Inflight: 3, Shards: 1}
	c := replayOf(t, top, w, p)
	if c.Hedges == 0 || c.Shed == 0 || c.Retries == 0 {
		t.Fatal("expected duplicates, shedding and retries")
	}
	for i, f := range a.Frames {
		if f.Arrivals != b.Frames[i].Arrivals || f.Arrivals != c.Frames[i].Arrivals {
			t.Fatal("arrival stream shifted")
		}
	}
	if !reflect.DeepEqual(c, replayOf(t, top, w, p)) {
		t.Fatal("replay drifted")
	}
}

func TestReplayStorage(t *testing.T) {
	t.Parallel()
	scenario := model.Scenarios()[0]
	top := scenario.Topology
	w := scenario.Workload
	w.Duration = 12000
	w.RateRPS = 360
	p := sim.Plan{Incident: "expiry", Target: "cache", Start: 25, End: 60, Policy: sim.Policy{Shards: 1}}
	a := replayOf(t, top, w, p)
	p.Policy.Coalesce = true
	b := replayOf(t, top, w, p)
	if b.Joined == 0 || b.Calls["db"] >= a.Calls["db"] {
		t.Fatal("misses did not share a fetch")
	}
	p.Incident = "outage"
	p.Target = "db"
	w.Operations = asking(1)
	withReplica := replayOf(t, top, w, p)
	db, _ := top.Node("db")
	db.Database.Replicas = 0
	alone := replayOf(t, top, w, p)
	if alone.Total.Failed <= withReplica.Total.Failed {
		t.Fatal("replica did not help")
	}
	p.Policy.Shards = 4
	if replayOf(t, top, w, p).Total.Failed >= alone.Total.Failed {
		t.Fatal("outage escaped its partition")
	}
	p.Policy = sim.Policy{Shards: 1, Breaker: true}
	w.Operations = asking(0)
	w.RateRPS = 55
	tripped := replayOf(t, top, w, p)
	if tripped.Blocked == 0 || tripped.Frames[39].Completed == 0 {
		t.Fatal("expected trip and recovery")
	}
}

func TestExpiryRestoresConfiguredMissRate(t *testing.T) {
	t.Parallel()
	p := sim.Plan{Incident: "expiry", Target: "cache", Start: 10, End: 100, Policy: sim.Policy{Shards: 1}}
	top, w := cached(0, 1, 1), reads(60, 42)
	expired := replayOf(t, top, w, p)
	p.Incident = "none"
	if !reflect.DeepEqual(expired, replayOf(t, top, w, p)) {
		t.Fatal("refilling a key turned a zero-hit cache into a hit")
	}
}

func TestReplayBalancers(t *testing.T) {
	t.Parallel()
	top := chain(1, 10, 8)
	top.Nodes = append(top.Nodes, frontend())
	top.Edges = append(top.Edges, model.Edge{From: "in", To: "front"})
	w := load(180, 20)
	p := sim.Plan{Incident: "slow", Target: "api", Start: 20, End: 80, Policy: sim.Policy{Shards: 1}}
	base := replayOf(t, top, w, p)
	p.Policy.Balance = "leastConnections"
	b := replayOf(t, top, w, p)
	if b.Total.Failed >= base.Total.Failed {
		t.Fatal("balancer did not route around the slow service")
	}
	for _, algo := range []string{"hash", "random"} {
		p.Policy.Balance = algo
		r := replayOf(t, top, w, p)
		if r.Calls["api"] == 0 || r.Calls["front"] == 0 || !reflect.DeepEqual(r, replayOf(t, top, w, p)) {
			t.Fatalf("invalid %s routing", algo)
		}
	}
}

func TestReplayBoundsComponentIDs(t *testing.T) {
	t.Parallel()
	top := chain(1, 1, 0)
	top.Nodes[2].ID = strings.Repeat("x", 257)
	top.Edges[1].To = top.Nodes[2].ID
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	if _, err := sim.Replay(top, reads(1, 1), p); err == nil || !strings.Contains(err.Error(), "component IDs") {
		t.Fatalf("expected a component ID limit, got %v", err)
	}
}

func TestReplayCountsInTransit(t *testing.T) {
	t.Parallel()
	top := fanout(model.RoundRobin, 0, 0, 1, 1)
	top.Edges[1].PerCall, top.Edges[2].PerCall = 100, 100
	w := load(100, 42)
	w.Duration, w.WarmupFraction = 200, 0
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Balance: "leastConnections", Shards: 1}}
	calls := replayOf(t, top, w, p).Calls
	if calls["api0"] != 3 || calls["api1"] != 3 {
		t.Fatalf("first six calls should split evenly: %v", calls)
	}
	w.Duration = 60000
	calls = replayOf(t, top, w, p).Calls
	if delta := calls["api0"] - calls["api1"]; delta > 30 || delta < -30 {
		t.Fatalf("persistent routing bias: %v", calls)
	}
}

func TestReplayBlockedDuplicates(t *testing.T) {
	t.Parallel()
	top := stored(0, 5, 1, 1)
	top.Nodes[2].Service.MeanService = 0.01
	w := load(1000, 42)
	w.Duration = 500
	w.WarmupFraction = 0
	p := sim.Plan{Incident: "outage", Target: "db", End: 100, Policy: sim.Policy{Shards: 1, Breaker: true, Retry: "backoff"}}
	res := replayOf(t, top, w, p)
	if res.Retries != 0 || res.Attempts != 5 || res.Blocked == 0 {
		t.Fatal("blocked retry counted as sent")
	}
	top.Nodes[2].Service.MeanService = 40
	p.Policy.Retry = ""
	p.Policy.HedgeMS = 50
	res = replayOf(t, top, w, p)
	if res.Hedges != 0 || res.Blocked == 0 || res.Attempts >= 50 {
		t.Fatal("blocked hedge counted as sent")
	}
}
