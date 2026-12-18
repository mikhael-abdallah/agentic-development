package sim_test

import (
	"math"
	"reflect"
	"testing"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

func TestObservedTailTrace(t *testing.T) {
	t.Parallel()
	top := chain(1, 10, 0)
	w := load(60, 817)
	p := steadyDrain()
	p.DrainMS = 0
	p.Policy.HedgeMS = 10
	before := replayOf(t, top, w, p)
	if before.P99Request == 0 || before.Trace != nil {
		t.Fatal("expected a tail ordinal without detailed spans")
	}
	p.TraceRequest = before.P99Request
	after := replayOf(t, top, w, p)
	tr := after.Trace
	if tr == nil || tr.Request != p.TraceRequest || tr.Outcome != "completed" || tr.Elapsed != before.Total.P99 || tr.Winner == 0 || tr.Truncated {
		t.Fatalf("tail mismatch %+v vs %f", tr, before.Total.P99)
	}
	after.Trace = nil
	if !reflect.DeepEqual(before, after) {
		t.Fatal("observation changed the simulation")
	}
	var queued, parallel bool
	var winnerEnd float64
	for _, s := range tr.Spans {
		if s.Duration < 0 || s.Offset < 0 {
			t.Fatal("negative span")
		}
		if s.Attempt == tr.Winner {
			winnerEnd = max(winnerEnd, s.Offset+s.Duration)
		}
		if s.Phase == "queue" && s.Duration > 0 {
			queued = true
		}
		if s.Attempt > 1 {
			parallel = true
		}
	}
	if math.Abs(winnerEnd-tr.Elapsed) > 1e-8 || !queued || !parallel {
		t.Fatalf("broken trace %+v", tr)
	}
}

func TestTraceSamplesCacheAndRejection(t *testing.T) {
	t.Parallel()
	example := model.Scenarios()[0]
	w := load(100, 28)
	w.Duration = 1500
	p := steadyDrain()
	p.DrainMS = 0
	p.TraceRequest = 1
	for _, ratio := range []float64{0, 1} {
		cache, _ := example.Topology.Node("cache")
		cache.Cache.HitRatio = ratio
		trace := replayOf(t, example.Topology, w, p).Trace
		expected := "cache miss"
		if ratio == 1 {
			expected = "cache hit"
		}
		found := false
		for _, s := range trace.Spans {
			if s.Phase == expected {
				found = true
			}
		}
		if !found {
			t.Fatalf("missing %s in %+v", expected, trace)
		}
	}
	p.TraceRequest = 2
	p.Policy.Inflight = 1
	w.Duration = 100
	w.RateRPS = 200
	tr := replayOf(t, chain(1, 1000000, 1), w, p).Trace
	if tr.Outcome != "failed" || len(tr.Spans) > 0 {
		t.Fatalf("expected admission rejection %+v", tr)
	}
	p.TraceRequest = 1
	tr = replayOf(t, chain(1, 1000000, 1), w, p).Trace
	if tr.Outcome != "pending" || !tr.Spans[len(tr.Spans)-1].Open {
		t.Fatalf("no open work %+v", tr)
	}
}
