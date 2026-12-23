package sim_test

import (
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
	"github.com/mikhael-abdallah/agentic-development/engine/internal/sim"
)

func TestEndpointTraffic(t *testing.T) {
	t.Parallel()
	s := webhooks(t)
	s.Workload.Operations = []model.Operation{{Name: "fast", Kind: model.Read, Share: 0.9}, {Name: "slow", Kind: model.Write, Share: 0.1}}
	s.Workload.WarmupFraction = 0.1
	top := s.Topology
	top.Nodes[2] = model.Node{ID: "route", Kind: model.KindLoadBalancer, LoadBalancer: &model.LoadBalancerParams{Algorithm: model.ByOperation}}
	top.Nodes[1].Service.Endpoints = []model.Endpoint{{Name: "search", Operation: "fast", MeanService: 1}}
	top.Nodes[3].Service.Endpoints = []model.Endpoint{{Name: "buy", Operation: "slow", MeanService: 500}}
	top.Nodes[3].Service.QueueCapacity = 1
	top.Edges = []model.Edge{{From: "client", To: "route"}, {From: "route", To: "producer"}, {From: "route", To: "consumer"}}
	w := s.Workload
	res, err := sim.Run(top, w)
	if err != nil || res.Nodes["producer"].Served <= res.Nodes["consumer"].Served {
		t.Fatalf("design routing: %+v %v", res.Nodes, err)
	}
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 1, Balance: "hash"}}
	r := replayOf(t, top, w, p)
	a, b := r.Endpoints["fast"], r.Endpoints["slow"]
	if a.Arrivals+b.Arrivals != r.Total.Arrivals || a.P99 >= b.P99 || b.Failed == 0 || a.Failed != 0 || r.Calls["producer"] < r.Calls["consumer"] {
		t.Fatalf("replay routing: %+v %+v", a, b)
	}
	for _, op := range []string{"fast", "unknown"} {
		top.Nodes[3].Service.Endpoints[0].Operation = op
		if _, err := sim.Run(top, w); err == nil {
			t.Fatalf("accepted invalid route %q", op)
		}
	}
}

func TestUniformKeys(t *testing.T) {
	t.Parallel()
	s := model.Scenarios()[0]
	p := sim.Plan{Incident: "none", End: 100, Policy: sim.Policy{Shards: 4}}
	hot := replayOf(t, s.Topology, s.Workload, p)
	p.Policy.Uniform = true
	even := replayOf(t, s.Topology, s.Workload, p)
	if hot.Total.Arrivals != even.Total.Arrivals || hot.Total.P99 == even.Total.P99 {
		t.Fatal("expected same traffic, different shard contention")
	}
}
