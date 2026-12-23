package sim

import (
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

type root struct {
	ordinal       uint64
	trace         *Trace
	at            time.Duration
	op            model.Operation
	id            uint64
	sent, retried uint64
	active        int
	done          bool
}

type attempt struct {
	*root
	number uint64
	probe  bool
}

func (a attempt) key() uint64 {
	// A hot object accounts for a quarter of reads. The rest span 1024 keys.
	if a.id%4 == 0 {
		return 0
	}
	return 1 + (a.id>>2)%1023
}

func (r *replay) offer(q *root) {
	r.beginTrace(q)
	if r.measuring() {
		r.result.Frames[r.index(r.clock)].Arrivals++
		r.endpoint(q.op.Name).Arrivals++
	}
	if limit := r.plan.Policy.Inflight; limit > 0 && r.pendingRoots >= limit {
		if r.measuring() {
			r.result.Shed++
		}
		r.record(q, false)
		return
	}
	r.pendingRoots++
	r.launch(q, nil)
	delay := r.plan.Policy.HedgeMS
	if delay > 0 && q.op.Kind == model.Read {
		r.later(time.Duration(delay)*time.Millisecond, func() {
			if !q.done && q.active > 0 {
				r.launch(q, &r.result.Hedges)
			}
		})
	}
}

func (r *replay) launch(q *root, counter *int) {
	if r.reopen > 0 && !r.allowProbe(q) {
		return
	}
	q.active++
	q.sent++
	if r.measuring() {
		r.result.Attempts++
		if counter != nil {
			(*counter)++
		}
	}
	a := attempt{root: q, number: q.sent, probe: r.reopen > 0}
	r.stage(a, r.entry, "network")
	r.later(r.entryHop, func() { r.enter(r.entry, a, func(ok bool) { r.answer(a, ok) }) })
}

func (r *replay) answer(a attempt, ok bool) {
	r.stage(a, "", "")
	q := a.root
	q.active--
	r.feedback(a, ok)
	if q.done {
		return
	}
	if ok {
		if q.trace != nil {
			q.trace.Winner = a.number
		}
		r.settle(q, true)
		return
	}
	if q.active > 0 {
		return
	}
	if r.plan.Policy.Retry == "" || q.retried >= 2 || r.reopen > 0 {
		r.settle(q, false)
		return
	}
	q.retried++
	var delay time.Duration
	if r.plan.Policy.Retry == "backoff" {
		delay = time.Duration(float64(25*time.Millisecond) * (0.5 + draw(q.id+q.retried)) * float64(q.retried))
	}
	r.stage(a, "client", "retry delay")
	r.later(delay, func() {
		r.stage(a, "", "")
		r.launch(q, &r.result.Retries)
	})
}

func (r *replay) feedback(a attempt, ok bool) {
	// A hedge can be the probe even if its original wins the race.
	if !r.plan.Policy.Breaker || (!a.probe && (a.done || r.reopen > 0)) {
		return
	}
	if a.probe {
		r.probing = false
	}
	if ok {
		r.failures = 0
		r.reopen = 0
		return
	}
	r.failures++
	if r.failures >= 5 {
		r.reopen = r.clock + time.Second
	}
}

func (r *replay) settle(q *root, ok bool) {
	q.done = true
	r.pendingRoots--
	r.record(q, ok)
}

func (r *replay) record(q *root, ok bool) {
	r.finishTrace(q, ok)
	r.endpointResult(q, ok)
	r.outcome(q, ok)
	if !r.measuring() {
		return
	}
	i := r.index(r.clock)
	if !ok {
		r.result.Frames[i].Failed++
		return
	}
	r.result.Frames[i].Completed++
	r.candidates = append(r.candidates, candidate{latency: r.clock - q.at, ordinal: q.ordinal})
	r.times[i] = append(r.times[i], r.clock-q.at)
}

func (r *replay) allowProbe(q *root) bool {
	if r.clock >= r.reopen && !r.probing {
		r.probing = true
		return true
	}
	if r.measuring() {
		r.result.Blocked++
	}
	if q.active == 0 {
		r.settle(q, false)
	}
	return false
}
