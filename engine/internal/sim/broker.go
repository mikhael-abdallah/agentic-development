package sim

import (
	"fmt"
	"time"

	"github.com/mikhael-abdallah/agentic-development/engine/internal/model"
)

// QueueStats counts deliveries from time zero, including warmup, at the horizon.
// Accepted = processed + failed + waiting + in flight. Rejects were never accepted.
type QueueStats struct {
	CompletionP99 float64 `json:"completionP99Ms,omitempty"`
	Accepted      int     `json:"accepted"`
	Processed     int     `json:"processed"`
	Failed        int     `json:"failed"`
	Rejected      int     `json:"rejected"`
	Waiting       int     `json:"waiting"`
	InFlight      int     `json:"inFlight"`
	Peak          int     `json:"peak"`
}

type broker struct {
	completions []time.Duration
	update      func(*engine)
	limits      model.QueueParams
	active      int
	pending     []func()
	stats       QueueStats
}

func newBroker(n model.Node, next []string, hop map[string]time.Duration) (*station, error) {
	if len(next) == 0 {
		return nil, fmt.Errorf("%w: queue %q needs a consumer", ErrNoTargets, n.ID)
	}
	if len(next) > 1 {
		return nil, fmt.Errorf("%w: queue %q needs one consumer pool", ErrFanOut, n.ID)
	}
	b := &broker{limits: *n.Queue}
	st := &station{id: n.ID, next: next, hop: hop, broker: b, pool: b.limits.InFlight, slots: make([]int, 1), busy: make([]time.Duration, 1)}
	b.update = func(e *engine) {
		e.accrue(st)
		st.slots[0] = b.active
	}
	return st, nil
}

func (e *engine) queueStats() map[string]QueueStats {
	var stats map[string]QueueStats
	for id, st := range e.stations {
		if st.broker == nil {
			continue
		}
		if stats == nil {
			stats = make(map[string]QueueStats)
		}
		q := st.broker.stats
		q.CompletionP99 = float64(model.MillisOf(latencyOf(st.broker.completions).P99))
		stats[id] = q
	}
	return stats
}

// A slot is held through the consumer's downstream response. Dispatch is always
// scheduled as an event, including zero-delay hops, to avoid recursive drains.
func (b *broker) offer(e *engine, arrival time.Duration, dispatch func(func(bool))) bool {
	if len(b.pending) >= b.limits.Capacity {
		if e.clock < e.horizon {
			b.stats.Rejected++
		}
		return false
	}
	if e.clock < e.horizon {
		b.stats.Accepted++
	}
	send := func() { dispatch(func(ok bool) { b.finish(e, arrival, ok) }) }
	if b.active < b.limits.InFlight {
		b.active++
		send()
	} else {
		b.pending = append(b.pending, send)
	}
	b.observe(e)
	return true
}

func (b *broker) observe(e *engine) {
	b.update(e)
	if e.clock < e.horizon {
		b.stats.Waiting = len(b.pending)
		b.stats.InFlight = b.active
		b.stats.Peak = max(b.stats.Peak, len(b.pending))
	}
}

func (b *broker) finish(e *engine, arrival time.Duration, ok bool) {
	if e.clock < e.horizon {
		if ok {
			b.stats.Processed++
			b.completions = append(b.completions, e.clock-arrival)
		} else {
			b.stats.Failed++
		}
	}
	if len(b.pending) == 0 {
		b.active--
	} else {
		next := b.pending[0]
		b.pending[0] = nil
		b.pending = b.pending[1:]
		next()
	}
	b.observe(e)
}

func (e *engine) reject(st *station, req *request) {
	if req.arrived >= e.measureFrom {
		st.dropped++
	}
	if req.delivery != nil {
		req.delivery(false)
	} else if req.arrived >= e.measureFrom {
		e.result.Dropped++
	}
}

func (e *engine) publish(st *station, req *request) {
	target := st.next[0]
	accepted := st.broker.offer(e, req.arrived, func(done func(bool)) {
		msg := &request{op: req.op, arrived: req.arrived, delivery: done}
		e.schedule(event{at: e.clock + st.hop[target], kind: inTransit, station: target, req: msg})
	})
	if !accepted {
		e.reject(st, req)
		return
	}
	if req.arrived >= e.measureFrom {
		st.served++
	}
	e.complete(req)
}

func (r *replay) publishMessage(st *station, a attempt, done func(bool)) {
	accepted := st.broker.offer(r.engine, a.at, func(ack func(bool)) {
		msg := attempt{root: &root{op: a.op, id: a.id, at: a.at}, number: a.number}
		r.forward(st, msg, ack)
	})
	if !accepted && r.measuring() {
		r.pools[st.id][0].rejected++
	}
	done(accepted)
}

// Integrate the previous depth and occupied delivery slots before taking
// the next snapshot. The replay closes this pool at the same horizon as workers.
func (r *replay) trackBroker(id string, b *broker) {
	s := &pool{capacity: b.limits.InFlight}
	r.pools[id] = []*pool{s}
	r.ordered = append(r.ordered, s)
	b.update = func(_ *engine) {
		r.observe(s, r.clock)
		s.active = b.active
		s.buffered = len(b.pending)
	}
}
