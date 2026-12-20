package sim_test

import (
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func webhooks(t *testing.T) model.Scenario {
	t.Helper()
	for _, s := range model.Scenarios() {
		if s.ID == "webhooks" {
			return s
		}
	}
	t.Fatal("missing webhook queue")
	return model.Scenario{}
}

func TestMessageQueue(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	result, err := sim.Run(s.Topology, s.Workload)
	if err != nil {
		t.Fatal(err)
	}
	q := result.Queues["jobs"]
	if q.Accepted != result.Completed || q.Rejected != result.Dropped || q.Peak != 100 || q.Rejected == 0 || q.InFlight != 2 || q.Processed+q.Waiting+q.InFlight != q.Accepted {
		t.Fatalf("publisher and consumer counters disagree: %+v", q)
	}
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	replay := replayOf(t, s.Topology, s.Workload, p)
	q = replay.Queues["jobs"]
	if q.Accepted != replay.Total.Completed || q.Rejected != replay.Total.Failed || q.Peak != 100 || q.Processed+q.Waiting+q.InFlight != q.Accepted {
		t.Fatalf("replay counters disagree: %+v", q)
	}
}

func TestWorkerRejectionIsNotProducerFailure(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	s.Topology.Nodes[2].Queue.InFlight = 64
	s.Topology.Nodes[3].Service.QueueCapacity = 1
	result, err := sim.Run(s.Topology, s.Workload)
	if err != nil {
		t.Fatal(err)
	}
	q := result.Queues["jobs"]
	if result.Dropped != 0 || q.Failed == 0 || q.Processed+q.Failed+q.InFlight != q.Accepted {
		t.Fatalf("worker failure: %+v", q)
	}
}

func TestQueueValidation(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	top := s.Topology
	for _, limits := range []model.QueueParams{{Capacity: 1}, {InFlight: 1}} {
		top.Nodes[2].Queue = &limits
		if top.Validate() == nil {
			t.Fatal("invalid limits accepted")
		}
	}
	top.Nodes[2].Queue = &model.QueueParams{Capacity: 2, InFlight: 1}
	top.Nodes = top.Nodes[:3]
	top.Edges = top.Edges[:2]
	if _, err := sim.Run(top, s.Workload); err == nil {
		t.Fatal("missing consumer")
	}
}

func TestScalingConsumers(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	s.Topology.Nodes[2].Queue.InFlight = 4
	s.Topology.Nodes[3].Service.Instances = 4
	result, err := sim.Run(s.Topology, s.Workload)
	if err != nil {
		t.Fatal(err)
	}
	q := result.Queues["jobs"]
	t.Logf("design: %+v", q)
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	r := replayOf(t, s.Topology, s.Workload, p).Queues["jobs"]
	t.Logf("replay: %+v", r)
	for _, stats := range []sim.QueueStats{q, r} {
		if stats.Accepted == 0 || stats.Processed == 0 || stats.Rejected != 0 || stats.Peak >= 100 {
			t.Fatalf("expected headroom after scaling workers: %+v", stats)
		}
	}
}

func TestBacklogGrowthWithoutRejections(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	s.Topology.Nodes[2].Queue.Capacity = 10000
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	report := replayOf(t, s.Topology, s.Workload, p)
	var growth float64
	for i := 20; i < 30; i++ {
		growth += (report.Frames[i+10].Queue - report.Frames[i].Queue) / 10
	}
	if report.Total.Failed != 0 || report.Total.Queue < 50 || growth < 20 {
		t.Fatalf("hidden backlog: mean %.1f, growth %.1f, failures %d", report.Total.Queue, growth, report.Total.Failed)
	}
}

func TestDeliverySlotBottleneck(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 120
	s.Topology.Nodes[2].Queue.InFlight = 1
	s.Topology.Nodes[3].Service.Instances = 4
	res, err := sim.Run(s.Topology, s.Workload)
	if err != nil {
		t.Fatal(err)
	}
	if res.Bottleneck != "jobs" || res.Nodes["jobs"].Utilization < 0.95 || res.Nodes["consumer"].Utilization > 0.26 {
		t.Fatalf("incorrect delivery bottleneck: %+v", res.Nodes)
	}
}

func TestQueueBillingIncludesWarmup(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.WarmupFraction = 0.5
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	report := replayOf(t, s.Topology, s.Workload, p)
	q := report.Queues["jobs"]
	if report.QueueArrivals <= report.Total.Arrivals || report.QueueArrivals != q.Accepted+q.Rejected {
		t.Fatalf("queue sample: %d offered, %+v", report.QueueArrivals, q)
	}
}

func TestQueueCompletionClock(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.RateRPS = 80
	s.Workload.Duration = 60000
	s.Topology.Edges[2].PerCall = 1
	s.Topology.Nodes[3].Service.QueueCapacity = 100
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1}}
	r := replayOf(t, s.Topology, s.Workload, p)
	q := r.Queues["jobs"]
	if r.Total.Arrivals != 4678 || q.Processed != 4677 || q.CompletionP99 < 185 || q.CompletionP99 > 185.1 || r.Total.P99 > 6 {
		t.Fatalf("wrong client or completion clock: %+v, %+v", r.Total, q)
	}
	result, err := sim.Run(s.Topology, s.Workload)
	if err != nil || result.Queues["jobs"].CompletionP99 < 100 {
		t.Fatalf("missing Design completion time: %+v, %v", result.Queues, err)
	}
}
