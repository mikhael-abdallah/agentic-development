package sim

import (
	"testing"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

func TestIndependentSeedMarks(t *testing.T) {
	t.Parallel()
	for i := range uint64(256) {
		if requestID(i+1, 41) == requestID(i, 42) {
			t.Fatal("adjacent seeds reused shifted marks")
		}
	}
}

func TestOnlyProbeCanCloseBreaker(t *testing.T) {
	t.Parallel()
	r := replay{
		engine:       &engine{clock: time.Second, horizon: 2 * time.Second},
		result:       Report{Frames: make([]Frame, intervals)},
		plan:         Plan{Policy: Policy{Breaker: true}},
		pendingRoots: 1, failures: 5, reopen: time.Second, probing: true,
	}
	q := &root{active: 2}
	r.answer(attempt{root: q, number: 1}, true)
	if !q.done || !r.probing || r.reopen == 0 {
		t.Fatal("original response closed the circuit before the probe returned")
	}
	r.answer(attempt{root: q, number: 2, probe: true}, false)
	if r.probing || r.reopen != 2*time.Second || r.pendingRoots != 0 || r.result.Frames[intervals/2].Failed != 0 {
		t.Fatal("late probe must reopen the breaker without settling the request twice")
	}
}

func TestColdReadsUseOperationIdentity(t *testing.T) {
	t.Parallel()
	r := replay{engine: &engine{}, cold: make(map[cacheKey]*fill), plan: Plan{Incident: "expiry", Target: "cache", Policy: Policy{Coalesce: true}}}
	st := &station{id: "cache", hitRatio: 1}
	a := attempt{root: &root{op: model.Operation{Kind: model.Read}}}
	for _, name := range []string{"products", "orders"} {
		a.op.Name = name
		if _, joined := r.lookup(st, a, func(bool) {}); joined {
			t.Fatal("distinct reads shared a fetch")
		}
	}
}

func TestFreePrimaryTakesWaitingRead(t *testing.T) {
	t.Parallel()
	r := replay{engine: &engine{horizon: time.Second}}
	p := &pool{capacity: 1}
	p.primary = p
	replica := &pool{capacity: 1, primary: p}
	p.reads = []waiter{{2, func(s *pool) { s.active++ }}}
	p.local = []waiter{{3, func(*pool) { t.Fatal("write jumped ahead of an older read") }}}
	r.drain(p)
	r.drain(replica)
	if p.active != 1 || len(p.local) != 1 {
		t.Fatal("read stranded while primary was idle")
	}
}

func TestTraceLimitsAndTieBreaking(t *testing.T) {
	t.Parallel()
	r := replay{engine: &engine{horizon: time.Second}, candidates: []candidate{{time.Millisecond, 5}, {time.Millisecond, 2}}}
	r.result.Total.P99 = 1
	r.selectTail()
	if r.result.P99Request != 2 {
		t.Fatal("latency ties must choose the earlier arrival")
	}
	a := attempt{root: &root{trace: &Trace{}}}
	for i := range 260 {
		a.number = uint64(i + 1)
		r.stage(a, "service", "queue")
	}
	if len(a.trace.Spans) != 256 || !a.trace.Truncated {
		t.Fatal("missing trace cap")
	}
}
